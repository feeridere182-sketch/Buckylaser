import { expect, test, type Page } from "@playwright/test";
import { a11y, firstRun, guard, importArt, mock } from "./helpers";

type S = { transform: number[]; polylines: { points: { x: number; y: number }[] }[] };
const btn = (p: Page, how: "horizontal" | "vertical") => p.getByRole("button", { name: `Espelhar na ${how}` });
const angle = (p: Page) => p.getByRole("textbox", { name: /^Ângulo/ });
async function points(p: Page) {
  await p.keyboard.press("Control+s");
  await expect(p.getByText(/Projeto salvo/)).toBeVisible();
  const shapes = (await mock(p, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).shapes)) as S[];
  return shapes.flatMap(({ transform: [a, b, c, d, e, f], polylines }) => polylines.flatMap((l) => l.points.map((q) => ({ x: a * q.x + c * q.y + e, y: b * q.x + d * q.y + f }))));
}
const near = (got: { x: number; y: number }[], want: { x: number; y: number }[]) => {
  expect(got).toHaveLength(want.length);
  got.forEach((q, i) => { expect(q.x).toBeCloseTo(want[i].x, 6); expect(q.y).toBeCloseTo(want[i].y, 6); });
};

test.describe("F04 espelhar", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
    await expect(btn(page, "horizontal")).toBeDisabled();
  });

  test("F04-H17 espelha o conjunto no próprio lugar; duas vezes volta; Ctrl+Z desfaz", async ({ page }) => {
    const g = guard(page);
    await importArt(page);
    const p0 = await points(page);
    const xs = p0.map((q) => q.x), ys = p0.map((q) => q.y);
    const sx = Math.min(...xs) + Math.max(...xs), sy = Math.min(...ys) + Math.max(...ys);
    await btn(page, "horizontal").click();
    near(await points(page), p0.map((q) => ({ x: sx - q.x, y: q.y })));
    await expect(angle(page)).toHaveValue("0");
    await a11y(page);
    await btn(page, "horizontal").click();
    near(await points(page), p0);
    await page.keyboard.press("Control+Shift+V");
    near(await points(page), p0.map((q) => ({ x: q.x, y: sy - q.y })));
    await expect(page.getByText("3 selecionado(s)")).toBeVisible(); // Ctrl+Shift+V não colou nada
    await page.keyboard.press("Control+z");
    near(await points(page), p0);
    g.check();
  });

  test("F04-E11 peça girada: o ângulo troca de lado e continua editável", async ({ page }) => {
    await importArt(page);
    await angle(page).fill("30");
    await angle(page).press("Enter");
    await page.keyboard.press("Control+Shift+H"); // dentro do campo o atalho não vale
    await expect(angle(page)).toHaveValue("30");
    await btn(page, "horizontal").click();
    await expect(angle(page)).toHaveValue("-30");
    await angle(page).fill("0");
    await angle(page).press("Enter");
    await expect(angle(page)).toHaveValue("0");
  });

  test("F04-E12 imagem espelhada continua clicável e grava a mesma quantidade", async ({ page }) => {
    const cut = async () => Number((await page.locator("dt", { hasText: /^Corte$/ }).locator("+ dd").textContent())!.replace(" m", ""));
    await mock(page, (m) => m.importImage());
    await page.getByRole("button", { name: /Importar/ }).click();
    await expect.poll(cut).toBeGreaterThan(3.5);
    const before = await cut();
    const c = page.getByRole("img", { name: /Área de trabalho/ });
    const [zoom, x, y] = (await c.getAttribute("data-view"))!.split(",").map(Number);
    const box = (await c.boundingBox())!;
    // o disco preto fica à direita (30, 10); espelhado, vai para (10, 10)
    const tone = (mx: number) => c.evaluate((el: HTMLCanvasElement, [px, py]) => {
      const k = el.width / el.clientWidth;
      return el.getContext("2d")!.getImageData(Math.round(px * k), Math.round(py * k), 1, 1).data[0];
    }, [x + mx * zoom, y + 12 * zoom]);
    const [left, right] = [await tone(10), await tone(30)];
    await btn(page, "horizontal").click();
    await expect.poll(() => tone(10)).toBe(right);
    expect(await tone(30)).not.toBe(right);
    expect(left).not.toBe(right);
    await page.waitForTimeout(400); // o cálculo do trabalho é refeito 150 ms depois
    expect(Math.abs((await cut()) - before)).toBeLessThan(0.05);
    await page.mouse.click(box.x + x + 200 * zoom, box.y + y + 200 * zoom);
    await expect(page.getByText("1 selecionado(s)")).toHaveCount(0);
    await page.mouse.click(box.x + x + 20 * zoom, box.y + y + 10 * zoom);
    await expect(page.getByText("1 selecionado(s)")).toBeVisible();
  });
});
