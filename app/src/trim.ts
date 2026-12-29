// Tesoura: clicar num pedaço de linha apaga dali até onde ela cruza com outra, e as pontas que
// se encontram no corte viram uma linha só. Funções puras, em mm do projeto.

import type { Polyline, Pt, Shape } from "./types";
import { splitPart, toLocal, toWorld, type NodeAt } from "./nodes";

/** O pedaço que a tesoura tira: do lado `from` ao lado `to`, com a altura (0 a 1) do corte em cada um. */
export type Snip = { id: string; k: number; from: [i: number, t: number]; to: [i: number, t: number]; /** o contorno sai inteiro */ whole: boolean };

/** Pontas mais perto que isso são a mesma. */
const JOIN_MM = 0.01;
const EPS = 1e-7;
const edgesOf = (p: Polyline) => (p.closed ? p.points.length : p.points.length - 1);

export type Line = { id: string; k: number; w: Pt[]; closed: boolean; minX: number; minY: number; maxX: number; maxY: number };
/** As linhas em mm do projeto, com a caixa de cada uma. */
export function worldLines(shapes: Shape[]): Line[] {
  return shapes.filter((s) => !s.image && !s.measure).flatMap((s) => s.polylines.map((p, k) => {
    const l: Line = { id: s.id, k, w: p.points.map((q) => toWorld(s, q)), closed: p.closed, minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const q of l.w) { l.minX = Math.min(l.minX, q.x); l.minY = Math.min(l.minY, q.y); l.maxX = Math.max(l.maxX, q.x); l.maxY = Math.max(l.maxY, q.y); }
    return l;
  }));
}

/** Onde o segmento a–b encontra c–d, de 0 a 1 em a–b. Paralelos não se cruzam (as pontas são vistas pelos vizinhos). */
function meet(a: Pt, b: Pt, c: Pt, d: Pt): number | null {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y, det = rx * sy - ry * sx;
  if (Math.abs(det) < 1e-12 * (Math.hypot(rx, ry) * Math.hypot(sx, sy) || 1)) return null;
  const qx = c.x - a.x, qy = c.y - a.y, t = (qx * sy - qy * sx) / det, u = (qx * ry - qy * rx) / det;
  return t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS ? Math.max(0, Math.min(1, t)) : null;
}

/** Todos os encontros do lado `i` da linha com as outras (e com ela mesma). */
function hits(lines: Line[], me: Line, i: number): number[] {
  const n = me.w.length, a = me.w[i], b = me.w[(i + 1) % n], out: number[] = [];
  const x0 = Math.min(a.x, b.x) - EPS, x1 = Math.max(a.x, b.x) + EPS, y0 = Math.min(a.y, b.y) - EPS, y1 = Math.max(a.y, b.y) + EPS;
  for (const l of lines) {
    if (l.minX > x1 || l.maxX < x0 || l.minY > y1 || l.maxY < y0) continue;
    const m = l.w.length, total = l.closed ? m : m - 1;
    for (let j = 0; j < total; j++) {
      if (l === me && (j === i || (j + 1) % m === i || (i + 1) % m === j)) continue; // o próprio lado e os vizinhos
      const c = l.w[j], d = l.w[(j + 1) % m];
      if (Math.min(c.x, d.x) > x1 || Math.max(c.x, d.x) < x0 || Math.min(c.y, d.y) > y1 || Math.max(c.y, d.y) < y0) continue;
      const t = meet(a, b, c, d);
      if (t !== null) out.push(t);
    }
  }
  return out;
}

/** O pedaço entre os dois cruzamentos em volta do ponto clicado (`p` em cima do lado `at`). */
export function snipAt(lines: Line[], id: string, [k, i]: NodeAt, p: Pt): Snip | null {
  const me = lines.find((l) => l.id === id && l.k === k);
  if (!me) return null;
  const n = me.w.length, total = me.closed ? n : n - 1, a = me.w[i], b = me.w[(i + 1) % n];
  const L = (b.x - a.x) ** 2 + (b.y - a.y) ** 2, at = L ? ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L : 0;
  const walk = (dir: 1 | -1): [number, number] | null => {
    for (let s = 0; s <= total; s++) {
      const j = me.closed ? (((i + dir * s) % total) + total) % total : i + dir * s;
      if (j < 0 || j >= total) return null;
      let ts = hits(lines, me, j);
      if (s === 0) ts = ts.filter((t) => (dir > 0 ? t > at : t < at));
      else if (s === total) ts = ts.filter((t) => (dir > 0 ? t <= at : t >= at)); // deu a volta
      if (ts.length) return [j, dir > 0 ? Math.min(...ts) : Math.max(...ts)];
    }
    return null;
  };
  const to = walk(1), from = walk(-1);
  // sem cruzamento, ou com um só num contorno fechado, sai a linha toda
  if ((!to && !from) || (me.closed && to && from && to[0] === from[0] && Math.abs(to[1] - from[1]) < EPS)) return { id, k, from: [0, 0], to: [total - 1, 1], whole: true };
  return { id, k, from: from ?? [0, 0], to: to ?? [total - 1, 1], whole: false };
}

