// Editar nós: mexer nos pontos de uma forma. Funções puras sobre as polilinhas, em coordenadas da forma.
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

/** O ponto mais perto de `p` (mm do projeto) dentro da tolerância. */
export function nodeNear(s: Shape, p: Pt, tol: number): NodeAt | null {
  let best: NodeAt | null = null, d = tol;
  s.polylines.forEach((pl, k) => pl.points.forEach((q, i) => {
    const w = toWorld(s, q), dist = Math.hypot(w.x - p.x, w.y - p.y);
    if (dist <= d) { d = dist; best = [k, i]; }
  }));
  return best;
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
