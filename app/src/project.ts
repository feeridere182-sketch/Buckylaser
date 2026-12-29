// Estado do projeto com desfazer/refazer. Cada ação gera um novo documento;
// o histórico guarda os documentos anteriores (projetos da fatia são pequenos).

import type { CutSetting, ImageAdjust, ImportResult, Layer, Page, Polyline, ProjectSnapshot, Pt, Shape, TextSpec } from "./types";
import { LAYER_COUNT } from "./types";
import { isNeutral } from "./image";
import { t } from "./i18n";

/** A página aberta fica em `layers` e `shapes`; em `pages` o lugar dela (`page`) guarda só o nome. Sem `pages`: uma página só. */
export type Doc = ProjectSnapshot & { pages?: Page[]; page?: number };
export const MAX_PAGES = 50;
export const pagesOf = (d: Doc) => ({ list: d.pages ?? [{ name: "Página 1", layers: [], shapes: [] }], at: d.page ?? 0 });
/** Todas as páginas com o conteúdo no lugar, inclusive a aberta. */
export function allPages(d: Doc): Page[] {
  const { list, at } = pagesOf(d);
  return list.map((p, i) => (i === at ? { name: p.name, layers: d.layers, shapes: d.shapes } : p));
}
/** O documento com a página `at` aberta. Uma página só volta a ser um projeto comum. */
export function openPage(all: Page[], at: number): Doc {
  const { layers, shapes } = all[at];
  return all.length < 2 ? { layers, shapes } : { layers, shapes, page: at, pages: all.map((p, i) => (i === at ? { name: p.name, layers: [], shapes: [] } : p)) };
}
/** `saved` é o documento como está no arquivo; diferente de `doc` = há alterações não salvas. */
/** `clipboard`: formas copiadas (só dentro do app); `pastes`: quantas vezes já foram coladas (cada cópia desce um pouco). */
export type ProjectState = { doc: Doc; past: Doc[]; future: Doc[]; selection: string[]; activeLayer: number; saved: Doc; clipboard: Shape[]; pastes: number };

export const emptyDoc: Doc = { layers: [], shapes: [] };
export const initialState: ProjectState = { doc: emptyDoc, past: [], future: [], selection: [], activeLayer: 0, saved: emptyDoc, clipboard: [], pastes: 0 };
/** Quanto cada colagem ou duplicação desloca, em mm (para a cópia não cair exatamente em cima). */
export const PASTE_STEP_MM = 5;
export const isDirty = (st: ProjectState) => st.doc !== st.saved;

export const defaultCut = (): CutSetting => ({
  speed_mm_s: 10, power_max: 20, power_min: 0, passes: 1, power_mode: "m4", air: false, interval_mm: 0.1, scan_angle_deg: 0, bidirectional: true, dither: "jarvis", overscan_mm: 0, kerf_mm: 0,
  fill_contours: false, fill_together: true, perf_on_mm: 0, perf_off_mm: 0, tab_count: 0, tab_mm: 1,
});
/** Camada nova para uma imagem: modo Imagem, mais rápida que um corte (foto em diodo costuma ir de 3000 a 6000 mm/min). */
export const MAX_EXTRA_OPS = 4;
/** Os modos de todas as operações da camada, a principal primeiro. */
export const layerModes = (l: Layer) => [l.mode, ...(l.extra ?? []).map((o) => o.mode)];
/** A camada grava alguma coisa desta forma? (imagem só no modo Imagem; vetor nos outros) */
export const engraves = (l: Layer, s: Shape) => layerModes(l).some((m) => (m === "image") === !!s.image);
export const newImageLayer = (index: number): Layer => ({ ...newLayer(index), mode: "image", cut: { ...defaultCut(), speed_mm_s: 50 } });
export const newLayer = (index: number): Layer => ({
  index, name: `C${String(index).padStart(2, "0")}`, mode: "line", output: true, show: true, cut: defaultCut(),
});

