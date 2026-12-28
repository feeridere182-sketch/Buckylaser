// F04 Encaixe: ao arrastar, a peça gruda nas bordas e no centro das outras e da área.
import { expect, test, type Page } from "@playwright/test";
import { snapBox, snapTargets } from "../src/snap";
import type { Doc } from "../src/project";
import { a11y, firstRun, guard, mock } from "./helpers";

const box = (x: number, y: number, w: number, h: number) => ({ minX: x, minY: y, maxX: x + w, maxY: y + h });

test("F04-H29 a conta: o alvo mais perto ganha, cada eixo por si, e a guia passa pelas duas peças", () => {
  const t = [box(100, 100, 40, 20)];
  // encosta a direita na esquerda do alvo; em Y nada está perto
  let r = snapBox(box(78.5, 40, 20, 10), t, 2);
  expect(r).toEqual({ dx: 1.5, dy: 0, guides: [{ axis: "x", at: 100, from: 40, to: 120 }] });
  // centro com centro, nos dois eixos
  r = snapBox(box(111, 104, 20, 10), t, 2);
  expect([r.dx, r.dy]).toEqual([-1, 1]);
  expect(r.guides.map((g) => [g.axis, g.at])).toEqual([["x", 120], ["y", 110]]);
  // mesmo tamanho: esquerda, centro e direita ao mesmo tempo
  expect(snapBox(box(101, 200, 40, 20), t, 2).guides.map((g) => g.at)).toEqual([100, 140, 120]);
  // o mais perto ganha do primeiro da lista
  expect(snapBox(box(50, 0, 10, 10), [box(51.5, 50, 30, 5), box(49.5, 80, 33, 5)], 2).dx).toBe(-0.5);
  // longe demais, e borda não casa com centro
  expect(snapBox(box(70, 40, 20, 10), t, 2)).toEqual({ dx: 0, dy: 0, guides: [] });
  expect(snapBox(box(120.5, 40, 10, 10), t, 2).guides).toEqual([]);
});

test("F04-H30 alvos: grupo vale como uma peça; escondida, camada oculta, fora da tela e a própria seleção não contam", () => {
  const sh = (id: string, x: number, more = {}) => ({ id, layer: 0, polylines: [{ closed: false, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }], transform: [1, 0, 0, 1, x, 0], ...more });
  const doc = {
    layers: [{ index: 0, show: true }, { index: 1, show: false }],
    shapes: [sh("eu", 0), sh("a", 20, { group: "g" }), sh("b", 50, { group: "g" }), sh("c", 80, { hidden: true }), sh("d", 90, { layer: 1 }), sh("e", 500)],
  } as unknown as Doc;
  expect(snapTargets(doc, ["eu"], { w: 300, h: 200 }, box(-50, -50, 400, 300))).toEqual([box(0, 0, 300, 200), box(20, 0, 40, 10)]);
});

async function toPage(page: Page, x: number, y: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [zoom, panX, panY] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const o = (await c.boundingBox())!;
  return { x: o.x + panX + x * zoom, y: o.y + panY + y * zoom, zoom };
}
/** Arrasta de um ponto a outro, em mm do projeto; `held` roda com o botão ainda apertado. */
async function drag(page: Page, from: [number, number], to: [number, number], held?: () => Promise<void>) {
  const a = await toPage(page, ...from), b = await toPage(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await held?.();
  await page.mouse.up();
}
const rect = async (page: Page, x0: number, y0: number, x1: number, y1: number) => { await page.keyboard.press("r"); await drag(page, [x0, y0], [x1, y1]); };
async function boxes(p: Page): Promise<number[][]> {
  await p.keyboard.press("Control+s");
  await expect(p.getByText(/Projeto salvo/)).toBeVisible();
  const shapes = await mock(p, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).shapes);
  return (shapes as { polylines: { points: { x: number; y: number }[] }[]; transform: number[] }[]).map((s) => {
    const xs = s.polylines.flatMap((l) => l.points.map((q) => q.x * s.transform[0] + s.transform[4])), ys = s.polylines.flatMap((l) => l.points.map((q) => q.y * s.transform[3] + s.transform[5]));
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  });
}
const gridBtn = (p: Page) => p.getByRole("button", { name: "Grade", exact: true });
const snapBtn = (p: Page) => p.getByRole("button", { name: "Encaixe" });
/** Pontos da cor da guia no canvas, na coluna x (mm), entre y0 e y1. */
const guidePixels = (page: Page, x: number, y0: number, y1: number) => page.evaluate(([x, y0, y1]) => {
  const c = document.querySelector("canvas")!;
  const [z, px, py] = c.dataset.view!.split(",").map(Number), k = devicePixelRatio;
  const probe = document.createElement("canvas").getContext("2d")!;
  probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--color-accent").trim();
  probe.fillRect(0, 0, 1, 1);
  const want = probe.getImageData(0, 0, 1, 1).data;
  const h = Math.round((y1 - y0) * z * k);
  const d = c.getContext("2d")!.getImageData(Math.round((px + x * z) * k) - 2, Math.round((py + y0 * z) * k), 5, h).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - want[0]) + Math.abs(d[i + 1] - want[1]) + Math.abs(d[i + 2] - want[2]) < 40) n++;
  return n;
}, [x, y0, y1]);

