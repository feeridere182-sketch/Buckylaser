// Coisas que seguem um caminho (texto em curva, cópias) e que mudam a forma (deformar, juntar peças).

import { selectionBounds, units, type Doc } from "./project";
import type { Polyline, Pt, Shape } from "./types";

export type Track = { points: Pt[]; closed: boolean; at: number[]; length: number };
const apply = (t: Shape["transform"], p: Pt): Pt => ({ x: t[0] * p.x + t[2] * p.y + t[4], y: t[1] * p.x + t[3] * p.y + t[5] });
const wrap = (v: number, n: number) => ((v % n) + n) % n;

export function track(p: Polyline): Track {
  const points = p.closed ? [...p.points, p.points[0]] : p.points;
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  return { points, closed: p.closed, at, length: at[at.length - 1] };
}
/** Ponto e direção (radianos) a `s` mm do começo. Fora de um caminho aberto, segue reto pela ponta. */
export function along(t: Track, s: number): { p: Pt; dir: number } {
  if (t.closed) s = wrap(s, t.length);
  let i = 1;
  while (i < t.at.length - 1 && (t.at[i] < s || t.at[i] === t.at[i - 1])) i++;
  const a = t.points[i - 1], b = t.points[i], len = t.at[i] - t.at[i - 1] || 1, k = (s - t.at[i - 1]) / len;
  return { p: { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }, dir: Math.atan2(b.y - a.y, b.x - a.x) };
}
/** O mesmo caminho ao contrário; um contorno fechado continua a começar no mesmo ponto. */
const reversed = (p: Polyline): Polyline => ({ ...p, points: p.closed ? [p.points[0], ...p.points.slice(1).reverse()] : [...p.points].reverse() });

/** O caminho de uma forma, em mm do projeto: o contorno mais comprido dela. */
export function pathOf(s: Shape): Polyline | null {
  if (s.image) return null;
  const lines = s.polylines.filter((p) => p.points.length > 1).map((p) => ({ closed: p.closed, points: p.points.map((q) => apply(s.transform, q)) }));
  return lines.map((p) => ({ p, len: track(p).length })).filter((x) => x.len > 1e-6).sort((a, b) => b.len - a.len)[0]?.p ?? null;
}

/** Fração do caminho onde faz sentido começar: o alto de um contorno fechado, o meio de um aberto. */
export function startFraction(p: Polyline): number {
  if (!p.closed) return 0.5;
  const t = track(p), top = Math.min(...t.points.map((q) => q.y));
  // no meio do trecho mais alto (o lado de cima de um retângulo, o alto de um círculo)
  const tops = t.points.map((q, i) => ({ q, s: t.at[i] })).filter(({ q }) => q.y - top < 1e-6 + t.length * 1e-6);
  const mid = (tops[0].q.x + tops[tops.length - 1].q.x) / 2;
  let best = { d: Infinity, s: 0 };
  for (let i = 1; i < t.points.length; i++) {
    const a = t.points[i - 1], b = t.points[i];
    const k = Math.abs(b.x - a.x) < 1e-9 ? 0 : Math.max(0, Math.min(1, (mid - a.x) / (b.x - a.x)));
    const d = Math.hypot(a.x + (b.x - a.x) * k - mid, a.y + (b.y - a.y) * k - top);
    if (d < best.d - 1e-9) best = { d, s: t.at[i - 1] + (t.at[i] - t.at[i - 1]) * k };
  }
  return best.s / t.length;
}

/** Junta os contornos de cada letra: os que dividem mais da metade da largura (o pingo do i, os furos do 8). */
export function letters(lines: Polyline[]): { min: number; max: number; lines: Polyline[] }[] {
  const items = lines.map((l) => ({ min: Math.min(...l.points.map((p) => p.x)), max: Math.max(...l.points.map((p) => p.x)), lines: [l] })).sort((a, b) => b.max - b.min - (a.max - a.min));
  const out: typeof items = [];
  for (const it of items) {
    const host = out.find((o) => Math.min(o.max, it.max) - Math.max(o.min, it.min) >= (it.max - it.min) * 0.5);
    if (host) { host.lines.push(...it.lines); host.min = Math.min(host.min, it.min); host.max = Math.max(host.max, it.max); } else out.push(it);
  }
  return out.sort((a, b) => a.min - b.min);
}

/** `at`: fração do caminho onde fica o meio do texto. `gap_mm`: distância do caminho. `under`: do outro lado dele. */
export type CurveText = { at: number; gap_mm: number; under: boolean };

/** Texto (contornos retos, linha de base em `baseline`) ao longo do caminho, em mm do projeto. */
export function textOnPath(lines: Polyline[], baseline: number, path: Polyline, o: CurveText): Polyline[] {
  let t = track(path), s0 = o.at * t.length;
  // no ponto escolhido o texto lê da esquerda para a direita, qualquer que seja o sentido do desenho
  if (Math.cos(along(t, s0).dir) < 0) { t = track(reversed(path)); s0 = t.length - s0; }
  const xs = lines.flatMap((l) => l.points.map((p) => p.x)), mid = (Math.min(...xs) + Math.max(...xs)) / 2;
  const top = Math.min(...lines.flatMap((l) => l.points.map((p) => p.y)));
  return letters(lines).flatMap((g) => {
    const cx = (g.min + g.max) / 2, { p, dir } = along(t, s0 + cx - mid);
    const cos = Math.cos(dir), sin = Math.sin(dir);
    // por cima, a linha de base fica a `gap` do caminho; por baixo, é o alto das letras
    const ref = o.under ? top - o.gap_mm : baseline + o.gap_mm;
    return g.lines.map((l) => ({ ...l, points: l.points.map((q) => { const x = q.x - cx, y = q.y - ref; return { x: p.x + cos * x - sin * y, y: p.y + sin * x + cos * y }; }) }));
  });
}