/** `from`: de que camada copiar velocidade e potência ("active" = a ativa); sem ela, ou se não for de Linha, valem as de fábrica. */
export type Part = { name: string; from: number | "active" | null; kerf_mm: number; pieces: Polyline[][] };
export type AlignHow = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom" | "center";
export type Action =
  | { type: "import"; result: ImportResult; offset: { x: number; y: number } }
  | { type: "select"; ids: string[] }
  /** Forma desenhada no canvas: polilinhas com o canto em (0, 0), colocadas em (x, y), na camada ativa. */
  | { type: "add_shape"; polylines: Polyline[]; x: number; y: number; text?: TextSpec }
  /** Texto editado: novos contornos, mesma posição, tamanho e giro. */
  | { type: "update_text"; id: string; polylines: Polyline[]; text: TextSpec }
  /** Pontos de uma forma mudados à mão. Um texto editado assim vira desenho. */
  | { type: "set_points"; id: string; polylines: Polyline[]; commit: boolean }
  | { type: "adjust_image"; id: string; adjust: ImageAdjust }
  | { type: "move_selection"; dx: number; dy: number; commit: boolean }
  /** Escala a seleção por (sx, sy) em torno do ponto (px, py), em mm do projeto. */
  | { type: "scale_selection"; sx: number; sy: number; px: number; py: number; commit: boolean }
  /** Gira a seleção `deg` graus no sentido anti-horário (como se vê na tela) em torno de (cx, cy). */
  | { type: "rotate_selection"; deg: number; cx: number; cy: number; commit: boolean }
  /** Inverte a seleção em torno do centro dela: "x" troca esquerda e direita, "y" troca cima e baixo. */
  | { type: "mirror"; axis: "x" | "y" }
  /** Tira um pedaço das linhas de uma forma: fica só `rest` nela, e `piece` vira outra forma, na mesma camada. */
  | { type: "split_shape"; id: string; rest: Polyline[]; piece: Polyline[] }
  | { type: "delete_selection" }
  | { type: "copy" }
  | { type: "cut" }
  | { type: "paste" }
  /** Copia e cola a seleção de uma vez, sem mexer na área de transferência. */
  | { type: "duplicate" }
  /** Repete a seleção em grade; `dx` e `dy` são a distância entre uma peça e a seguinte, em mm. */
  | { type: "grid"; cols: number; rows: number; dx: number; dy: number }
  /** Repete a seleção em volta de (cx, cy): `step` graus entre uma e outra, no sentido do relógio; `turn` gira cada cópia. */
  | { type: "circle"; count: number; step: number; cx: number; cy: number; turn: boolean }
  /** Forma nova feita da seleção (contornos em mm do projeto); `keep` mantém as originais. */
  | { type: "combine"; polylines: Polyline[]; layer: number; keep: boolean }
  /** Todas as formas do documento depois de limpar as linhas. */
  | { type: "cleanup"; shapes: Shape[] }
  /** O documento com as formas mudadas por uma ferramenta; `added` são peças novas (cada lista é uma), que ficam selecionadas. */
  | { type: "set_shapes"; shapes: Shape[]; added?: Shape[][] }
  /** Medida deixada no desenho, entre dois pontos do projeto. */
  | { type: "add_measure"; a: Pt; b: Pt }
  /** Peças novas, cada parte numa camada livre só dela, de Linha; `drop` sai do projeto. */
  | { type: "add_parts"; drop: string[]; parts: Part[] }
  /** Desenho da biblioteca, com as camadas dele, centralizado em (cx, cy). */
  | { type: "insert_art"; art: Doc; cx: number; cy: number }
  /** Desenho para preencher: entra numa camada de Preenchimento própria. */
  | { type: "add_filled"; polylines: Polyline[]; x: number; y: number; name: string }
  /** Troca a seleção por peças prontas (nomes e números), em grade. */
  | { type: "batch"; pieces: Shape[][]; cols: number; dx: number; dy: number }
  | { type: "group" }
  /** Alinha as peças (cada grupo conta como uma) pela caixa da seleção, ou pela área da máquina (`area` = largura × altura). */
  | { type: "align"; how: AlignHow; area?: { w: number; h: number } }
  /** Espaços iguais entre as peças, na horizontal ou na vertical (precisa de 3 ou mais). */
  | { type: "distribute"; axis: "x" | "y" }
  | { type: "ungroup" }
  | { type: "assign_layer"; layer: number }
  | { type: "set_active_layer"; layer: number }
  | { type: "update_layer"; index: number; patch: Partial<Omit<Layer, "cut">>; cut?: Partial<CutSetting> }
  /** Muda uma operação extra da camada (`op` começa em 0). */
  | { type: "update_op"; index: number; op: number; mode?: Layer["mode"]; cut?: Partial<CutSetting> }
  | { type: "add_op"; index: number }
  | { type: "remove_op"; index: number; op: number }
  | { type: "move_layer"; index: number; dir: -1 | 1 }
  | { type: "page_go"; index: number }
  /** Página nova depois da aberta, vazia ou igual a ela. */
  | { type: "page_add"; copy: boolean }
  | { type: "page_rename"; name: string }
  | { type: "page_delete" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "begin_drag" }
  /** Troca o projeto inteiro (Abrir, Novo): zera o histórico e marca como salvo. */
  | { type: "load"; doc: Doc }
  /** Troca o desenho por outro gerado no app; dá para desfazer. */
  | { type: "replace"; doc: Doc }
  /** `doc` foi gravado no arquivo. */
  | { type: "mark_saved"; doc: Doc };

let seq = 0;
const nextId = () => `s${Date.now().toString(36)}${(seq++).toString(36)}`;
const nextGroupId = () => `g${Date.now().toString(36)}${(seq++).toString(36)}`;

