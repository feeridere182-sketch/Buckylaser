// Encaixe ao arrastar: a caixa da seleção gruda nas bordas e no centro das outras peças e da área.
// Borda só casa com borda e centro com centro: com tudo misturado, a peça grudaria o tempo todo.

import type { Pt } from "./types";
import type { Doc } from "./project";
import { selectionBounds, withGroups } from "./project";

export type Box = { minX: number; minY: number; maxX: number; maxY: number };
/** Linha-guia em mm: x (vertical) ou y (horizontal) fixo, de `from` até `to` no outro eixo. */
export type Guide = { axis: "x" | "y"; at: number; from: number; to: number };

/** Caixas em que a seleção pode grudar: a área da máquina e cada peça (ou grupo) à vista. */
export function snapTargets(doc: Doc, moving: string[], area: { w: number; h: number }, view: Box): Box[] {
  const hiddenLayers = new Set(doc.layers.filter((l) => !l.show).map((l) => l.index));
  const seen = new Set(moving);
  const out: Box[] = [{ minX: 0, minY: 0, maxX: area.w, maxY: area.h }];
  for (const s of doc.shapes) {
    if (seen.has(s.id) || s.hidden || hiddenLayers.has(s.layer)) continue;
    const unit = withGroups(doc, [s.id]);
    unit.forEach((id) => seen.add(id));
    const b = selectionBounds(doc, unit);
    // o que está fora da tela não puxa: a pessoa não veria em que grudou
    if (b && b.maxX >= view.minX && b.minX <= view.maxX && b.maxY >= view.minY && b.minY <= view.maxY) out.push(b);
  }
  return out;
}

const EPS = 1e-6;

/** Correção (mm) para a caixa `b` encostar no alvo mais perto, até `tol` mm em cada eixo, e as guias.
 *  `grid`: passo da grade (mm); só vale no eixo em que nenhuma peça puxou. */
export function snapBox(b: Box, targets: Box[], tol: number, grid?: number): { dx: number; dy: number; guides: Guide[] } {
  const pairs = (t: Box, axis: "x" | "y"): [number, number][] => {
    const [lo, hi, tlo, thi] = axis === "x" ? [b.minX, b.maxX, t.minX, t.maxX] : [b.minY, b.maxY, t.minY, t.maxY];
    return [[lo, tlo], [lo, thi], [hi, tlo], [hi, thi], [(lo + hi) / 2, (tlo + thi) / 2]];
  };
  const best = (axis: "x" | "y") => {
    let d: number | null = null;
    for (const t of targets) for (const [mine, theirs] of pairs(t, axis)) {
      const v = theirs - mine;
      if (Math.abs(v) <= tol && (d === null || Math.abs(v) < Math.abs(d))) d = v;
    }
    return d;
  };
  const toGrid = (...ends: number[]) => {
    if (!grid) return 0;
    const d = ends.map((v) => Math.round(v / grid) * grid - v).reduce((p, q) => (Math.abs(q) < Math.abs(p) ? q : p));
    return Math.abs(d) <= tol ? d : 0;
  };
  const sx = best("x"), sy = best("y");
  const dx = sx ?? toGrid(b.minX, b.maxX), dy = sy ?? toGrid(b.minY, b.maxY);
  // uma guia por posição, comprida o bastante para passar por todas as peças alinhadas nela
  const guides: Guide[] = [];
  for (const [axis, d] of [["x", sx], ["y", sy]] as const) {
    if (d === null) continue;
    for (const t of targets) for (const [mine, theirs] of pairs(t, axis)) {
      if (Math.abs(theirs - mine - d) > EPS) continue;
      const [from, to] = axis === "x"
        ? [Math.min(b.minY + dy, t.minY), Math.max(b.maxY + dy, t.maxY)]
        : [Math.min(b.minX + dx, t.minX), Math.max(b.maxX + dx, t.maxX)];
      const same = guides.find((g) => g.axis === axis && Math.abs(g.at - theirs) <= EPS);
      if (same) { same.from = Math.min(same.from, from); same.to = Math.max(same.to, to); } else guides.push({ axis, at: theirs, from, to });
    }
  }
  return { dx, dy, guides };
}

/** O mesmo para um ponto só (canto que está sendo desenhado ou esticado). */
export function snapPoint(p: Pt, targets: Box[], tol: number, grid?: number): { p: Pt; guides: Guide[] } {
  const s = snapBox({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, targets, tol, grid);
  return { p: { x: p.x + s.dx, y: p.y + s.dy }, guides: s.guides };
}