/** Os caminhos da forma com os pontos do corte, e os lados que saem. */
function mark(s: Shape, cut: Snip) {
  const p = s.polylines[cut.k], n = p.points.length, points: Pt[] = [], at = [0, 0];
  p.points.forEach((q, i) => {
    points.push(q);
    if (i >= edgesOf(p)) return;
    const next = p.points[(i + 1) % n], here = points.length - 1;
    const ends = [cut.from, cut.to].map((c, which) => ({ which, t: c[0] === i ? c[1] : -1 })).filter((c) => c.t >= 0).sort((u, v) => u.t - v.t);
    for (const { which, t } of ends) {
      if (t < EPS) at[which] = here;
      else if (t > 1 - EPS) at[which] = -1 - i; // ponta do lado: é o ponto seguinte, resolvido no fim
      else {
        const last = points[points.length - 1], v = { x: q.x + (next.x - q.x) * t, y: q.y + (next.y - q.y) * t };
        if (last !== q && Math.hypot(last.x - v.x, last.y - v.y) < 1e-9) at[which] = points.length - 1;
        else { points.push(v); at[which] = points.length - 1; }
      }
    }
  });
  for (const w of [0, 1]) if (at[w] < 0) at[w] = points.indexOf(p.points[-at[w] % n]);
  const m = points.length, edges = new Set<string>();
  if (cut.whole) for (let i = 0; i < (p.closed ? m : m - 1); i++) edges.add(`${cut.k}:${i}`);
  else for (let i = at[0], guard = 0; i !== at[1] && guard < m; i = (i + 1) % m, guard++) edges.add(`${cut.k}:${i}`);
  return { lines: s.polylines.map((x, k) => (k === cut.k ? { ...p, points } : x)), edges, ends: [points[at[0]], points[at[1]]] };
}

/** O pedaço que vai sair, para acender na tela (mm do projeto). */
export const snipPath = (s: Shape, cut: Snip): Polyline[] => splitPart(mark(s, cut)).piece.map((p) => ({ ...p, points: p.points.map((q) => toWorld(s, q)) }));

const near = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y) < JOIN_MM;

/** Corta e junta. Só as pontas que ficaram no lugar do corte se ligam, e só com uma outra ponta da mesma camada. */
export function snip(shapes: Shape[], cut: Snip): Shape[] {
  const s = shapes.find((x) => x.id === cut.id);
  if (!s) return shapes;
  const m = mark(s, cut), spots = cut.whole ? [] : m.ends.map((p) => toWorld(s, p));
  const { text: _, ...plain } = s;
  let me: Shape = { ...plain, polylines: splitPart(m).rest }, rest = shapes;
  for (const spot of spots) {
    // quem tem ponta solta aqui
    const ends = [me, ...rest.filter((x) => x.id !== me.id && x.layer === me.layer && !x.hidden && !x.image && !x.text && !x.measure)].flatMap((x) =>
      x.polylines.flatMap((p, k) => (p.closed ? [] : [0, p.points.length - 1].filter((i) => near(toWorld(x, p.points[i]), spot)).map((i) => ({ x, k, last: i > 0 })))));
    if (ends.length !== 2) continue;
    const [a, b] = ends;
    if (a.x.id !== me.id) continue;
    if (b.x.id !== me.id) {
      // a outra peça passa a fazer parte desta
      const other = b.x;
      b.k += me.polylines.length;
      me = { ...me, polylines: [...me.polylines, ...other.polylines.map((p) => ({ ...p, points: p.points.map((q) => toLocal(me, toWorld(other, q))) }))] };
      if (other.bridges) me = { ...me, bridges: [...(me.bridges ?? []), ...other.bridges.map((g) => ({ ...g, ...toLocal(me, toWorld(other, g)) }))] };
      rest = rest.filter((x) => x.id !== other.id);
    }
    const pa = me.polylines[a.k].points, pb = me.polylines[b.k].points;
    const joined: Polyline = a.k === b.k
      ? { closed: pa.length > 3, points: pa.length > 3 ? pa.slice(0, -1) : pa }
      : { closed: false, points: [...(a.last ? pa : [...pa].reverse()), ...(b.last ? [...pb].reverse() : pb).slice(1)] };
    me = { ...me, polylines: [...me.polylines.filter((_, k) => k !== a.k && k !== b.k), joined] };
  }
  return rest.flatMap((x) => (x.id !== me.id ? [x] : me.polylines.length ? [me] : []));
}
