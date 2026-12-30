// Ponte com o núcleo. Dentro do Tauri chama os comandos Rust; num navegador comum
// (só para desenvolver a interface) usa uma imitação com as mesmas assinaturas.
// Trocar uma pela outra não muda nenhum código de tela.

import { allPages, type Doc, layerModes, pagesOf } from "./project";
import type {
  Combined, CombineOp, Shape, Traced, TraceOptions,
  Device, ImportResult, MachineEvent, MachineLink, MaterialPreset, MaterialsImported, OpenedFile, Placement, PlanSummary, PortInfo, ProbeResult, ProjectSnapshot, TextOutline, TextSpec,
} from "./types";
import { NEUTRAL, adjustLut, fromB64 } from "./image";
import { fitsMachine, machineBox, placementOffset, toMachine } from "./placement";
import { headAt, STRIDE, totalSeconds } from "./sim";
import type { Pt } from "./types";
import { SIM_PORT } from "./types";
import { t } from "./i18n";

export interface Bridge {
  readonly isMock: boolean;
  listPorts(): Promise<PortInfo[]>;
  listDevices(): Promise<Device[]>;
  newDevice(name: string, widthMm: number, heightMm: number): Promise<Device>;
  saveDevice(d: Device): Promise<Device>;
  deleteDevice(id: string): Promise<void>;
  /** Pergunta onde salvar e grava os perfis num .lzdev; null se cancelou. */
  exportDevices(ids: string[], suggestedName: string): Promise<string | null>;
  /** Pergunta qual .lzdev e salva os perfis dele como aparelhos novos; null se cancelou. */
  importDevices(): Promise<Device[] | null>;
  listMaterials(deviceId: string): Promise<MaterialPreset[]>;
  /** `id` vazio cria; com `id`, troca os valores. */
  saveMaterial(deviceId: string, preset: MaterialPreset): Promise<MaterialPreset>;
  deleteMaterial(id: string): Promise<void>;
  /** Pergunta onde salvar todos os materiais do aparelho (.lzmat); devolve o caminho, ou null se cancelou. */
  exportMaterials(deviceId: string, suggestedName: string): Promise<string | null>;
  /** Junta os materiais de um .lzmat, sem trocar nenhum; null se cancelou. */
  importMaterials(deviceId: string): Promise<MaterialsImported | null>;
  getActiveDevice(): Promise<Device | null>;
  setActiveDevice(id: string): Promise<void>;
  probe(port: string, baud: number): Promise<ProbeResult>;
  /** Pergunta qual arquivo (SVG ou imagem) e importa; null se cancelou. */
  pickAndImport(): Promise<ImportResult | null>;
  /** Famílias de fonte instaladas, em ordem alfabética. */
  listFonts(): Promise<string[]>;
  /** O texto em contornos; recusa com uma mensagem clara (texto vazio, fonte que não existe...). */
  renderText(spec: TextSpec): Promise<TextOutline>;
  combineShapes(shapes: Shape[], op: CombineOp): Promise<Combined>;
  traceImage(shape: Shape, options: TraceOptions): Promise<Traced>;
  /** `startAt`: fração (0 a 1) do corte a pular, para retomar um trabalho. */
  plan(p: ProjectSnapshot, deviceId: string, placement?: Placement, startAt?: number): Promise<PlanSummary>;
  saveGcode(p: ProjectSnapshot, deviceId: string, placement?: Placement, startAt?: number): Promise<number | null>;
  /** Grava o projeto em `path`; com `path` nulo pergunta onde. Devolve o caminho usado, ou null se cancelou. */
  saveProject(p: Doc, deviceId: string | null, path: string | null): Promise<string | null>;
  /** Pergunta qual arquivo e abre; null se cancelou. */
  openProject(): Promise<OpenedFile | null>;
  setTitle(title: string): Promise<void>;
  /** `cb` devolve false para não deixar fechar a janela. */
  onCloseRequested(cb: () => Promise<boolean>): Promise<() => void>;
  connect(deviceId: string, port: string): Promise<void>;
  disconnect(): Promise<void>;
  /** A conexão já aberta, se houver (tela recarregada com a máquina ligada). */
  link(): Promise<MachineLink | null>;
  startJob(p: ProjectSnapshot, deviceId: string, placement?: Placement, startAt?: number): Promise<string>;
  /** Que fração do trabalho inteiro já saiu quando `line` linhas foram confirmadas. */
  fractionAt(p: ProjectSnapshot, deviceId: string, startAt: number, line: number): Promise<number>;
  /** Percorre a caixa do trabalho; roda como um trabalho curto (id "frame-…"). */
  /** `hull`: contorno esticado em volta da arte, em vez da caixa. */
  frame(p: ProjectSnapshot, deviceId: string, placement: Placement, laserOn: boolean, speedMmS: number, hull?: boolean): Promise<string>;
  jog(dx: number, dy: number, feedMmMin: number): Promise<void>;
  jogTo(x: number, y: number, feedMmMin: number): Promise<void>;
  jogCancel(): Promise<void>;
  home(deviceId: string): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  sendRaw(line: string): Promise<void>;
  /** Recusa com o motivo se a macro não pode ser guardada. */
  checkMacro(gcode: string): Promise<void>;
  runMacro(gcode: string): Promise<void>;
  artList(): Promise<string[]>;
  artSave(name: string, project: ProjectSnapshot): Promise<void>;
  artOpen(name: string): Promise<ProjectSnapshot>;
  artDelete(name: string): Promise<void>;
  confirm(message: string, title: string): Promise<boolean>;
  onMachineEvent(cb: (e: MachineEvent) => void): Promise<() => void>;
}

const PDF_EXT = ["pdf", "ai"];
const IMAGE_EXT = ["png", "jpg", "jpeg", "bmp"];