function selected(st: ProjectState) {
  const sel = new Set(st.selection);
  return st.doc.shapes.filter((s) => sel.has(s.id));
}
function withoutGroup(s: Shape): Shape {
  const { group: _, ...rest } = s;
  return rest;
}
/** Cópias com ids novos, deslocadas `dx` mm para a direita e `dy` mm para baixo; grupos copiados viram grupos novos. */
function cloneShapes(shapes: Shape[], dx: number, dy = dx): Shape[] {
  const groups = new Map<string, string>();
  return shapes.map((s) => {
    const t = s.transform;
    const c: Shape = { ...s, id: nextId(), transform: [t[0], t[1], t[2], t[3], t[4] + dx, t[5] + dy] };
    if (s.group) {
      if (!groups.has(s.group)) groups.set(s.group, nextGroupId());
      c.group = groups.get(s.group);
    }
    return c;
  });
}
type Unit = { ids: string[]; b: { minX: number; minY: number; maxX: number; maxY: number } };
/** As peças da seleção: cada grupo é uma, cada forma solta é outra. */
export function units(doc: Doc, selection: string[]): Unit[] {
  const sel = new Set(selection);
  const by = new Map<string, string[]>();
  for (const s of doc.shapes) {
    if (!sel.has(s.id)) continue;
    const k = s.group ? `g:${s.group}` : `s:${s.id}`;
    by.set(k, [...(by.get(k) ?? []), s.id]);
  }
  return [...by.values()].map((ids) => ({ ids, b: selectionBounds(doc, ids)! }));
}
function moveUnits(st: ProjectState, moves: { ids: string[]; dx: number; dy: number }[]): ProjectState {
  const by = new Map<string, { dx: number; dy: number }>();
  for (const m of moves) if (Math.abs(m.dx) > 1e-9 || Math.abs(m.dy) > 1e-9) for (const id of m.ids) by.set(id, m);
  if (!by.size) return st;
  const shapes = st.doc.shapes.map((s) => {
    const m = by.get(s.id);
    if (!m) return s;
    const t = s.transform;
    return { ...s, transform: [t[0], t[1], t[2], t[3], t[4] + m.dx, t[5] + m.dy] as Shape["transform"] };
  });
  return commit(st, { ...st.doc, shapes });
}

/** Os ids pedidos mais todas as formas dos grupos deles, na ordem do projeto. */
export function withGroups(doc: Doc, ids: string[]) {
  const want = new Set(ids);
  const groups = new Set(doc.shapes.filter((s) => want.has(s.id) && s.group).map((s) => s.group));
  if (!groups.size) return ids;
  return doc.shapes.filter((s) => want.has(s.id) || (s.group && groups.has(s.group))).map((s) => s.id);
}

/** Garante que toda camada usada por alguma forma exista na lista, e remove as vazias. */
function syncLayers(shapes: Shape[], layers: Layer[]): Layer[] {
  const used = new Set(shapes.filter((s) => !s.measure).map((s) => s.layer));
  const kept = layers.filter((l) => used.has(l.index));
  for (const i of used) if (!kept.some((l) => l.index === i)) kept.push(newLayer(i));
  return kept;
}

function commit(st: ProjectState, doc: Doc, extra: Partial<ProjectState> = {}): ProjectState {
  // as outras páginas continuam como estão, mesmo quando a ação só traz o conteúdo da aberta
  const pages = st.doc.pages ? { pages: st.doc.pages, page: st.doc.page } : {};
  return { ...st, ...extra, doc: { ...pages, ...doc, layers: syncLayers(doc.shapes, doc.layers) }, past: [...st.past.slice(-99), st.doc], future: [] };
}

/** Muda as páginas do projeto; dá para desfazer. */
function commitPages(st: ProjectState, doc: Doc): ProjectState {
  return { ...st, doc, past: [...st.past.slice(-99), st.doc], future: [], selection: [], activeLayer: doc.layers[0]?.index ?? 0 };
}

