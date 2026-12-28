// Limpar linhas: apaga as repetidas (o laser passaria duas vezes) e junta pontas soltas, fechando desenhos.
// Só mexe dentro de cada camada: a mesma linha em duas camadas costuma ser de propósito (gravar e depois cortar).

import type { Doc } from "./project";
import type { Pt, Shape } from "./types";

export type CleanupOptions = { duplicates: boolean; join: boolean; gap_mm: number };
export type Cleaned = {
  /** Todas as formas do documento, já limpas. */
  shapes: Shape[];
  removed: number;
  /** Emendas entre linhas diferentes e desenhos que passaram a fechar. */
  joined: number;
  closed: number;
  /** Em mm do projeto, para a prévia: linhas apagadas, linhas emendadas ou fechadas e pontas que continuam soltas. */
  removedLines: Pt[][];
  changedLines: Pt[][];
  openEnds: Pt[];
};

/** Linhas a menos disso uma da outra são a mesma, para o laser. */
const SAME_MM = 0.05;
type Piece = { shape: number; order: number; pts: Pt[]; closed: boolean; len: number; x0: number; y0: number; x1: number; y1: number; changed: boolean };

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const ring = (p: Piece) => (p.closed ? [...p.pts, p.pts[0]] : p.pts);

function piece(shape: number, order: number, pts: Pt[], closed: boolean, changed = false): Piece {
  let len = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  pts.forEach((p, i) => {
    if (i) len += dist(pts[i - 1], p);
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  });
  if (closed) len += dist(pts[pts.length - 1], pts[0]);
  return { shape, order, pts, closed, len, x0, y0, x1, y1, changed };
}

/** Todo ponto (e meio de trecho) de `a` está em cima de `b`? Procura a partir do último trecho achado. */
function lies(a: Pt[], b: Pt[]) {
  const n = b.length - 1;
  if (n < 1) return a.every((p) => dist(p, b[0]) <= SAME_MM);
  let hint = 0;
  const on = (p: Pt) => {
    for (let k = 0; k < n; k++) {
      // 0, +1, -1, +2, -2...: num traço igual, o trecho certo está logo ao lado
      const step = k % 2 ? (k + 1) / 2 : -k / 2;
      const i = (((hint + step) % n) + n) % n;
      const u = b[i], v = b[i + 1], dx = v.x - u.x, dy = v.y - u.y, l2 = dx * dx + dy * dy;
      const t = l2 ? Math.min(1, Math.max(0, ((p.x - u.x) * dx + (p.y - u.y) * dy) / l2)) : 0;
      if (Math.hypot(p.x - u.x - dx * t, p.y - u.y - dy * t) <= SAME_MM) { hint = i; return true; }
    }
    return false;
  };
  return a.every((p, i) => on(p) && (i === 0 || on({ x: (p.x + a[i - 1].x) / 2, y: (p.y + a[i - 1].y) / 2 })));
}

function same(a: Piece, b: Piece) {
  const near = (u: number, v: number) => Math.abs(u - v) <= SAME_MM;
  if (!near(a.x0, b.x0) || !near(a.y0, b.y0) || !near(a.x1, b.x1) || !near(a.y1, b.y1)) return false;
  if (Math.abs(a.len - b.len) > 4 * SAME_MM + 0.02 * a.len) return false;
  const p = ring(a), q = ring(b);
  return lies(p, q) && lies(q, p);
}

/** Separa as repetidas; de cada conjunto fica a primeira. */
function dedupe(pieces: Piece[]) {
  const byX = [...pieces].sort((a, b) => a.x0 - b.x0);
  const gone = new Set<Piece>();
  byX.forEach((a, i) => {
    for (let j = i + 1; j < byX.length && byX[j].x0 - a.x0 <= SAME_MM && !gone.has(a); j++) {
      const b = byX[j];
      if (!gone.has(b) && same(a, b)) gone.add(a.order < b.order ? b : a);
    }
  });
  return gone;
}

