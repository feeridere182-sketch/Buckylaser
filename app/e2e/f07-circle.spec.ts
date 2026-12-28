// F07 Cópias em círculo (S17).
import { expect, test, type Page } from "@playwright/test";
import { a11y, firstRun, guard, mock } from "./helpers";

type S = { id: string; group?: string; transform: number[]; polylines: { points: { x: number; y: number }[] }[] };
const dlg = (p: Page) => p.getByRole("dialog", { name: "Cópias em círculo" });
const field = async (p: Page, name: string, v: string) => { const f = dlg(p).getByRole("textbox", { name: new RegExp(`^${name}`) }); await f.fill(v); await f.press("Enter"); };
async function open(p: Page) {
  await p.getByRole("button", { name: /^Cópias/ }).click();
  await p.getByRole("radio", { name: "Em círculo" }).click();
  await expect(dlg(p)).toBeVisible();
}
async function rect(page: Page, x0: number, y0: number, x1: number, y1: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [z, px, py] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const o = (await c.boundingBox())!;
  await page.keyboard.press("r");
  await page.mouse.move(o.x + px + x0 * z, o.y + py + y0 * z);
  await page.mouse.down();
  await page.mouse.move(o.x + px + x1 * z, o.y + py + y1 * z, { steps: 4 });
  await page.mouse.up();
}
async function shapes(p: Page): Promise<S[]> {
  await p.keyboard.press("Control+s");
  await expect(p.getByText(/Projeto salvo/)).toBeVisible();
  return mock(p, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).shapes);
}
/** Centro da forma (média dos cantos) e a direção do primeiro lado, em graus. */
const pose = (s: S) => {
  const [a, b, c, d, e, f] = s.transform;
  const q = s.polylines[0].points.map((p) => ({ x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f }));
  return { x: q.reduce((t, p) => t + p.x, 0) / q.length, y: q.reduce((t, p) => t + p.y, 0) / q.length, deg: (Math.atan2(q[1].y - q[0].y, q[1].x - q[0].x) * 180) / Math.PI };
};
const near = (a: number, b: number) => expect(Math.abs(((a - b + 540) % 360) - 180)).toBeLessThan(1e-6);

test.describe("F07 cópias em círculo", () => {
  test.beforeEach(async ({ page }) => { await firstRun(page); });

  test("F07-H6 furos em volta de um disco: usa o centro da peça em volta e desfaz num passo", async ({ page }) => {
    const g = guard(page);
    await rect(page, 100, 100, 200, 200); // o "disco"
    await rect(page, 145, 110, 155, 116);
    await open(page);
    await expect(dlg(page).getByRole("combobox", { name: "Centro do círculo" })).toHaveValue("around");
    await a11y(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await field(page, "Quantidade", "8");
    await expect(dlg(page).getByRole("status")).toContainText("8 peças, uma a cada 45°");
    await dlg(page).getByRole("button", { name: "Criar cópias" }).click();
    await expect(page.getByText("8 selecionado(s)")).toBeVisible();
    const [disc, ...holes] = (await shapes(page)).map(pose);
    expect(holes).toHaveLength(8);
    const r0 = Math.hypot(holes[0].x - disc.x, holes[0].y - disc.y), a0 = Math.atan2(holes[0].y - disc.y, holes[0].x - disc.x) * 180 / Math.PI;
    holes.forEach((h, i) => {
      expect(Math.hypot(h.x - disc.x, h.y - disc.y)).toBeCloseTo(r0, 6);
      near(Math.atan2(h.y - disc.y, h.x - disc.x) * 180 / Math.PI, a0 + i * 45); // sentido do relógio na tela
      near(h.deg, holes[0].deg + i * 45);
    });
    await page.keyboard.press("Control+z");
    await expect(page.getByText(/^1 selecionado\(s\)/)).toBeVisible();
    expect(await shapes(page)).toHaveLength(2);
    g.check();
  });

  test("F07-H7 arco de 90° sem girar: a última no fim do arco, todas em pé; grupo novo em cada cópia", async ({ page }) => {
    await rect(page, 145, 40, 155, 50);
    await rect(page, 147, 42, 153, 48);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+g");
    await open(page);
    await field(page, "Quantidade", "4");
    await field(page, "Ângulo total", "90");
    await field(page, "Distância até o centro", "60");
    await dlg(page).getByRole("switch", { name: /Girar as cópias/ }).click();
    await dlg(page).getByRole("button", { name: "Criar cópias" }).click();
    await expect(page.getByText("8 selecionado(s)")).toBeVisible();
    const all = await shapes(page);
    expect(new Set(all.map((s) => s.group)).size).toBe(4);
    const p = all.map(pose);
    p.forEach((q) => near(q.deg, p[0].deg));
    expect(p[6].x - p[0].x).toBeCloseTo(60, 6);
    expect(p[6].y - p[0].y).toBeCloseTo(60, 6);
  });

  test("F07-N3 avisos: fora da área, encostadas; volta para a grade", async ({ page }) => {
    await rect(page, 100, 100, 200, 200);
    await rect(page, 130, 130, 170, 170); // mesmo centro
    await open(page);
    const alert = dlg(page).getByRole("alert");
    await dlg(page).getByRole("combobox", { name: "Centro do círculo" }).selectOption("below");
    await field(page, "Distância até o centro", "900");
    await expect(alert).toContainText("passa da área");
    await field(page, "Distância até o centro", "20");
    await expect(alert).toContainText("encostadas");
    await field(page, "Quantidade", "360");
    await expect(dlg(page).getByRole("button", { name: "Criar cópias" })).toBeEnabled();
    await page.getByRole("radio", { name: "Em grade" }).click();
    await expect(page.getByRole("dialog", { name: "Grade de cópias" })).toBeVisible();
  });
});
