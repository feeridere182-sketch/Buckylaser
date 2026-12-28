// Testes de intervalo (uma fileira de quadrados, cada um com uma distância entre linhas) e de foco
// (uma linha longa gravada numa peça inclinada: o ponto mais fino mostra a altura certa da cabeça).

import type { Bridge } from "./bridge";
import { suggestedOverscan } from "./components/CutDialog";
import { type SpeedView, steps } from "./materialTest";
import { type Doc, defaultCut, newLayer } from "./project";
import type { Layer, Shape, TextOutline, TextSpec } from "./types";
import { comma, t as tr } from "./i18n";

type Area = { width_mm: number; height_mm: number; accel_mm_s2: number; max_speed_mm_s: number };
const LABEL_LAYER = 29;
const PAD = 2;
export const MAX_INTERVALS = 10;

export type IntervalSpec = { from: number; to: number; count: number; speed: number; power: number; cell_mm: number; gap_mm: number; labelSpeed: number; labelPower: number };
export const defaultInterval: IntervalSpec = { from: 0.06, to: 0.15, count: 10, speed: 50, power: 50, cell_mm: 10, gap_mm: 3, labelSpeed: 40, labelPower: 40 };

/** `rise_mm`: quanto a ponta direita da peça fica mais alta que a esquerda. */
export type FocusSpec = { length_mm: number; rise_mm: number; marks: number; speed: number; power: number; labelSpeed: number; labelPower: number };
export const defaultFocus: FocusSpec = { length_mm: 100, rise_mm: 10, marks: 11, speed: 40, power: 40, labelSpeed: 40, labelPower: 40 };

const br = (v: number) => String(v).replace(".", comma());
const slow = (speeds: number[], sp: SpeedView, max: number) =>
  speeds.some((v) => v > max) ? `Este aparelho vai até ${br(Number(sp.show(max).toFixed(sp.decimals)))} ${sp.label}.` : null;

export function intervalProblem(t: IntervalSpec, sp: SpeedView, max: number): string | null {
  if (t.from > t.to) return "O valor inicial precisa ser menor que o final.";
  if (new Set(steps(t.from, t.to, t.count, 3)).size < t.count) return "Os intervalos ficaram repetidos: aumente a faixa ou use menos quadrados.";
  return slow([t.speed, t.labelSpeed], sp, max);
}
export const focusProblem = (t: FocusSpec, sp: SpeedView, max: number): string | null => slow([t.speed, t.labelSpeed], sp, max);

/** Altura (mm) em cada marca, contada do meio da linha: + é mais perto da cabeça. */
export const focusHeights = (t: FocusSpec): number[] => steps(-t.rise_mm / 2, t.rise_mm / 2, t.marks, 1).map((v) => v + 0);

type Piece = { layer: number; x: number; y: number; polylines: Shape["polylines"]; text?: TextSpec };

async function writer(bridge: Bridge) {
  const fonts = await bridge.listFonts();
  const family = fonts.includes("Arial") ? "Arial" : fonts[0];
  if (!family) throw "Nenhuma fonte instalada para escrever as legendas.";
  return async (text: string, size_mm: number): Promise<{ spec: TextSpec; out: TextOutline }> => {
    const spec: TextSpec = { text, family, size_mm, bold: false, italic: false, align: "left", letter_spacing_mm: 0, line_spacing: 1 };
    return { spec, out: await bridge.renderText(spec) };
  };
}

