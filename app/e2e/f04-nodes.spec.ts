// F04 Editar linhas.
import { expect, test, type Page } from "@playwright/test";
import { a11y, firstRun, guard, mock } from "./helpers";
import { closePath, cutAt, deleteNode } from "../src/nodes";

type S = { transform: number[]; polylines: { closed: boolean; points: { x: number; y: number }[] }[]; text?: unknown };
const bar = (p: Page) => p.getByRole("group", { name: "Editar linhas" });
async function toPage(page: Page, x: number, y: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [z, px, py] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const o = (await c.boundingBox())!;
  return { x: o.x + px + x * z, y: o.y + py + y * z };
}
async function drag(page: Page, a: number[], b: number[], ctrl = false) {
  const p = await toPage(page, a[0], a[1]), q = await toPage(page, b[0], b[1]);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  if (ctrl) await page.keyboard.down("Control");
  await page.mouse.move(q.x, q.y, { steps: 5 });
  await page.mouse.up();
  if (ctrl) await page.keyboard.up("Control");
}
const dbl = async (page: Page, x: number, y: number) => { const p = await toPage(page, x, y); await page.mouse.dblclick(p.x, p.y); };
async function shapes(page: Page) {
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/Projeto salvo/)).toBeVisible();
  const list: S[] = await mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).shapes);
  return list.map((s) => s.polylines.map((p) => ({ closed: p.closed, pts: p.points.map((q) => [Math.round(s.transform[0] * q.x + s.transform[4]), Math.round(s.transform[3] * q.y + s.transform[5])]) })));
}

test.describe("F04 editar nós", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
    await page.keyboard.press("r");
    await drag(page, [50, 50], [150, 100]);
  });

  test("F04-H35 arrastar, pôr, mover no teclado, apagar, cortar e fechar", async ({ page }) => {
    const g = guard(page);
    await page.keyboard.press("n");
    await expect(bar(page)).toBeVisible();
    await drag(page, [150, 50], [180, 30], true);
    expect((await shapes(page))[0][0].pts).toEqual([[50, 50], [180, 30], [150, 100], [50, 100]]);
    // o encaixe endireita o lado com o nó vizinho
    await drag(page, [180, 30], [151, 48]);
    expect((await shapes(page))[0][0].pts[1]).toEqual([150, 50]);
    await dbl(page, 100, 100);
    await expect(bar(page).getByRole("status")).toContainText("Nó 4 de 5.");
    await page.keyboard.press("Shift+ArrowDown");
    expect((await shapes(page))[0][0].pts[3]).toEqual([100, 110]);
    await a11y(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await bar(page).getByRole("button", { name: "Cortar no nó" }).click();
    let s = (await shapes(page))[0][0];
    expect([s.closed, s.pts.length, s.pts[0], s.pts[5]]).toEqual([false, 6, [100, 110], [100, 110]]);
    const p = await toPage(page, 100, 110);
    await page.mouse.click(p.x, p.y);
    await bar(page).getByRole("button", { name: "Fechar caminho" }).click();
    s = (await shapes(page))[0][0];
    expect([s.closed, s.pts.length]).toEqual([true, 5]);
    await page.mouse.click(p.x, p.y);
    await page.keyboard.press("Delete");
    expect((await shapes(page))[0][0].pts).toHaveLength(4);
    // sem nó escolhido, Delete não apaga a forma
    await page.keyboard.press("Delete");
    expect(await shapes(page)).toHaveLength(1);
    await bar(page).getByRole("button", { name: "Pronto" }).click();
    await expect(bar(page)).toBeHidden();
    for (let i = 0; i < 7; i++) await page.keyboard.press("Control+z");
    expect((await shapes(page))[0][0].pts).toEqual([[50, 50], [150, 50], [150, 100], [50, 100]]);
    g.check();
  });

  test("F04-E27 clicar noutra forma troca; Esc sai; caminho mínimo some ou fica", async ({ page }) => {
    await page.keyboard.press("r");
    await drag(page, [180, 150], [220, 180]);
    await page.keyboard.press("n");
    const p = await toPage(page, 100, 50);
    await page.mouse.click(p.x, p.y);
    await drag(page, [50, 50], [40, 40], true);
    expect((await shapes(page))[0][0].pts[0]).toEqual([40, 40]);
    await page.keyboard.press("Escape");
    await expect(bar(page)).toBeHidden();
    const pt = (x: number, y = 0) => ({ x, y });
    const line = { closed: false, points: [pt(0), pt(1)] }, tri = { closed: true, points: [pt(0), pt(1), pt(0, 1)] };
    expect(deleteNode([line], [0, 0])).toBeNull();
    expect(deleteNode([line, tri], [1, 0])).toEqual([line]);
    expect(cutAt([line], [0, 0])).toBeNull();
    expect(cutAt([{ closed: false, points: [pt(0), pt(1), pt(2)] }], [0, 1])).toHaveLength(2);
    expect(closePath([line], 0)).toBeNull();
  });
});
