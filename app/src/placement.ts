// Contas de posição entre a área de trabalho (projeto: origem em cima à esquerda, Y para baixo)
// e a máquina (origem no canto do aparelho). Espelho de `to_machine` e `place` em core/src/gcode.rs.

import type { Anchor, Bounds, Device, Placement, Pt } from "./types";

export const ANCHORS: Anchor[] = ["top_left", "top", "top_right", "left", "center", "right", "bottom_left", "bottom", "bottom_right"];
export const anchorLabel: Record<Anchor, string> = {
  top_left: "em cima à esquerda", top: "em cima, no meio", top_right: "em cima à direita",
  left: "à esquerda, no meio", center: "no centro", right: "à direita, no meio",
  bottom_left: "embaixo à esquerda", bottom: "embaixo, no meio", bottom_right: "embaixo à direita",
};

const fractions: Record<Anchor, [number, number]> = {
  top_left: [0, 0], top: [0.5, 0], top_right: [1, 0],
  left: [0, 0.5], center: [0.5, 0.5], right: [1, 0.5],
  bottom_left: [0, 1], bottom: [0.5, 1], bottom_right: [1, 1],
};

/** Projeto → máquina. A conversão é a própria inversa. */
export function toMachine(p: Pt, d: Device): Pt {
  const right = d.origin_corner.endsWith("right"), front = d.origin_corner.startsWith("front");
  return { x: right ? d.width_mm - p.x : p.x, y: front ? d.height_mm - p.y : p.y };
}
export const toProject = toMachine;

/** Seta na tela (dx, dy em pixels: direita e para baixo positivos) → deslocamento na máquina. */
export function screenToMachineDelta(dx: number, dy: number, d: Device): [number, number] {
  const right = d.origin_corner.endsWith("right"), front = d.origin_corner.startsWith("front");
  return [right ? -dx : dx, front ? -dy : dy];
}

/** Deslocamento (máquina) que o Start From aplica, ou uma mensagem dizendo o que falta. */
export function placementOffset(b: Bounds | null, d: Device, pl: Placement): Pt | string {
  if (b && d.rotary?.enabled && pl.start_from === "absolute") return "Com o rotativo ligado, o trabalho parte da cabeça: em Começar de, escolha a posição atual ou a origem marcada.";
  if (!b || pl.start_from === "absolute") return { x: 0, y: 0 };
  if (!pl.reference) {
    return pl.start_from === "current_position"
      ? "A posição atual da cabeça ainda não é conhecida. Conecte a máquina e espere o status."
      : "Ainda não há origem do usuário. Mova a cabeça até o ponto e clique em Marcar origem.";
  }
  const [fx, fy] = fractions[pl.anchor];
  const a = toMachine({ x: b.min.x + fx * (b.max.x - b.min.x), y: b.min.y + fy * (b.max.y - b.min.y) }, d);
  return { x: pl.reference[0] - a.x, y: pl.reference[1] - a.y };
}

/** Caixa do trabalho na máquina, já deslocada: [mínimo, máximo]. */
export function machineBox(b: Bounds, d: Device, off: Pt): [Pt, Pt] {
  const a = toMachine(b.min, d), c = toMachine(b.max, d);
  return [
    { x: Math.min(a.x, c.x) + off.x, y: Math.min(a.y, c.y) + off.y },
    { x: Math.max(a.x, c.x) + off.x, y: Math.max(a.y, c.y) + off.y },
  ];
}

/** Onde o trabalho vai rodar, em coordenadas do projeto (para desenhar no canvas). */
export function placedBoundsInProject(b: Bounds, d: Device, off: Pt): Bounds {
  const [lo, hi] = machineBox(b, d, off);
  const p = toProject(lo, d), q = toProject(hi, d);
  return { min: { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y) }, max: { x: Math.max(p.x, q.x), y: Math.max(p.y, q.y) } };
}

export function fitsMachine(lo: Pt, hi: Pt, d: Device): boolean {
  const e = 1e-6;
  return lo.x >= -e && lo.y >= -e && hi.x <= d.width_mm + e && hi.y <= d.height_mm + e;
}
