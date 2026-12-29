// Editar linhas: mexer nos pontos e nos pedaços de uma forma. Funções puras sobre as polilinhas, em coordenadas da forma.
// `at` diz qual ponto: [caminho, posição nele].

import type { Polyline, Pt, Shape } from "./types";

export type NodeAt = [path: number, i: number];

const swap = (lines: Polyline[], at: number, ...to: Polyline[]) => lines.flatMap((p, i) => (i === at ? to : [p]));

export const toWorld = ({ transform: [a, b, c, d, e, f] }: Pick<Shape, "transform">, p: Pt): Pt => ({ x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f });
export function toLocal({ transform: [a, b, c, d, e, f] }: Pick<Shape, "transform">, p: Pt): Pt {
  const det = a * d - b * c, x = p.x - e, y = p.y - f;
  return { x: (d * x - c * y) / det, y: (-b * x + a * y) / det };
}

export const moveNode = (lines: Polyline[], [k, i]: NodeAt, to: Pt) =>
  swap(lines, k, { ...lines[k], points: lines[k].points.map((p, j) => (j === i ? to : p)) });

/** Põe um ponto depois de `i`. */
export const insertNode = (lines: Polyline[], [k, i]: NodeAt, p: Pt) =>
  swap(lines, k, { ...lines[k], points: [...lines[k].points.slice(0, i + 1), p, ...lines[k].points.slice(i + 1)] });

/** Apaga um ponto. Um caminho que ficaria sem forma sai inteiro; null se não sobraria nenhum. */
export function deleteNode(lines: Polyline[], [k, i]: NodeAt): Polyline[] | null {
  const points = lines[k].points.filter((_, j) => j !== i);
  const out = points.length < (lines[k].closed ? 3 : 2) ? swap(lines, k) : swap(lines, k, { ...lines[k], points });
  return out.length ? out : null;
}

/** Corta o caminho no ponto: um fechado se abre ali; um aberto vira dois. Nas pontas não há o que cortar. */
export function cutAt(lines: Polyline[], [k, i]: NodeAt): Polyline[] | null {
  const { points, closed } = lines[k];
  if (closed) return swap(lines, k, { closed: false, points: [...points.slice(i), ...points.slice(0, i + 1)] });
  if (i === 0 || i === points.length - 1) return null;
  return swap(lines, k, { closed: false, points: points.slice(0, i + 1) }, { closed: false, points: points.slice(i) });
}

/** Liga a última ponta à primeira. Se já estavam juntas, a repetida sai. */
export function closePath(lines: Polyline[], k: number): Polyline[] | null {
  const { points, closed } = lines[k];
  const a = points[0], z = points[points.length - 1];
  const pts = Math.hypot(a.x - z.x, a.y - z.y) < 1e-6 ? points.slice(0, -1) : points;
  return closed || pts.length < 3 ? null : swap(lines, k, { closed: true, points: pts });
}

/** O lugar da linha mais perto de `p`: depois de que ponto fica, e onde (mm do projeto). */
export function edgeNear(s: Shape, p: Pt, tol: number): { at: NodeAt; p: Pt } | null {
  let best: { at: NodeAt; p: Pt } | null = null, d = tol;
  s.polylines.forEach((pl, k) => pl.points.forEach((q, i) => {
    const next = pl.points[i + 1] ?? (pl.closed ? pl.points[0] : null);
    if (!next) return;
    const a = toWorld(s, q), b = toWorld(s, next), dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
    const m = { x: a.x + t * dx, y: a.y + t * dy }, dist = Math.hypot(m.x - p.x, m.y - p.y);
    if (dist <= d) { d = dist; best = { at: [k, i], p: m }; }
  }));
  return best;
}

// ---------- trechos: um pedaço da linha, e não a forma toda ----------

/** Lados escolhidos: "caminho:i" é o lado que vai do ponto i ao seguinte. */
export type Edges = ReadonlySet<string>;
/** Um pedaço de linha escolhido. `lines` pode ter pontos a mais que a forma, onde a caixa cortou um lado. */
export type Part = {
  /** Os caminhos da forma quando o pedaço foi escolhido: se mudaram, ele não vale mais. */
  base: Polyline[];
  lines: Polyline[];
  edges: Edges;
  /** Nós da forma que caíram na caixa: são eles que andam ao arrastar. Vazio = anda o pedaço. */
  nodes: NodeAt[];
};

