// Texturas para encher uma forma, e os cortes que deixam a madeira flexível.

import type { Polyline, Pt } from "./types";

export type PatternKind = "hex" | "brick" | "wave" | "diamond" | "grid" | "hinge";
export type Hinge = { cut: number; gap: number; step: number; /** cortes deitados em vez de em pé */ flat: boolean };
type Area = { x: number; y: number; w: number; h: number };

const seg = (...p: number[]): Polyline => ({ closed: false, points: Array.from({ length: p.length / 2 }, (_, i) => ({ x: p[2 * i], y: p[2 * i + 1] })) });
const upto = (n: number, f: (i: number) => Polyline[]) => Array.from({ length: Math.max(0, Math.ceil(n)) }, (_, i) => f(i)).flat();

/** O padrão cobrindo a área toda, centrado nela. Nenhuma linha se repete. */
export function patternLines(kind: PatternKind, size: number, a: Area, hinge: Hinge): Polyline[] {
  const cx = a.x + a.w / 2, cy = a.y + a.h / 2;
  /** começo de uma série de passo `p` que passa pelo centro e cobre desde `from` */
  const start = (c: number, from: number, p: number) => c - Math.ceil((c - from) / p + 1) * p;
  const x1 = a.x + a.w, y1 = a.y + a.h;
  if (kind === "hinge") {
    const { cut, gap, step, flat } = hinge, P = cut + gap;
    const [u0, u1, v0, v1, uc, vc] = flat ? [a.y, y1, a.x, x1, cy, cx] : [a.x, x1, a.y, y1, cx, cy];
    const cols = Math.max(1, Math.floor((u1 - u0) / step) - 1), first = uc - ((cols - 1) / 2) * step;
    return upto(cols, (i) => {
      const u = first + i * step, from = start(vc + (i % 2 ? P / 2 : 0), v0, P);
      return upto((v1 - from) / P + 1, (j) => {
        const p = from + j * P - cut / 2, q = p + cut;
        return q < v0 || p > v1 ? [] : [flat ? seg(p, u, q, u) : seg(u, p, u, q)];
      });
    });
  }
  if (kind === "hex") {
    const s = size / Math.sqrt(3), x0 = start(cx, a.x, size), y0 = start(cy, a.y, 3 * s), cols = (x1 - x0) / size + 2;
    return upto((y1 - y0) / (1.5 * s) + 2, (r) => {
      const y = y0 + r * 1.5 * s, x = x0 + (r % 2 ? size / 2 : 0);
      const top: Pt[] = Array.from({ length: Math.ceil(cols) * 2 + 1 }, (_, i) => ({ x: x + (i * size) / 2, y: y - (i % 2 ? s : s / 2) }));
      return [{ closed: false, points: top }, ...upto(cols, (c) => [seg(x + c * size, y - s / 2, x + c * size, y + s / 2)])];
    });
  }
  if (kind === "wave") {
    const x0 = start(cx, a.x, size * 2), y0 = start(cy, a.y, size), n = Math.ceil(((x1 - x0) / (size * 2) + 1) * 24);
    return upto((y1 - y0) / size + 2, (r) => [{ closed: false, points: Array.from({ length: n + 1 }, (_, i) => ({ x: x0 + (i * size) / 12, y: y0 + r * size + (size / 3) * Math.sin((i * Math.PI) / 12) })) }]);
  }
  if (kind === "diamond") {
    const step = size * Math.SQRT2, R = a.w + a.h, x0 = start(cx, cx - R / 2 - a.h, step);
    return upto((cx + R / 2 + a.h - x0) / step + 1, (i) => { const x = x0 + i * step; return [seg(x - a.h / 2, a.y, x + a.h / 2, y1), seg(x + a.h / 2, a.y, x - a.h / 2, y1)]; });
  }
  const bw = kind === "brick" ? size * 2 : size, x0 = start(cx, a.x, bw), y0 = start(cy, a.y, size * 2);
  const rows = upto((y1 - y0) / size + 1, (r) => [seg(a.x - 1, y0 + r * size, x1 + 1, y0 + r * size)]);
  if (kind === "grid") return [...rows, ...upto((x1 - x0) / size + 1, (c) => [seg(x0 + c * size, a.y - 1, x0 + c * size, y1 + 1)])];
  return [...rows, ...upto((y1 - y0) / size + 1, (r) => upto((x1 - x0) / bw + 1, (c) => { const x = x0 + c * bw + (r % 2 ? bw / 2 : 0); return [seg(x, y0 + r * size, x, y0 + (r + 1) * size)]; }))];
}

/** Só a parte das linhas que cai dentro da região (furos ficam de fora). */
export function clipInside(lines: Polyline[], region: Polyline[]): Polyline[] {
  const E = region.flatMap((p) => p.points.map((a, i) => [a, p.points[(i + 1) % p.points.length]] as const)).filter(([a, b]) => a.x !== b.x || a.y !== b.y);
  const inside = (p: Pt) => { let c = false; for (const [a, b] of E) if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c; return c; };
  const out: Polyline[] = [];
  for (const l of lines) {
    let run: Pt[] | null = null;
    const n = l.points.length;
    for (let i = 0; i < (l.closed ? n : n - 1); i++) {
      const a = l.points[i], b = l.points[(i + 1) % n], rx = b.x - a.x, ry = b.y - a.y, ts = [0, 1];
      const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
      for (const [c, d] of E) {
        if ((c.x < x0 && d.x < x0) || (c.x > x1 && d.x > x1) || (c.y < y0 && d.y < y0) || (c.y > y1 && d.y > y1)) continue;
        const sx = d.x - c.x, sy = d.y - c.y, det = rx * sy - ry * sx;
        if (Math.abs(det) < 1e-12) continue;
        const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / det, u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / det;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
      }
      ts.sort((p, q) => p - q);
      for (let j = 1; j < ts.length; j++) {
        if (ts[j] - ts[j - 1] < 1e-9) continue;
        const at = (t: number) => ({ x: a.x + rx * t, y: a.y + ry * t });
        if (!inside(at((ts[j] + ts[j - 1]) / 2))) { run = null; continue; }
        if (!run) out.push({ closed: false, points: (run = [at(ts[j - 1])]) });
        run.push(at(ts[j]));
      }
    }
  }
  // farelos na borda não valem uma parada do laser
  return out.filter((p) => p.points.some((q) => Math.hypot(q.x - p.points[0].x, q.y - p.points[0].y) > 0.05));
}