test.describe("F04 encaixe no canvas", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
    await rect(page, 50, 50, 130, 90); // placa
    await rect(page, 200, 150, 230, 170); // peça a mover, já selecionada
  });

  test("F04-H31 gruda exata, mostra a guia, some ao soltar e desfaz num passo", async ({ page }) => {
    const g = guard(page);
    const [plate, piece] = await boxes(page);
    const z = (await toPage(page, 0, 0)).zoom;
    // pega pela borda da esquerda, fora das alças (155), e solta com ela 4 px depois da direita da placa, longe em Y
    const dx = plate[2] - piece[0] + 4 / z, dy = -30.3;
    await drag(page, [piece[0], 155], [piece[0] + dx, 155 + dy], async () => {
      expect(await guidePixels(page, plate[2], 95, 115)).toBeGreaterThan(5);
    });
    expect(await guidePixels(page, plate[2], 95, 115)).toBe(0);
    const [, after] = await boxes(page);
    expect(after[0]).toBeCloseTo(plate[2], 9);
    expect(after[2] - after[0]).toBeCloseTo(piece[2] - piece[0], 9); // moveu, não redimensionou
    await page.keyboard.press("Control+z");
    expect((await boxes(page))[1]).toEqual(piece);
    g.check();
  });

  test("F04-H32 Ctrl solta o encaixe; o botão desliga e fica lembrado", async ({ page }) => {
    const [plate, piece] = await boxes(page);
    const z = (await toPage(page, 0, 0)).zoom;
    const dx = plate[2] - piece[0] + 4 / z;
    const go = () => drag(page, [piece[0], 155], [piece[0] + dx, 125]);
    await page.keyboard.down("Control");
    await go();
    await page.keyboard.up("Control");
    expect((await boxes(page))[1][0] - plate[2]).toBeCloseTo(4 / z, 1);
    await page.keyboard.press("Control+z");
    await expect(snapBtn(page)).toHaveAttribute("aria-pressed", "true");
    await snapBtn(page).click();
    await expect(snapBtn(page)).toHaveAttribute("aria-pressed", "false");
    await go();
    expect((await boxes(page))[1][0] - plate[2]).toBeCloseTo(4 / z, 1);
    await a11y(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await snapBtn(page).click();
    await a11y(page);
    await snapBtn(page).click();
    await firstRun(page); // recarrega
    await expect(snapBtn(page)).toHaveAttribute("aria-pressed", "false");
  });

  test("F04-H33 esticar para na borda da outra: lado, canto livre e canto na proporção", async ({ page }) => {
    const [plate, piece] = await boxes(page); // peça 200..230 × 150..170
    const z = (await toPage(page, 0, 0)).zoom, off = 4 / z; // a caixa tem 4 px de folga
    const my = (piece[1] + piece[3]) / 2;
    // lado esquerdo até 3 px depois da direita da placa
    await drag(page, [piece[0] - off, my], [plate[2] - off + 3 / z, my]);
    let b = (await boxes(page))[1];
    expect(b[0]).toBeCloseTo(plate[2], 9);
    expect(b[2]).toBeCloseTo(piece[2], 9);
    await page.keyboard.press("Control+z");
    // canto de cima à esquerda, proporção solta (Shift): os dois eixos param
    await page.keyboard.down("Shift");
    await drag(page, [piece[0] - off, piece[1] - off], [plate[2] - off + 3 / z, plate[3] - off - 3 / z]);
    await page.keyboard.up("Shift");
    b = (await boxes(page))[1];
    expect(b[0]).toBeCloseTo(plate[2], 9);
    expect(b[1]).toBeCloseTo(plate[3], 9);
    await page.keyboard.press("Control+z");
    // na proporção: para num eixo e não deforma
    const k = (piece[2] - plate[2]) / (piece[2] - piece[0]);
    await drag(page, [piece[0] - off, piece[1] - off], [plate[2] - off + 2 / z, piece[3] - (piece[3] - piece[1]) * k - off]);
    b = (await boxes(page))[1];
    expect(b[0]).toBeCloseTo(plate[2], 9);
    expect((b[2] - b[0]) / (b[3] - b[1])).toBeCloseTo((piece[2] - piece[0]) / (piece[3] - piece[1]), 6);
  });

  test("F04-H34 desenhar começando na borda de outra e na grade; peça ganha da grade", async ({ page }) => {
    const [plate] = await boxes(page);
    const z = (await toPage(page, 0, 0)).zoom;
    await rect(page, plate[2] + 3 / z, 203.3, 163.3, 224.4);
    let b = (await boxes(page))[2];
    expect(b[0]).toBeCloseTo(plate[2], 6);
    await gridBtn(page).click();
    await expect(gridBtn(page)).toHaveAttribute("aria-pressed", "true");
    await rect(page, 251, 201, 269, 219.2);
    b = (await boxes(page))[3];
    b.forEach((v, i) => expect(v).toBeCloseTo([250, 200, 270, 220][i], 6));
    await a11y(page);
    await gridBtn(page).click();
  });

  test("F04-E25 clicar com a mão tremendo não move a peça", async ({ page }) => {
    const before = await boxes(page);
    const p = await toPage(page, before[1][0], 155);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 2, p.y + 1);
    await page.mouse.up();
    expect(await boxes(page)).toEqual(before);
  });
});
