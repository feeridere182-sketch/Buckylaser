// F04 Tesoura e Cantos.
import { expect, test, type Page } from "@playwright/test";
import { a11y, firstRun, guard, mock } from "./helpers";
import { applyCorners, cornersOf } from "../src/corners";
import { snip, snipAt, worldLines } from "../src/trim";
import { edgeNear } from "../src/nodes";
import type { Polyline, Pt, Shape } from "../src/types";

type S = { transform: number[]; polylines: Polyline[] };
async function toPage(page: Page, x: number, y: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [z, px, py] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const o = (await c.boundingBox())!;
  return { x: o.x + px + x * z, y: o.y + py + y * z };
}
async function rect(page: Page, a: number[], b: number[]) {
  await page.keyboard.press("r");
  const p = await toPage(page, a[0], a[1]), q = await toPage(page, b[0], b[1]);
  await page.keyboard.down("Control"); await page.keyboard.up("Control");
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(q.x, q.y, { steps: 4 });
  await page.mouse.up();
}
async function click(page: Page, x: number, y: number) { const p = await toPage(page, x, y); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y); }
async function shapes(page: Page) {
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/Projeto salvo/)).toBeVisible();
  const list: S[] = await mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).shapes);
  return list.map((s) => s.polylines.map((p) => ({ closed: p.closed, pts: p.points.map((q) => [Math.round(s.transform[0] * q.x + s.transform[4]), Math.round(s.transform[3] * q.y + s.transform[5])]) })));
}
const sorted = (p: number[][]) => p.map((q) => q.join()).sort();

test.beforeEach(async ({ page }) => { await firstRun(page); });

test("F04-H44 dois quadrados cruzados: a tesoura tira o miolo e vira uma peça só", async ({ page }) => {
  const g = guard(page);
  await rect(page, [50, 50], [150, 150]);
  await rect(page, [100, 100], [200, 200]);
  await page.keyboard.press("x");
  await expect(page.getByRole("group", { name: "Tesoura" })).toBeVisible();
  await a11y(page);
  await click(page, 150, 125);
  expect((await shapes(page)).map((s) => s[0].closed)).toEqual([false, true]);
  await click(page, 125, 100);
  const one = await shapes(page);
  expect(one).toHaveLength(1);
  expect(one[0]).toHaveLength(1);
  expect(one[0][0].closed).toBe(true);
  expect(sorted(one[0][0].pts)).toEqual(sorted([[50, 50], [150, 50], [150, 100], [200, 100], [200, 200], [100, 200], [100, 150], [50, 150]]));
  // sem cruzamento, sai a linha toda; desfazer traz tudo de volta
  await click(page, 80, 50);
  expect(await shapes(page)).toHaveLength(0);
  for (let i = 0; i < 3; i++) await page.keyboard.press("Control+z");
  expect(await shapes(page)).toHaveLength(2);
  g.check();
});

test("F04-H45 cantos: um só, todos de uma vez, tamanho digitado e lado curto", async ({ page }) => {
  const g = guard(page);
  await rect(page, [50, 50], [150, 100]);
  await page.keyboard.press("c");
  const bar = page.getByRole("group", { name: "Cantos" });
  await a11y(page);
  await bar.getByRole("button", { name: "Corte reto" }).click();
  await bar.getByLabel("Tamanho").fill("20"); // sem Enter: o clique no desenho já vale
  await click(page, 50, 50);
  expect(sorted((await shapes(page))[0][0].pts)).toEqual(sorted([[50, 70], [70, 50], [150, 50], [150, 100], [50, 100]]));
  await page.keyboard.press("Control+z");
  await bar.getByRole("button", { name: "Arredondado" }).click();
  await bar.getByRole("button", { name: "Todos os cantos" }).click();
  const pts = (await shapes(page))[0][0].pts;
  expect(pts.length).toBeGreaterThan(20);
  for (const c of [[50, 50], [150, 50], [150, 100], [50, 100]]) expect(pts).not.toContainEqual(c);
  expect([Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))]).toEqual([50, 100]);
  await page.keyboard.press("Control+z");
  await bar.getByLabel("Raio").fill("40");
  await bar.getByLabel("Raio").press("Enter");
  await bar.getByRole("button", { name: "Todos os cantos" }).click();
  await expect(bar.getByRole("status")).toContainText("ficou o maior que coube");
  await bar.getByRole("button", { name: "Pronto" }).click();
  await expect(bar).toBeHidden();
  g.check();
});

