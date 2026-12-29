// Pontes postas à mão: onde o corte para, para a peça não cair. O núcleo abre os vãos (dash.rs);
// aqui fica pôr, achar e desenhar.

import type { Bridge, Pt, Shape } from "./types";
import { edgeNear, toLocal, toWorld } from "./nodes";

export const MAX_BRIDGE_MM = 20;
/** Mais longe que isso da linha, a ponte ficou para trás numa mudança e não vale mais. */
const ON_LINE_MM = 0.05;

/** O pedaço de linha que a ponte deixa sem cortar, em mm do projeto; null se a linha não passa mais ali. */
export function gapOf(s: Shape, b: Bridge): { path: Pt[]; length: number; k: number } | null {
  const c = toWorld(s, b), e = edgeNear(s, c, ON_LINE_MM);
  if (!e) return null;
  const pl = s.polylines[e.at[0]], w = pl.points.map((q) => toWorld(s, q)), n = w.length, total = pl.closed ? n : n - 1;
  let length = 0;
  for (let i = 0; i < total; i++) length += Math.hypot(w[(i + 1) % n].x - w[i].x, w[(i + 1) % n].y - w[i].y);
  const walk = (dir: 1 | -1) => {
    const out: Pt[] = [];
    let at = e.p, left = b.w / 2, i = dir > 0 ? e.at[1] + 1 : e.at[1];
    for (let g = 0; g <= n && left > 0; g++, i += dir) {
      if (!pl.closed && (i < 0 || i >= n)) break;
      const q = w[((i % n) + n) % n], L = Math.hypot(q.x - at.x, q.y - at.y);
      if (L >= left) { out.push({ x: at.x + ((q.x - at.x) * left) / L, y: at.y + ((q.y - at.y) * left) / L }); break; }
      out.push(q);
      left -= L;
      at = q;
    }
    return out;
  };
  return { path: [...walk(-1).reverse(), e.p, ...walk(1)], length, k: e.at[0] };
}

/** Põe uma ponte; texto com o motivo quando o desenho é pequeno demais para ela. */
export function addBridge(s: Shape, p: Pt, w: number): Shape | string {
  const b: Bridge = { ...toLocal(s, p), w }, g = gapOf(s, b);
  if (!g) return s;
  const old = (s.bridges ?? []).filter((x) => gapOf(s, x)); // as que ficaram para trás saem
  const used = old.reduce((n, x) => n + (gapOf(s, x)!.k === g.k ? x.w : 0), w);
  // o núcleo não aceita pontes em mais da metade de um contorno
  if (used > g.length / 2) return "Este contorno é pequeno para mais pontes desse tamanho.";
  return { ...s, bridges: [...old, b] };
}
export function dropBridge(s: Shape, i: number): Shape {
  const { bridges, ...rest } = s, left = (bridges ?? []).filter((_, k) => k !== i);
  return left.length ? { ...rest, bridges: left } : rest;
}
