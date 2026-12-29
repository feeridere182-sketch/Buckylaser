// F04/F07 Régua, Emendar, Pontes, Caixa de encaixe, Embutir e Texturas.
import { expect, test, type Page } from "@playwright/test";
import { a11y, firstRun, guard, mock } from "./helpers";
import { addBridge, gapOf } from "../src/bridges";
import { buildBox, type BoxSpec, type Panel } from "../src/box";
import { ahead, joinEnds, link, looseEnds } from "../src/join";
import { clipInside, patternLines, type PatternKind } from "../src/pattern";
import { worldLines } from "../src/trim";
import type { Layer, Polyline, Pt, Shape } from "../src/types";

async function toPage(page: Page, x: number, y: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [z, px, py] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const o = (await c.boundingBox())!;
  return { x: o.x + px + x * z, y: o.y + py + y * z };
}
async function draw(page: Page, key: string, a: number[], b: number[]) {
  await page.keyboard.press(key);
  const p = await toPage(page, a[0], a[1]), q = await toPage(page, b[0], b[1]);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(q.x, q.y, { steps: 4 });
  await page.mouse.up();
}
async function click(page: Page, x: number, y: number) { const p = await toPage(page, x, y); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y); }
async function saved(page: Page): Promise<{ shapes: Shape[]; layers: Layer[] }> {
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/Projeto salvo/)).toBeVisible();
  return mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]));
}
const extras = async (page: Page, name: string) => { await page.getByRole("button", { name: /Mais ferramentas/ }).click(); await page.getByRole("dialog").getByRole("button", { name }).click(); };
/** Espera o botão ficar ligado e acabar de mudar de cor, para o contraste ser medido parado. */
async function settled(page: Page, name: string) {
  const b = page.getByRole("button", { name });
  await expect(b).toBeEnabled();
  await b.evaluate((e) => Promise.all(e.getAnimations().map((x) => x.finished)));
}

