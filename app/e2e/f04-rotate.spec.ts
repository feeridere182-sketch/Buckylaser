// F04 Girar e posicionar a arte: botões de 90°, campo Ângulo, alça de girar e campos X/Y.
// A arte da imitação tem 110 × 70 mm, com o centro em (60, 40) no projeto.
import { test, expect, type Page } from "@playwright/test";
import { a11y, firstRun, guard, importArt } from "./helpers";

const field = (p: Page, name: RegExp) => p.getByRole("toolbar", { name: /Posição, tamanho e ângulo/ }).getByRole("textbox", { name });
const num = async (p: Page, name: RegExp) => Number((await field(p, name).inputValue()).replace(",", "."));

async function toPage(page: Page, x: number, y: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [zoom, panX, panY] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const box = (await c.boundingBox())!;
  return { x: box.x + panX + x * zoom, y: box.y + panY + y * zoom };
}

test.describe("F04 girar e posicionar", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
  });

  test("F04-E3 sem seleção a barra fica desligada e explica", async ({ page }) => {
    await expect(field(page, /^X/)).toBeDisabled();
    await expect(field(page, /^Ângulo/)).toBeDisabled();
    await expect(page.getByRole("button", { name: /Girar 90° no sentido anti-horário/ })).toBeDisabled();
    await expect(page.getByText("Selecione uma arte para editar a posição, o tamanho e o ângulo.")).toBeVisible();
  });

  test("F04-H4 girar 90° troca largura e altura, e desfazer volta", async ({ page }) => {
    const g = guard(page);
    await importArt(page);
    await expect(field(page, /^Ângulo/)).toHaveValue("0");
    await page.getByRole("button", { name: /Girar 90° no sentido anti-horário/ }).click();
    await expect(field(page, /^Ângulo/)).toHaveValue("90");
    await expect(field(page, /^Largura/)).toHaveValue("70");
    await expect(field(page, /^Altura/)).toHaveValue("110");
    await page.getByRole("button", { name: /Girar 90° no sentido horário/ }).click();
    await page.getByRole("button", { name: /Girar 90° no sentido horário/ }).click();
    await expect(field(page, /^Ângulo/)).toHaveValue("-90");
    await a11y(page);
    for (let i = 0; i < 3; i++) await page.keyboard.press("Control+z");
    await expect(field(page, /^Ângulo/)).toHaveValue("0");
    await expect(field(page, /^Largura/)).toHaveValue("110");
    g.check();
  });

  test("F04-H5 ângulo digitado gira em torno do centro", async ({ page }) => {
    await importArt(page);
    const x0 = await num(page, /^X/), y0 = await num(page, /^Y/);
    await field(page, /^Ângulo/).fill("45");
    await field(page, /^Ângulo/).press("Enter");
    await expect(field(page, /^Ângulo/)).toHaveValue("45");
    // caixa de um retângulo de 110 × 70 girado 45°: (110 + 70) · cos 45°
    expect(await num(page, /^Largura/)).toBeCloseTo(180 * Math.SQRT1_2, 1);
    expect(await num(page, /^X/)).toBeCloseTo(x0, 1);
    expect(await num(page, /^Y/)).toBeCloseTo(y0, 1);
  });

  test("F04-H6 X e Y levam o centro da seleção ao ponto digitado", async ({ page }) => {
    await importArt(page);
    const y0 = await num(page, /^Y/);
    await field(page, /^X/).fill("200");
    await field(page, /^X/).press("Enter");
    await expect(field(page, /^X/)).toHaveValue("200");
    expect(await num(page, /^Y/)).toBeCloseTo(y0, 2);
    await field(page, /^Y/).fill("150,5");
    await field(page, /^Y/).press("Enter");
    await expect(field(page, /^Y/)).toHaveValue("150,5");
    await expect(field(page, /^Largura/)).toHaveValue("110"); // mover não muda o tamanho
  });

  test("F04-H7 alça de girar, com Shift em passos de 15°", async ({ page }) => {
    const g = guard(page);
    await importArt(page);
    // alça: 22 px acima da caixa (que tem 4 px de folga), no meio da borda de cima (y = 5 mm)
    const top = await toPage(page, 60, 5);
    const c = await toPage(page, 60, 40);
    await page.mouse.move(top.x, top.y - 4 - 22);
    await page.mouse.down();
    // leva o ponteiro para a esquerda do centro: cerca de 90° anti-horário, um pouco a mais
    await page.keyboard.down("Shift");
    await page.mouse.move(c.x - 150, c.y + 20, { steps: 10 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    const a = await num(page, /^Ângulo/);
    expect(Math.abs(a % 15)).toBeLessThan(0.01);
    expect(a).toBeGreaterThanOrEqual(90);
    expect(a).toBeLessThanOrEqual(180);
    g.check();
  });

  test("F04-E4 a barra numérica cabe a 1024 px", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 700 });
    await importArt(page);
    for (const sel of [".topbar", ".numbar"]) {
      const over = await page.locator(sel).evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(over, sel).toBeLessThanOrEqual(0);
    }
    await expect(page.getByRole("button", { name: /Girar 90° no sentido horário/ })).toBeInViewport();
  });
});
