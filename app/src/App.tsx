// Janela principal: toolbar, workspace (S04), camadas (S05), laser (S07), paleta e barra de status.

import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Bridge } from "./bridge";
import { getBridge } from "./bridge";
import type { Bounds, Device, Placement, PlanSummary, Pt, Status } from "./types";
import type { Live } from "./components/Simulation";
import { placedBoundsInProject, placementOffset, toProject } from "./placement";
import type { Doc } from "./project";
import { engraves, emptyDoc, initialState, isDirty, openPage, reducer, selectionBounds } from "./project";
import { initialMachine, machineReducer } from "./machine";
import { Workspace, isTyping } from "./components/Workspace";
import { LayersPanel, Palette } from "./components/LayersPanel";
import { JobPanel, LaserPanel } from "./components/LaserPanel";
import { DeviceDialog } from "./components/DeviceDialog";
import { Icon } from "./components/Icon";
import { NumericBar } from "./components/NumericBar";
import { TextDialog } from "./components/TextDialog";
import { BatchDialog } from "./components/BatchDialog";
import { CombineDialog } from "./components/CombineDialog";
import { TraceDialog } from "./components/TraceDialog";
import { CleanupDialog } from "./components/CleanupDialog";
import { ConsolePanel } from "./components/ConsolePanel";
import { CircleDialog } from "./components/CircleDialog";
import { GridDialog } from "./components/GridDialog";
import { ImageDialog } from "./components/ImageDialog";
import { MaterialTestDialog } from "./components/MaterialTestDialog";
import type { TextOutline, TextSpec } from "./types";
import type { Tool } from "./draw";
import { type CommandId, commandFor, comboOf, useKeys, useSettleSeconds, useSimple } from "./shortcuts";
import { ExtrasDialog } from "./components/ExtrasDialog";
import { BoardDialog } from "./components/BoardDialog";
import { LibraryDialog } from "./components/LibraryDialog";
import { MacrosPanel } from "./components/MacrosPanel";
import { PagesBar } from "./components/PagesBar";
import { RotaryDialog } from "./components/RotaryDialog";
import { StartAtBar } from "./components/StartAtBar";
import { OptionsDialog } from "./components/OptionsDialog";
import { TOOL_NAMES } from "./draw";
import { dockSize, loadLayout, saveLayout, type Layout, type PanelId } from "./layout";
import { Dock } from "./components/Dock";
import { PolygonBar } from "./components/PolygonBar";
import { OrganizeDialog } from "./components/OrganizeDialog";
import { locale, useLang } from "./i18n";

const TOOLS: { tool: Tool; icon: string }[] = [
  { tool: "select", icon: "pointer" },
  { tool: "rect", icon: "square" },
  { tool: "ellipse", icon: "circle" },
  { tool: "polygon", icon: "hexagon" },
  { tool: "line", icon: "line" },
  { tool: "text", icon: "text" },
  { tool: "trim", icon: "scissors" },
  { tool: "corner", icon: "corner" },
  { tool: "join", icon: "join" },
  { tool: "bridge", icon: "bridge" },
  { tool: "measure", icon: "ruler" },
];

const DEFAULT_WHERE: Pick<Placement, "start_from" | "anchor"> = { start_from: "absolute", anchor: "bottom_left" };