const key = (k: number, i: number) => `${k}:${i}`;
const edgeCount = (p: Polyline) => (p.closed ? p.points.length : p.points.length - 1);
const CORNER_COS = Math.cos((25 * Math.PI) / 180);

/** O ponto separa dois trechos? Vale num canto, num nó posto no meio de uma reta e onde uma reta encontra uma curva. */
export function isBreak({ points, closed }: Polyline, i: number): boolean {
  const n = points.length;
  if (!closed && (i === 0 || i === n - 1)) return true;
  const a = points[(i + n - 1) % n], p = points[i], b = points[(i + 1) % n];
  const ux = p.x - a.x, uy = p.y - a.y, vx = b.x - p.x, vy = b.y - p.y, u = Math.hypot(ux, uy), v = Math.hypot(vx, vy);
  if (!u || !v) return false;
  const cos = (ux * vx + uy * vy) / (u * v);
  return cos < CORNER_COS || cos > 1 - 1e-9 || Math.max(u, v) > 4 * Math.min(u, v);
}

/** O trecho inteiro (reta ou curva, de canto a canto) em que está o lado `at`. */
export function stretchAt(lines: Polyline[], [k, i]: NodeAt): Set<string> {
  const p = lines[k], n = p.points.length, total = edgeCount(p), out = new Set([key(k, i)]);
  for (let j = i; out.size < total && !isBreak(p, (j + 1) % n);) out.add(key(k, (j = (j + 1) % n)));
  for (let j = i; out.size < total && !isBreak(p, j);) out.add(key(k, (j = (j + n - 1) % n)));
  return out;
}

/** Os pontos das duas pontas de cada lado escolhido. */
export function edgeNodes(lines: Polyline[], edges: Edges): NodeAt[] {
  const seen = new Map<string, NodeAt>();
  for (const e of edges) {
    const [k, i] = e.split(":").map(Number), j = (i + 1) % lines[k].points.length;
    seen.set(e, [k, i]);
    seen.set(key(k, j), [k, j]);
  }
  return [...seen.values()];
}

/** Lados com as duas pontas entre os pontos dados. */
export function edgesBetween(lines: Polyline[], nodes: NodeAt[]): Set<string> {
  const has = new Set(nodes.map(([k, i]) => key(k, i)));
  return new Set(nodes.filter(([k, i]) => i < edgeCount(lines[k]) && has.has(key(k, (i + 1) % lines[k].points.length))).map(([k, i]) => key(k, i)));
}

type Rect = { minX: number; minY: number; maxX: number; maxY: number };

/** Parte do segmento dentro da caixa, de 0 a 1; null se não passa por ela. */
export function clip(a: Pt, b: Pt, r: Rect): [number, number] | null {
  let t0 = 0, t1 = 1;
  for (const [d, lo, hi] of [[b.x - a.x, r.minX - a.x, r.maxX - a.x], [b.y - a.y, r.minY - a.y, r.maxY - a.y]]) {
    if (!d) { if (lo > 0 || hi < 0) return null; continue; }
    const p = lo / d, q = hi / d;
    t0 = Math.max(t0, Math.min(p, q));
    t1 = Math.min(t1, Math.max(p, q));
  }
  return t0 <= t1 ? [t0, t1] : null;
}

/** O que da forma está dentro da caixa (mm do projeto), cortando os lados na borda dela. Com `add`, soma ao que já estava escolhido. */
export function boxPart(s: Shape, r: Rect, add: Part | null = null): Part | null {
  const from = add?.lines ?? s.polylines, edges = new Set<string>(), nodes: NodeAt[] = [];
  const lines = from.map((pl, k) => {
    const points: Pt[] = [], n = pl.points.length;
    pl.points.forEach((p, i) => {
      const a = toWorld(s, p);
      if (a.x >= r.minX && a.x <= r.maxX && a.y >= r.minY && a.y <= r.maxY) nodes.push([k, i]);
      points.push(p);
      if (i >= edgeCount(pl)) return;
      const q = pl.points[(i + 1) % n], c = clip(a, toWorld(s, q), r), was = add?.edges.has(key(k, i));
      const at = (t: number) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      if (was) edges.add(key(k, points.length - 1));
      if (was || !c || c[1] - c[0] < 1e-9) return;
      if (c[0] > 1e-9) points.push(at(c[0]));
      edges.add(key(k, points.length - 1));
      if (c[1] < 1 - 1e-9) points.push(at(c[1]));
    });
    return { ...pl, points };
  });
  return edges.size ? { base: s.polylines, lines, edges, nodes: add ? [] : nodes } : null;
}