function finish(pieces: Piece[], layers: Layer[], label: { speed: number; power: number }, w: number, h: number, d: Area): Doc {
  if (w > d.width_mm || h > d.height_mm) throw `O teste fica com ${Math.ceil(w)} × ${Math.ceil(h)} mm e não cabe na área do aparelho. Diminua as medidas.`;
  const x0 = (d.width_mm - w) / 2, y0 = (d.height_mm - h) / 2, stamp = Date.now().toString(36);
  const labels: Layer = { ...newLayer(LABEL_LAYER), name: "Legendas", cut: { ...defaultCut(), speed_mm_s: label.speed, power_max: label.power } };
  return {
    layers: [labels, ...layers],
    shapes: pieces.map((p, i) => ({ id: `c${stamp}${i}`, layer: p.layer, transform: [1, 0, 0, 1, x0 + p.x, y0 + p.y], polylines: p.polylines, hidden: false, ...(p.text ? { text: p.text } : {}) })),
  };
}

export async function buildInterval(t: IntervalSpec, d: Area, bridge: Bridge): Promise<Doc> {
  const write = await writer(bridge);
  const values = steps(t.from, t.to, t.count, 3), s = t.cell_mm;
  const size = Math.min(2.5, s * 0.3);
  const [title, ...labels] = await Promise.all([write(tr("Intervalo (mm)"), size), ...values.map((v) => write(br(v), size))]);
  const top = title.out.height_mm + PAD + Math.max(...labels.map((l) => l.out.height_mm)) + PAD;
  const pieces: Piece[] = [{ layer: LABEL_LAYER, x: 0, y: 0, polylines: title.out.polylines, text: title.spec }];
  labels.forEach((l, i) => pieces.push({ layer: LABEL_LAYER, x: i * (s + t.gap_mm) + (s - l.out.width_mm) / 2, y: top - PAD - l.out.height_mm, polylines: l.out.polylines, text: l.spec }));
  values.forEach((_, i) => pieces.push({ layer: i, x: i * (s + t.gap_mm), y: top, polylines: [{ closed: true, points: [{ x: 0, y: 0 }, { x: s, y: 0 }, { x: s, y: s }, { x: 0, y: s }] }] }));
  // do mais aberto para o mais fechado: o que queima mais fica por último
  const layers = values.map((v, i): Layer => ({
    ...newLayer(i), name: tr(`Intervalo ${br(v)} mm`), mode: "fill",
    cut: { ...defaultCut(), speed_mm_s: t.speed, power_max: t.power, interval_mm: v, overscan_mm: suggestedOverscan(t.speed, d.accel_mm_s2) },
  })).reverse();
  return finish(pieces, layers, { speed: t.labelSpeed, power: t.labelPower }, Math.max(title.out.width_mm, t.count * (s + t.gap_mm) - t.gap_mm), top + s, d);
}

export async function buildFocus(t: FocusSpec, d: Area, bridge: Bridge): Promise<Doc> {
  const write = await writer(bridge);
  const values = focusHeights(t), pitch = t.length_mm / (t.marks - 1);
  const labels = await Promise.all(values.map((v) => write(v > 0 ? `+${br(v)}` : br(v), Math.min(2.5, pitch * 0.35))));
  const half = Math.max(...labels.map((l) => l.out.width_mm)) / 2, tick = 4;
  const line = (x: number, y: number, dx: number, dy: number, layer: number): Piece => ({ layer, x, y, polylines: [{ closed: false, points: [{ x: 0, y: 0 }, { x: dx, y: dy }] }] });
  const pieces: Piece[] = [line(half, 0, t.length_mm, 0, 0)];
  labels.forEach((l, i) => {
    pieces.push(line(half + i * pitch, 1, 0, tick, LABEL_LAYER));
    pieces.push({ layer: LABEL_LAYER, x: half + i * pitch - l.out.width_mm / 2, y: 1 + tick + 1, polylines: l.out.polylines, text: l.spec });
  });
  const layer: Layer = { ...newLayer(0), name: "Linha de foco", cut: { ...defaultCut(), speed_mm_s: t.speed, power_max: t.power } };
  return finish(pieces, [layer], { speed: t.labelSpeed, power: t.labelPower }, t.length_mm + 2 * half, 1 + tick + 1 + Math.max(...labels.map((l) => l.out.height_mm)), d);
}