const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function tauriBridge(): Promise<Bridge> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const dialog = await import("@tauri-apps/plugin-dialog");
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  /** Só a página aberta vai para o núcleo: é ela que é planejada e gravada. */
  const bare = ({ layers, shapes }: ProjectSnapshot): ProjectSnapshot => ({ layers, shapes });
  const projectFilter = () => [{ name: t("Projeto do laser"), extensions: ["lzp"] }];
  const materialFilter = () => [{ name: t("Materiais do laser"), extensions: ["lzmat"] }];
  const profileFilter = () => [{ name: t("Perfis de laser"), extensions: ["lzdev"] }];
  return {
    isMock: false,
    listPorts: () => invoke("serial_list_ports"),
    listDevices: () => invoke("device_list"),
    newDevice: (name, widthMm, heightMm) => invoke("device_new", { name, widthMm, heightMm }),
    saveDevice: (device) => invoke("device_save", { device }),
    deleteDevice: (id) => invoke("device_delete", { id }),
    async exportDevices(ids, suggestedName) {
      let path = await dialog.save({ filters: profileFilter(), defaultPath: `${safeFileName(suggestedName)}.lzdev` });
      if (!path) return null;
      if (!path.toLowerCase().endsWith(".lzdev")) path += ".lzdev";
      await invoke("devices_export", { ids, path });
      return path;
    },
    async importDevices() {
      const path = await dialog.open({ multiple: false, filters: profileFilter() });
      if (!path || Array.isArray(path)) return null;
      return invoke<Device[]>("devices_import", { path });
    },
    listMaterials: (deviceId) => invoke("material_list", { deviceId }),
    saveMaterial: (deviceId, preset) => invoke("material_save", { deviceId, preset }),
    deleteMaterial: (id) => invoke("material_delete", { id }),
    async exportMaterials(deviceId, suggestedName) {
      let path = await dialog.save({ filters: materialFilter(), defaultPath: `${safeFileName(suggestedName)}.lzmat` });
      if (!path) return null;
      if (!path.toLowerCase().endsWith(".lzmat")) path += ".lzmat";
      await invoke("materials_export", { deviceId, path });
      return path;
    },
    async importMaterials(deviceId) {
      const path = await dialog.open({ multiple: false, filters: materialFilter() });
      if (!path || Array.isArray(path)) return null;
      return invoke<MaterialsImported>("materials_import", { deviceId, path });
    },
    getActiveDevice: () => invoke("device_get_active"),
    setActiveDevice: (id) => invoke("device_set_active", { id }),
    probe: (port, baud) => invoke("device_probe", { port, baud }),
    async pickAndImport() {
      const path = await dialog.open({
        multiple: false,
        filters: [
          { name: t("Arte ou imagem"), extensions: ["svg", ...PDF_EXT, ...IMAGE_EXT] },
          { name: "SVG", extensions: ["svg"] },
          { name: t("PDF ou AI"), extensions: PDF_EXT },
          { name: t("Imagem"), extensions: IMAGE_EXT },
        ],
      });
      if (!path || Array.isArray(path)) return null;
      const ext = path.split(".").pop()?.toLowerCase() ?? "";
      return invoke(IMAGE_EXT.includes(ext) ? "file_import_image" : PDF_EXT.includes(ext) ? "file_import_pdf" : "file_import_svg", { path });
    },
    listFonts: () => invoke("fonts_list"),
    renderText: (spec) => invoke("text_render", { spec }),
    combineShapes: (shapes, op) => invoke("shapes_combine", { shapes, op }),
    traceImage: (shape, options) => invoke("image_trace", { shape, options }),
    plan: (project, deviceId, placement, startAt) => invoke("job_plan", { project: bare(project), deviceId, placement, startAt }),
    async saveGcode(project, deviceId, placement, startAt) {
      const path = await dialog.save({ filters: [{ name: "GCode", extensions: ["gcode", "nc"] }], defaultPath: t("trabalho.gcode") });
      if (!path) return null;
      return invoke("gcode_save", { project: bare(project), deviceId, path, placement, startAt });
    },
    async saveProject(project, deviceId, path) {
      let target = path;
      if (!target) {
        target = await dialog.save({ filters: projectFilter(), defaultPath: t("projeto.lzp") });
        if (!target) return null;
      }
      if (!target.toLowerCase().endsWith(".lzp")) target += ".lzp";
      await invoke("project_save", { project: bare(project), pages: project.pages ? allPages(project) : [], page: pagesOf(project).at, deviceId, path: target });
      return target;
    },
    async openProject() {
      const path = await dialog.open({ multiple: false, filters: projectFilter() });
      if (!path || Array.isArray(path)) return null;
      return invoke<OpenedFile>("project_open", { path });
    },
    setTitle: (title) => getCurrentWindow().setTitle(t(title)),
    async onCloseRequested(cb) {
      return getCurrentWindow().onCloseRequested(async (e) => { if (!(await cb())) e.preventDefault(); });
    },
    connect: (deviceId, port) => invoke("machine_connect", { deviceId, port }),
    disconnect: () => invoke("machine_disconnect"),
    link: () => invoke("machine_link"),
    startJob: (project, deviceId, placement, startAt) => invoke("job_start", { project: bare(project), deviceId, placement, startAt }),
    fractionAt: (project, deviceId, startAt, line) => invoke("job_fraction_at", { project: bare(project), deviceId, startAt, line }),
    frame: (project, deviceId, placement, laserOn, speedMmS, hull) => invoke("machine_frame", { project: bare(project), deviceId, placement, laserOn, speedMmS, hull }),
    jog: (dx, dy, feedMmMin) => invoke("machine_jog", { dx, dy, feedMmMin }),
    jogTo: (x, y, feedMmMin) => invoke("machine_jog_to", { x, y, feedMmMin }),
    jogCancel: () => invoke("machine_jog_cancel"),
    home: (deviceId) => invoke("machine_home", { deviceId }),
    pause: () => invoke("job_pause"),
    resume: () => invoke("job_resume"),
    stop: () => invoke("job_stop"),
    sendRaw: (line) => invoke("machine_send_raw", { line }),
    checkMacro: (gcode) => invoke("macro_check", { gcode }),
    runMacro: (gcode) => invoke("macro_run", { gcode }),
    artList: () => invoke("art_list"),
    artSave: (name, project) => invoke("art_save", { name, project }),
    artOpen: (name) => invoke("art_open", { name }),
    artDelete: (name) => invoke("art_delete", { name }),
    confirm: (message, title) => dialog.confirm(t(message), { title: t(title), kind: "warning", okLabel: t("Continuar"), cancelLabel: t("Cancelar") }),
    async onMachineEvent(cb) {
      return listen<MachineEvent>("machine://event", (e) => cb(e.payload));
    },
  };
}

// ---------------- imitação para o navegador ----------------

