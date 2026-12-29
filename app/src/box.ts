// Caixa de encaixe: os lados com dentes, no tamanho exato. A largura do corte não entra aqui: a camada compensa.

import type { Polyline, Pt } from "./types";

export type BoxSpec = {
  width: number; height: number; depth: number;
  /** espessura da madeira */ t: number;
  /** largura desejada de cada dente */ finger: number;
  lid: boolean;
  /** as medidas são do espaço de dentro */ inside: boolean;
};
export type Panel = { name: "front" | "back" | "left" | "right" | "bottom" | "lid"; w: number; h: number; line: Polyline };

/** Borda: `n` pedaços; os pares ficam por fora (`out`) ou afundados na espessura. Sem dentes: n = 1, por fora. */
type Edge = { n: number; out: boolean };
const FLAT: Edge = { n: 1, out: true };

/** Um lado, no sentido do relógio a partir do canto de cima à esquerda. */
function panel(w: number, h: number, t: number, edges: [top: Edge, right: Edge, bottom: Edge, left: Edge]): Polyline {
  const depth = (e: Edge, i: number) => ((i % 2 === 0) === e.out ? 0 : t);
  const place: ((s: number, d: number) => Pt)[] = [(s, d) => ({ x: s, y: d }), (s, d) => ({ x: w - d, y: s }), (s, d) => ({ x: w - s, y: h - d }), (s, d) => ({ x: d, y: h - s })];
  const pts: Pt[] = [];
  edges.forEach((e, k) => {
    const L = k % 2 ? h : w, before = edges[(k + 3) % 4], after = edges[(k + 1) % 4];
    for (let i = 0; i < e.n; i++) {
      // nas pontas, o canto pertence a quem estiver mais fundo dos dois
      const a = i === 0 ? depth(before, before.n - 1) : (L * i) / e.n, b = i === e.n - 1 ? L - depth(after, 0) : (L * (i + 1)) / e.n;
      pts.push(place[k](a, depth(e, i)), place[k](b, depth(e, i)));
    }
  });
  return { closed: true, points: pts.filter((p, i) => { const q = pts[(i + pts.length - 1) % pts.length]; return Math.hypot(p.x - q.x, p.y - q.y) > 1e-9; }) };
}

/** Os lados da caixa, ou o motivo de não dar. */
export function buildBox(s: BoxSpec): { panels: Panel[]; w: number; h: number; d: number } | string {
  const add = s.inside ? 2 * s.t : 0, W = s.width + add, D = s.depth + add, H = s.height + (s.inside ? s.t * (s.lid ? 2 : 1) : 0);
  if (Math.min(W, D, H) < 3.3 * s.t) return "A caixa é pequena demais para esta espessura.";
  // número ímpar de dentes, nenhum mais estreito que a espessura
  const n = (L: number) => { let k = Math.max(3, Math.round(L / s.finger)); if (k % 2 === 0) k += k * s.finger < L ? 1 : -1; while (k > 3 && L / k < s.t * 1.1) k -= 2; return k; };
  const nw = n(W), nd = n(D), nh = n(H);
  const top = (k: number): Edge => (s.lid ? { n: k, out: true } : FLAT);
  // frente e fundo têm os dentes dos cantos; os lados encaixam entre eles; base e tampa entram nos vãos de todos
  const front = panel(W, H, s.t, [top(nw), { n: nh, out: true }, { n: nw, out: true }, { n: nh, out: true }]);
  const side = panel(D, H, s.t, [top(nd), { n: nh, out: false }, { n: nd, out: true }, { n: nh, out: false }]);
  const base = panel(W, D, s.t, [{ n: nw, out: false }, { n: nd, out: false }, { n: nw, out: false }, { n: nd, out: false }]);
  const panels: Panel[] = [
    { name: "front", w: W, h: H, line: front }, { name: "back", w: W, h: H, line: front },
    { name: "left", w: D, h: H, line: side }, { name: "right", w: D, h: H, line: side },
    { name: "bottom", w: W, h: D, line: base }, ...(s.lid ? [{ name: "lid" as const, w: W, h: D, line: base }] : []),
  ];
  return { panels, w: W, h: H, d: D };
}