/** Anda com os pontos dados. `d` em mm do projeto. */
export function moveNodes(s: Pick<Shape, "transform">, lines: Polyline[], nodes: NodeAt[], d: Pt): Polyline[] {
  const o = toLocal(s, { x: 0, y: 0 }), q = toLocal(s, d), has = new Set(nodes.map(([k, i]) => key(k, i)));
  return lines.map((p, k) => (nodes.some((n) => n[0] === k) ? { ...p, points: p.points.map((v, i) => (has.has(key(k, i)) ? { x: v.x + q.x - o.x, y: v.y + q.y - o.y } : v)) } : p));
}

/** Sequências de lados seguidos que passam no teste, como caminhos. */
function runs(p: Polyline, take: (i: number) => boolean): Polyline[] {
  const n = p.points.length, total = edgeCount(p);
  const ok = Array.from({ length: total }, (_, i) => take(i));
  if (ok.every(Boolean)) return [p];
  const first = p.closed ? ok.indexOf(false) + 1 : 0, out: Polyline[] = [];
  let open: Pt[] | null = null;
  for (let j = 0; j < total; j++) {
    const i = (first + j) % total;
    if (!ok[i]) { open = null; continue; }
    if (!open) out.push({ closed: false, points: (open = [p.points[i]]) });
    open.push(p.points[(i + 1) % n]);
  }
  return out;
}

/** Divide a forma: o que foi escolhido e o que sobra. */
export const splitPart = ({ lines, edges }: Pick<Part, "lines" | "edges">) => ({
  piece: lines.flatMap((p, k) => (p.points.some((_, i) => edges.has(key(k, i))) ? runs(p, (i) => edges.has(key(k, i))) : [])),
  rest: lines.flatMap((p, k) => (p.points.some((_, i) => edges.has(key(k, i))) ? runs(p, (i) => !edges.has(key(k, i))) : [p])),
});

/** Troca cada pedaço escolhido por uma reta entre as pontas dele. null se já é reto ou se é um contorno inteiro. */
export function straighten({ lines, edges }: Pick<Part, "lines" | "edges">): Polyline[] | null {
  let changed = false;
  const out = lines.map((p, k) => {
    const n = p.points.length;
    const points = p.points.filter((_, i) => !(edges.has(key(k, i)) && edges.has(key(k, (i + n - 1) % n)) && (p.closed || i > 0)));
    if (points.length === n) return p;
    if (points.length < (p.closed ? 3 : 2)) return null;
    changed = true;
    return { ...p, points };
  });
  return changed && out.every((p) => p) ? (out as Polyline[]) : null;
}

/** Nós que aparecem e se deixam pegar: numa curva cheia de pontos, só os que têm espaço na tela. `zoom` em px por mm. */
export function shownNodes(s: Shape, zoom: number): NodeAt[] {
  return s.polylines.flatMap((p, k) => {
    const n = p.points.length, w = p.points.map((q) => toWorld(s, q));
    const len = (i: number) => Math.hypot(w[(i + 1) % n].x - w[i].x, w[(i + 1) % n].y - w[i].y) * zoom;
    return w.flatMap((_, i): NodeAt[] => {
      if (!p.closed && (i === 0 || i === n - 1)) return [[k, i]];
      const a = len((i + n - 1) % n), b = len(i);
      return Math.min(a, b) >= 16 || (Math.max(a, b) >= 16 && isBreak(p, i)) ? [[k, i]] : [];
    });
  });
}

// ---------- dobrar: puxar um ponto do pedaço, com as pontas presas ----------

/** Pedaço seguido, na ordem: caminho e pontos dele. */
type Run = { k: number; at: number[] };
/** Bolinha de dobrar: em que pedaço, a que altura dele (0 a 1), e onde (mm do projeto). */
export type Bend = { run: number; t: number; p: Pt };
/** Erro máximo entre a curva dobrada e os lados dela, em mm. */
const BEND_TOL_MM = 0.02;