export default function App() {
  const [bridge, setBridge] = useState<Bridge | null>(null);
  const [device, setDevice] = useState<Device | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceDialog, setDeviceDialog] = useState<null | "first" | "change">(null);
  const [st, dispatch] = useReducer(reducer, initialState);
  const [machine, mdispatch] = useReducer(machineReducer, initialMachine);
  const [plan, setPlan] = useState<PlanSummary | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [importMsg, setImportMsg] = useState<string[]>([]);
  // ferramenta do canvas: Selecionar ou uma de desenho
  const [tool, setTool] = useState<Tool>("select");
  const [sides, setSides] = useState(6);
  // janela do texto: novo (onde clicou) ou editando um que existe
  const [textDialog, setTextDialog] = useState<null | { at: Pt } | { id: string }>(null);
  const [materialTest, setMaterialTest] = useState(false);
  const [rotaryDialog, setRotaryDialog] = useState(false);
  const [extras, setExtras] = useState(false);
  const [library, setLibrary] = useState(false);
  const [board, setBoard] = useState(false);
  const [gridDialog, setGridDialog] = useState<"grid" | "circle" | null>(null);
  const [options, setOptions] = useState(false);
  const [combineDialog, setCombineDialog] = useState(false);
  const [batchDialog, setBatchDialog] = useState(false);
  const [cleanupDialog, setCleanupDialog] = useState(false);
  const [traceDialog, setTraceDialog] = useState(false);
  const [imageDialog, setImageDialog] = useState<string | null>(null); // id da imagem em ajuste
  const [lastFamily, setLastFamily] = useState<string | null>(null);
  const selShapes = st.doc.shapes.filter((s) => st.selection.includes(s.id));
  const canGroup = selShapes.length >= 2 && !(selShapes[0].group && selShapes.every((s) => s.group === selShapes[0].group));
  const canUngroup = selShapes.some((s) => s.group);
  const editableText = st.selection.length === 1 ? st.doc.shapes.find((s) => s.id === st.selection[0] && s.text) ?? null : null;
  const hasText = useMemo(() => { const sel = new Set(st.selection); return st.doc.shapes.some((s) => s.text && sel.has(s.id)); }, [st.doc, st.selection]);
  const editableImage = st.selection.length === 1 ? st.doc.shapes.find((s) => s.id === st.selection[0] && s.image) ?? null : null;
  const canEditNodes = st.selection.length === 1 && !editableImage && !selShapes[0]?.measure;
  const adjusting = st.doc.shapes.find((s) => s.id === imageDialog && s.image);
  const docRef = useRef(st.doc);
  docRef.current = st.doc;
  // arquivo de projeto (.lzp) aberto agora; null = ainda não salvo
  const [filePath, setFilePath] = useState<string | null>(null);
  const dirty = isDirty(st);
  const fileName = filePath ? filePath.split(/[\\/]/).pop()! : "Sem título";
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const jobRef = useRef(false);
  const [where, setWhereState] = useState<Pick<Placement, "start_from" | "anchor">>(DEFAULT_WHERE);
  const [frameLit, setFrameLit] = useState(false);
  const [frameSpeed, setFrameSpeedState] = useState(() => Number(localStorage.getItem("laser.velocidadeEnquadrar")) || 50); // mm/s
  const setFrameSpeed = (v: number) => { localStorage.setItem("laser.velocidadeEnquadrar", String(v)); setFrameSpeedState(v); };
  const [layout, setLayout] = useState(loadLayout);
  const lang = useLang(); // trocar a língua redesenha tudo daqui para baixo
  const settleSeconds = useSettleSeconds();
  useEffect(() => mdispatch({ type: "settle_time", ms: settleSeconds * 1000 }), [settleSeconds]);
  const changeLayout = (l: Layout) => { saveLayout(l); setLayout(l); };
  const [vw, setVw] = useState(window.innerWidth);
  useEffect(() => { const f = () => setVw(window.innerWidth); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const [organizing, setOrganizing] = useState(false);
  const [frameHull, setFrameHullState] = useState(() => localStorage.getItem("laser.contorno") === "elastico");
  const setFrameHull = (v: boolean) => { localStorage.setItem("laser.contorno", v ? "elastico" : "caixa"); setFrameHullState(v); };
  /** Onde a cabeça estava ao começar o último enquadramento ou trabalho: é a origem quando nenhuma foi marcada. */
  const [startedAt, setStartedAt] = useState<[number, number] | null>(null);
  const [userOrigin, setUserOrigin] = useState<[number, number] | null>(null);
  useEffect(() => {
    if (!device) return;
    const raw = localStorage.getItem(`laser.origem.${device.id}`);
    setUserOrigin(raw ? (JSON.parse(raw) as [number, number]) : null);
    setAutoReturnState(localStorage.getItem(`laser.voltar.${device.id}`) !== "0");
    const from = localStorage.getItem(`laser.comecar.${device.id}`);
    setWhereState(from ? JSON.parse(from) : DEFAULT_WHERE);
  }, [device]);
  /** "Começar de" fica guardado por aparelho, como a origem. */
  const setWhere = (w: typeof where) => {
    if (device) localStorage.setItem(`laser.comecar.${device.id}`, JSON.stringify(w));
    setWhereState(w);
  };
  /** Ao terminar um trabalho, levar a cabeça para a origem salva. */
  const [autoReturn, setAutoReturnState] = useState(true);
  const setAutoReturn = (v: boolean) => {
    if (device) localStorage.setItem(`laser.voltar.${device.id}`, v ? "1" : "0");
    setAutoReturnState(v);
  };
  const saveOrigin = (o: [number, number] | null) => {
    if (!device) return;
    if (o) localStorage.setItem(`laser.origem.${device.id}`, JSON.stringify(o));
    else localStorage.removeItem(`laser.origem.${device.id}`);
    setUserOrigin(o);
  };
  // Posição da cabeça usada como referência: congelada enquanto um trabalho roda, para o plano não mudar no meio.
  const [headRef, setHeadRef] = useState<[number, number] | null>(null);
  useEffect(() => {
    const p = machine.status?.mpos;
    if (!machine.connected) { setHeadRef(null); return; }
    if (p && !machine.job) setHeadRef((old) => (old && old[0] === p[0] && old[1] === p[1] ? old : [p[0], p[1]]));
  }, [machine.status, machine.job, machine.connected]);
  const reference = where.start_from === "current_position" ? headRef : where.start_from === "user_origin" ? userOrigin : null;
  // Retomar: de que fração do corte começar, e a posição do trabalho original (a cabeça parou noutro lugar,
  // então "a partir da cabeça" não pode ser medido de novo)
  const [startAt, setStartAtState] = useState(0);
  const [frozen, setFrozen] = useState<Placement | null>(null);
  /** O plano do trabalho que está rodando: o rastro segue ele, mesmo que o desenho mude. */
  const [jobPlan, setJobPlan] = useState<{ id: string; plan: PlanSummary; placement: Placement } | null>(null);
  const [startBar, setStartBar] = useState(false);
  const lastJob = useRef<{ id: string; doc: Doc; startAt: number; placement: Placement } | null>(null);
  const [resume, setResume] = useState<{ at: number; placement: Placement } | null>(null);
  const setStartAt = (v: number) => { setStartAtState(v); if (v === 0) setFrozen(null); };
  const clearResume = useCallback(() => { setStartAtState(0); setFrozen(null); setResume(null); }, []);
  // outro desenho, outro aparelho ou outra conexão: o ponto de parada não vale mais
  useEffect(clearResume, [st.doc, device, machine.connected, clearResume]);
  const placement: Placement = useMemo(() => frozen ?? { ...where, reference }, [frozen, where, reference?.[0], reference?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  const placementRef = useRef(placement);
  placementRef.current = placement;

  // inicialização
  useEffect(() => {
    getBridge().then(async (b) => {
      setBridge(b);
      const [list, active] = await Promise.all([b.listDevices(), b.getActiveDevice()]);
      setDevices(list);
      if (active) setDevice(active);
      else setDeviceDialog("first");
    });
  }, []);
  useEffect(() => {
    if (!bridge) return;
    let off: (() => void) | undefined, gone = false;
    // primeiro ouvir, depois perguntar: nada do que acontece no meio se perde
    bridge.onMachineEvent((e) => mdispatch({ type: "event", e })).then(async (f) => {
      if (gone) { f(); return; }
      off = f;
      const link = await bridge.link().catch(() => null);
      if (!link || gone) return;
      const d = (await bridge.listDevices()).find((x) => x.id === link.device_id);
      if (d) setDevice(d);
      mdispatch({ type: "restored", link });
    });
    return () => { gone = true; off?.(); };
  }, [bridge]);

  // Recarregar a tela perderia o desenho aberto e esconderia o Parar por um instante: o navegador de dentro do app não recarrega
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "F5" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r" && !e.altKey)) e.preventDefault(); };
    const onMenu = (e: MouseEvent) => { if (!(e.target as Element).closest?.("input, textarea")) e.preventDefault(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("contextmenu", onMenu);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("contextmenu", onMenu); };
  }, []);

  // replaneja quando o projeto ou o aparelho mudam
  useEffect(() => {
    if (!bridge || !device) return;
    if (!st.doc.shapes.length) { setPlan(null); return; }
    const t = setTimeout(() => bridge.plan(st.doc, device.id, placement, startAt).then(setPlan).catch(() => setPlan(null)), 150);
    return () => clearTimeout(t);
  }, [bridge, device, st.doc, placement, startAt]);

  const hasOutput = useMemo(
    // camada com saída e algo que o modo dela grava (imagens só no modo Imagem; vetores nos outros)
    () => st.doc.layers.some((l) => l.output && st.doc.shapes.some((s) => s.layer === l.index && !s.hidden && engraves(l, s))),
    [st.doc],
  );

  const fail = (e: unknown) => mdispatch({ type: "notice", notice: { kind: "error", text: String(e), at: Date.now() } });

  const doImport = useCallback(async () => {
    if (!bridge) return;
    try {
      const r = await bridge.pickAndImport();
      if (!r) return;
      dispatch({ type: "import", result: r, offset: { x: 0, y: 0 } });
      setImportMsg(r.warnings);
      setShowPreview(false);
    } catch (e) { fail(e); }
  }, [bridge]);

  const start = useCallback(async () => {
    if (!bridge || !device) return;
    const job = { doc: docRef.current, startAt, placement: placementRef.current };
    try {
      const id = await bridge.startJob(job.doc, device.id, job.placement, startAt);
      lastJob.current = { id, ...job };
      setJobPlan(plan && { id, plan, placement: job.placement });
      setResume(null);
      setStartedAt(frozen?.reference ?? headRef);
      setShowPreview(true);
    } catch (e) { fail(e); }
  }, [bridge, device, headRef, startAt, frozen, plan]);
  // terminou: o próximo começa do começo. Parou no meio: guarda o ponto para oferecer a retomada
  const ended = machine.ended;
  useEffect(() => {
    const j = lastJob.current;
    if (!bridge || !device || !ended || !j || ended.id !== j.id) return;
    lastJob.current = null;
    clearResume();
    if (ended.how !== "stopped" || j.doc !== docRef.current) return;
    bridge.fractionAt(j.doc, device.id, j.startAt, ended.acked).then((at) => { if (at > 0 && docRef.current === j.doc) setResume({ at, placement: j.placement }); }, () => {});
  }, [ended, bridge, device, clearResume]);
  // Trabalho terminado (não contorno, macro, parada nem alarme): volta para a origem salva. O GRBL só aceita o
  // movimento manual com a máquina parada, então espera um relatório novo dizendo isso.
  const returnAfter = useRef<{ id: string; seen: Status | null } | null>(null);
  const handledEnd = useRef<string | null>(null);
  useEffect(() => {
    if (!machine.connected || machine.job || machine.alarm) { returnAfter.current = null; return; }
    if (ended && ended.id !== handledEnd.current) {
      handledEnd.current = ended.id;
      if (ended.how === "done" && !/^(frame|macro)-/.test(ended.id) && autoReturn && userOrigin && !device?.rotary?.enabled)
        returnAfter.current = { id: ended.id, seen: machine.status };
      return;
    }
    const wait = returnAfter.current;
    if (!wait || !bridge || machine.status === wait.seen) return;
    if (machine.status?.state === "run") return;
    returnAfter.current = null;
    if (machine.status?.state === "idle" && userOrigin) bridge.jogTo(userOrigin[0], userOrigin[1], frameSpeed * 60).catch(fail);
  }, [machine, ended, autoReturn, userOrigin, device, bridge, frameSpeed]);
  const frame = useCallback(async () => {
    if (!bridge || !device) return;
    const lit = frameLit && device.laser_on_when_framing;
    if (lit && !(await bridge.confirm(`O laser vai acender a ${device.framing_power_pct.toLocaleString(locale())} % e percorrer o contorno. Use óculos de proteção e confira que não há nada inflamável no caminho.`, "Enquadrar com o laser aceso?"))) return;
    try { await bridge.frame(docRef.current, device.id, placementRef.current, lit, frameSpeed, frameHull); setStartedAt(frozen?.reference ?? headRef); } catch (e) { fail(e); }
  }, [bridge, device, frameLit, frameSpeed, frameHull, headRef, frozen]);
  const stop = useCallback(() => { bridge?.stop().catch(fail); }, [bridge]);

  // ---------- F09: arquivo de projeto ----------
  const fileNameRef = useRef(fileName);
  fileNameRef.current = fileName;
  /** Pergunta antes de jogar fora alterações não salvas. true = pode seguir. */
  const mayDiscard = useCallback(async () => {
    if (!bridge || !dirtyRef.current) return true;
    return bridge.confirm(`As alterações em "${fileNameRef.current}" ainda não foram salvas. Continuar descarta essas alterações.`, "Descartar alterações?");
  }, [bridge]);
  const saveProject = useCallback(async (as: boolean) => {
    if (!bridge) return;
    const doc = docRef.current;
    try {
      const path = await bridge.saveProject(doc, device?.id ?? null, as ? null : filePath);
      if (!path) return;
      setFilePath(path);
      dispatch({ type: "mark_saved", doc });
      mdispatch({ type: "notice", notice: { kind: "success", text: `Projeto salvo: ${path.split(/[\\/]/).pop()}.`, at: Date.now() } });
    } catch (e) { fail(e); }
  }, [bridge, device, filePath]);
  const openProject = useCallback(async () => {
    if (!bridge || !(await mayDiscard())) return;
    try {
      const r = await bridge.openProject();
      if (!r) return;
      dispatch({ type: "load", doc: r.pages.length ? openPage(r.pages, r.page) : r.project });
      setFilePath(r.path);
      setShowPreview(false);
      const msgs = [...r.warnings];
      const h = r.device_hint;
      if (h && device && (h.width_mm !== device.width_mm || h.height_mm !== device.height_mm))
        msgs.push(`Este projeto foi feito para "${h.name}" (${h.width_mm} × ${h.height_mm} mm), e o aparelho atual tem ${device.width_mm} × ${device.height_mm} mm. Confira se a arte cabe.`);
      setImportMsg(msgs);
      mdispatch({ type: "notice", notice: { kind: "success", text: `Projeto aberto: ${r.path.split(/[\\/]/).pop()}.`, at: Date.now() } });
    } catch (e) { fail(e); }
  }, [bridge, device, mayDiscard]);
  const newProject = useCallback(async () => {
    if (!(await mayDiscard())) return;
    dispatch({ type: "load", doc: emptyDoc });
    setFilePath(null);
    setImportMsg([]);
    setShowPreview(false);
  }, [mayDiscard]);

  useEffect(() => {
    bridge?.setTitle(`${dirty ? "• " : ""}${fileName} — Bucky Laser`).catch(() => {});
  }, [bridge, dirty, fileName, lang]);
  // Fechar a janela: avisa se há trabalho rodando ou alterações não salvas.
  useEffect(() => {
    if (!bridge) return;
    let off: (() => void) | undefined;
    bridge.onCloseRequested(async () => {
      if (jobRef.current && !(await bridge.confirm("Um trabalho está rodando. Fechar o app para de mandar o GCode no meio, e a peça fica incompleta. Pare o trabalho antes, se puder.", "Fechar com o trabalho rodando?"))) return false;
      return mayDiscard();
    }).then((f) => (off = f));
    return () => off?.();
  }, [bridge, mayDiscard]);

  // atalhos globais: a combinação vem de shortcuts.ts, e aqui fica o que cada comando faz
  const keys = useKeys(), simple = useSimple();
  const withKey = (name: string, id: CommandId) => (keys[id] ? `${name} (${keys[id]})` : name);
  const run = (id: CommandId) => {
    const pick = (t: Tool) => { setTool(t); setShowPreview(false); };
    switch (id) {
      case "new": newProject(); break;
      case "open": openProject(); break;
      case "save": saveProject(false); break;
      case "save_as": saveProject(true); break;
      case "import": doImport(); break;
      case "undo": case "redo": case "copy": case "cut": case "group": case "ungroup": dispatch({ type: id }); break;
      case "paste": case "duplicate": dispatch({ type: id }); setShowPreview(false); break;
      case "select_all": dispatch({ type: "select", ids: st.doc.shapes.map((s) => s.id) }); break;
      case "mirror_h": dispatch({ type: "mirror", axis: "x" }); break;
      case "mirror_v": dispatch({ type: "mirror", axis: "y" }); break;
      case "copies": if (device && st.selection.length) setGridDialog("grid"); break;
      case "combine": if (st.selection.length) setCombineDialog(true); break;
      case "cleanup": if (st.doc.shapes.length) setCleanupDialog(true); break;
      case "preview": setShowPreview((v) => !v); break;
      case "page_add": if (!machine.job) dispatch({ type: "page_add", copy: false }); break;
      case "library": if (device) setLibrary(true); break;
      case "extras": if (device) setExtras(true); break;
      case "material_test": if (device && !machine.job) setMaterialTest(true); break;
      case "nodes": if (canEditNodes || tool === "nodes") pick(tool === "nodes" ? "select" : "nodes"); break;
      default: pick(id);
    }
  };
  const runRef = useRef(run);
  runRef.current = run;
  // seta segurada: um passo só de desfazer enquanto a seleção for a mesma
  const heldArrow = useRef<string[] | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Parar com Esc funciona de qualquer lugar enquanto um trabalho roda
      if (e.key === "Escape" && machine.job) { e.preventDefault(); stop(); return; }
      // com uma janela aberta (texto, aparelho), os atalhos da área de trabalho não valem
      if (document.querySelector("dialog[open]")) return;
      const mod = e.ctrlKey || e.metaKey;
      const combo = comboOf(e), id = commandFor(keys, combo);
      // Arquivo: valem até dentro de um campo (o campo aplica o valor ao perder o foco, antes de salvar)
      if (mod && (id === "save" || id === "save_as" || id === "open" || id === "new")) {
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur();
        setTimeout(() => (id === "open" ? openProject() : id === "new" ? newProject() : saveProject(id === "save_as")), 0);
        return;
      }
      // num controle deslizante não se digita: só as teclas simples (setas) são dele
      const slider = e.target instanceof HTMLInputElement && e.target.type === "range" && (mod || e.altKey);
      if (isTyping(e) && !slider) return;
      if (id) {
        // sem nada selecionado, copiar e recortar ficam com o navegador (texto da tela)
        if ((id === "copy" || id === "cut") && !st.selection.length) return;
        e.preventDefault();
        if (!e.repeat || id === "undo" || id === "redo" || id === "paste" || id === "duplicate") runRef.current(id);
      }
      else if (tool === "nodes" && (e.key === "Delete" || e.key === "Backspace" || e.key.startsWith("Arrow"))) e.preventDefault(); // sem nó escolhido, não mexe na forma toda
      else if (e.key === "Delete" || e.key === "Backspace") { if (st.selection.length) { e.preventDefault(); dispatch({ type: "delete_selection" }); } }
      else if (e.key === "Escape") { if (tool !== "select") setTool("select"); else dispatch({ type: "select", ids: [] }); }
      else if (e.key.startsWith("Arrow") && st.selection.length) {
        e.preventDefault();
        const k = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
        const dx = e.key === "ArrowLeft" ? -k : e.key === "ArrowRight" ? k : 0;
        const dy = e.key === "ArrowUp" ? -k : e.key === "ArrowDown" ? k : 0;
        dispatch({ type: "move_selection", dx, dy, commit: !e.repeat || heldArrow.current !== st.selection });
        heldArrow.current = st.selection;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [machine.job, stop, doImport, st.doc.shapes, st.selection, saveProject, openProject, newProject, tool, keys]);
  jobRef.current = !!machine.job;

  // posição da cabeça, das coordenadas da máquina para as do projeto
  const head = useMemo(() => {
    const p = machine.status?.mpos;
    // com o rotativo, o Y da máquina durante o trabalho não é mais o da arte aberta
    if (!p || !device || (device.rotary?.enabled && machine.job)) return null;
    const [mx, my] = p;
    switch (device.origin_corner) {
      case "front_left": return { x: mx, y: device.height_mm - my };
      case "front_right": return { x: device.width_mm - mx, y: device.height_mm - my };
      case "rear_left": return { x: mx, y: my };
      case "rear_right": return { x: device.width_mm - mx, y: my };
    }
  }, [machine.status, machine.job, device]);

  // Trabalho rodando: a cabeça de verdade, levada para cima da arte (ele pode rodar noutro canto da mesa)
  const following = machine.job && jobPlan?.id === machine.job.id ? jobPlan : null;
  const live: Live | null = useMemo(() => {
    if (!following || !machine.job || !device) return null;
    const p = machine.status?.mpos, off = placementOffset(following.plan.bounds, device, following.placement);
    const at = p && !device.rotary?.enabled && typeof off !== "string" ? toProject({ x: p[0] - off.x, y: p[1] - off.y }, device) : null;
    return { id: following.id, at, running: !machine.job.paused, part: machine.job.acked / Math.max(1, machine.job.total) };
  }, [following, machine.job, machine.status, device]);

  // Onde o trabalho vai cair de fato (Start From), e a origem do usuário, em coordenadas do projeto.
  const jobBox: Bounds | null = useMemo(() => {
    if (!device || !plan?.bounds || placement.start_from === "absolute") return null;
    const off = placementOffset(plan.bounds, device, placement);
    return typeof off === "string" ? null : placedBoundsInProject(plan.bounds, device, off);
  }, [device, plan, placement]);
  const originMark: Pt | null = device && userOrigin ? toProject({ x: userOrigin[0], y: userOrigin[1] }, device) : null;
  const canMove = machine.connected && machine.ready && !machine.settling && !machine.job && !machine.alarm && machine.status?.state !== "hold";
  const moveWhy = !machine.connected ? "Conecte a máquina para mover a cabeça." : !machine.ready ? "Esperando o controlador responder…" : machine.settling ? "Esperando a placa ficar estável. As setas liberam no fim da contagem." : machine.job ? "A cabeça não se move à mão durante um trabalho." : machine.alarm ? "Desbloqueie o alarme antes de mover." : "A máquina está em pausa: clique em Parar para soltar.";

  const sb = selectionBounds(st.doc, st.selection);
  const used = useMemo(() => new Set(st.doc.shapes.filter((s) => !s.measure).map((s) => s.layer)), [st.doc.shapes]);

  if (!bridge) return <div className="boot">Carregando…</div>;

  const panels: Record<PanelId, ReactNode> = {
    layers: <LayersPanel simple={simple} layers={st.doc.layers} active={st.activeLayer} device={device} bridge={bridge} dispatch={dispatch} />,
    job: device && (
      <JobPanel device={device} machine={machine} plan={plan} hasOutput={hasOutput} placement={placement}
        onPlacement={(p) => { setWhere({ start_from: p.start_from, anchor: p.anchor }); setFrozen(null); setStartAtState(0); }}
        onRotary={() => setRotaryDialog(true)}
          onSaveGcode={async () => {
            try {
              const n = await bridge.saveGcode(st.doc, device.id, placement, startAt);
              if (n !== null) mdispatch({ type: "notice", notice: { kind: "success", text: `GCode salvo (${n} linhas).`, at: Date.now() } });
            } catch (e) { fail(e); }
          }} />
    ),
    console: device && !simple && <ConsolePanel machine={machine} onSend={(l) => bridge.sendRaw(l).catch(fail)} onClear={() => mdispatch({ type: "clear_console" })} onBoard={() => setBoard(true)} />,
    macros: device && !simple && <MacrosPanel machine={machine} onCheck={(g) => bridge.checkMacro(g)} onRun={(g) => bridge.runMacro(g).catch(fail)} />,
    quick: device && (
      <section className="panel" aria-labelledby="quick-h">
        <h2 className="panel-h" id="quick-h"><Icon name="grid" />Atalhos</h2>
        <div className="panel-b quick">
          <button type="button" className="btn secondary" aria-pressed={showPreview} onClick={() => setShowPreview((v) => !v)}><Icon name="eye" />Ver preview</button>
          <button type="button" className="btn secondary" onClick={() => saveProject(false)}><Icon name="save" />Guardar</button>
          <button type="button" className="btn secondary" onClick={() => { setLibrary(true); setShowPreview(false); }}><Icon name="folder" />Meus desenhos</button>
          <button type="button" className="btn secondary" disabled={!!machine.job} onClick={() => setMaterialTest(true)}><Icon name="grid" />Testar material</button>
        </div>
      </section>
    ),
  };
  const hasLeft = layout.left.some((id) => !layout.hidden.includes(id) && panels[id]);
  const dock = dockSize(layout, vw, hasLeft);

  return (
    <div className="app">
      {machine.alarm && (
        <div className="alarm" role="alert">
          <Icon name="alert" size={20} />
          <div className="grow"><b>A máquina travou por segurança{machine.alarm.code ? ` (alarme ${machine.alarm.code})` : ""}.</b> {machine.alarm.message}</div>
          <button className="btn on-danger" onClick={async () => {
            const ok = await bridge.confirm("Desbloquear libera os motores sem fazer Home. A posição pode estar errada. Continue só se a cabeça estiver longe das bordas e do material.", "Desbloquear a máquina?");
            if (ok) { await bridge.sendRaw("$X").catch(fail); mdispatch({ type: "clear_alarm" }); }
          }}>Desbloquear…</button>
        </div>
      )}

      <header className="top">
      <h1 className="sr-only">Bucky Laser</h1>
      <div className="menubar" role="toolbar" aria-label="Menu">
        <button className="btn ghost" disabled={!device || !!machine.job} onClick={() => { dispatch({ type: "page_add", copy: false }); setShowPreview(false); }} title="Outro trabalho no mesmo projeto. Só a página aberta é gravada"><Icon name="file-plus" />Nova página</button>
        <button className="btn ghost" disabled={!device} onClick={() => { setLibrary(true); setShowPreview(false); }} title="Desenhos seus, guardados para usar em qualquer projeto"><Icon name="folder" />Biblioteca…</button>
        <button className="btn ghost" disabled={!device} onClick={() => { setExtras(true); setShowPreview(false); }} title="Caixa de encaixe, embutir, texturas, código QR, texto em curva, cópias num caminho, juntar peças e deformar"><Icon name="tools" />Mais ferramentas…</button>
        <button className="btn ghost" onClick={() => setOrganizing(true)} title="Organizar os quadros: mudar a ordem e escolher o que fica à vista"><Icon name="layout" />Organizar</button>
        <button className="btn ghost" onClick={() => setOptions(true)} title="Modo simples e atalhos de teclado"><Icon name="settings" />Opções…</button>
        <span className="grow" />
        <span className="doc-name" title={filePath ?? "Este projeto ainda não foi salvo"}>
          {fileName}{dirty && <span className="dirty" aria-hidden> •</span>}
          {dirty && <span className="sr-only"> (alterações não salvas)</span>}
        </span>
        {bridge.isMock && <span className="badge" title="A interface está rodando fora do app desktop, com dados de imitação.">Modo navegador (imitação)</span>}
      </div>

      <div className="topbar">
        <div className="tb" role="toolbar" aria-label="Arquivo e edição">
        <button className="tbb" onClick={newProject} aria-label={withKey("Novo projeto", "new")} title={withKey("Novo projeto", "new")}><Icon name="file" /></button>
        <button className="tbb" onClick={openProject} aria-label={withKey("Abrir projeto", "open")} title={withKey("Abrir projeto", "open")}><Icon name="folder" /></button>
        <button className="tbb" onClick={() => saveProject(false)} aria-label={withKey("Salvar projeto", "save")} title={`${withKey("Salvar projeto", "save")}. ${withKey("Salvar como", "save_as")}`}><Icon name="save" /></button>
        <button className="btn secondary" onClick={doImport} title={withKey("Importar SVG, PDF, AI ou imagem PNG, JPG, BMP", "import")}><Icon name="import" /><span className="wide-only">Importar</span></button>
        <span className="sep" />
        <button className="tbb" onClick={() => dispatch({ type: "undo" })} disabled={!st.past.length} aria-label={withKey("Desfazer", "undo")} title={withKey("Desfazer", "undo")}><Icon name="undo" /></button>
        <button className="tbb" onClick={() => dispatch({ type: "redo" })} disabled={!st.future.length} aria-label={withKey("Refazer", "redo")} title={withKey("Refazer", "redo")}><Icon name="redo" /></button>
        <button className="tbb" onClick={() => dispatch({ type: "delete_selection" })} disabled={!st.selection.length} aria-label="Apagar seleção (Delete)" title="Apagar seleção (Delete)"><Icon name="trash" /></button>
        <button className="tbb" onClick={() => dispatch({ type: "duplicate" })} disabled={!st.selection.length} aria-label={withKey("Duplicar", "duplicate")} title={`${withKey("Duplicar a seleção um pouco ao lado", "duplicate")}. ${withKey("Copiar", "copy")}, ${withKey("recortar", "cut")}, ${withKey("colar", "paste")}`}><Icon name="copy" /></button>
        <button className="tbb" onClick={() => setGridDialog("grid")} disabled={!device || !st.selection.length} aria-label="Cópias em grade ou círculo" title="Cópias: repete a seleção em linhas e colunas ou em volta de um centro"><Icon name="copies" /></button>
        <button className="tbb" onClick={() => dispatch({ type: "group" })} disabled={!canGroup} aria-label={withKey("Agrupar", "group")} title={withKey("Agrupar: as formas passam a se selecionar e mover juntas", "group")}><Icon name="group" /></button>
        <button className="tbb" onClick={() => dispatch({ type: "ungroup" })} disabled={!canUngroup} aria-label={withKey("Desagrupar", "ungroup")} title={withKey("Desagrupar", "ungroup")}><Icon name="ungroup" /></button>
        {!simple && <button className="tbb" onClick={() => setCombineDialog(true)} disabled={!st.selection.length} aria-label="Combinar formas" title="Combinar formas: unir, recortar ou fazer um contorno em volta"><Icon name="combine" /></button>}
        {!simple && <button className="tbb" onClick={() => setCleanupDialog(true)} disabled={!st.doc.shapes.length} aria-label="Limpar linhas" title="Limpar linhas: apaga as repetidas e fecha desenhos com pontas soltas"><Icon name="clean" /></button>}
        <span className="sep" />
        <button className="tbb" aria-pressed={showPreview} onClick={() => setShowPreview((v) => !v)} aria-label={withKey("Preview do trabalho", "preview")} title={withKey("Preview do trabalho", "preview")}><Icon name="eye" /></button>
        <button className="tbb" disabled={!device || !!machine.job} onClick={() => setMaterialTest(true)} aria-label="Teste de material" title="Teste de material: grade de quadrados com velocidades e potências diferentes"><Icon name="grid" /></button>
        <span className="sep" />
        <div className="tb-group" role="group" aria-label="Ferramentas de desenho">
          {TOOLS.map(({ tool: t, icon }) => (
            <button key={t} className="tbb" aria-pressed={tool === t} onClick={() => { setTool(t); setShowPreview(false); }}
              aria-label={withKey(TOOL_NAMES[t], t)} title={`${withKey(TOOL_NAMES[t], t)}: ${TOOL_HINTS[t]}`}><Icon name={icon} /></button>
          ))}
          {editableText && tool === "select" && (
            <button className="btn secondary" onClick={() => setTextDialog({ id: editableText.id })} title="Editar o texto selecionado (duplo clique também abre)">Editar texto</button>
          )}
          {hasText && device && tool === "select" && (
            <button className="btn secondary" onClick={() => setBatchDialog(true)} title="Uma peça para cada nome de uma lista ou para cada número">Nomes e números</button>
          )}
          {(canEditNodes || tool === "nodes") && (
            <button className="tbb" aria-pressed={tool === "nodes"} onClick={() => { setTool(tool === "nodes" ? "select" : "nodes"); setShowPreview(false); }}
              aria-label={withKey(TOOL_NAMES.nodes, "nodes")} title={`${withKey(TOOL_NAMES.nodes, "nodes")}: ${TOOL_HINTS.nodes}`}><Icon name="nodes" /></button>
          )}
          {editableImage && tool === "select" && (
            <button className="btn secondary" onClick={() => setImageDialog(editableImage.id)} title="Brilho, contraste, gama e negativo da imagem selecionada (duplo clique também abre)">Ajustar imagem</button>
          )}
          {editableImage && tool === "select" && (
            <button className="btn secondary" onClick={() => setTraceDialog(true)} title="Transforma um logo ou desenho em linhas de corte">Traçar imagem</button>
          )}
        </div>
        </div>
      </div>
      </header>

      {device && <NumericBar doc={st.doc} selection={st.selection} device={device} dispatch={dispatch} />}

      {device && <PagesBar doc={st.doc} busy={!!machine.job} dispatch={dispatch} />}

      <main className={`main${hasLeft ? "" : " one-col"}`} style={{ "--col-l": `${dock.left}px`, "--col-r": `${dock.right}px` } as CSSProperties}>
        {device ? (
          <Workspace doc={st.doc} selection={st.selection} device={device} preview={following?.plan ?? plan} showPreview={showPreview && (hasOutput || !!following)} head={head}
            sim={{ live, finished: ended?.how === "done" ? ended.id : null, busy: !!machine.job, startBar: startBar || startAt > 0, onStartBar: () => { if (startBar || startAt > 0) setStartAt(0); setStartBar(!(startBar || startAt > 0)); } }} jobBox={jobBox} origin={originMark} tool={tool} sides={sides} onDrawn={() => setTool("select")} onNodesDone={() => setTool("select")} onNodesOpen={() => setTool("nodes")}
            onTextAt={(p) => setTextDialog({ at: p })} onEdit={(id) => (st.doc.shapes.find((s) => s.id === id)?.image ? setImageDialog(id) : setTextDialog({ id }))} dispatch={dispatch} onCursor={setCursor} />
        ) : <div className="workspace" />}
        {device && tool === "polygon" && <PolygonBar sides={sides} onChange={setSides} />}
        {importMsg.length > 0 && (
          <div className="import-msg" role="status">
            <ul>{importMsg.map((w) => <li key={w}>{w}</li>)}</ul>
            <button type="button" className="btn ghost sm" onClick={() => setImportMsg([])}>Entendi</button>
          </div>
        )}
        {device && showPreview && plan && hasOutput && !machine.job && (startBar || startAt > 0) && <StartAtBar value={startAt} seconds={plan.est_seconds} onChange={setStartAt} />}
        <Dock layout={layout} onChange={changeLayout} panels={panels} vw={vw} laser={device &&
            <LaserPanel
              device={device}
              machine={machine}
              plan={plan}
              hasOutput={hasOutput}
              listPorts={() => bridge.listPorts()}
              onConnect={async (port) => { try { await bridge.connect(device.id, port); setStartedAt(null); mdispatch({ type: "connected", port }); } catch (e) { fail(e); } }}
              onDisconnect={async () => { await bridge.disconnect(); mdispatch({ type: "disconnected" }); }}
              onStart={start}
              onPause={() => bridge.pause().catch(fail)}
              onUnpause={() => bridge.resume().catch(fail)}
              onStop={stop}
              onSettled={(skipped) => mdispatch({ type: "settled", skipped })}
              onChangeDevice={async () => { setDevices(await bridge.listDevices()); setDeviceDialog("change"); }}
              placement={placement}
              warnHere={layout.hidden.includes("job")}
              startAt={startAt}
              onStartAt={setStartAt}
              resumeAt={resume?.at ?? null}
              onResume={() => { if (resume) { setFrozen(resume.placement); setStartAtState(resume.at); setShowPreview(true); } }}
              frameHull={frameHull}
              onFrameHull={setFrameHull}
              frameLit={frameLit}
              onFrameLit={setFrameLit}
              onFrame={frame}
              frameSpeed={frameSpeed}
              onFrameSpeed={setFrameSpeed}
              home={canMove ? userOrigin ?? startedAt : null}
              homeMarked={!!userOrigin}
              onReturn={([x, y]) => bridge.jogTo(x, y, frameSpeed * 60).catch(fail)}
              move={{
                device: device,
                canMove: canMove,
                why: moveWhy,
                mpos: headRef,
                userOrigin: userOrigin,
                onJog: (dx, dy, f) => bridge.jog(dx, dy, f).catch(fail),
                onJogTo: (x, y, f) => bridge.jogTo(x, y, f).catch(fail),
                onJogCancel: () => bridge.jogCancel().catch(fail),
                onHome: () => bridge.home(device.id).catch(fail),
                onZero: async (f) => {
                  const target = device.has_homing ? "X 0 Y 0" : "onde ela estava quando a máquina foi ligada";
                  if (!(await bridge.confirm(`A cabeça vai direto para ${target}, com o laser apagado. Deixe o caminho livre. Se ela foi empurrada com a mão, o zero mudou de lugar e ela pode bater.`, "Ir para o zero?"))) return;
                  bridge.jogTo(0, 0, f).catch(fail);
                },
                onMarkOrigin: () => {
                  if (!headRef) return;
                  saveOrigin([headRef[0], headRef[1]]);
                  setWhere({ ...where, start_from: "user_origin" });
                  mdispatch({ type: "notice", notice: { kind: "success", text: `Origem marcada em X ${headRef[0].toFixed(2)} Y ${headRef[1].toFixed(2)}.`, at: Date.now() } });
                },
                onClearOrigin: () => saveOrigin(null),
                onSetOrigin: saveOrigin,
                jobRunning: !!machine.job,
                autoReturn: autoReturn,
                onAutoReturn: setAutoReturn,
                layers: st.doc.layers,
                sections: layout.laser.filter((x) => !layout.hidden.includes(x)),
                onPower: (index, v) => dispatch({ type: "update_layer", index, patch: {}, cut: { power_max: v } }),
              }}
            />} />
      </main>

      <Palette active={st.activeLayer} used={used} dispatch={dispatch} hasSelection={st.selection.length > 0} />

      <footer className="statusbar">
        <span className="mono">{cursor ? `X ${cursor.x.toFixed(1)}  Y ${cursor.y.toFixed(1)} mm` : "—"}</span>
        <span>{sb ? `${st.selection.length} selecionado(s): ${(sb.maxX - sb.minX).toFixed(1)} × ${(sb.maxY - sb.minY).toFixed(1)} mm` : `${st.doc.shapes.length} objeto(s)`}</span>
        <span className="grow" />
        {machine.notice && <span className={`notice ${machine.notice.kind}`} role="status">{machine.notice.text}</span>}
      </footer>

      {textDialog && (
        <TextDialog
          bridge={bridge}
          initial={"id" in textDialog ? st.doc.shapes.find((s) => s.id === textDialog.id)?.text ?? null : null}
          lastFamily={lastFamily}
          onCancel={() => { setTextDialog(null); setTool("select"); }}
          onDone={(spec: TextSpec, out: TextOutline) => {
            if ("id" in textDialog) dispatch({ type: "update_text", id: textDialog.id, polylines: out.polylines, text: spec });
            else dispatch({ type: "add_shape", polylines: out.polylines, x: textDialog.at.x, y: textDialog.at.y, text: spec });
            setLastFamily(spec.family);
            setTextDialog(null);
            setTool("select");
          }}
        />
      )}

      {organizing && <OrganizeDialog layout={layout} onChange={changeLayout} onClose={() => setOrganizing(false)} />}

      {options && <OptionsDialog onClose={() => setOptions(false)} />}

      {combineDialog && st.selection.length > 0 && (
        <CombineDialog bridge={bridge} doc={st.doc} selection={st.selection} onCancel={() => setCombineDialog(false)}
          onDone={(r) => { dispatch({ type: "combine", ...r }); setCombineDialog(false); }} />
      )}

      {cleanupDialog && (
        <CleanupDialog doc={st.doc} selection={st.selection} onCancel={() => setCleanupDialog(false)}
          onDone={(shapes) => { dispatch({ type: "cleanup", shapes }); setCleanupDialog(false); }} />
      )}

      {traceDialog && editableImage && (
        <TraceDialog bridge={bridge} doc={st.doc} shape={editableImage} onCancel={() => setTraceDialog(false)}
          onDone={(r) => { dispatch({ type: "combine", ...r }); setTraceDialog(false); }} />
      )}

      {batchDialog && device && hasText && (
        <BatchDialog bridge={bridge} doc={st.doc} selection={st.selection} device={device} onCancel={() => setBatchDialog(false)}
          onDone={(r) => { dispatch({ type: "batch", ...r }); setBatchDialog(false); }} />
      )}

      {gridDialog === "grid" && device && st.selection.length > 0 && (
        <GridDialog doc={st.doc} selection={st.selection} device={device} onKind={setGridDialog} onCancel={() => setGridDialog(null)}
          onDone={(g) => { dispatch({ type: "grid", ...g }); setGridDialog(null); }} />
      )}
      {gridDialog === "circle" && device && st.selection.length > 0 && (
        <CircleDialog doc={st.doc} selection={st.selection} device={device} onKind={setGridDialog} onCancel={() => setGridDialog(null)}
          onDone={(c) => { dispatch({ type: "circle", ...c }); setGridDialog(null); }} />
      )}

      {adjusting && device && (
        <ImageDialog bridge={bridge} device={device} shape={adjusting} layer={st.doc.layers.find((l) => l.index === adjusting.layer)!} onCancel={() => setImageDialog(null)}
          onDone={(adjust) => { dispatch({ type: "adjust_image", id: adjusting.id, adjust }); setImageDialog(null); }} />
      )}

      {library && device && (
        <LibraryDialog bridge={bridge} doc={st.doc} selection={st.selection} onClose={() => setLibrary(false)}
          onInsert={(art) => { dispatch({ type: "insert_art", art, cx: device.width_mm / 2, cy: device.height_mm / 2 }); setLibrary(false); }} />
      )}
      {board && <BoardDialog machine={machine} onSend={(l) => bridge.sendRaw(l).catch(fail)} onClose={() => setBoard(false)} />}
      {extras && device && <ExtrasDialog bridge={bridge} doc={st.doc} selection={st.selection} device={device} dispatch={dispatch} onClose={() => setExtras(false)} />}

      {rotaryDialog && device && (
        <RotaryDialog device={device} canMove={canMove} why={moveWhy} onCancel={() => setRotaryDialog(false)}
          onTurn={(mm) => { bridge.jog(0, mm, 600).catch(fail); }}
          onDone={async (rotary) => {
            setDevice(await bridge.saveDevice({ ...device, rotary }));
            if (rotary.enabled && where.start_from === "absolute") setWhere({ ...where, start_from: "current_position" });
            setRotaryDialog(false);
          }} />
      )}

      {materialTest && device && (
        <MaterialTestDialog bridge={bridge} device={device} hasArt={st.doc.shapes.length > 0} onCancel={() => setMaterialTest(false)}
          onDone={(doc) => {
            dispatch({ type: "replace", doc });
            setFilePath(null); // Salvar não pode gravar a grade por cima do projeto que estava aberto
            setImportMsg([]);
            setTool("select");
            setMaterialTest(false);
          }} />
      )}

      {deviceDialog && (
        <DeviceDialog
          bridge={bridge}
          first={deviceDialog === "first"}
          devices={devices}
          activeId={device?.id ?? null}
          onDone={(d) => { setDevice(d); setDeviceDialog(null); }}
          onCancel={deviceDialog === "change" ? () => setDeviceDialog(null) : undefined}
        />
      )}
    </div>
  );
}

const TOOL_HINTS: Record<Tool, string> = {
  select: "mover, redimensionar e girar. Arraste no vazio para pegar várias. Esc também volta para cá",
  rect: "arraste de um canto ao outro. Shift = quadrado, Ctrl = a partir do centro",
  ellipse: "arraste de um canto ao outro. Shift = círculo, Ctrl = a partir do centro",
  polygon: "arraste do centro para fora; o ponteiro marca um vértice. Shift = ângulo em passos de 15°",
  nodes: "pegue um pedaço da linha ou um nó para arrastar, apagar ou separar. Duplo clique numa linha também abre",
  trim: "clique num pedaço de linha para tirar ele até onde cruza com outra. As pontas que se encontram viram uma peça só",
  corner: "clique num canto vivo para arredondar, cortar reto ou cavar para dentro, com o tamanho que você escolher",
  join: "ligue duas pontas soltas com reta ou curva, ou estique uma ponta até a linha da frente",
  bridge: "clique na linha de corte onde a peça deve ficar presa na chapa",
  measure: "clique em dois pontos para ver a distância e o ângulo",
  line: "arraste do começo ao fim. Shift = ângulo em passos de 15°",
  text: "clique onde o texto começa. Duplo clique num texto edita",
};