test.describe("na tela", () => {
  test.beforeEach(async ({ page }) => { await firstRun(page); });

  test("F04-H46 régua: mede entre cantos, deixa a medida no desenho e ela nunca vira trabalho", async ({ page }) => {
    const g = guard(page);
    await draw(page, "r", [50, 50], [130, 86]);
    await page.keyboard.press("m");
    const bar = page.getByRole("group", { name: "Régua" });
    await click(page, 51, 49);
    await click(page, 129, 51); // gruda nos cantos
    await expect(bar.getByRole("status")).toHaveText("80,0 mm. Na horizontal 80,0, na vertical 0,0, ângulo 0°.");
    await a11y(page);
    await bar.getByRole("button", { name: "Deixar no desenho" }).click();
    await expect(bar).toBeHidden();
    const p = await saved(page);
    expect(p.shapes).toHaveLength(2);
    expect(p.shapes[1]).toMatchObject({ measure: true, hidden: true });
    expect(p.layers).toHaveLength(1);
    // só com a medida não há o que gravar nem camada
    await page.keyboard.press("Escape");
    await click(page, 50, 70);
    await page.keyboard.press("Delete");
    const q = await saved(page);
    expect([q.shapes.length, q.layers.length]).toEqual([1, 0]);
    g.check();
  });

  test("F04-H47 emendar: reta, curva e esticar", async ({ page }) => {
    const g = guard(page);
    await draw(page, "l", [50, 50], [100, 50]);
    await draw(page, "l", [150, 90], [200, 90]);
    await page.keyboard.press("j");
    const bar = page.getByRole("group", { name: "Emendar" });
    await a11y(page);
    await bar.getByRole("button", { name: "Curva" }).click();
    await click(page, 100, 50);
    await expect(bar.getByRole("status")).toHaveText("Agora clique na outra ponta.");
    await click(page, 150, 90);
    let p = await saved(page);
    expect(p.shapes).toHaveLength(1);
    expect(p.shapes[0].polylines[0].points.length).toBeGreaterThan(10);
    await page.keyboard.press("Control+z");
    await bar.getByRole("button", { name: "Reta" }).click();
    await click(page, 100, 50);
    await click(page, 150, 90);
    p = await saved(page);
    expect(p.shapes[0].polylines[0].points).toHaveLength(4);
    await click(page, 50, 50);
    await click(page, 200, 90);
    expect((await saved(page)).shapes[0].polylines[0].closed).toBe(true);
    await expect(bar.getByRole("status")).toHaveText("Nenhuma ponta solta no desenho.");
    await page.keyboard.press("Escape");
    await draw(page, "l", [250, 200], [250, 150]);
    await draw(page, "l", [220, 100], [280, 100]);
    await page.keyboard.press("j");
    await bar.getByRole("button", { name: "Esticar" }).click();
    await click(page, 250, 150);
    const s = (await saved(page)).shapes.find((x) => x.polylines[0].points.length === 2 && Math.abs(x.polylines[0].points[0].x - x.polylines[0].points[1].x) < 1)!;
    expect(s.polylines[0].points.map((q) => Math.round(q.y + s.transform[5])).sort()).toEqual([100, 200]);
    g.check();
  });

  test("F04-H48 pontes: põe, tira, recusa em contorno pequeno e avisa em camada de preenchimento", async ({ page }) => {
    const g = guard(page);
    await draw(page, "r", [50, 50], [150, 100]);
    await page.keyboard.press("b");
    const bar = page.getByRole("group", { name: "Pontes" });
    await bar.getByLabel("Largura").fill("3");
    await click(page, 100, 50);
    await click(page, 150, 80);
    await a11y(page);
    let s = (await saved(page)).shapes[0];
    expect(s.bridges!.map((b) => [Math.round(b.x), Math.round(b.y), b.w])).toEqual([[50, 0, 3], [100, 30, 3]]);
    await click(page, 100, 50);
    s = (await saved(page)).shapes[0];
    expect(s.bridges).toHaveLength(1);
    await page.keyboard.press("Escape");
    await draw(page, "r", [200, 200], [206, 206]);
    await page.keyboard.press("b");
    await bar.getByLabel("Largura").fill("20");
    await click(page, 203, 200);
    await expect(bar.getByRole("status")).toContainText("pequeno para mais pontes");
    g.check();
  });

  test("F07-H22 caixa: peças numa camada própria, com a largura do corte", async ({ page }) => {
    const g = guard(page);
    await extras(page, "Caixa de encaixe");
    const d = page.getByRole("dialog");
    await d.getByLabel("Largura do corte").fill("0,15");
    await d.getByLabel("Largura do corte").press("Enter");
    await a11y(page);
    await expect(d.getByRole("status")).toContainText("6 peças");
    await d.getByLabel("Altura").fill("10");
    await d.getByLabel("Espessura da madeira").fill("6");
    await d.getByLabel("Espessura da madeira").press("Enter");
    await expect(d.getByRole("alert")).toContainText("pequena demais");
    await d.getByLabel("Altura").fill("60");
    await d.getByLabel("Espessura da madeira").fill("3");
    await d.getByLabel("Espessura da madeira").press("Enter");
    await d.getByRole("button", { name: "Criar caixa" }).click();
    const p = await saved(page);
    expect(p.shapes).toHaveLength(6);
    expect(p.layers).toHaveLength(1);
    expect(p.layers[0]).toMatchObject({ name: "Caixa", mode: "line" });
    expect(p.layers[0].cut.kerf_mm).toBe(0.15);
    g.check();
  });

  test("F07-H23 embutir e textura: camadas certas, e desfazer volta tudo", async ({ page }) => {
    const g = guard(page);
    await draw(page, "r", [50, 50], [90, 80]);
    await extras(page, "Embutir uma peça na outra");
    const d = page.getByRole("dialog");
    await expect(d.getByRole("status")).toContainText("Buraco de 40 × 30 mm");
    await settled(page, "Criar buraco e peça");
    await a11y(page);
    await d.getByRole("button", { name: "Criar buraco e peça" }).click();
    let p = await saved(page);
    expect(p.layers.map((l) => l.name).sort()).toEqual(["Buraco", "Peça"]);
    const width = (s: Shape) => Math.max(...s.polylines[0].points.map((q) => q.x));
    expect(width(p.shapes[1]) - width(p.shapes[0])).toBeCloseTo(0.2, 6);
    await page.keyboard.press("Control+z");
    await click(page, 70, 50);
    await extras(page, "Texturas e madeira que dobra");
    await d.getByLabel("Padrão").selectOption("Madeira que dobra");
    await expect(d.getByRole("status")).toContainText("linhas");
    await settled(page, "Encher a forma");
    await a11y(page);
    await d.getByRole("button", { name: "Encher a forma" }).click();
    p = await saved(page);
    expect(p.shapes).toHaveLength(2);
    expect(p.layers.map((l) => l.name)).toContain("Dobra");
    g.check();
  });
});

const inside = (line: Polyline, x: number, y: number) => {
  let c = false;
  line.points.forEach((a, i) => { const b = line.points[(i + 1) % line.points.length]; if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c; });
  return c;
};

