// Ferramentas de desenho: retângulo, elipse, polígono e linha, criados arrastando no canvas.
// Tudo vira polilinha em mm, com o canto de cima à esquerda em (0, 0); a posição vai na transformação.

import type { Polyline, Pt } from "./types";

export type DrawTool = "rect" | "ellipse" | "polygon" | "line";
export type Tool = "select" | DrawTool | "text" | "nodes" | "trim" | "corner" | "join" | "bridge" | "measure";
export const isDrawTool = (t: Tool): t is DrawTool => t === "rect" || t === "ellipse" || t === "polygon" || t === "line";
/** Shift: proporção travada (quadrado, círculo) ou ângulo em passos de 15°. Ctrl: retângulo/elipse a partir do centro. */
export type DrawMods = { shift: boolean; fromCenter: boolean };
export type Drawn = { polylines: Polyline[]; x: number; y: number; w: number; h: number };

export const TOOL_NAMES: Record<Tool, string> = { select: "Selecionar", rect: "Retângulo", ellipse: "Elipse", polygon: "Polígono", line: "Linha", text: "Texto", nodes: "Editar linhas", trim: "Tesoura", corner: "Cantos", join: "Emendar", bridge: "Pontes", measure: "Régua" };
export const MIN_SIDES = 3;
export const MAX_SIDES = 64;
/** Menor medida que vale como forma (um clique sem arrastar não desenha nada). */
const MIN_DRAW_MM = 0.1;
/** Erro máximo entre a curva e a polilinha da elipse, em mm. */
const CURVE_TOL_MM = 0.01;

const snap15 = (deg: number) => Math.round(deg / 15) * 15;

/** A forma que o arrasto de `a` até `b` desenha, ou null se ainda for pequena demais. */
export function drawShape(tool: DrawTool, a: Pt, b: Pt, mods: DrawMods, sides = 6): Drawn | null {
  switch (tool) {
    case "rect":
    case "ellipse": {
      const box = dragBox(a, b, mods);
      if (box.w < MIN_DRAW_MM || box.h < MIN_DRAW_MM) return null;
      const pts = tool === "rect" ? rectPoints(box.w, box.h) : ellipsePoints(box.w / 2, box.h / 2);
      return { polylines: [{ points: pts, closed: true }], ...box };
    }
    case "polygon": {
      const r = Math.hypot(b.x - a.x, b.y - a.y);
      if (r < MIN_DRAW_MM) return null;
      // o primeiro vértice aponta para o ponteiro; com Shift, em passos de 15°
      let deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
      if (mods.shift) deg = snap15(deg);
      const n = Math.max(MIN_SIDES, Math.min(MAX_SIDES, Math.round(sides)));
      const pts: Pt[] = [];
      for (let i = 0; i < n; i++) {
        const t = (deg * Math.PI) / 180 + (i * 2 * Math.PI) / n;
        pts.push({ x: a.x + r * clean(Math.cos(t)), y: a.y + r * clean(Math.sin(t)) });
      }
      return place(pts, true);
    }
    case "line": {
      let end = b;
      if (mods.shift) {
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const t = (snap15((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI) * Math.PI) / 180;
        end = { x: a.x + len * clean(Math.cos(t)), y: a.y + len * clean(Math.sin(t)) };
      }
      if (Math.hypot(end.x - a.x, end.y - a.y) < MIN_DRAW_MM) return null;
      return place([a, end], false);
    }
  }
}

/** Caixa do retângulo/elipse: canto a canto, ou do centro com Ctrl; Shift deixa os lados iguais. */
function dragBox(a: Pt, b: Pt, mods: DrawMods) {
  let dx = b.x - a.x, dy = b.y - a.y;
  if (mods.shift) {
    const s = Math.max(Math.abs(dx), Math.abs(dy));
    dx = (dx < 0 ? -1 : 1) * s;
    dy = (dy < 0 ? -1 : 1) * s;
  }
  if (mods.fromCenter) return { x: a.x - Math.abs(dx), y: a.y - Math.abs(dy), w: Math.abs(dx) * 2, h: Math.abs(dy) * 2 };
  return { x: Math.min(a.x, a.x + dx), y: Math.min(a.y, a.y + dy), w: Math.abs(dx), h: Math.abs(dy) };
}

const rectPoints = (w: number, h: number): Pt[] => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];

/** Elipse com pontos suficientes para não se ver o facetado (erro ≤ 0,01 mm), começando à direita. */
export function ellipsePoints(rx: number, ry: number): Pt[] {
  const r = Math.max(rx, ry);
  const n = Math.max(24, Math.min(720, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - CURVE_TOL_MM / r)))));
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i * 2 * Math.PI) / n;
    pts.push({ x: rx + rx * clean(Math.cos(t)), y: ry + ry * clean(Math.sin(t)) });
  }
  return pts;
}

/** Move os pontos para o canto (0, 0) e devolve a posição na transformação. */
function place(pts: Pt[], closed: boolean): Drawn {
  const x = Math.min(...pts.map((p) => p.x)), y = Math.min(...pts.map((p) => p.y));
  const local = pts.map((p) => ({ x: p.x - x, y: p.y - y }));
  return { polylines: [{ points: local, closed }], x, y, w: Math.max(...local.map((p) => p.x)), h: Math.max(...local.map((p) => p.y)) };
}

/** Tira o resto de ponto flutuante de senos e cossenos exatos (0, ±1, ±0,5). */
function clean(v: number) {
  for (const k of [0, 0.5, 1, -0.5, -1]) if (Math.abs(v - k) < 1e-12) return k;
  return v;
}
