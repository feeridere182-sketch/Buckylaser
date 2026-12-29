// F04 Pegar e editar pedaços de linha.
import { expect, test, type Page } from "@playwright/test";
import { a11y, firstRun, guard, mock } from "./helpers";
import { bend, bendHandles, boxPart, isBreak, splitPart, straighten, stretchAt } from "../src/nodes";
import type { Polyline, Pt, Shape } from "../src/types";

type S = { layer: number; transform: number[]; polylines: Polyline[] };
const bar = (p: Page) => p.getByRole("group", { name: "Editar linhas" });
async function toPage(page: Page, x: number, y: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [z, px, py] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const o = (await c.boundingBox())!;
  return { x: o.x + px + x * z, y: o.y + py + y * z };
}
async function drag(page: Page, a: number[], b: number[], key?: string) {
  const p = await toPage(page, a[0], a[1]), q = await toPage(page, b[0], b[1]);
  if (key) await page.keyboard.down(key);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(q.x, q.y, { steps: 5 });
  await page.mouse.up();
  if (key) await page.keyboard.up(key);
}
async function click(page: Page, x: number, y: number, o: { dbl?: boolean; shift?: boolean } = {}) {
  const p = await toPage(page, x, y);
  if (o.shift) await page.keyboard.down("Shift");
  await page.mouse.click(p.x, p.y, { clickCount: 1 });
  if (o.dbl) await page.mouse.click(p.x, p.y, { clickCount: 2 });
  if (o.shift) await page.keyboard.up("Shift");
}
async function shapes(page: Page) {
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/Projeto salvo/)).toBeVisible();
  const list: S[] = await mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).shapes);
  return list.map((s) => s.polylines.map((p) => ({ closed: p.closed, pts: p.points.map((q) => [Math.round(s.transform[0] * q.x + s.transform[4]), Math.round(s.transform[3] * q.y + s.transform[5])]) })));
}