const shape = (id: string, points: Pt[], closed = true, t = [1, 0, 0, 1, 0, 0]) => ({ id, layer: 0, transform: t, hidden: false, polylines: [{ closed, points }] }) as Shape;
const sq = (x: number, y: number, w: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + w }, { x, y: y + w }];
const cut = (all: Shape[], id: string, p: Pt) => { const s = all.find((x) => x.id === id)!, e = edgeNear(s, p, 1)!; return snip(all, snipAt(worldLines(all), id, e.at, e.p)!); };

test("F04-E32 tesoura: linha aberta, ponta solta, camadas diferentes, peça esticada", () => {
  // linha que atravessa o quadrado: sai só a parte de dentro, em duas pontas
  const a = [shape("q", sq(0, 0, 10)), shape("l", [{ x: -5, y: 5 }, { x: 15, y: 5 }], false)];
  expect(cut(a, "l", { x: 5, y: 5 })[1].polylines.map((p) => p.points.map((q) => q.x))).toEqual([[-5, 0], [10, 15]]);
  // a ponta que sobra
  expect(cut(a, "l", { x: 13, y: 5 })[1].polylines[0].points.map((q) => q.x)).toEqual([-5, 10]);
  // camadas diferentes nunca viram uma peça
  const two = [shape("q", sq(0, 0, 10)), { ...shape("r", sq(5, 5, 10)), layer: 1 }];
  expect(cut(cut(two, "q", { x: 10, y: 8 }), "r", { x: 8, y: 5 })).toHaveLength(2);
  // esticada em x
  const st = [shape("q", sq(0, 0, 5), true, [2, 0, 0, 2, 0, 0]), shape("r", sq(5, 5, 10))];
  const one = cut(cut(st, "q", { x: 10, y: 8 }), "r", { x: 8, y: 5 });
  expect(one).toHaveLength(1);
  expect(one[0].polylines[0].points).toHaveLength(8);
  // começo do contorno dentro do pedaço que sai
  const wrap = [shape("q", sq(0, 0, 10)), shape("r", sq(-5, -5, 10))];
  expect(cut(wrap, "q", { x: 0, y: 1 })[0].polylines[0].points).toHaveLength(5);
});

test("F04-E33 cantos: raio certo em mm, também em peça esticada; curva não tem canto", () => {
  const s = shape("q", sq(0, 0, 50), true, [2, 0, 0, 1, 0, 0]);
  const cs = cornersOf(s);
  expect(cs).toHaveLength(4);
  const made = applyCorners(s, [cs[0]], "round", 10).polylines[0].points.map((p) => ({ x: p.x * 2, y: p.y }));
  const arc = made.filter((p) => p.x <= 10.001 && p.y <= 10.001);
  expect(arc.length).toBeGreaterThan(6);
  for (const p of arc) expect(Math.hypot(p.x - 10, p.y - 10)).toBeCloseTo(10, 3);
  const bite = applyCorners(s, [cs[0]], "bite", 10).polylines[0].points.map((p) => Math.hypot(p.x * 2, p.y)).filter((r) => r < 12);
  for (const r of bite) expect(r).toBeCloseTo(10, 3);
  const all = applyCorners(shape("q", sq(0, 0, 50)), cornersOf(shape("q", sq(0, 0, 50))), "round", 40);
  expect(all.small).toBe(4);
  const xs = all.polylines[0].points;
  for (const p of xs) expect(Math.hypot(p.x - 25, p.y - 25)).toBeCloseTo(25, 3); // virou um círculo
  expect(new Set(xs.map((p) => `${p.x.toFixed(5)},${p.y.toFixed(5)}`)).size).toBe(xs.length);
  expect(cornersOf(shape("c", Array.from({ length: 60 }, (_, i) => ({ x: 20 * Math.cos(i * Math.PI / 30), y: 20 * Math.sin(i * Math.PI / 30) }))))).toHaveLength(0);
});