function bendRuns({ lines, edges }: Pick<Part, "lines" | "edges">): Run[] {
  return lines.flatMap((p, k) => {
    const total = edgeCount(p), on = Array.from({ length: total }, (_, i) => edges.has(key(k, i))), out: Run[] = [];
    if (on.every(Boolean) && p.closed) return []; // um contorno inteiro não tem pontas para prender
    const first = p.closed ? on.indexOf(false) + 1 : 0;
    let open: number[] | null = null;
    for (let j = 0; j < total; j++) {
      const i = (first + j) % total;
      if (!on[i]) { open = null; continue; }
      if (!open) out.push({ k, at: (open = [i]) });
      open.push((i + 1) % p.points.length);
    }
    return out;
  });
}

/** Comprimento acumulado até cada ponto do pedaço, em mm do projeto. */
function lengths(s: Pick<Shape, "transform">, lines: Polyline[], r: Run) {
  const w = r.at.map((i) => toWorld(s, lines[r.k].points[i])), sum = [0];
  for (let j = 1; j < w.length; j++) sum.push(sum[j - 1] + Math.hypot(w[j].x - w[j - 1].x, w[j].y - w[j - 1].y));
  return { w, sum, total: sum[sum.length - 1] };
}

/** As bolinhas do pedaço escolhido: três, ou só a do meio quando ele é curto na tela. */
export function bendHandles(s: Pick<Shape, "transform">, part: Part, zoom: number): Bend[] {
  return bendRuns(part).flatMap((r, run) => {
    const { w, sum, total } = lengths(s, part.lines, r), px = total * zoom;
    return (px >= 120 ? [0.25, 0.5, 0.75] : px >= 40 ? [0.5] : []).map((t) => {
      const j = Math.max(1, sum.findIndex((v) => v >= t * total)), f = (t * total - sum[j - 1]) / (sum[j] - sum[j - 1] || 1);
      return { run, t, p: { x: w[j - 1].x + (w[j].x - w[j - 1].x) * f, y: w[j - 1].y + (w[j].y - w[j - 1].y) * f } };
    });
  });
}

/** Dobra o pedaço: o ponto da bolinha anda `d` mm, as pontas ficam, e o resto acompanha em curva. */
export function bend(s: Pick<Shape, "transform">, part: Part, h: Bend, d: Pt): Part {
  const r = bendRuns(part)[h.run], size = Math.hypot(d.x, d.y);
  if (!r || size < 1e-6) return part;
  const { sum, total } = lengths(s, part.lines, r), pl = part.lines[r.k];
  const o = toLocal(s, { x: 0, y: 0 }), q = toLocal(s, d), by = { x: q.x - o.x, y: q.y - o.y };
  // parábola de cada lado da bolinha: 0 na ponta, 1 (e sem bico) na bolinha
  const weight = (t: number) => { const u = t < h.t ? t / h.t : (1 - t) / (1 - h.t); return 1 - (1 - u) ** 2; };
  const steps = Math.min(400, Math.ceil(Math.sqrt(size / BEND_TOL_MM) / (2 * Math.min(h.t, 1 - h.t))));
  const bent = new Map<number, Pt[]>(); // lado -> pontos dele, sem o último
  for (let j = 1; j < r.at.length; j++) {
    const a = pl.points[r.at[j - 1]], b = pl.points[r.at[j]], t0 = sum[j - 1] / total, t1 = sum[j] / total, n = Math.max(1, Math.ceil((t1 - t0) * steps));
    bent.set(r.at[j - 1], Array.from({ length: n }, (_, i) => { const f = i / n, w = weight(t0 + (t1 - t0) * f); return { x: a.x + (b.x - a.x) * f + by.x * w, y: a.y + (b.y - a.y) * f + by.y * w }; }));
  }
  const edges = new Set([...part.edges].filter((e) => !e.startsWith(`${r.k}:`)));
  const points: Pt[] = [];
  pl.points.forEach((p, i) => {
    const more = bent.get(i) ?? [p];
    if (part.edges.has(key(r.k, i))) more.forEach((_, j) => edges.add(key(r.k, points.length + j)));
    points.push(...more);
  });
  const lines = swap(part.lines, r.k, { ...pl, points });
  return { base: lines, lines, edges, nodes: [] };
}
