// Emendar linhas: ligar duas pontas soltas (reta ou curva) ou esticar uma ponta até a linha que vier na frente.
// Funções puras, em mm do projeto.

import type { Polyline, Pt, Shape } from "./types";
import { toLocal, toWorld } from "./nodes";
import type { Line } from "./trim";

export type JoinHow = "line" | "curve" | "extend";
/** Uma ponta solta: em que caminho, se é a do fim, onde está e para onde a linha sai dela. */
export type End = { id: string; k: number; last: boolean; p: Pt; dir: Pt };

const SAME_MM = 0.01;
/** Erro máximo entre a curva e os lados dela, em mm. */
const CURVE_TOL_MM = 0.02;

export const looseEnds = (shapes: Shape[]): End[] => shapes.flatMap((s) => (s.image || s.measure ? [] : s.polylines.flatMap((pl, k) => {
  const w = pl.points.map((q) => toWorld(s, q));
  if (pl.closed || w.length < 2) return [];
  return [false, true].flatMap((last): End[] => {
    const p = last ? w[w.length - 1] : w[0], q = (last ? [...w].reverse() : w).find((x) => Math.hypot(x.x - p.x, x.y - p.y) > 1e-9);
    if (!q) return [];
    const L = Math.hypot(p.x - q.x, p.y - q.y);
    return [{ id: s.id, k, last, p, dir: { x: (p.x - q.x) / L, y: (p.y - q.y) / L } }];
  });
})));

export const sameEnd = (a: End, b: End) => a.id === b.id && a.k === b.k && a.last === b.last;

/** O caminho de uma ponta à outra, com elas incluídas. A curva sai reta de cada linha, sem bico. */
export function link(a: End, b: End, how: JoinHow): Pt[] {
  const d = Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y);
  if (how !== "curve" || d < SAME_MM) return [a.p, b.p];
  const h = d * 0.5, n = Math.max(8, Math.min(200, Math.ceil(Math.sqrt(d / CURVE_TOL_MM))));
  const c = [a.p, { x: a.p.x + a.dir.x * h, y: a.p.y + a.dir.y * h }, { x: b.p.x + b.dir.x * h, y: b.p.y + b.dir.y * h }, b.p];
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, u = 1 - t, w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    return { x: c.reduce((s, q, j) => s + q.x * w[j], 0), y: c.reduce((s, q, j) => s + q.y * w[j], 0) };
  });
}

/** Liga as duas pontas. Se eram de peças diferentes, a segunda passa a fazer parte da primeira. */
export function joinEnds(shapes: Shape[], a: End, b: End, how: JoinHow): Shape[] {
  const sa = shapes.find((s) => s.id === a.id), sb = shapes.find((s) => s.id === b.id);
  if (!sa || !sb || sameEnd(a, b)) return shapes;
  const { text: _, ...me } = sa;
  const near = Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y) < SAME_MM;
  const mid = link(a, b, how).slice(1, -1).map((p) => toLocal(sa, p));
  let lines = sa.polylines, k = b.k;
  if (sa !== sb) {
    k += lines.length;
    lines = [...lines, ...sb.polylines.map((pl) => ({ ...pl, points: pl.points.map((q) => toLocal(sa, toWorld(sb, q))) }))];
  }
  const pa = lines[a.k].points, pb = lines[k].points;
  let made: Polyline;
  if (a.k === k) {
    const pts = near ? pa.slice(0, -1) : [...pa, ...(a.last ? mid : [...mid].reverse())];
    if (pts.length < 3) return shapes;
    made = { closed: true, points: pts };
  } else made = { closed: false, points: [...(a.last ? pa : [...pa].reverse()), ...mid, ...(b.last ? [...pb].reverse() : pb).slice(near ? 1 : 0)] };
  const polylines = [...lines.filter((_, i) => i !== a.k && i !== k), made];
  return shapes.flatMap((s) => (s.id === sa.id ? [{ ...me, polylines, ...(sa !== sb && (sa.bridges || sb.bridges) ? { bridges: [...(sa.bridges ?? []), ...(sb.bridges ?? []).map((g) => ({ ...g, ...toLocal(sa, toWorld(sb, g)) }))] } : {}) }] : s.id === sb.id ? [] : [s]));
}

/** Onde a ponta chega, seguindo reto, na primeira linha da frente; null se não há nenhuma. */
export function ahead(lines: Line[], e: End): Pt | null {
  let best = Infinity;
  for (const l of lines) {
    const n = l.w.length;
    for (let i = 0; i < (l.closed ? n : n - 1); i++) {
      if (l.id === e.id && l.k === e.k && i === (e.last ? n - 2 : 0)) continue; // o próprio lado
      const c = l.w[i], d = l.w[(i + 1) % n], sx = d.x - c.x, sy = d.y - c.y, det = e.dir.x * sy - e.dir.y * sx;
      if (Math.abs(det) < 1e-12) continue;
      const qx = c.x - e.p.x, qy = c.y - e.p.y, t = (qx * sy - qy * sx) / det, u = (qx * e.dir.y - qy * e.dir.x) / det;
      if (t > SAME_MM && t < best && u >= -1e-9 && u <= 1 + 1e-9) best = t;
    }
  }
  return best < Infinity ? { x: e.p.x + e.dir.x * best, y: e.p.y + e.dir.y * best } : null;
}

export const extendEnd = (shapes: Shape[], e: End, to: Pt): Shape[] => shapes.map((s) => {
  if (s.id !== e.id) return s;
  const { text: _, ...rest } = s;
  return { ...rest, polylines: s.polylines.map((pl, k) => (k !== e.k ? pl : { ...pl, points: pl.points.map((q, i) => (i === (e.last ? pl.points.length - 1 : 0) ? toLocal(s, to) : q)) })) };
});