test.describe("F04 pegar linhas", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
    await page.keyboard.press("r");
    await drag(page, [50, 50], [150, 100]);
    await page.keyboard.press("r");
    await drag(page, [180, 150], [220, 180]);
    await page.keyboard.press("Escape");
  });

  test("F04-H40 a caixa pega o que toca; Shift soma; no vazio dentro de uma forma não pega nada", async ({ page }) => {
    const g = guard(page);
    await drag(page, [30, 30], [70, 70]);
    await expect(page.getByText("1 selecionado(s)")).toBeVisible();
    await drag(page, [170, 140], [190, 160], "Shift");
    await expect(page.getByText("2 selecionado(s)")).toBeVisible();
    await drag(page, [70, 60], [130, 90]);
    await expect(page.getByText(/selecionado\(s\)/)).toBeHidden();
    // a 7 px da linha já pega
    const p = await toPage(page, 100, 50);
    await page.mouse.click(p.x, p.y - 7);
    await expect(page.getByText("1 selecionado(s)")).toBeVisible();
    expect(await shapes(page)).toHaveLength(2);
    g.check();
  });

  test("F04-H41 duplo clique abre; o lado se arrasta, se separa e troca de camada", async ({ page }) => {
    const g = guard(page);
    await click(page, 80, 50, { dbl: true });
    await expect(bar(page)).toBeVisible();
    await click(page, 80, 50);
    await expect(bar(page).getByRole("status")).toContainText("Pedaço escolhido");
    await a11y(page);
    await drag(page, [80, 50], [80, 30], "Control");
    expect((await shapes(page))[0][0].pts).toEqual([[50, 30], [150, 30], [150, 100], [50, 100]]);
    // Shift soma o lado da direita; Separar deixa os dois numa peça só
    await click(page, 150, 60, { shift: true });
    await bar(page).getByRole("button", { name: "Separar" }).click();
    await expect(bar(page)).toBeHidden();
    await expect(page.getByText("1 selecionado(s)")).toBeVisible();
    const s = await shapes(page);
    expect(s).toHaveLength(3);
    expect(s[0]).toEqual([{ closed: false, pts: [[150, 100], [50, 100], [50, 30]] }]);
    expect(s[1]).toEqual([{ closed: false, pts: [[50, 30], [150, 30], [150, 100]] }]);
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    expect((await shapes(page))[0][0].pts).toEqual([[50, 50], [150, 50], [150, 100], [50, 100]]);
    g.check();
  });

  test("F04-H42 a caixa pega só um pedaço de uma reta: apagar abre um vão, arrastar move só ele", async ({ page }) => {
    const g = guard(page);
    await click(page, 80, 50, { dbl: true });
    await drag(page, [90, 40], [110, 60]);
    await expect(bar(page).getByRole("status")).toContainText("Pedaço escolhido");
    await page.keyboard.press("Delete");
    expect((await shapes(page))[0]).toEqual([{ closed: false, pts: [[110, 50], [150, 50], [150, 100], [50, 100], [50, 50], [90, 50]] }]);
    await page.keyboard.press("Control+z");
    await drag(page, [90, 40], [110, 60]);
    await page.keyboard.press("Shift+ArrowUp");
    expect((await shapes(page))[0][0].pts).toEqual([[50, 50], [90, 40], [110, 40], [150, 50], [150, 100], [50, 100]]);
    await page.keyboard.press("Control+z");
    // com cantos dentro da caixa, eles é que andam
    await drag(page, [40, 40], [60, 110]);
    await page.keyboard.press("Shift+ArrowLeft");
    expect((await shapes(page))[0][0].pts).toEqual([[40, 50], [150, 50], [150, 100], [40, 100]]);
    g.check();
  });

  test("F04-H43 puxar a bolinha do meio curva o lado, com as pontas presas; desfaz de uma vez", async ({ page }) => {
    const g = guard(page);
    await click(page, 80, 50, { dbl: true });
    await click(page, 80, 50);
    await drag(page, [100, 50], [100, 30]);
    const pts = (await shapes(page))[0][0].pts;
    expect(pts.length).toBeGreaterThan(20);
    expect([pts[0], ...pts.slice(-3)]).toEqual([[50, 50], [150, 50], [150, 100], [50, 100]]);
    expect(Math.min(...pts.map((p) => p[1]))).toBe(30);
    // continua escolhido: puxar de novo dobra mais, e Deixar reto desfaz a curva
    await drag(page, [100, 30], [100, 20]);
    expect(Math.min(...(await shapes(page))[0][0].pts.map((p) => p[1]))).toBe(20);
    await bar(page).getByRole("button", { name: "Deixar reto" }).click();
    expect((await shapes(page))[0][0].pts).toHaveLength(4);
    for (let i = 0; i < 3; i++) await page.keyboard.press("Control+z");
    expect((await shapes(page))[0][0].pts).toEqual([[50, 50], [150, 50], [150, 100], [50, 100]]);
    g.check();
  });

  test("F04-E31 dobrar: curva lisa, no lugar certo, também em peça esticada; contorno inteiro não dobra", () => {
    const s = { transform: [2, 0, 0, 1, 10, 0] } as unknown as Shape;
    const lines: Polyline[] = [{ closed: false, points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 40 }] }];
    const part = { base: lines, lines, edges: new Set(["0:0"]), nodes: [] };
    const hs = bendHandles(s, part, 2);
    expect(hs.map((h) => h.p.x)).toEqual([35, 60, 85]);
    expect(bendHandles(s, part, 0.5)).toHaveLength(1);
    const out = bend(s, part, hs[0], { x: 0, y: -12 });
    const pts = out.lines[0].points;
    expect([pts[0], ...pts.slice(-2)]).toEqual([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 40 }]);
    expect(Math.min(...pts.map((p) => p.y))).toBeCloseTo(-12, 1);
    expect(out.edges.size).toBe(pts.length - 2);
    // nenhum bico: a direção muda pouco de um lado para o outro
    const turn = pts.slice(1, -2).map((p, i) => { const a = pts[i], b = pts[i + 2]; return Math.abs(Math.atan2(b.y - p.y, (b.x - p.x) * 2) - Math.atan2(p.y - a.y, (p.x - a.x) * 2)); });
    expect(Math.max(...turn)).toBeLessThan(0.15);
    expect(stretchAt(out.lines, [0, 5]).size).toBe(pts.length - 2);
    const sq: Polyline[] = [{ closed: true, points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }] }];
    expect(bendHandles(s, { base: sq, lines: sq, edges: new Set(["0:0", "0:1", "0:2"]), nodes: [] }, 9)).toEqual([]);
    // passa pelo ponto em que o caminho fechado recomeça
    const over = bend(s, { base: sq, lines: sq, edges: new Set(["0:2", "0:0"]), nodes: [] }, { run: 0, t: 0.5, p: { x: 0, y: 0 } }, { x: 0, y: -5 });
    expect(splitPart(over).piece).toHaveLength(1);
  });

  test("F04-E30 trechos: canto, reta com curva, nó no meio; reta e contas da divisão", () => {
    const arc = (cx: number, cy: number, a0: number) => Array.from({ length: 13 }, (_, i): Pt => { const t = a0 + (i / 12) * (Math.PI / 2); return { x: cx + 5 * Math.cos(t), y: cy + 5 * Math.sin(t) }; });
    // caixa de cantos redondos: cada reta e cada curva é um trecho
    const round: Polyline = { closed: true, points: [...arc(45, 25, 0), ...arc(5, 25, Math.PI / 2), ...arc(5, 5, Math.PI), ...arc(45, 5, -Math.PI / 2)] };
    expect(stretchAt([round], [0, 12]).size).toBe(1);
    expect(stretchAt([round], [0, 3]).size).toBe(12);
    const circle: Polyline = { closed: true, points: Array.from({ length: 40 }, (_, i) => ({ x: Math.cos((i / 20) * Math.PI), y: Math.sin((i / 20) * Math.PI) })) };
    expect(stretchAt([circle], [0, 7]).size).toBe(40);
    expect(isBreak({ closed: false, points: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }] }, 1)).toBe(true);
    const curve = { lines: [round], edges: stretchAt([round], [0, 3]) };
    expect(straighten(curve)![0].points).toHaveLength(41);
    expect(straighten({ lines: [circle], edges: stretchAt([circle], [0, 0]) })).toBeNull();
    const all = splitPart({ lines: [circle, round], edges: stretchAt([circle, round], [0, 0]) });
    expect([all.piece, all.rest]).toEqual([[circle], [round]]);
    const s = { id: "a", layer: 0, transform: [2, 0, 0, 2, 10, 0], hidden: false, polylines: [{ closed: false, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }] } as Shape;
    const part = boxPart(s, { minX: 14, maxX: 20, minY: -1, maxY: 1 })!;
    expect(splitPart(part).piece[0].points.map((p) => p.x)).toEqual([2, 5]);
    const more = boxPart(s, { minX: 26, maxX: 40, minY: -1, maxY: 1 }, part)!;
    expect(splitPart(more).piece.map((p) => p.points.map((q) => q.x))).toEqual([[2, 5], [8, 10]]);
    expect(boxPart(s, { minX: 14, maxX: 20, minY: 1, maxY: 2 })).toBeNull();
  });
});