test("F07-E20 caixa montada: cada pedacinho da parede é de uma peça só, sem buraco nem sobra", () => {
  const base: BoxSpec = { width: 60, height: 40, depth: 50, t: 3, finger: 10, lid: true, inside: false };
  for (const s of [base, { ...base, lid: false }, { ...base, inside: true, t: 4.2, finger: 7 }, { ...base, lid: false, inside: true, finger: 25 }]) {
    const b = buildBox(s);
    if (typeof b === "string") throw new Error(b);
    const { w: W, h: H, d: D } = b, t = s.t, by = new Map(b.panels.map((p) => [p.name, p]));
    const has = (n: Panel["name"], u: number, v: number) => by.has(n) && inside(by.get(n)!.line, u, v);
    const wrong: string[] = [];
    for (let x = 0.37; x < W; x += 0.83) for (let y = 0.41; y < D; y += 0.83) for (let z = 0.29; z < H; z += 0.83) { // z = de cima para baixo
      const n = [y < t && has("front", x, z), y > D - t && has("back", x, z), x < t && has("left", y, z), x > W - t && has("right", y, z), z > H - t && has("bottom", x, y), z < t && has("lid", x, y)].filter(Boolean).length;
      const wall = y < t || y > D - t || x < t || x > W - t || z > H - t || (s.lid && z < t);
      if (n !== (wall ? 1 : 0)) wrong.push(`${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}: ${n}`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    if (s.inside) expect([W - 2 * t, D - 2 * t, H - (s.lid ? 2 : 1) * t]).toEqual([60, 50, 40].map((v) => expect.closeTo(v, 9)));
  }
  expect(typeof buildBox({ ...base, height: 9 })).toBe("string");
});

const shape = (id: string, points: Pt[], closed = false, t = [1, 0, 0, 1, 0, 0]) => ({ id, layer: 0, transform: t, hidden: false, polylines: [{ closed, points }] }) as Shape;

test("F04-E34 emendar: todas as combinações de pontas, peça esticada, curva sem bico, esticar", () => {
  const a = shape("a", [{ x: 0, y: 0 }, { x: 10, y: 0 }]), b = shape("b", [{ x: 10, y: 10 }, { x: 5, y: 10 }], false, [2, 0, 0, 1, 10, 5]);
  const ends = looseEnds([a, b]);
  expect(ends).toHaveLength(4);
  for (const x of ends.filter((e) => e.id === "a")) for (const y of ends.filter((e) => e.id === "b")) {
    const [one, ...more] = joinEnds([a, b], x, y, "line");
    expect(more).toEqual([]);
    const p = one.polylines[0].points, i = p.findIndex((q) => Math.hypot(q.x - x.p.x, q.y - x.p.y) < 1e-9);
    expect(p).toHaveLength(4);
    expect(i).toBe(1);
    expect(p[2]).toEqual({ x: expect.closeTo(y.p.x), y: expect.closeTo(y.p.y) });
    const c = link(x, y, "curve"), d = Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y);
    expect(((c[1].x - c[0].x) * x.dir.x + (c[1].y - c[0].y) * x.dir.y) / d).toBeGreaterThan(0.98);
  }
  const wall = shape("w", [{ x: 40, y: -5 }, { x: 40, y: 50 }]);
  expect(ahead(worldLines([a, wall]), ends[1])).toEqual({ x: 40, y: 0 });
  expect(ahead(worldLines([a, wall]), ends[0])).toBeNull();
});

test("F04-E35 pontes e texturas: vão do tamanho certo dando a volta no canto; nada passa da borda", () => {
  const sq = shape("q", [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], true, [3, 0, 0, 3, 5, 5]);
  const s = addBridge(sq, { x: 5, y: 5 }, 4) as Shape, gap = gapOf(s, s.bridges![0])!.path;
  expect(gap.slice(1).reduce((n, p, i) => n + Math.hypot(p.x - gap[i].x, p.y - gap[i].y), 0)).toBeCloseTo(4, 9);
  expect(gapOf({ ...s, polylines: shape("z", [{ x: 5, y: 5 }, { x: 9, y: 9 }]).polylines }, s.bridges![0])).toBeNull();
  const ring = (r: number): Polyline => ({ closed: true, points: Array.from({ length: 90 }, (_, i) => ({ x: 50 + r * Math.cos((i * Math.PI) / 45), y: 40 + r * Math.sin((i * Math.PI) / 45) })) });
  const hinge = { cut: 12, gap: 2, step: 2, flat: false };
  for (const kind of ["hex", "brick", "wave", "diamond", "grid", "hinge"] as PatternKind[]) {
    const lines = clipInside(patternLines(kind, 6, { x: 20, y: 10, w: 60, h: 60 }, hinge), [ring(30), ring(12)]);
    expect(lines.length, kind).toBeGreaterThan(10);
    const cells = new Set<string>(), seen = new Set<string>();
    for (const l of lines) l.points.forEach((p, i) => {
      const r = Math.hypot(p.x - 50, p.y - 40);
      expect(r > 11.96 && r < 30.01, `${kind} ${r}`).toBe(true);
      cells.add(`${Math.floor(p.x / 20)},${Math.floor(p.y / 20)}`);
      const q = l.points[i + 1];
      if (!q) return;
      const m = `${((p.x + q.x) / 2).toFixed(3)},${((p.y + q.y) / 2).toFixed(3)},${Math.abs(p.x - q.x).toFixed(3)}`;
      expect(seen.has(m), `${kind} repete ${m}`).toBe(false);
      seen.add(m);
    });
    expect(cells.size, kind).toBeGreaterThan(7); // cobre todos os lados
  }
});