/** Emenda as pontas mais próximas primeiro, até `gap` mm. Devolve as linhas prontas. */
function joinEnds(open: Piece[], gap: number) {
  // ponta 2i = começo da linha i; 2i + 1 = fim dela; a outra ponta da mesma linha é `e ^ 1`
  const at = (e: number) => { const p = open[e >> 1].pts; return e & 1 ? p[p.length - 1] : p[0]; };
  const byX = Array.from({ length: open.length * 2 }, (_, e) => e).sort((a, b) => at(a).x - at(b).x);
  const pairs: { a: number; b: number; d: number }[] = [];
  byX.forEach((a, i) => {
    for (let j = i + 1; j < byX.length && at(byX[j]).x - at(a).x <= gap; j++) {
      const d = dist(at(a), at(byX[j]));
      if (d <= gap) pairs.push({ a, b: byX[j], d });
    }
  });
  pairs.sort((p, q) => p.d - q.d);

  // `root` diz a que corrente cada linha pertence; tamanho e pontos ficam somados na raiz
  const root = open.map((_, i) => i), len = open.map((p) => p.len), points = open.map((p) => p.pts.length);
  const find = (i: number) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  const link = new Map<number, number>();
  let joined = 0, closed = 0;
  for (const { a, b, d } of pairs) {
    if (link.has(a) || link.has(b)) continue;
    const p = find(a >> 1), q = find(b >> 1);
    if (p === q) {
      // um risco menor que a própria folga não é um desenho aberto
      if (points[p] < 3 || len[p] <= 2 * gap) continue;
      closed++;
    } else {
      root[q] = p; len[p] += len[q] + d; points[p] += points[q];
      joined++;
    }
    link.set(a, b); link.set(b, a);
  }

  const seen = new Set<number>();
  const done = open.flatMap((first, i) => {
    if (seen.has(i)) return [];
    // volta até a ponta solta da corrente (ou dá a volta inteira, se ela fecha)
    let e = 2 * i;
    for (let k = link.get(e); k !== undefined && (k ^ 1) !== 2 * i; k = link.get(e)) e = k ^ 1;
    const loop = link.has(e);
    let pts: Pt[] = [], host = first, parts = 0;
    for (let k: number | undefined = e; k !== undefined && !seen.has(k >> 1); k = link.get(k ^ 1)) {
      const p = open[k >> 1];
      seen.add(k >> 1);
      parts++;
      if (p.order < host.order) host = p;
      const next = k & 1 ? [...p.pts].reverse() : p.pts;
      for (const [n, q] of next.entries()) if (n || !pts.length || dist(pts[pts.length - 1], q) > 1e-6) pts.push(q);
    }
    if (loop && dist(pts[0], pts[pts.length - 1]) <= 1e-6) pts = pts.slice(0, -1);
    return [parts > 1 || loop ? piece(host.shape, host.order, pts, loop, true) : first];
  });
  return { done, joined, closed };
}

/** Limpa as formas de `ids` (todas, se vazio). Imagens e formas escondidas ficam como estão; textos só saem inteiros. */
export function cleanup(doc: Doc, ids: string[], o: CleanupOptions): Cleaned {
  const pick = new Set(ids);
  const layers = new Map<number, Piece[]>();
  const touched = new Set<number>();
  let order = 0;
  // os textos vêm primeiro: entre um texto e um desenho igual, fica o texto, que ainda dá para editar
  const queue = doc.shapes.map((s, i) => ({ s, i })).sort((a, b) => Number(!!b.s.text) - Number(!!a.s.text) || a.i - b.i);
  for (const { s, i } of queue) {
    const [a, b, c, d, e, f] = s.transform;
    if (s.image || s.hidden || (pick.size && !pick.has(s.id)) || Math.abs(a * d - b * c) < 1e-12) continue;
    touched.add(i);
    const list = layers.get(s.layer) ?? [];
    for (const p of s.polylines) if (p.points.length) list.push(piece(i, order++, p.points.map((q) => ({ x: a * q.x + c * q.y + e, y: b * q.x + d * q.y + f })), p.closed));
    layers.set(s.layer, list);
  }

  const removed: Piece[] = [], kept: Piece[] = [];
  let joined = 0, closed = 0;
  for (let list of layers.values()) {
    const clean = () => {
      if (!o.duplicates) return;
      const gone = dedupe(list);
      const total = new Map<number, number>(), out = new Map<number, number>();
      for (const p of list) { total.set(p.shape, (total.get(p.shape) ?? 0) + 1); if (gone.has(p)) out.set(p.shape, (out.get(p.shape) ?? 0) + 1); }
      list = list.filter((p) => {
        const drop = gone.has(p) && (!doc.shapes[p.shape].text || out.get(p.shape) === total.get(p.shape));
        if (drop) removed.push(p);
        return !drop;
      });
    };
    clean();
    if (o.join) {
      const loose = (p: Piece) => !p.closed && p.pts.length > 1 && !doc.shapes[p.shape].text;
      const r = joinEnds(list.filter(loose), o.gap_mm);
      list = [...list.filter((p) => !loose(p)), ...r.done];
      joined += r.joined; closed += r.closed;
      if (r.joined || r.closed) clean(); // quatro riscos em cima de um quadrado só ficam iguais a ele depois de juntos
    }
    kept.push(...list);
  }

  const byShape = new Map<number, Piece[]>();
  for (const p of kept.sort((a, b) => a.order - b.order)) byShape.set(p.shape, [...(byShape.get(p.shape) ?? []), p]);
  const shapes = !removed.length && !joined && !closed ? doc.shapes : doc.shapes.flatMap((s, i) => {
    if (!touched.has(i)) return [s];
    const mine = byShape.get(i);
    if (!mine) return [];
    if (mine.length === s.polylines.length && mine.every((p) => !p.changed)) return [s];
    const [a, b, c, d, e, f] = s.transform, det = a * d - b * c;
    const local = (q: Pt) => ({ x: (d * (q.x - e) - c * (q.y - f)) / det, y: (-b * (q.x - e) + a * (q.y - f)) / det });
    return [{ ...s, polylines: mine.map((p) => ({ points: p.pts.map(local), closed: p.closed })) }];
  });
  return {
    shapes, removed: removed.length, joined, closed,
    removedLines: removed.map(ring),
    changedLines: kept.filter((p) => p.changed).map(ring),
    openEnds: kept.filter((p) => !p.closed && p.pts.length > 1).flatMap((p) => [p.pts[0], p.pts[p.pts.length - 1]]),
  };
}