export function reducer(st: ProjectState, a: Action): ProjectState {
  switch (a.type) {
    case "import": {
      // Cada cor diferente do arquivo vai para uma camada livre, na ordem de aparição.
      const colorToLayer = new Map<string, number>();
      const usedLayers = new Set(st.doc.shapes.map((s) => s.layer));
      const free = () => {
        for (let i = 0; i < LAYER_COUNT; i++) if (!usedLayers.has(i)) { usedLayers.add(i); return i; }
        return LAYER_COUNT - 1;
      };
      // Cada imagem vai para uma camada livre só dela, já no modo Imagem.
      const imageLayers: Layer[] = [];
      const added: Shape[] = a.result.shapes.map((s) => {
        let layer: number;
        if (s.image) {
          layer = free();
          imageLayers.push(newImageLayer(layer));
        } else {
          const key = s.color.join(",");
          if (!colorToLayer.has(key)) colorToLayer.set(key, free());
          layer = colorToLayer.get(key)!;
        }
        const shape: Shape = { id: nextId(), layer, transform: [1, 0, 0, 1, a.offset.x, a.offset.y], polylines: s.polylines, hidden: false };
        if (s.image) shape.image = s.image;
        return shape;
      });
      const layers = [...st.doc.layers.filter((l) => !imageLayers.some((n) => n.index === l.index)), ...imageLayers];
      return commit(st, { ...st.doc, layers, shapes: [...st.doc.shapes, ...added] }, { selection: added.map((s) => s.id) });
    }
    case "add_shape": {
      // Vetor numa camada de Imagem não seria gravado: vai para a primeira camada livre.
      let layer = st.activeLayer;
      const own = st.doc.layers.find((l) => l.index === layer);
      if (own && layerModes(own).every((m) => m === "image")) {
        const used = new Set(st.doc.shapes.map((s) => s.layer));
        layer = Array.from({ length: LAYER_COUNT }, (_, i) => i).find((i) => !used.has(i)) ?? layer;
      }
      const shape: Shape = { id: nextId(), layer, transform: [1, 0, 0, 1, a.x, a.y], polylines: a.polylines, hidden: false };
      if (a.text) shape.text = a.text;
      return commit(st, { ...st.doc, shapes: [...st.doc.shapes, shape] }, { selection: [shape.id], activeLayer: layer });
    }
    case "update_text": {
      if (!st.doc.shapes.some((s) => s.id === a.id)) return st;
      const shapes = st.doc.shapes.map((s) => (s.id === a.id ? { ...s, polylines: a.polylines, text: a.text } : s));
      return commit(st, { ...st.doc, shapes }, { selection: withGroups(st.doc, [a.id]) });
    }
    case "set_points": {
      const shapes = st.doc.shapes.map((s) => {
        if (s.id !== a.id || s.image) return s;
        const { text: _, ...rest } = s;
        return { ...rest, polylines: a.polylines };
      });
      return a.commit ? commit(st, { ...st.doc, shapes }) : { ...st, doc: { ...st.doc, shapes } };
    }
    case "split_shape": {
      const made: string[] = [];
      const shapes = st.doc.shapes.flatMap((s) => {
        if (s.id !== a.id || s.image) return [s];
        const { text: _, ...rest } = s, out: Shape[] = a.rest.length ? [{ ...rest, polylines: a.rest }] : [];
        if (a.piece.length) { const id = nextId(); made.push(id); out.push({ ...withoutGroup(rest), id, polylines: a.piece }); }
        return out;
      });
      return commit(st, { ...st.doc, shapes }, { selection: made.length ? made : withGroups({ ...st.doc, shapes }, a.rest.length ? [a.id] : []) });
    }
    case "adjust_image": {
      const shapes = st.doc.shapes.map((s) => {
        if (s.id !== a.id || !s.image) return s;
        const { adjust: _, ...image } = s.image;
        return { ...s, image: isNeutral(a.adjust) ? image : { ...image, adjust: a.adjust } };
      });
      return commit(st, { ...st.doc, shapes });
    }
    case "copy":
      return st.selection.length ? { ...st, clipboard: selected(st), pastes: 0 } : st;
    case "cut": {
      if (!st.selection.length) return st;
      const sel = new Set(st.selection);
      return commit(st, { ...st.doc, shapes: st.doc.shapes.filter((s) => !sel.has(s.id)) }, { selection: [], clipboard: selected(st), pastes: 0 });
    }
    case "paste": {
      if (!st.clipboard.length) return st;
      const n = st.pastes + 1;
      const copies = cloneShapes(st.clipboard, n * PASTE_STEP_MM);
      return commit(st, { ...st.doc, shapes: [...st.doc.shapes, ...copies] }, { selection: copies.map((s) => s.id), pastes: n });
    }
    case "duplicate": {
      if (!st.selection.length) return st;
      const copies = cloneShapes(selected(st), PASTE_STEP_MM);
      return commit(st, { ...st.doc, shapes: [...st.doc.shapes, ...copies] }, { selection: copies.map((s) => s.id) });
    }
    case "grid": {
      const base = selected(st);
      const copies: Shape[] = [];
      for (let i = 1; i < a.cols * a.rows; i++) copies.push(...cloneShapes(base, (i % a.cols) * a.dx, Math.floor(i / a.cols) * a.dy));
      if (!copies.length) return st;
      return commit(st, { ...st.doc, shapes: [...st.doc.shapes, ...copies] }, { selection: [...st.selection, ...copies.map((s) => s.id)] });
    }
    case "circle": {
      const base = selected(st);
      const b = selectionBounds(st.doc, st.selection);
      if (!b || a.count < 2) return st;
      const mx = (b.minX + b.maxX) / 2, my = (b.minY + b.maxY) / 2;
      const copies: Shape[] = [];
      for (let i = 1; i < a.count; i++) {
        // sem girar, só o meio da seleção anda pelo círculo
        const m = rotateAbout([1, 0, 0, 1, mx, my], -a.step * i, a.cx, a.cy);
        if (!a.turn) { copies.push(...cloneShapes(base, m[4] - mx, m[5] - my)); continue; }
        copies.push(...cloneShapes(base, 0).map((s) => ({ ...s, transform: rotateAbout(s.transform, -a.step * i, a.cx, a.cy) })));
      }
      return commit(st, { ...st.doc, shapes: [...st.doc.shapes, ...copies] }, { selection: [...st.selection, ...copies.map((s) => s.id)] });
    }
    case "combine": {
      const sel = new Set(st.selection);
      const at = shapeBounds({ id: "", layer: 0, transform: [1, 0, 0, 1, 0, 0], polylines: a.polylines, hidden: false });
      const polylines = a.polylines.map((p) => ({ ...p, points: p.points.map((q) => ({ x: q.x - at.minX, y: q.y - at.minY })) }));
      const shape: Shape = { id: nextId(), layer: a.layer, transform: [1, 0, 0, 1, at.minX, at.minY], polylines, hidden: false };
      return commit(st, { ...st.doc, shapes: [...(a.keep ? st.doc.shapes : st.doc.shapes.filter((s) => !sel.has(s.id))), shape] }, { selection: [shape.id], activeLayer: a.layer });
    }
    case "cleanup": {
      const left = new Set(a.shapes.map((s) => s.id));
      return commit(st, { ...st.doc, shapes: a.shapes }, { selection: st.selection.filter((id) => left.has(id)) });
    }
    case "set_shapes": {
      const added = (a.added ?? []).flatMap((p) => cloneShapes(p, 0));
      const shapes = [...a.shapes, ...added], left = new Set(shapes.map((s) => s.id));
      return commit(st, { ...st.doc, shapes }, { selection: added.length ? added.map((s) => s.id) : st.selection.filter((id) => left.has(id)) });
    }
    case "add_measure": {
      const shape: Shape = { id: nextId(), layer: st.activeLayer, transform: [1, 0, 0, 1, a.a.x, a.a.y], polylines: [{ closed: false, points: [{ x: 0, y: 0 }, { x: a.b.x - a.a.x, y: a.b.y - a.a.y }] }], hidden: true, measure: true };
      return commit(st, { ...st.doc, shapes: [...st.doc.shapes, shape] }, { selection: [shape.id] });
    }
    case "add_parts": {
      const drop = new Set(a.drop), kept = st.doc.shapes.filter((s) => !drop.has(s.id));
      const used = new Set(kept.filter((s) => !s.measure).map((s) => s.layer)), layers = [...st.doc.layers], added: Shape[] = [];
      for (const part of a.parts) {
        const index = Array.from({ length: LAYER_COUNT }, (_, i) => i).find((i) => !used.has(i)) ?? LAYER_COUNT - 1;
        const from = st.doc.layers.find((l) => l.index === (part.from === "active" ? st.activeLayer : part.from));
        if (!used.has(index)) {
          const at = layers.findIndex((l) => l.index === index);
          if (at >= 0) layers.splice(at, 1);
          layers.push({ ...newLayer(index), name: part.name, cut: { ...(from?.mode === "line" ? from.cut : defaultCut()), kerf_mm: part.kerf_mm } });
          used.add(index);
        }
        for (const polylines of part.pieces) {
          const b = shapeBounds({ id: "", layer: 0, transform: [1, 0, 0, 1, 0, 0], polylines, hidden: false });
          added.push({ id: nextId(), layer: index, transform: [1, 0, 0, 1, b.minX, b.minY], hidden: false, polylines: polylines.map((p) => ({ ...p, points: p.points.map((q) => ({ x: q.x - b.minX, y: q.y - b.minY })) })) });
        }
      }
      return commit(st, { ...st.doc, layers, shapes: [...kept, ...added] }, { selection: added.map((s) => s.id), activeLayer: added[0]?.layer ?? st.activeLayer });
    }
    case "insert_art": {
      const b = selectionBounds(a.art, a.art.shapes.map((s) => s.id));
      if (!b) return st;
      const layers = [...st.doc.layers], used = new Set(st.doc.shapes.map((s) => s.layer)), to = new Map<number, number>();
      for (const l of a.art.layers) {
        // a mesma camada, se os ajustes dela forem iguais; senão, uma livre (duas camadas do desenho nunca viram uma). Sem livre, a última, com os ajustes que já tem
        const same = layers.find((x) => x.index === l.index && used.has(x.index) && ![...to.values()].includes(x.index) && x.mode === l.mode && JSON.stringify([x.cut, x.extra ?? []]) === JSON.stringify([l.cut, l.extra ?? []]));
        const free = same?.index ?? [l.index, ...Array.from({ length: LAYER_COUNT }, (_, i) => i)].find((i) => !used.has(i));
        to.set(l.index, free ?? LAYER_COUNT - 1);
        if (same || free === undefined) continue;
        used.add(free);
        const at = layers.findIndex((x) => x.index === free);
        if (at >= 0) layers.splice(at, 1);
        layers.push({ ...l, index: free });
      }
      const added = cloneShapes(a.art.shapes, a.cx - (b.minX + b.maxX) / 2, a.cy - (b.minY + b.maxY) / 2).map((s) => ({ ...s, layer: to.get(s.layer) ?? s.layer }));
      return commit(st, { layers, shapes: [...st.doc.shapes, ...added] }, { selection: added.map((s) => s.id) });
    }
    case "add_filled": {
      const used = new Set(st.doc.shapes.map((s) => s.layer));
      const layer = Array.from({ length: LAYER_COUNT }, (_, i) => i).find((i) => !used.has(i)) ?? LAYER_COUNT - 1;
      const shape: Shape = { id: nextId(), layer, transform: [1, 0, 0, 1, a.x, a.y], polylines: a.polylines, hidden: false };
      const layers = used.has(layer) ? st.doc.layers : [...st.doc.layers.filter((l) => l.index !== layer), { ...newLayer(layer), name: a.name, mode: "fill" as const }];
      return commit(st, { layers, shapes: [...st.doc.shapes, shape] }, { selection: [shape.id], activeLayer: layer });
    }
    case "batch": {
      const sel = new Set(st.selection);
      const added = a.pieces.flatMap((p, i) => cloneShapes(p, (i % a.cols) * a.dx, Math.floor(i / a.cols) * a.dy));
      if (!added.length) return st;
      return commit(st, { ...st.doc, shapes: [...st.doc.shapes.filter((s) => !sel.has(s.id)), ...added] }, { selection: added.map((s) => s.id) });
    }
    case "group": {
      if (st.selection.length < 2) return st;
      const sel = new Set(st.selection);
      const g = nextGroupId();
      return commit(st, { ...st.doc, shapes: st.doc.shapes.map((s) => (sel.has(s.id) ? { ...s, group: g } : s)) });
    }
    case "ungroup": {
      const sel = new Set(st.selection);
      if (!st.doc.shapes.some((s) => sel.has(s.id) && s.group)) return st;
      return commit(st, { ...st.doc, shapes: st.doc.shapes.map((s) => (sel.has(s.id) && s.group ? withoutGroup(s) : s)) });
    }
    case "align": {
      const us = units(st.doc, st.selection);
      if (!us.length || (!a.area && us.length < 2)) return st;
      const box = a.area ? { minX: 0, minY: 0, maxX: a.area.w, maxY: a.area.h } : selectionBounds(st.doc, st.selection)!;
      const cx = (box.minX + box.maxX) / 2, cy = (box.minY + box.maxY) / 2;
      // "center" na área: a seleção inteira vai para o meio, sem mexer nas posições entre as peças
      if (a.how === "center") {
        const sb = selectionBounds(st.doc, st.selection)!;
        return moveUnits(st, [{ ids: st.selection, dx: cx - (sb.minX + sb.maxX) / 2, dy: cy - (sb.minY + sb.maxY) / 2 }]);
      }
      return moveUnits(st, us.map((u) => {
        const b = u.b;
        const dx = a.how === "left" ? box.minX - b.minX : a.how === "right" ? box.maxX - b.maxX : a.how === "hcenter" ? cx - (b.minX + b.maxX) / 2 : 0;
        const dy = a.how === "top" ? box.minY - b.minY : a.how === "bottom" ? box.maxY - b.maxY : a.how === "vcenter" ? cy - (b.minY + b.maxY) / 2 : 0;
        return { ids: u.ids, dx, dy };
      }));
    }
    case "distribute": {
      const us = units(st.doc, st.selection);
      if (us.length < 3) return st;
      const lo = (u: Unit) => (a.axis === "x" ? u.b.minX : u.b.minY);
      const len = (u: Unit) => (a.axis === "x" ? u.b.maxX - u.b.minX : u.b.maxY - u.b.minY);
      const sorted = [...us].sort((p, q) => lo(p) - lo(q) || len(p) - len(q));
      // o começo da primeira e o fim mais distante ficam; o espaço livre entre eles é dividido por igual
      const start = lo(sorted[0]);
      const end = Math.max(...sorted.map((u) => lo(u) + len(u)));
      const gap = (end - start - sorted.reduce((t, u) => t + len(u), 0)) / (sorted.length - 1);
      let at = start;
      const moves = sorted.map((u) => {
        const d = at - lo(u);
        at += len(u) + gap;
        return { ids: u.ids, dx: a.axis === "x" ? d : 0, dy: a.axis === "y" ? d : 0 };
      });
      return moveUnits(st, moves);
    }
    case "select": {
      // clicar numa forma de um grupo pega o grupo inteiro
      const ids = withGroups(st.doc, a.ids);
      return { ...st, selection: ids, activeLayer: st.doc.shapes.find((s) => s.id === ids[0])?.layer ?? st.activeLayer };
    }
    case "begin_drag":
      // guarda o estado antes de arrastar; os movimentos intermediários não entram no histórico
      return { ...st, past: [...st.past.slice(-99), st.doc], future: [] };
    case "move_selection": {
      const sel = new Set(st.selection);
      const shapes = st.doc.shapes.map((s) =>
        sel.has(s.id) ? { ...s, transform: [s.transform[0], s.transform[1], s.transform[2], s.transform[3], s.transform[4] + a.dx, s.transform[5] + a.dy] as Shape["transform"] } : s,
      );
      return a.commit ? commit(st, { ...st.doc, shapes }) : { ...st, doc: { ...st.doc, shapes } };
    }
    case "scale_selection": {
      if (!st.selection.length || !(a.sx > 0) || !(a.sy > 0)) return st;
      const sel = new Set(st.selection);
      const shapes = st.doc.shapes.map((s) => (sel.has(s.id) ? { ...s, transform: scaleAbout(s.transform, a.sx, a.sy, a.px, a.py) } : s));
      return a.commit ? commit(st, { ...st.doc, shapes }) : { ...st, doc: { ...st.doc, shapes } };
    }
    case "rotate_selection": {
      if (!st.selection.length || !Number.isFinite(a.deg) || a.deg % 360 === 0) return st;
      const sel = new Set(st.selection);
      const shapes = st.doc.shapes.map((s) => (sel.has(s.id) ? { ...s, transform: rotateAbout(s.transform, a.deg, a.cx, a.cy) } : s));
      return a.commit ? commit(st, { ...st.doc, shapes }) : { ...st, doc: { ...st.doc, shapes } };
    }
    case "mirror": {
      const b = selectionBounds(st.doc, st.selection);
      if (!b) return st;
      const sel = new Set(st.selection);
      const [sx, sy] = a.axis === "x" ? [-1, 1] : [1, -1];
      const shapes = st.doc.shapes.map((s) => (sel.has(s.id) ? { ...s, transform: scaleAbout(s.transform, sx, sy, (b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2) } : s));
      return commit(st, { ...st.doc, shapes });
    }
    case "delete_selection": {
      if (!st.selection.length) return st;
      const sel = new Set(st.selection);
      return commit(st, { ...st.doc, shapes: st.doc.shapes.filter((s) => !sel.has(s.id)) }, { selection: [] });
    }
    case "assign_layer": {
      if (!st.selection.length) return { ...st, activeLayer: a.layer };
      const sel = new Set(st.selection);
      return commit(st, { ...st.doc, shapes: st.doc.shapes.map((s) => (sel.has(s.id) ? { ...s, layer: a.layer } : s)) }, { activeLayer: a.layer });
    }
    case "set_active_layer":
      return { ...st, activeLayer: a.layer };
    case "update_layer": {
      const layers = st.doc.layers.map((l) => (l.index === a.index ? { ...l, ...a.patch, cut: { ...l.cut, ...(a.cut ?? {}) } } : l));
      return commit(st, { ...st.doc, layers });
    }
    case "update_op":
      return patchLayer(st, a.index, (l) => ({ ...l, extra: l.extra?.map((o, i) => (i === a.op ? { mode: a.mode ?? o.mode, cut: { ...o.cut, ...(a.cut ?? {}) } } : o)) }));
    case "add_op":
      // começa pelo mais comum: contornar o que a principal preenche (ou o contrário)
      return patchLayer(st, a.index, (l) => ((l.extra?.length ?? 0) >= MAX_EXTRA_OPS ? l : { ...l, extra: [...(l.extra ?? []), { mode: l.mode === "line" ? "fill" : "line", cut: defaultCut() }] }));
    case "remove_op":
      return patchLayer(st, a.index, (l) => {
        const { extra, ...rest } = l;
        const left = (extra ?? []).filter((_, i) => i !== a.op);
        return left.length ? { ...rest, extra: left } : rest;
      });
    case "move_layer": {
      const i = st.doc.layers.findIndex((l) => l.index === a.index);
      const j = i + a.dir;
      if (i < 0 || j < 0 || j >= st.doc.layers.length) return st;
      const layers = [...st.doc.layers];
      [layers[i], layers[j]] = [layers[j], layers[i]];
      return commit(st, { ...st.doc, layers });
    }
    case "page_go": {
      const all = allPages(st.doc);
      if (a.index === pagesOf(st.doc).at || !all[a.index]) return st;
      const doc = openPage(all, a.index);
      // olhar outra página não é uma alteração
      return { ...st, doc, saved: isDirty(st) ? st.saved : doc, selection: [], activeLayer: doc.layers[0]?.index ?? 0 };
    }
    case "page_add": {
      const all = allPages(st.doc), at = pagesOf(st.doc).at;
      if (all.length >= MAX_PAGES) return st;
      let n = all.length + 1;
      while (all.some((p) => p.name === t(`Página ${n}`))) n++;
      const page: Page = a.copy ? { name: t(`${all[at].name.slice(0, 32)} (cópia)`), layers: st.doc.layers, shapes: cloneShapes(st.doc.shapes, 0) } : { name: t(`Página ${n}`), layers: [], shapes: [] };
      return commitPages(st, openPage([...all.slice(0, at + 1), page, ...all.slice(at + 1)], at + 1));
    }
    case "page_rename": {
      const at = pagesOf(st.doc).at;
      if (!st.doc.pages || st.doc.pages[at].name === a.name) return st;
      return commit(st, { ...st.doc, pages: st.doc.pages.map((p, i) => (i === at ? { ...p, name: a.name } : p)) });
    }
    case "page_delete": {
      const all = allPages(st.doc), at = pagesOf(st.doc).at;
      return all.length < 2 ? st : commitPages(st, openPage(all.filter((_, i) => i !== at), Math.max(0, at - 1)));
    }
    case "load":
      return { ...st, doc: a.doc, past: [], future: [], selection: [], activeLayer: a.doc.layers[0]?.index ?? 0, saved: a.doc };
    case "replace":
      return commit(st, a.doc, { selection: [], activeLayer: a.doc.shapes.find((s) => !s.text)?.layer ?? 0 });
    case "mark_saved":
      return { ...st, saved: a.doc };
    case "undo": {
      const prev = st.past[st.past.length - 1];
      if (!prev) return st;
      return { ...st, doc: prev, past: st.past.slice(0, -1), future: [st.doc, ...st.future], selection: st.selection.filter((id) => prev.shapes.some((s) => s.id === id)) };
    }
    case "redo": {
      const next = st.future[0];
      if (!next) return st;
      return { ...st, doc: next, past: [...st.past, st.doc], future: st.future.slice(1), selection: st.selection.filter((id) => next.shapes.some((s) => s.id === id)) };
    }
  }
}

export function shapeBounds(s: Shape) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const [a, b, c, d, e, f] = s.transform;
  for (const pl of s.polylines)
    for (const p of pl.points) {
      const x = a * p.x + c * p.y + e, y = b * p.x + d * p.y + f;
      if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
    }
  return { minX, minY, maxX, maxY };
}

