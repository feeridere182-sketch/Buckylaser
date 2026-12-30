// A simulação: o trabalho no tempo, como o núcleo entrega em `PlanSummary.segments`.

import type { Pt } from "./types";

/** Números por trecho: x1, y1, x2, y2, tipo (0 corte, 1 deslocamento, 2 linha de imagem), começo e fim em segundos. */
export const STRIDE = 7;

export const totalSeconds = (s: number[]) => (s.length ? s[s.length - 1] : 0);

/** Primeiro trecho que ainda não terminou no instante `t` (em trechos; igual ao total se tudo acabou). */
export function indexAt(s: number[], t: number): number {
  let lo = 0, hi = s.length / STRIDE;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid * STRIDE + 6] > t) hi = mid; else lo = mid + 1;
  }
  return lo;
}

/** Quanto do trecho `i` já foi no instante `t`, de 0 a 1. */
export function done(s: number[], i: number, t: number): number {
  const a = s[i * STRIDE + 5], b = s[i * STRIDE + 6];
  return t >= b ? 1 : t <= a ? 0 : (t - a) / (b - a);
}

/** Onde a cabeça está no instante `t`, e se o laser está aceso. */
export function headAt(s: number[], t: number): (Pt & { on: boolean }) | null {
  const n = s.length / STRIDE;
  if (!n) return null;
  const i = Math.min(indexAt(s, t), n - 1), k = i * STRIDE;
  if (t < s[k + 5] && i > 0) {
    // no vão entre dois trechos, apagado
    const from = s[k - 1], f = s[k + 5] > from ? (t - from) / (s[k + 5] - from) : 1, x = s[k - STRIDE + 2], y = s[k - STRIDE + 3];
    return { x: x + (s[k] - x) * f, y: y + (s[k + 1] - y) * f, on: false };
  }
  const f = done(s, i, t);
  return { x: s[k] + (s[k + 2] - s[k]) * f, y: s[k + 1] + (s[k + 3] - s[k + 1]) * f, on: s[k + 4] !== 1 && t < s[k + 6] };
}

const NEAR_MM = 0.3; // a que distância do caminho a cabeça conta como em cima dele

/** O instante em que a cabeça de verdade está, sabendo que já passou de `t`. Procura para a frente, até `upTo`, e
 *  fica com a primeira passagem pelo ponto: a mesma linha pode voltar em outra passada. null = fora do caminho. */
export function track(s: number[], t: number, p: Pt, upTo: number): number | null {
  const n = s.length / STRIDE;
  let best: { i: number; d: number; t: number } | null = null;
  for (let i = indexAt(s, t); i < n && s[i * STRIDE + 5] <= upTo; i++) {
    if (best && i - best.i > 3) break;
    const k = i * STRIDE, dx = s[k + 2] - s[k], dy = s[k + 3] - s[k + 1], L = dx * dx + dy * dy;
    const f = Math.min(1, Math.max(done(s, i, t), L ? ((p.x - s[k]) * dx + (p.y - s[k + 1]) * dy) / L : 0));
    const d = Math.hypot(s[k] + dx * f - p.x, s[k + 1] + dy * f - p.y);
    if (d <= NEAR_MM && (!best || d < best.d - 1e-3)) best = { i, d, t: s[k + 5] + (s[k + 6] - s[k + 5]) * f };
  }
  return best && best.t;
}