/** Lugares das cópias: igualmente espaçados; num caminho aberto a primeira e a última ficam nas pontas. */
export function copyPlaces(path: Polyline, count: number, turn: boolean): { x: number; y: number; deg: number }[] {
  const t = track(path);
  return Array.from({ length: count }, (_, i) => {
    const { p, dir } = along(t, t.closed ? (i * t.length) / count : count === 1 ? t.length / 2 : (i * t.length) / (count - 1));
    return { ...p, deg: turn ? (dir * 180) / Math.PI : 0 };
  });
}

export type Bend = { kind: "arc" | "trapezoid" | "wave"; amount: number };
const MAX_STEP = 1; // mm: uma reta precisa de pontos no meio para poder entortar

/** Deforma as formas dentro da caixa delas. `amount` de -100 a 100. */
export function bend(shapes: Shape[], b: { minX: number; minY: number; maxX: number; maxY: number }, o: Bend): Shape[] {
  const w = b.maxX - b.minX || 1, h = b.maxY - b.minY || 1, k = o.amount / 100;
  const map = (p: Pt): Pt => {
    const u = (p.x - b.minX) / w, v = (p.y - b.minY) / h;
    if (o.kind === "trapezoid") {
      // positivo estreita em cima; negativo, embaixo
      const s = 1 - Math.abs(k) * 0.9 * (k > 0 ? 1 - v : v);
      return { x: b.minX + w * (0.5 + (u - 0.5) * s), y: p.y };
    }
    if (o.kind === "wave") return { x: p.x, y: p.y + (k * h * Math.sin(u * 2 * Math.PI)) / 2 };
    if (Math.abs(k) < 1e-6) return p;
    // arco: a linha do meio vira um pedaço de círculo com o mesmo comprimento (100 % = meia volta)
    const angle = Math.PI * k, r = w / angle, a = (u - 0.5) * angle, rr = r - (p.y - (b.minY + b.maxY) / 2);
    return { x: b.minX + w / 2 + rr * Math.sin(a), y: (b.minY + b.maxY) / 2 + r - rr * Math.cos(a) };
  };
  return shapes.map((s) => {
    if (s.image) return s;
    const polylines = s.polylines.map((l) => {
      const src = l.points.map((q) => apply(s.transform, q)), pts: Pt[] = [];
      src.forEach((p, i) => {
        pts.push(p);
        const q = src[i + 1] ?? (l.closed ? src[0] : null);
        if (!q) return;
        const n = Math.min(500, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / MAX_STEP));
        for (let j = 1; j < n; j++) pts.push({ x: p.x + ((q.x - p.x) * j) / n, y: p.y + ((q.y - p.y) * j) / n });
      });
      return { ...l, points: pts.map(map) };
    });
    const { text: _, ...rest } = s;
    return { ...rest, transform: [1, 0, 0, 1, 0, 0] as Shape["transform"], polylines };
  });
}

export type Nested = { moves: { ids: string[]; x: number; y: number; turn: boolean }[]; left: number; width: number; height: number };

/** Junta as peças em fileiras, da mais alta para a mais baixa. Conta a caixa de cada peça, não o contorno. */
export function nest(doc: Doc, selection: string[], area: { w: number; h: number }, gap: number, rotate: boolean): Nested {
  const items = units(doc, selection).map((u) => {
    const w = u.b.maxX - u.b.minX, h = u.b.maxY - u.b.minY;
    const turn = rotate && h > w && h <= area.w;
    return { ids: u.ids, w: turn ? h : w, h: turn ? w : h, turn };
  }).sort((a, b) => b.h - a.h || b.w - a.w);
  const rows: { y: number; h: number; x: number }[] = [];
  const moves: Nested["moves"] = [];
  let bottom = 0, left = 0, width = 0;
  const E = 1e-6;
  for (const it of items) {
    let row = rows.find((r) => r.x + it.w <= area.w + E && it.h <= r.h + E);
    if (!row) {
      if (it.w > area.w + E || bottom + it.h > area.h + E) { left++; continue; }
      row = { y: bottom, h: it.h, x: 0 };
      rows.push(row);
      bottom += it.h + gap;
    }
    moves.push({ ids: it.ids, x: row.x, y: row.y, turn: it.turn });
    width = Math.max(width, row.x + it.w);
    row.x += it.w + gap;
  }
  return { moves, left, width, height: Math.max(0, bottom - gap) };
}

/** Aplica o resultado de `nest`, a partir do canto (0, 0). As que não couberam ficam onde estão. */
export function applyNest(doc: Doc, n: Nested): Shape[] {
  const by = new Map(n.moves.flatMap((m) => m.ids.map((id) => [id, { m, b: selectionBounds(doc, m.ids)! }] as const)));
  return doc.shapes.map((s) => {
    const f = by.get(s.id);
    if (!f) return s;
    const { m, b } = f, [a, c, d, e, x, y] = s.transform;
    // um quarto de volta: (x, y) -> (maxY - y, x - minX), já no lugar
    const t: Shape["transform"] = m.turn ? [-c, a, -e, d, m.x + b.maxY - y, m.y + x - b.minX] : [a, c, d, e, x - b.minX + m.x, y - b.minY + m.y];
    return { ...s, transform: t };
  });
}
