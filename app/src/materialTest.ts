// Teste de material: grade de quadrados em que cada linha tem uma velocidade e cada coluna uma
// potência. Cada quadrado é uma camada própria, então clicar nele mostra os valores no painel e
// "Materiais…" guarda. As legendas ficam na última camada e gravam primeiro.

import type { Bridge } from "./bridge";
import { type Doc, defaultCut, newLayer } from "./project";
import type { Layer, Shape, TextOutline, TextSpec } from "./types";
import { suggestedOverscan } from "./components/CutDialog";
import { comma } from "./i18n";

/** 25 quadrados + legendas cabem nas 30 camadas. */
export const MAX_SIDE = 5;
const LABEL_LAYER = 29;
const PAD = 2;

export type TestSpec = {
  mode: "fill" | "line";
  rows: number; cols: number;
  /** mm/s */
  speedMin: number; speedMax: number;
  /** % */
  powerMin: number; powerMax: number;
  passes: number;
  cell_mm: number; gap_mm: number; interval_mm: number;
  labelSpeed: number; labelPower: number;
};
export type SpeedView = { label: string; show: (v: number) => number; read: (v: number) => number; decimals: number };

export const defaultTest = (mode: TestSpec["mode"]): TestSpec => ({
  mode, rows: 5, cols: 5,
  ...(mode === "fill" ? { speedMin: 20, speedMax: 100, powerMin: 20, powerMax: 100 } : { speedMin: 2, speedMax: 10, powerMin: 60, powerMax: 100 }),
  passes: 1, cell_mm: 8, gap_mm: 3, interval_mm: 0.1, labelSpeed: 40, labelPower: 40,
});

/** n valores espaçados por igual, já arredondados como a legenda mostra: o que está escrito é o que grava. */
export function steps(min: number, max: number, n: number, decimals: number): number[] {
  return Array.from({ length: n }, (_, i) => Number((n === 1 ? min : min + ((max - min) * i) / (n - 1)).toFixed(decimals)));
}
const br = (v: number) => String(v).replace(".", comma());

/** Motivo para não gerar, ou null. */
export function testProblem(t: TestSpec, sp: SpeedView, maxSpeed: number): string | null {
  if (t.speedMin > t.speedMax || t.powerMin > t.powerMax) return "O valor inicial precisa ser menor que o final.";
  if (t.speedMax > maxSpeed) return `Este aparelho vai até ${br(Number(sp.show(maxSpeed).toFixed(sp.decimals)))} ${sp.label}.`;
  const dup = (v: number[]) => new Set(v).size < v.length;
  if (dup(steps(sp.show(t.speedMin), sp.show(t.speedMax), t.rows, sp.decimals))) return "As velocidades ficaram repetidas: aumente a faixa ou use menos linhas.";
  if (dup(steps(t.powerMin, t.powerMax, t.cols, 1))) return "As potências ficaram repetidas: aumente a faixa ou use menos colunas.";
  return null;
}

export async function buildTest(t: TestSpec, sp: SpeedView, device: { width_mm: number; height_mm: number; accel_mm_s2: number }, bridge: Bridge): Promise<Doc> {
  const fonts = await bridge.listFonts();
  const family = fonts.includes("Arial") ? "Arial" : fonts[0];
  if (!family) throw "Nenhuma fonte instalada para escrever as legendas.";
  const text = async (s: string, size_mm: number): Promise<{ spec: TextSpec; out: TextOutline }> => {
    const spec: TextSpec = { text: s, family, size_mm, bold: false, italic: false, align: "left", letter_spacing_mm: 0, line_spacing: 1 };
    return { spec, out: await bridge.renderText(spec) };
  };
  const speeds = steps(sp.show(t.speedMin), sp.show(t.speedMax), t.rows, sp.decimals);
  const powers = steps(t.powerMin, t.powerMax, t.cols, 1);
  const size = Math.min(2.5, t.cell_mm * 0.35);
  const [title, rowT, colT] = await Promise.all([
    text(`${sp.label} x %${t.passes > 1 ? ` (${t.passes}x)` : ""}`, size),
    Promise.all(speeds.map((v) => text(br(v), size))),
    Promise.all(powers.map((v) => text(br(v), size))),
  ]);

  const pitch = t.cell_mm + t.gap_mm;
  const left = Math.max(...rowT.map((r) => r.out.width_mm)) + PAD;
  const colH = Math.max(...colT.map((r) => r.out.height_mm));
  const top = title.out.height_mm + PAD + colH + PAD;
  const width = Math.max(title.out.width_mm, left + t.cols * pitch - t.gap_mm);
  const height = top + t.rows * pitch - t.gap_mm;
  if (width > device.width_mm || height > device.height_mm)
    throw `A grade fica com ${Math.ceil(width)} × ${Math.ceil(height)} mm e não cabe na área do aparelho. Use quadrados menores.`;
  const x0 = (device.width_mm - width) / 2, y0 = (device.height_mm - height) / 2;

  const shapes: Shape[] = [];
  const stamp = Date.now().toString(36);
  const put = (layer: number, x: number, y: number, polylines: Shape["polylines"], spec?: TextSpec) =>
    shapes.push({ id: `t${stamp}${shapes.length}`, layer, transform: [1, 0, 0, 1, x0 + x, y0 + y], polylines, hidden: false, ...(spec ? { text: spec } : {}) });
  put(LABEL_LAYER, 0, 0, title.out.polylines, title.spec);
  colT.forEach((c, i) => put(LABEL_LAYER, left + i * pitch + (t.cell_mm - c.out.width_mm) / 2, top - PAD - c.out.height_mm, c.out.polylines, c.spec));
  rowT.forEach((r, i) => put(LABEL_LAYER, left - PAD - r.out.width_mm, top + i * pitch + (t.cell_mm - r.out.height_mm) / 2, r.out.polylines, r.spec));

  const cells: { layer: Layer; energy: number }[] = [];
  const s = t.cell_mm;
  speeds.forEach((v, row) => powers.forEach((power, col) => {
    const index = row * t.cols + col;
    const speed = sp.read(v);
    put(index, left + col * pitch, top + row * pitch, [{ closed: true, points: [{ x: 0, y: 0 }, { x: s, y: 0 }, { x: s, y: s }, { x: 0, y: s }] }]);
    cells.push({
      energy: power / speed,
      layer: {
        ...newLayer(index), name: `${br(v)} ${sp.label}, ${br(power)} %`, mode: t.mode,
        cut: { ...defaultCut(), speed_mm_s: speed, power_max: power, passes: t.passes, interval_mm: t.interval_mm, overscan_mm: t.mode === "fill" ? suggestedOverscan(speed, device.accel_mm_s2) : 0 },
      },
    });
  }));
  // do mais fraco para o mais forte: dá para parar assim que começar a queimar demais
  cells.sort((a, b) => a.energy - b.energy);
  const labels: Layer = { ...newLayer(LABEL_LAYER), name: "Legendas", cut: { ...defaultCut(), speed_mm_s: t.labelSpeed, power_max: t.labelPower } };
  return { layers: [labels, ...cells.map((c) => c.layer)], shapes };
}