export function selectionBounds(doc: Doc, ids: string[]) {
  const sel = doc.shapes.filter((s) => ids.includes(s.id));
  if (!sel.length) return null;
  return sel.map(shapeBounds).reduce((u, b) => ({ minX: Math.min(u.minX, b.minX), minY: Math.min(u.minY, b.minY), maxX: Math.max(u.maxX, b.maxX), maxY: Math.max(u.maxY, b.maxY) }));
}

/** Compõe uma escala em torno de (px, py) depois da transformação t. */
export function scaleAbout(t: Shape["transform"], sx: number, sy: number, px: number, py: number): Shape["transform"] {
  const [a, b, c, d, e, f] = t;
  return [a * sx, b * sy, c * sx, d * sy, px + (e - px) * sx, py + (f - py) * sy];
}

/** Fatores para levar a seleção ao tamanho pedido (mm). Medida nula (uma linha reta) fica como está. */
export function resizeFactors(w: number, h: number, newW: number | null, newH: number | null, keepRatio: boolean) {
  let sx = newW !== null && w > 0 ? newW / w : 1;
  let sy = newH !== null && h > 0 ? newH / h : 1;
  if (keepRatio) {
    if (newW !== null && w > 0) sy = sx;
    else if (newH !== null && h > 0) sx = sy;
  }
  return { sx, sy };
}

