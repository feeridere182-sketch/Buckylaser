// Cantos: troca um canto vivo entre duas retas por uma curva, um corte reto ou uma mordida.
// O tamanho é em mm do projeto, mesmo numa peça esticada.

import type { Polyline, Pt, Shape } from "./types";
import { toLocal, toWorld, type NodeAt } from "./nodes";

export type CornerStyle = "round" | "flat" | "bite";
/** Canto que dá para mexer: o ponto, e até onde cada lado dele vai. */
export type Corner = { at: NodeAt; p: Pt; toA: Pt; toB: Pt; lenA: number; lenB: number; /** meia abertura do canto */ half: number };

const MIN_TURN = (10 * Math.PI) / 180;
const MIN_SIDE_MM = 0.5;
const ARC_TOL_MM = 0.01;

export function cornerOf(s: Shape, [k, i]: NodeAt): Corner | null {
  const { points, closed } = s.polylines[k], n = points.length;
  if (n < 3 || (!closed && (i === 0 || i === n - 1))) return null;
  const p = toWorld(s, points[i]), a = toWorld(s, points[(i + n - 1) % n]), b = toWorld(s, points[(i + 1) % n]);
  const lenA = Math.hypot(a.x - p.x, a.y - p.y), lenB = Math.hypot(b.x - p.x, b.y - p.y);
  if (lenA < MIN_SIDE_MM || lenB < MIN_SIDE_MM) return null;
  const toA = { x: (a.x - p.x) / lenA, y: (a.y - p.y) / lenA }, toB = { x: (b.x - p.x) / lenB, y: (b.y - p.y) / lenB };
  const open = Math.acos(Math.max(-1, Math.min(1, toA.x * toB.x + toA.y * toB.y)));
  return Math.PI - open < MIN_TURN || open < 0.02 ? null : { at: [k, i], p, toA, toB, lenA, lenB, half: open / 2 };
}

export const cornersOf = (s: Shape): Corner[] => (s.image ? [] : s.polylines.flatMap((p, k) => p.points.flatMap((_, i) => cornerOf(s, [k, i]) ?? [])));

/** Quanto do lado o canto gasta para este tamanho, e o contrário. */
const reach = (c: Corner, style: CornerStyle, size: number) => (style === "round" ? size / Math.tan(c.half) : size);
const sizeFor = (c: Corner, style: CornerStyle, used: number) => (style === "round" ? used * Math.tan(c.half) : used);

/** Os pontos que entram no lugar do canto, em mm do projeto. `room` é o que cada lado pode ceder. */
export function cornerPath(c: Corner, style: CornerStyle, size: number, room = [c.lenA, c.lenB]): { points: Pt[]; size: number } {
  const used = Math.min(reach(c, style, size), room[0], room[1]), r = sizeFor(c, style, used);
  const a = { x: c.p.x + c.toA.x * used, y: c.p.y + c.toA.y * used }, b = { x: c.p.x + c.toB.x * used, y: c.p.y + c.toB.y * used };
  if (style === "flat") return { points: [a, b], size: r };
  // o centro do arco: na bissetriz (curva) ou no próprio canto (mordida)
  const mx = c.toA.x + c.toB.x, my = c.toA.y + c.toB.y, ml = Math.hypot(mx, my) || 1, far = r / Math.sin(c.half);
  const o = style === "bite" ? c.p : { x: c.p.x + (mx / ml) * far, y: c.p.y + (my / ml) * far };
  const t0 = Math.atan2(a.y - o.y, a.x - o.x);
  let sweep = Math.atan2(b.y - o.y, b.x - o.x) - t0;
  if (sweep > Math.PI) sweep -= 2 * Math.PI;
  if (sweep < -Math.PI) sweep += 2 * Math.PI;
  const step = Math.min(Math.PI / 12, 2 * Math.acos(Math.max(0, 1 - ARC_TOL_MM / Math.max(r, ARC_TOL_MM))));
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / step));
  const mid = Array.from({ length: n - 1 }, (_, j) => { const t = t0 + (sweep * (j + 1)) / n; return { x: o.x + r * Math.cos(t), y: o.y + r * Math.sin(t) }; });
  return { points: [a, ...mid, b], size: r };
}

/** Muda os cantos dados. Dois cantos no mesmo lado dividem ele ao meio. `small` = quantos não couberam no tamanho pedido. */
export function applyCorners(s: Shape, corners: Corner[], style: CornerStyle, size: number): { polylines: Polyline[]; small: number } {
  const by = new Map(corners.map((c) => [`${c.at[0]}:${c.at[1]}`, c]));
  let small = 0;
  const polylines = s.polylines.map((pl, k) => {
    const n = pl.points.length;
    if (!corners.some((c) => c.at[0] === k)) return pl;
    const points = pl.points.flatMap((q, i) => {
      const c = by.get(`${k}:${i}`);
      if (!c) return [q];
      const half = (j: number, len: number) => (by.has(`${k}:${(j + n) % n}`) ? len / 2 : len);
      const made = cornerPath(c, style, size, [half(i - 1, c.lenA), half(i + 1, c.lenB)]);
      if (made.size < size - 1e-6) small++;
      return made.points.map((w) => toLocal(s, w));
    });
    // o canto que gastou o lado todo encosta no ponto vizinho
    const same = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-7;
    const clean = points.filter((p, i) => i === 0 || !same(p, points[i - 1]));
    if (pl.closed && clean.length > 3 && same(clean[0], clean[clean.length - 1])) clean.pop();
    return { ...pl, points: clean };
  });
  return { polylines, small };
}
