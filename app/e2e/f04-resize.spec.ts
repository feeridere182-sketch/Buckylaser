// F04 Redimensionar a arte: campos de largura/altura com proporção travada, e alças na tela.
// A arte da imitação tem 110 × 70 mm (retângulo de 5,5 a 115,75).
import { test, expect, type Page } from "@playwright/test";
import { a11y, firstRun, guard, importArt } from "./helpers";

const width = (p: Page) => p.getByRole("group", { name: "Tamanho da seleção" }).getByRole("textbox", { name: /^Largura/ });
const height = (p: Page) => p.getByRole("group", { name: "Tamanho da seleção" }).getByRole("textbox", { name: /^Altura/ });
const sizeText = (p: Page) => p.locator(".statusbar");

/** Converte mm do projeto em pixels da página, a partir da vista atual do canvas. */
async function toPage(page: Page, x: number, y: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [zoom, panX, panY] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const box = (await c.boundingBox())!;
  return { x: box.x + panX + x * zoom, y: box.y + panY + y * zoom, zoom };
}

test.describe("F04 redimensionar", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
  });

  test("F04-E1 sem seleção os campos ficam desligados", async ({ page }) => {
    await expect(width(page)).toBeDisabled();
    await expect(height(page)).toBeDisabled();
    await importArt(page);
    await expect(width(page)).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(width(page)).toBeDisabled();
  });

  test("F04-H1 largura com proporção travada muda a altura junto", async ({ page }) => {
    const g = guard(page);
    await importArt(page);
    await expect(width(page)).toHaveValue("110");
    await expect(height(page)).toHaveValue("70");
    await width(page).fill("55");
    await width(page).press("Enter");
    await expect(height(page)).toHaveValue("35");
    await expect(sizeText(page)).toContainText("55.0 × 35.0 mm");
    await a11y(page);
    // desfazer volta ao tamanho original num passo só
    await width(page).press("Tab"); // sai do campo: atalhos não valem enquanto se digita
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+a");
    await expect(width(page)).toHaveValue("110");
    g.check();
  });

  test("F04-H2 proporção livre muda um eixo só", async ({ page }) => {
    await importArt(page);
    const lock = page.getByRole("button", { name: "Manter proporção" });
    await expect(lock).toHaveAttribute("aria-pressed", "true");
    await lock.click();
    await expect(lock).toHaveAttribute("aria-pressed", "false");
    await height(page).fill("140");
    await height(page).press("Enter");
    await expect(width(page)).toHaveValue("110");
    await expect(height(page)).toHaveValue("140");
  });

  test("F04-N1 tamanho zero é recusado", async ({ page }) => {
    await importArt(page);
    await width(page).fill("0");
    await width(page).press("Enter");
    await expect(page.getByText("Mínimo 0,1 mm")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(width(page)).toHaveValue("110");
  });

  test("F04-H3 arrastar o canto escala na proporção, o lado num eixo só", async ({ page }) => {
    const g = guard(page);
    await importArt(page);
    // canto de baixo à direita da caixa (4 px de folga em volta da arte)
    let p = await toPage(page, 115, 75);
    await page.mouse.move(p.x + 4, p.y + 4);
    await page.mouse.down();
    const q = await toPage(page, 115 + 110, 75 + 30); // puxa bem mais para a direita do que para baixo
    await page.mouse.move(q.x + 4, q.y + 4, { steps: 8 });
    await page.mouse.up();
    // proporção mantida: 110 × 70 vira algo como 2× nos dois eixos
    const w1 = Number((await width(page).inputValue()).replace(",", "."));
    const h1 = Number((await height(page).inputValue()).replace(",", "."));
    expect(w1).toBeGreaterThan(150);
    expect(w1 / h1).toBeCloseTo(110 / 70, 2);

    // lado direito: só a largura muda
    p = await toPage(page, 5 + w1, 5 + h1 / 2);
    await page.mouse.move(p.x + 4, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 4 - 40, p.y + 25, { steps: 5 });
    await page.mouse.up();
    const w2 = Number((await width(page).inputValue()).replace(",", "."));
    await expect(height(page)).toHaveValue(String(Number(h1.toFixed(2))).replace(".", ","));
    expect(w2).toBeLessThan(w1);
    // dois arrastos = dois passos no desfazer
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+a");
    await expect(width(page)).toHaveValue("110");
    g.check();
  });
});

test("F04-E2 a barra de tamanho cabe a 1024 px", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  await firstRun(page);
  await importArt(page);
  const over = await page.locator(".topbar").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(over).toBeLessThanOrEqual(0);
  await expect(page.getByRole("textbox", { name: /^Altura/ })).toBeInViewport();
});