/** Compõe um giro anti-horário (na tela, com Y para baixo) de `deg` graus em torno de (cx, cy). */
export function rotateAbout(t: Shape["transform"], deg: number, cx: number, cy: number): Shape["transform"] {
  const r = (deg * Math.PI) / 180;
  // 90°, 180° e 270° exatos, sem resto de ponto flutuante
  const snap = (v: number) => (Math.abs(v) < 1e-12 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-12 ? Math.sign(v) : v);
  const cos = snap(Math.cos(r)), sin = snap(Math.sin(r));
  const [a, b, c, d, e, f] = t;
  return [
    cos * a + sin * b, -sin * a + cos * b,
    cos * c + sin * d, -sin * c + cos * d,
    cx + cos * (e - cx) + sin * (f - cy), cy - sin * (e - cx) + cos * (f - cy),
  ];
}

/** Ângulo da forma em graus, anti-horário, de -180 a 180. Espelhar na horizontal não conta como giro (na vertical = horizontal + 180°). */
export function shapeAngle(t: Shape["transform"]) {
  const flip = t[0] * t[3] - t[1] * t[2] < 0 ? -1 : 1;
  const deg = (Math.atan2(-t[1] * flip, t[0] * flip) * 180) / Math.PI;
  const r = Math.round(deg * 1000) / 1000;
  return r === -180 ? 180 : r === 0 ? 0 : r; // tira o -0
}

/** Ângulo comum da seleção, ou NaN se as formas estiverem giradas de jeitos diferentes. */
export function selectionAngle(doc: Doc, ids: string[]) {
  const angles = doc.shapes.filter((s) => ids.includes(s.id)).map((s) => shapeAngle(s.transform));
  if (!angles.length) return NaN;
  return angles.every((x) => Math.abs(x - angles[0]) < 0.01) ? angles[0] : NaN;
}

function patchLayer(st: ProjectState, index: number, f: (l: Layer) => Layer): ProjectState {
  return commit(st, { ...st.doc, layers: st.doc.layers.map((l) => (l.index === index ? f(l) : l)) });
}
