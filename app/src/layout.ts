// O arranjo dos quadros da direita, que cada pessoa monta em Organizar. Fica guardado neste computador.
// O núcleo do painel Laser (conexão, Enquadrar, Iniciar e Parar) não entra aqui: está sempre à vista.

export type PanelId = "layers" | "job" | "console" | "macros" | "quick";
export type SectionId = "power" | "move" | "origin" | "more";
export type Layout = { left: PanelId[]; right: PanelId[]; laser: SectionId[]; hidden: (PanelId | SectionId)[]; /** Largura das colunas, em px. */ width: { left: number; right: number }; /** Altura escolhida à mão, em px; sem ela, a do conteúdo. */ height: Partial<Record<PanelId, number>> };

export const panelName: Record<PanelId, string> = { layers: "Camadas", job: "Trabalho", console: "Console", macros: "Macros", quick: "Atalhos" };
export const sectionName: Record<SectionId, string> = { power: "Potência", move: "Mover a cabeça", origin: "Origem salva", more: "Velocidade e contorno" };

export const DEFAULT_LAYOUT: Layout = { left: ["layers", "job", "console", "macros", "quick"], right: [], laser: ["power", "move", "origin", "more"], hidden: ["quick"], width: { left: 320, right: 320 }, height: {} };

export const MIN_COL = 280, MAX_COL = 640, MIN_PANEL = 120;
/** O que sobra para o desenho nunca fica menor que isto. */
const MIN_WORKSPACE = 420;
export const isWide = (vw: number) => vw >= 1280; // a mesma medida do app.css
export const dockRoom = (vw: number) => vw - MIN_WORKSPACE;
/** As larguras que cabem na janela de agora; as guardadas não mudam, e voltam quando a janela cresce. */
export function dockSize(l: Layout, vw: number, hasLeft: boolean): { left: number; right: number; total: number } {
  const room = Math.max(MIN_COL, dockRoom(vw));
  if (!isWide(vw)) { const left = Math.min(l.width.left, room); return { left, right: left, total: left }; }
  if (!hasLeft) { const right = Math.min(l.width.right, room); return { left: 0, right, total: right }; }
  let { left, right } = l.width;
  if (left + right > room) { left = Math.max(MIN_COL, Math.min(room - MIN_COL, Math.round((left * room) / (left + right)))); right = room - left; }
  return { left, right, total: left + right };
}

const KEY = "laser.arranjo";

/** Aceita o que veio guardado, tira o que não existe ou se repete e devolve ao lugar padrão o que faltar. */
export function cleanLayout(v: unknown): Layout {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const pick = <T extends string>(list: unknown, names: Record<T, string>) =>
    (Array.isArray(list) ? list : []).filter((x): x is T => typeof x === "string" && Object.keys(names).includes(x) && !seen.has(x) && !!seen.add(x));
  const left = pick(o.left, panelName), right = pick(o.right, panelName), laser = pick(o.laser, sectionName);
  const missing = [...DEFAULT_LAYOUT.left, ...DEFAULT_LAYOUT.laser].filter((x) => !seen.has(x));
  const hidden = (Array.isArray(o.hidden) ? [...new Set(o.hidden)] : []).filter((x): x is PanelId | SectionId => seen.has(x as string));
  const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.max(lo, Math.min(hi, v))) : null);
  const w = (o.width && typeof o.width === "object" ? o.width : {}) as Record<string, unknown>;
  const h = (o.height && typeof o.height === "object" ? o.height : {}) as Record<string, unknown>;
  const height: Layout["height"] = {};
  for (const id of DEFAULT_LAYOUT.left) { const v = num(h[id], MIN_PANEL, 1400); if (v !== null) height[id] = v; }
  return {
    width: { left: num(w.left, MIN_COL, MAX_COL) ?? DEFAULT_LAYOUT.width.left, right: num(w.right, MIN_COL, MAX_COL) ?? DEFAULT_LAYOUT.width.right },
    height,
    left: [...left, ...DEFAULT_LAYOUT.left.filter((x) => missing.includes(x))],
    right,
    laser: [...laser, ...DEFAULT_LAYOUT.laser.filter((x) => missing.includes(x))],
    hidden: [...hidden, ...DEFAULT_LAYOUT.hidden.filter((x) => missing.includes(x))],
  };
}

export function loadLayout(): Layout {
  try { return cleanLayout(JSON.parse(localStorage.getItem(KEY) ?? "null")); } catch { return cleanLayout(null); }
}
export function saveLayout(l: Layout) { localStorage.setItem(KEY, JSON.stringify(l)); }

/** Põe o quadro na coluna `col`, antes de `before` (null = no fim). */
export function movePanel(l: Layout, id: PanelId, col: "left" | "right", before: PanelId | null): Layout {
  const out = { ...l, left: l.left.filter((x) => x !== id), right: l.right.filter((x) => x !== id) };
  const at = before === null ? -1 : out[col].indexOf(before);
  out[col].splice(at < 0 ? out[col].length : at, 0, id);
  return out;
}

/** Troca de lugar com o vizinho; na ponta, fica como está. */
export function shift<T>(list: T[], id: T, dir: -1 | 1): T[] {
  const i = list.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}