function mockBridge(): Bridge {
  let devices: Device[] = [];
  let materials: (MaterialPreset & { device: string })[] = [];
  let active: string | null = null;
  const listeners = new Set<(e: MachineEvent) => void>();
  const emit = (e: MachineEvent) => listeners.forEach((l) => l(e));
  let timer: number | undefined;
  let connected = false;
  let overrides: [number, number, number] | null = null;
  let job: { id: string; total: number; acked: number; paused: boolean; path?: [number, number][] } | null = null;
  const jogLog: string[] = [];
  const runLog: string[] = [];
  const board = new Map<number, string>([[30, "1000"], [32, "1"], [110, "6000.000"]]);
  const art = new Map<string, ProjectSnapshot>();
  let pos: [number, number] = [0, 0];
  let linesPerTick = 1;
  let alarmed = false;
  /** Pausa do próprio controlador, sem trabalho rodando. */
  let held = false;
  // "disco" da imitação: caminho -> conteúdo salvo (JSON, como o project.json de dentro do .lzp)
  const files = new Map<string, string>();
  let nextOpen: string | null = null;
  let nextImport: "svg" | "image" = "svg";
  // Gancho só da imitação, para os testes de ponta a ponta provocarem o que uma máquina real faria.
  let mockPorts: PortInfo[] = [{ path: "COM3", description: "USB-SERIAL CH340 (imitação)", likely_laser: true }];
  /** undefined = toda porta responde. */
  let laserAt: string | null | undefined;
  let busyPort: string | undefined;
  const probeLog: string[] = [];
  (window as unknown as { __laserMock: unknown }).__laserMock = {
    setSpeed: (n: number) => { linesPerTick = n; },
    jogLog,
    runLog,
    position: () => pos,
    files: () => Object.fromEntries(files),
    /** O próximo "Abrir" escolhe este arquivo (sem ele, o último salvo). */
    pickFile: (path: string | null) => { nextOpen = path; },
    putFile: (path: string, json: string) => { files.set(path, json); },
    /** Portas que o computador mostra, onde o laser responde ("COM7@115200" ou null) e qual está ocupada. */
    setPorts: (paths: string[], laser: string | null, busy?: string) => {
      mockPorts = paths.map((path) => ({ path, description: "USB (imitação)", likely_laser: false }));
      laserAt = laser; busyPort = busy;
    },
    probeLog,
    /** O próximo "Importar" traz uma imagem de teste em vez do SVG. */
    importImage: () => { nextImport = "image"; },
    hold: () => { held = true; },
    /** O próximo relatório traz os ajustes ao vivo mudados, como quando chega ruído à placa. */
    glitch: () => { overrides = [100, 100, 110]; },
    alarm: (code: number, message: string) => { alarmed = true; job = null; emit({ kind: "alarm", code, message }); },
    unplug: () => { connected = false; job = null; window.clearInterval(timer); emit({ kind: "disconnected", reason: "A porta foi fechada ou o cabo saiu. O laser pode continuar ligado: confira a máquina." }); },
    commandError: (code: number, message: string) => {
      emit({ kind: "command_error", code, message, line: "G1 X10" });
      if (job) { emit({ kind: "job_stopped", job_id: job.id, acked: job.acked, reason: "erro do controlador" }); job = null; }
    },
  };

  const circle = (cx: number, cy: number, r: number) => ({
    closed: true,
    points: Array.from({ length: 72 }, (_, i) => ({ x: cx + r * Math.cos((i / 72) * Math.PI * 2), y: cy + r * Math.sin((i / 72) * Math.PI * 2) })),
  });
  const rect = (x: number, y: number, w: number, h: number) => ({
    closed: true,
    points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }],
  });
  const lines = (p: ProjectSnapshot) => p.shapes.reduce((n, s) => n + s.polylines.reduce((m, l) => m + l.points.length + 3, 0), 8);

  const tick = () => {
    if (!connected) return;
    if (job && !job.paused) {
      job.acked = Math.min(job.total, job.acked + linesPerTick);
      pos = job.path ? job.path[Math.max(0, Math.min(job.path.length, Math.ceil(job.acked)) - 1)] : [(pos[0] + 3) % 120, (pos[1] + 2) % 80];
      emit({ kind: "job_progress", job_id: job.id, acked: job.acked, total: job.total });
      if (job.acked >= job.total) {
        emit({ kind: "job_done", job_id: job.id });
        job = null;
      }
    }
    const state = alarmed ? "alarm" : held ? "hold" : job ? (job.paused ? "hold" : "run") : "idle";
    emit({ kind: "status", status: { state, mpos: [pos[0], pos[1], 0], wpos: null, feed: null, spindle: null, overrides } });
    overrides = null;
  };

  // Só para teste: a tela "recarregou" com a máquina ligada e um trabalho pela metade.
  const seed = (window as unknown as { __laserSeed?: { device: Device; job?: boolean } }).__laserSeed;
  if (seed) {
    devices = [seed.device]; active = seed.device.id; connected = true;
    if (seed.job) job = { id: "antigo", total: 1000, acked: 400, paused: false };
    timer = window.setInterval(tick, 200);
  }

  return {
    isMock: true,
    async listPorts() { await new Promise((r) => setTimeout(r, 60)); return mockPorts; }, // o Windows também demora um pouco
    async listDevices() { return devices; },
    async newDevice(name, w, h) {
      return {
        id: crypto.randomUUID(), name, firmware: "grbl", port: null, baud_rate: 115200, width_mm: w, height_mm: h,
        origin_corner: "front_left", has_homing: false, auto_home: false, s_max: 1000, max_speed_mm_s: 100, travel_speed_mm_s: null, accel_mm_s2: 1000,
        start_gcode: "", end_gcode: "", air_assist_supported: false, laser_on_when_framing: false, framing_power_pct: 1, rotary: null,
      };
    },
    async saveDevice(d) {
      if (!d.name.trim()) throw "O nome precisa ter de 1 a 80 caracteres.";
      if (!(d.framing_power_pct >= 0 && d.framing_power_pct <= 5)) throw "A potência do enquadramento precisa ficar entre 0 e 5 %.";
      if (!(d.width_mm > 0 && d.width_mm <= 5000 && d.height_mm > 0 && d.height_mm <= 5000)) throw "A área de trabalho precisa ficar entre 0 e 5000 mm em cada lado.";
      d.accel_mm_s2 ??= 1000;
      d.rotary ??= null;
      d.travel_speed_mm_s ??= null;
      if (!(d.accel_mm_s2 >= 1 && d.accel_mm_s2 <= 50000)) throw "A aceleração precisa ficar entre 1 e 50000 mm/s².";
      // a mesma regra do núcleo para o GCode de início/fim (só as partes que os testes usam)
      for (const [text, which] of [[d.start_gcode, "de início"], [d.end_gcode, "de fim"]] as const)
        text.split("\n").map((l) => l.trim()).filter(Boolean).forEach((l, i) => {
          if (/[?!~]/.test(l)) throw `A linha ${i + 1} do GCode ${which} tem ?, ! ou ~: o GRBL lê esses sinais como pausa ou retomada na hora, mesmo dentro de comentário.`;
          if (/M0*[34](?!\d)/i.test(l.replace(/\(.*?\)|;.*$/g, "")) && /S\s*0*[1-9]/i.test(l.replace(/\(.*?\)|;.*$/g, ""))) throw `A linha ${i + 1} do GCode ${which} acende o laser parado (M3 ou M4 com S maior que 0). Use S0, ou deixe a potência com as camadas.`;
        });
      devices = [...devices.filter((x) => x.id !== d.id), d];
      if (!active) active = d.id;
      return d;
    },
    async deleteDevice(id) {
      if (!devices.some((d) => d.id === id)) throw "O aparelho não existe mais.";
      devices = devices.filter((d) => d.id !== id);
      if (active === id) active = null;
    },
    async listMaterials(deviceId) { return materials.filter((m) => m.device === deviceId).map(({ device: _, ...m }) => m); },
    async saveMaterial(deviceId, preset) {
      const saved = { ...preset, id: preset.id || crypto.randomUUID() };
      materials = [...materials.filter((m) => m.id !== saved.id), { ...saved, device: deviceId }];
      return saved;
    },
    async deleteMaterial(id) { materials = materials.filter((m) => m.id !== id); },
    async exportMaterials(deviceId, suggestedName) {
      const path = `C:/Materiais/${safeFileName(suggestedName)}.lzmat`;
      files.set(path, JSON.stringify({ format: "lzmat", version: 1, materials: materials.filter((m) => m.device === deviceId).map(({ device: _, ...m }) => ({ ...m, id: "" })) }));
      return path;
    },
    async importMaterials(deviceId) {
      const path = nextOpen ?? [...files.keys()].filter((k) => k.endsWith(".lzmat")).pop();
      nextOpen = null;
      if (!path || !files.has(path)) return null;
      const f = JSON.parse(files.get(path)!);
      if (f?.format !== "lzmat") throw "Este arquivo não é um arquivo de materiais deste app (ou está corrompido).";
      const out: MaterialsImported = { added: 0, same: 0, renamed: 0 };
      for (const p of f.materials as MaterialPreset[]) {
        const twin = materials.find((m) => m.device === deviceId && m.material === p.material && m.description === p.description && m.thickness_mm === p.thickness_mm);
        if (twin && JSON.stringify(twin.cut) === JSON.stringify(p.cut)) { out.same++; continue; }
        if (twin) out.renamed++;
        out.added++;
        materials = [...materials, { ...p, id: crypto.randomUUID(), description: twin ? `${p.description} (2)` : p.description, device: deviceId }];
      }
      return out;
    },
    async exportDevices(ids, suggestedName) {
      const chosen = devices.filter((d) => ids.includes(d.id)).map((d) => ({ ...d, port: null }));
      if (!chosen.length) throw "Nenhum aparelho para exportar.";
      const path = `C:/Perfis/${safeFileName(suggestedName)}.lzdev`;
      files.set(path, JSON.stringify({ format: "lzdev", version: 1, devices: chosen }));
      return path;
    },
    async importDevices() {
      const path = nextOpen ?? [...files.keys()].filter((k) => k.endsWith(".lzdev")).pop();
      nextOpen = null;
      if (!path || !files.has(path)) return null;
      let f;
      try { f = JSON.parse(files.get(path)!); } catch { throw "Este arquivo não é um arquivo de perfis deste app (ou está corrompido)."; }
      if (f?.format !== "lzdev" || !Array.isArray(f.devices)) throw "Este arquivo não é um arquivo de perfis deste app (ou está corrompido).";
      if (f.version > 1) throw `Este arquivo foi salvo por uma versão mais nova do app (formato ${f.version}). Atualize o app para importá-lo.`;
      if (!f.devices.length) throw "O arquivo não tem nenhum perfil.";
      const taken = new Set(devices.map((d) => d.name.trim().toLowerCase()));
      const before = devices;
      const out: Device[] = [];
      try {
        for (const [i, raw] of (f.devices as Device[]).entries()) {
          let name = String(raw.name ?? "").trim();
          for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${String(raw.name).trim().slice(0, 80 - ` (${k})`.length).trimEnd()} (${k})`;
          const d = { ...raw, name, port: null, id: `imp-${Date.now()}-${i}` };
          try { await this.saveDevice(d); } catch (e) { throw `O perfil ${i + 1} do arquivo é inválido: ${e}`; }
          taken.add(name.toLowerCase());
          out.push(d);
        }
      } catch (e) { devices = before; throw e; }
      return out;
    },
    async getActiveDevice() { return devices.find((d) => d.id === active) ?? null; },
    async setActiveDevice(id) { active = id; },
    async probe(port, baud) {
      probeLog.push(`${port}@${baud}`);
      await new Promise((r) => setTimeout(r, 600));
      if (busyPort === port) throw `Sem permissão para abrir ${port}. Feche outros programas que usam o laser.`;
      if (laserAt !== undefined && port !== SIM_PORT && laserAt !== `${port}@${baud}`) throw "Nenhum controlador GRBL respondeu nesta porta.";
      return { welcome: "Grbl 1.1h ['$' for help]", version: "1.1h.20190825", s_max: 1000, laser_mode: true, width_mm: 400, height_mm: 400, has_homing: false, accel_mm_s2: 1200, max_rate_mm_s: 100 };
    },
    async pickAndImport() {
      if (nextImport === "image") {
        nextImport = "svg";
        return { width_mm: 40, height_mm: 20, warnings: [], shapes: [mockImage()] };
      }
      return {
        width_mm: 120, height_mm: 80, warnings: [],
        shapes: [
          { color: [255, 0, 0], polylines: [rect(5, 5, 110, 70)] },
          { color: [0, 0, 255], polylines: [circle(35, 40, 15)] },
          { color: [0, 0, 255], polylines: [rect(70, 25, 30, 30)] },
        ],
      };
    },
    async listFonts() { return ["Arial", "Courier New", "Times New Roman"]; },
    async combineShapes(shapes, op) {
      // Imitação: cada forma vale pela caixa dela; caixas que se encostam viram uma.
      if (shapes.some((s) => s.image || s.polylines.some((p) => !p.closed))) throw "só funciona com formas fechadas: tire da seleção as imagens e as linhas abertas";
      type B = { x0: number; y0: number; x1: number; y1: number };
      const size = (b: B) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
      const boxes: B[] = shapes.map((s) => {
        const q = s.polylines.flatMap((p) => p.points.map((v) => [s.transform[0] * v.x + s.transform[2] * v.y + s.transform[4], s.transform[1] * v.x + s.transform[3] * v.y + s.transform[5]]));
        return { x0: Math.min(...q.map((v) => v[0])), y0: Math.min(...q.map((v) => v[1])), x1: Math.max(...q.map((v) => v[0])), y1: Math.max(...q.map((v) => v[1])) };
      });
      const base = boxes.reduce((k, b, i) => (size(b) > size(boxes[k]) ? i : k), 0);
      const grow = op.op === "outline" ? op.distance_mm : 0;
      let out = boxes.map((b) => ({ x0: b.x0 - grow, y0: b.y0 - grow, x1: b.x1 + grow, y1: b.y1 + grow }));
      if (op.op === "intersect") out = [out.reduce((a, b) => ({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) }))];
      else if (op.op === "subtract") out = [out[base]];
      else for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
        const a = out[i], b = out[j];
        if (a.x0 > b.x1 || b.x0 > a.x1 || a.y0 > b.y1 || b.y0 > a.y1) continue;
        out[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
        out.splice(j, 1);
        j = i;
      }
      out = out.filter((b) => b.x1 > b.x0 && b.y1 > b.y0);
      if (!out.length) throw "não sobra nada com essa escolha";
      return { polylines: out.map((b) => rect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0)), pieces: out.length, base };
    },
    async traceImage(shape, o) {
      // Imitação: uma caixa em volta dos pixels escolhidos de cada metade da imagem.
      const img = shape.image!, pct = o.threshold_pct ?? 50, W = img.width_px, H = img.height_px;
      const lut = adjustLut(img.adjust ?? NEUTRAL), px = fromB64(img.gray).map((v) => lut[v]);
      const [a, b, c, d, e, f] = shape.transform;
      const polylines = [0, W / 2].flatMap((from) => {
        let x0 = W, y0 = H, x1 = 0, y1 = 0;
        for (let y = 0; y < H; y++) for (let x = from; x < from + W / 2; x++) {
          if (px[y * W + x] < pct * 2.55 === o.light) continue;
          x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1);
        }
        const kx = img.width_mm / W, ky = img.height_mm / H;
        if (x1 <= x0 || (x1 - x0) * kx * (y1 - y0) * ky < o.speck_mm ** 2) return [];
        const r = rect(x0 * kx, y0 * ky, (x1 - x0) * kx, (y1 - y0) * ky);
        return [{ ...r, points: r.points.map((q) => ({ x: a * q.x + c * q.y + e, y: b * q.x + d * q.y + f })) }];
      });
      if (!polylines.length) throw "nenhuma linha com esses ajustes: mude o tom ou diminua o tamanho das manchas ignoradas";
      return { polylines, pieces: polylines.length, threshold_pct: pct };
    },
    async renderText(spec) {
      // Imitação: cada letra vira uma caixa de 0,6 × altura (o núcleo de verdade usa as fontes do sistema).
      if (!spec.text.trim()) throw "escreva algum texto";
      if (!(spec.size_mm >= 0.5 && spec.size_mm <= 1000)) throw "a altura precisa ficar entre 0.5 e 1000 mm";
      if (!["Arial", "Courier New", "Times New Roman"].includes(spec.family)) throw `a fonte "${spec.family}" não está instalada neste computador`;
      const h = spec.size_mm, adv = h * 0.6 + spec.letter_spacing_mm, lineH = h * 1.6 * spec.line_spacing;
      const rows = spec.text.split("\n");
      const widest = Math.max(...rows.map((r) => r.length * adv));
      const polylines = rows.flatMap((row, i) => {
        const shift = spec.align === "left" ? 0 : (widest - row.length * adv) / (spec.align === "center" ? 2 : 1);
        return [...row].flatMap((c, k) => (c.trim() ? [rect(shift + k * adv, i * lineH, h * 0.5, h)] : []));
      });
      const xs = polylines.flatMap((p) => p.points.map((q) => q.x)), ys = polylines.flatMap((p) => p.points.map((q) => q.y));
      const x0 = Math.min(...xs), y0 = Math.min(...ys);
      const moved = polylines.map((p) => ({ ...p, points: p.points.map((q) => ({ x: q.x - x0, y: q.y - y0 })) }));
      return { polylines: moved, width_mm: Math.max(...xs) - x0, height_mm: Math.max(...ys) - y0, baseline_mm: h - y0 };
    },
    async plan(p, deviceId, placement, startAt = 0) {
      const dev = devices.find((d) => d.id === deviceId)!;
      const segs: number[] = [];
      const fast = Math.min(dev.max_speed_mm_s, dev.travel_speed_mm_s ?? Infinity);
      const seg = (a: Pt, b: Pt, kind: number, speed: number) => { const t = totalSeconds(segs); segs.push(a.x, a.y, b.x, b.y, kind, t, t + Math.hypot(b.x - a.x, b.y - a.y) / speed); };
      const fromFront = dev.origin_corner.startsWith("front"), fromRight = dev.origin_corner.endsWith("right");
      let at = { x: fromRight ? dev.width_mm : 0, y: fromFront ? dev.height_mm : 0 };
      let cut = 0, rapid = 0, secs = 0;
      const warnings: string[] = [];
      const rasters: PlanSummary["rasters"] = [];
      let min = { x: Infinity, y: Infinity }, max = { x: -Infinity, y: -Infinity };
      for (const layer of p.layers.filter((l) => l.output).flatMap((l) => [l, ...(l.extra ?? []).map((o) => ({ ...l, ...o }))])) {
        if (layer.mode === "image") {
          for (const sh of p.shapes.filter((x) => x.layer === layer.index && !x.hidden && x.image)) {
            const r = mockRaster(sh, layer.cut.interval_mm);
            rasters.push({ layer: layer.index, x: r.x, y: r.y, cell_mm: r.step, cols: r.cols, rows: r.rows, levels: toB64(r.levels) });
            const on = r.levels.reduce((n, v) => n + (v > 0 ? 1 : 0), 0);
            if (!on) continue;
            seg(at, r, 1, fast);
            for (let row = 0; row < r.rows * layer.cut.passes; row++) {
              const y = r.y + ((row % r.rows) + 0.5) * r.step;
              seg({ x: r.x, y }, { x: r.x + r.cols * r.step, y }, 2, layer.cut.speed_mm_s);
            }
            rapid += Math.hypot(r.x - at.x, r.y - at.y);
            const len = on * r.step * layer.cut.passes;
            cut += len; secs += (r.cols * r.rows * r.step * layer.cut.passes) / layer.cut.speed_mm_s;
            at = { x: r.x, y: r.y };
            min = { x: Math.min(min.x, r.x), y: Math.min(min.y, r.y) };
            max = { x: Math.max(max.x, r.x + r.cols * r.step), y: Math.max(max.y, r.y + r.rows * r.step) };
          }
          continue;
        }
        if (!layerModes(layer).includes("image") && p.shapes.some((x) => x.layer === layer.index && x.image)) {
          warnings.push(`A camada ${String(layer.index).padStart(2, "0")} tem imagem, mas não está no modo Imagem: a imagem não é gravada.`);
        }
        if (layer.mode === "fill") {
          const polys = p.shapes.filter((x) => x.layer === layer.index && !x.hidden && !x.image).flatMap((sh) => {
            const [a, b, c, d, e, f] = sh.transform;
            return sh.polylines.filter((pl) => pl.closed).map((pl) => pl.points.map((q) => ({ x: a * q.x + c * q.y + e, y: b * q.x + d * q.y + f })));
          });
          if (!polys.length) { warnings.push(`A camada ${String(layer.index).padStart(2, "0")} está em Preenchimento, mas só tem linhas abertas: não há área para preencher.`); continue; }
          const segsF = mockHatch(polys, layer.cut.interval_mm, layer.cut.scan_angle_deg, layer.cut.bidirectional);
          for (let pass = 0; pass < layer.cut.passes; pass++) {
            segsF.forEach(([s0, s1], i) => {
              // como no app: só o deslocamento até o começo aparece; os saltos entre linhas, não
              if (i === 0) { seg(at, s0, 1, fast); rapid += Math.hypot(s0.x - at.x, s0.y - at.y); }
              seg(s0, s1, 0, layer.cut.speed_mm_s);
              const dd = Math.hypot(s1.x - s0.x, s1.y - s0.y);
              cut += dd; secs += dd / layer.cut.speed_mm_s;
              at = s1;
            });
          }
          for (const q of polys.flat()) { min = { x: Math.min(min.x, q.x), y: Math.min(min.y, q.y) }; max = { x: Math.max(max.x, q.x), y: Math.max(max.y, q.y) }; }
          continue;
        }
        for (const s of p.shapes.filter((x) => x.layer === layer.index && !x.hidden && !x.image)) {
          for (const pl of s.polylines) {
            const [a, b, c, d, e, f] = s.transform;
            const pts = pl.points.map((q) => ({ x: a * q.x + c * q.y + e, y: b * q.x + d * q.y + f }));
            for (let pass = 0; pass < layer.cut.passes; pass++) {
              seg(at, pts[0], 1, fast);
              rapid += Math.hypot(pts[0].x - at.x, pts[0].y - at.y);
              const ring = pl.closed ? [...pts, pts[0]] : pts;
              for (let i = 1; i < ring.length; i++) {
                seg(ring[i - 1], ring[i], 0, layer.cut.speed_mm_s);
                const d = Math.hypot(ring[i].x - ring[i - 1].x, ring[i].y - ring[i - 1].y);
                cut += d; secs += d / layer.cut.speed_mm_s;
              }
              at = ring[ring.length - 1];
            }
            for (const q of pts) { min = { x: Math.min(min.x, q.x), y: Math.min(min.y, q.y) }; max = { x: Math.max(max.x, q.x), y: Math.max(max.y, q.y) }; }
          }
        }
      }
      const bounds = isFinite(min.x) ? { min, max } : null;
      const pl = placement ?? { start_from: "absolute", anchor: "bottom_left", reference: null };
      const off = placementOffset(bounds, dev, pl);
      if (typeof off === "string") warnings.push(off);
      else if (bounds && pl.start_from !== "absolute") {
        const [lo, hi] = machineBox(bounds, dev, off);
        const w = hi.x - lo.x, h = hi.y - lo.y;
        if (dev.rotary?.enabled) {
          if (w > dev.width_mm) warnings.push(`A arte sai da área da máquina: ela tem ${w.toFixed(0)} mm de largura e a máquina, ${dev.width_mm} mm.`);
          const around = Math.PI * dev.rotary.object_diameter_mm;
          if (h > around) warnings.push(`A arte tem ${h.toFixed(1)} mm de altura e a volta da peça, ${around.toFixed(1)} mm: o fim vai cair por cima do começo.`);
        } else if (!dev.has_homing) warnings.push(w > dev.width_mm || h > dev.height_mm
          ? `A arte sai da área da máquina: ela tem ${w.toFixed(0)} × ${h.toFixed(0)} mm e a máquina, ${dev.width_mm} × ${dev.height_mm} mm.`
          : `Esta máquina não tem fim de curso: o app não sabe onde ficam as bordas. Confira na máquina se há ${Math.ceil(w - 0.01)} × ${Math.ceil(h - 0.01)} mm livres a partir da cabeça.`);
        else if (!fitsMachine(lo, hi, dev)) warnings.push(`A arte sai da área da máquina a partir desse ponto (${dev.width_mm} × ${dev.height_mm} mm). Mova a cabeça ou troque o ponto de ancoragem.`);
      } else if (max.x > dev.width_mm || max.y > dev.height_mm || min.x < 0 || min.y < 0) warnings.push(`A arte sai da área da máquina (${dev.width_mm} × ${dev.height_mm} mm). Mova ou reduza antes de enviar.`);
      secs += rapid / Math.min(dev.max_speed_mm_s, dev.travel_speed_mm_s ?? Infinity);
      if (startAt > 0) {
        // imitação: corta segmentos inteiros
        let left = cut * startAt, from = 0;
        const rest: number[] = [];
        for (let i = 0; i < segs.length; i += STRIDE) {
          const len = segs[i + 4] === 0 ? Math.hypot(segs[i + 2] - segs[i], segs[i + 3] - segs[i + 1]) : 0;
          if (left > 1e-9) { left -= len; from = segs[i + 6]; } else rest.push(...segs.slice(i, i + 5), segs[i + 5] - from, segs[i + 6] - from);
        }
        return { warnings, bounds, cut_mm: cut * (1 - startAt), rapid_mm: rapid, est_seconds: secs * (1 - startAt), blocks: 0, gcode_lines: Math.round(lines(p) * (1 - startAt)), segments: rest, rasters };
      }
      return { warnings, bounds, cut_mm: cut, rapid_mm: rapid, est_seconds: secs, blocks: 0, gcode_lines: lines(p), segments: segs, rasters };
    },
    async saveGcode(p) { return lines(p); },
    async saveProject(p, deviceId, path) {
      const target = path ?? "C:/Projetos/projeto.lzp";
      const dev = devices.find((d) => d.id === deviceId);
      const device_hint = dev ? { name: dev.name, width_mm: dev.width_mm, height_mm: dev.height_mm } : null;
      files.set(target, JSON.stringify({ format: "lzp", version: p.pages ? 2 : 1, units: "mm", device_hint, layers: p.layers, shapes: p.shapes, ...(p.pages ? { pages: allPages(p), page: p.page } : {}), notes: "" }));
      return target;
    },
    async openProject() {
      const path = nextOpen ?? [...files.keys()].pop();
      nextOpen = null;
      if (!path || !files.has(path)) return null;
      let f;
      try { f = JSON.parse(files.get(path)!); } catch { throw "Este arquivo não é um projeto deste app (ou está corrompido)."; }
      if (f.format !== "lzp") throw "Este arquivo não é um projeto deste app (ou está corrompido).";
      if (f.version > 2) throw `Este projeto foi salvo por uma versão mais nova do app (formato ${f.version}). Atualize o app para abri-lo.`;
      return { path, project: { layers: f.layers, shapes: f.shapes }, pages: f.pages ?? [], page: f.page ?? 0, device_hint: f.device_hint ?? null, warnings: [] };
    },
    async setTitle(title) { document.title = t(title); },
    // no navegador não há janela para segurar: fechar a aba não pergunta nada
    async onCloseRequested() { return () => {}; },
    async connect() {
      if (connected) throw "Já existe uma máquina conectada. Desconecte antes.";
      connected = true;
      setTimeout(() => emit({ kind: "welcome", text: "Grbl 1.1h ['$' for help] (imitação)" }), 50);
      timer = window.setInterval(tick, 200);
    },
    async disconnect() { connected = false; job = null; window.clearInterval(timer); },
    async link() {
      if (!connected || !active) return null;
      return { port: seed ? SIM_PORT : "COM3", device_id: active, ready: true, status: null, alarm: null, job: job && { id: job.id, total: job.total, acked: job.acked, paused: job.paused, elapsed_ms: 60000 } };
    },
    async fractionAt(p, _deviceId, startAt, line) { return startAt + (1 - startAt) * Math.min(1, line / Math.max(1, Math.round(lines(p) * (1 - startAt)))); },
    async startJob(p, deviceId, placement, startAt = 0) {
      if (!connected) throw "Nenhuma máquina conectada.";
      if (alarmed) throw "A máquina está em alarme. Desbloqueie antes de iniciar.";
      if (job) throw "Já há um trabalho rodando.";
      const id = crypto.randomUUID();
      const total = Math.round(lines(p) * (1 - startAt)), dev = devices.find((d) => d.id === deviceId)!;
      const pl = await this.plan(p, deviceId, placement, startAt), off = placementOffset(pl.bounds, dev, placement ?? { start_from: "absolute", anchor: "bottom_left", reference: null });
      const path = Array.from({ length: total }, (_, i): [number, number] => {
        const q = toMachine(headAt(pl.segments, (totalSeconds(pl.segments) * (i + 1)) / total) ?? { x: 0, y: 0 }, dev);
        return typeof off === "string" ? [q.x, q.y] : [q.x + off.x, q.y + off.y];
      });
      job = { id, total, acked: 0, paused: false, path };
      runLog.push(`job ${startAt.toFixed(4)} ${placement?.start_from ?? "absolute"} ${placement?.reference?.map((v) => +v.toFixed(3)).join(",") ?? ""}`.trim());
      emit({ kind: "job_started", job_id: id, total: job.total });
      return id;
    },
    async frame(p, deviceId, placement, laserOn, speedMmS, hull) {
      if (!connected) throw "Nenhuma máquina conectada.";
      if (alarmed) throw "A máquina está em alarme. Desbloqueie antes de enviar.";
      if (job) throw "Já há um trabalho rodando.";
      const dev = devices.find((d) => d.id === deviceId)!;
      if (laserOn && !dev.laser_on_when_framing) throw "O enquadramento com laser aceso está desligado neste aparelho.";
      const plan = await this.plan(p, deviceId, placement);
      if (!plan.bounds) throw "Não há nada para enquadrar.";
      const blocking = plan.warnings.find((w) => w.includes("sai da área") || w.includes("ainda não"));
      if (blocking) throw blocking;
      const off = placementOffset(plan.bounds, dev, placement) as { x: number; y: number };
      const [lo, hi] = machineBox(plan.bounds, dev, off);
      const path: [number, number][] = [[lo.x, lo.y], [hi.x, lo.y], [hi.x, hi.y], [lo.x, hi.y], [lo.x, lo.y]];
      const ref = placement.start_from === "current_position" ? placement.reference : null;
      if (ref && Math.hypot(ref[0] - lo.x, ref[1] - lo.y) > 1e-3) path.push(ref);
      const id = `frame-${crypto.randomUUID()}`;
      job = { id, total: path.length, acked: 0, paused: false, path };
      jogLog.push(`frame${laserOn ? " aceso" : ""}${hull ? " elástico" : ""} ${path.map((q) => q.map((v) => +v.toFixed(3)).join(",")).join(" ")} F${Math.round(speedMmS * 60)}`);
      emit({ kind: "job_started", job_id: id, total: path.length });
      return id;
    },
    async jog(dx, dy, feed) {
      if (!connected) throw "Nenhuma máquina conectada.";
      if (job) { emit({ kind: "command_error", code: 0, line: "$J=", message: "Não dá para mandar comandos nem mover a cabeça durante um trabalho. Pause ou pare antes." }); return; }
      if (alarmed) { emit({ kind: "command_error", code: 9, line: "$J=", message: "Comando bloqueado: a máquina está em alarme." }); return; }
      jogLog.push(`jog ${+dx.toFixed(3)} ${+dy.toFixed(3)} F${Math.round(feed)}`);
      pos = [pos[0] + dx, pos[1] + dy];
    },
    async jogTo(x, y, feed) {
      if (!connected) throw "Nenhuma máquina conectada.";
      if (job) { emit({ kind: "command_error", code: 0, line: "$J=", message: "Não dá para mandar comandos nem mover a cabeça durante um trabalho. Pause ou pare antes." }); return; }
      jogLog.push(`jogTo ${+x.toFixed(3)} ${+y.toFixed(3)} F${Math.round(feed)}`);
      pos = [x, y];
    },
    async jogCancel() { jogLog.push("cancel"); },
    async home(deviceId) {
      if (!connected) throw "Nenhuma máquina conectada.";
      const dev = devices.find((d) => d.id === deviceId)!;
      if (!dev.has_homing) throw "Este aparelho não tem chaves de fim de curso ($22 desligado): não dá para mandar para o início.";
      jogLog.push("home");
      alarmed = false;
      pos = [0, 0];
    },
    async pause() { if (job) { job.paused = true; emit({ kind: "job_paused", job_id: job.id }); } },
    async resume() { if (job) { job.paused = false; emit({ kind: "job_resumed", job_id: job.id }); } },
    async stop() { held = false; if (job) { emit({ kind: "job_stopped", job_id: job.id, acked: job.acked, reason: "parado pelo usuário" }); job = null; } },
    async sendRaw(line) {
      if (!connected) throw "Nenhuma máquina conectada.";
      if (!/^[ -~]*$/.test(line)) throw "O comando só pode ter letras sem acento, números e sinais comuns.";
      if (line === "!") return this.pause();
      if (line === "~") return this.resume();
      if (job && line !== "?") { emit({ kind: "command_error", code: 0, line, message: "Não dá para mandar comandos nem mover a cabeça durante um trabalho. Pause ou pare antes." }); return; }
      if (line === "$X") alarmed = false;
      emit({ kind: "console", sent: true, text: line });
      const say = (text: string) => emit({ kind: "console", sent: false, text });
      if (line === "?") { say(`<${job ? "Run" : held ? "Hold:0" : "Idle"}|MPos:${pos.map((v) => v.toFixed(3)).join(",")},0.000|FS:0,0|Ov:100,100,100>`); return; }
      const set = /^\$(\d+)=(.+)$/.exec(line);
      if (set) board.set(Number(set[1]), set[2]);
      if (line === "$$") board.forEach((v, n) => say(`$${n}=${v}`));
      if (line === "$I") say("[VER:1.1h.20190830:]");
      if (/^\$Q/i.test(line)) { emit({ kind: "command_error", code: 3, line, message: "Comando $ não reconhecido." }); return; }
      say("ok");
    },
    async checkMacro(gcode) {
      if (/[?!~]/.test(gcode)) throw "A linha 1 do GCode da macro tem ?, ! ou ~: o GRBL lê esses sinais como pausa ou retomada na hora, mesmo dentro de comentário.";
      if (/^\s*\$/m.test(gcode)) throw "Comandos com $ não entram em macros: use o Console ou os Ajustes da placa.";
    },
    async runMacro(gcode) {
      await this.checkMacro(gcode);
      if (!connected) throw "Nenhuma máquina conectada.";
      const all = [...gcode.split("\n").map((l) => l.trim()).filter(Boolean), "M5 S0"];
      runLog.push(`macro ${all.join(" | ")}`);
      const id = `macro-${crypto.randomUUID()}`;
      job = { id, total: all.length, acked: 0, paused: false };
      emit({ kind: "job_started", job_id: id, total: all.length });
    },
    async artList() { return [...art.keys()].sort((a, b) => a.localeCompare(b)); },
    async artSave(name, project) {
      if (/[\\/:*?"<>|]/.test(name)) throw 'O nome não pode ter \\ / : * ? " < > | nem começar ou terminar com ponto.';
      if (art.has(name)) throw `Já existe "${name}" na biblioteca. Use outro nome ou apague o antigo.`;
      art.set(name, structuredClone(project));
    },
    async artOpen(name) { return structuredClone(art.get(name)!); },
    async artDelete(name) { art.delete(name); },
    async confirm(message) { return window.confirm(t(message)); },
    async onMachineEvent(cb) { listeners.add(cb); return () => listeners.delete(cb); },
  };
}

const toB64 = (u: Uint8Array) => {
  let s = "";
  for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
  return btoa(s);
};

/** Imagem de teste da imitação: 80 × 40 px (40 × 20 mm), degradê à esquerda e um disco preto à direita. */
function mockImage() {
  const w = 80, h = 40;
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) px[y * w + x] = x < 40 ? Math.round((x / 39) * 255) : Math.hypot(x - 60, y - 20) < 15 ? 0 : 255;
  const image = { width_px: w, height_px: h, width_mm: 40, height_mm: 20, gray: toB64(px) };
  return { color: [0, 0, 0] as [number, number, number], polylines: [{ closed: true, points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 0, y: 20 }] }], image };
}

/** Amostragem simples da imitação (corte seco em 50 %; o pontilhado de verdade é `core/src/raster.rs`). */
function mockRaster(sh: ProjectSnapshot["shapes"][number], step: number) {
  const img = sh.image!;
  const lut = adjustLut(img.adjust ?? NEUTRAL);
  const px = fromB64(img.gray).map((v) => lut[v]);
  const [a, b, c, d, e, f] = sh.transform;
  const det = a * d - b * c;
  const xs = [0, img.width_mm].flatMap((u) => [0, img.height_mm].map((v) => [a * u + c * v + e, b * u + d * v + f]));
  const x0 = Math.floor(Math.min(...xs.map((q) => q[0])) / step) * step, y0 = Math.floor(Math.min(...xs.map((q) => q[1])) / step) * step;
  const cols = Math.max(1, Math.ceil((Math.max(...xs.map((q) => q[0])) - x0) / step)), rows = Math.max(1, Math.ceil((Math.max(...xs.map((q) => q[1])) - y0) / step));
  const levels = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++)
    for (let k = 0; k < cols; k++) {
      const X = x0 + (k + 0.5) * step - e, Y = y0 + (r + 0.5) * step - f;
      const lx = (d * X - c * Y) / det, ly = (-b * X + a * Y) / det;
      if (lx < 0 || ly < 0 || lx > img.width_mm || ly > img.height_mm) continue;
      const u = Math.min(img.width_px - 1, Math.floor((lx / img.width_mm) * img.width_px)), v = Math.min(img.height_px - 1, Math.floor((ly / img.height_mm) * img.height_px));
      if (px[v * img.width_px + u] < 128) levels[r * cols + k] = 255;
    }
  return { x: x0, y: y0, step, cols, rows, levels };
}

/** Varredura par-ímpar da imitação (a de verdade é `core/src/fill.rs`). */
function mockHatch(polys: { x: number; y: number }[][], iv: number, angleDeg: number, bidi: boolean) {
  const r = (angleDeg * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
  const toScan = (q: { x: number; y: number }) => ({ x: cos * q.x - sin * q.y, y: sin * q.x + cos * q.y });
  const fromScan = (q: { x: number; y: number }) => ({ x: cos * q.x + sin * q.y, y: -sin * q.x + cos * q.y });
  const edges: [{ x: number; y: number }, { x: number; y: number }][] = [];
  for (const pl of polys) {
    const pts = pl.map(toScan);
    pts.forEach((a, i) => { const b = pts[(i + 1) % pts.length]; if (a.y !== b.y) edges.push(a.y < b.y ? [a, b] : [b, a]); });
  }
  const ymin = Math.min(...edges.map((e) => e[0].y)), ymax = Math.max(...edges.map((e) => e[1].y));
  const out: [{ x: number; y: number }, { x: number; y: number }][] = [];
  let line = 0;
  for (let k = Math.ceil(ymin / iv - 0.5); k <= Math.floor(ymax / iv - 0.5); k++, line++) {
    const y = (k + 0.5) * iv;
    const xs = edges.filter(([a, b]) => a.y <= y && b.y > y).map(([a, b]) => a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y)).sort((p, q) => p - q);
    const row: [{ x: number; y: number }, { x: number; y: number }][] = [];
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > 1e-9) row.push([{ x: xs[i], y }, { x: xs[i + 1], y }]);
    if (bidi && line % 2 === 1) row.reverse().forEach((s, i) => (row[i] = [s[1], s[0]]));
    out.push(...row.map(([a, b]) => [fromScan(a), fromScan(b)] as [{ x: number; y: number }, { x: number; y: number }]));
  }
  return out;
}

let instance: Promise<Bridge> | null = null;
export function getBridge(): Promise<Bridge> {
  instance ??= inTauri ? tauriBridge() : Promise.resolve(mockBridge());
  return instance;
}

export { SIM_PORT };

/** Nome de arquivo sem os caracteres que o Windows recusa. */
function safeFileName(name: string) {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").trim().slice(0, 60) || "perfis";
}
