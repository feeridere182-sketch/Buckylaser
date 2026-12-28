// Copiar, recortar, colar, duplicar, agrupar e desagrupar.
// A arte da imitação: retângulo de 110 × 70 mm em (5, 5), círculo r 15 em (35, 40), quadrado de 30 em (70, 25).
import { test, expect, type Page } from "@playwright/test";
import { a11y, firstRun, guard, importArt, mock } from "./helpers";

const status = (p: Page) => p.locator(".statusbar");
const count = (p: Page, n: number) => expect(p.getByRole("img", { name: new RegExp(`com ${n} objetos`) })).toBeVisible();
const xField = (p: Page) => p.getByRole("toolbar", { name: /Posição, tamanho e ângulo/ }).getByRole("textbox", { name: /^X/ });

async function toPage(page: Page, x: number, y: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [zoom, panX, panY] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const box = (await c.boundingBox())!;
  return { x: box.x + panX + x * zoom, y: box.y + panY + y * zoom };
}
async function clickAt(page: Page, x: number, y: number, modifiers: ("Shift")[] = []) {
  const p = await toPage(page, x, y);
  for (const k of modifiers) await page.keyboard.down(k);
  await page.mouse.click(p.x, p.y);
  for (const k of modifiers) await page.keyboard.up(k);
}
/** Clica no contorno do círculo (borda direita) e do quadrado (borda de cima). */
const circleEdge = (page: Page, mods: ("Shift")[] = []) => clickAt(page, 50, 40, mods);
const squareEdge = (page: Page, mods: ("Shift")[] = []) => clickAt(page, 85, 25, mods);

test.describe("F07 copiar e agrupar", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
    await importArt(page);
  });

  test("F07-H1 Ctrl+C / Ctrl+V cola uma cópia um pouco abaixo, de novo mais abaixo", async ({ page }) => {
    const g = guard(page);
    await page.keyboard.press("Escape");
    await circleEdge(page);
    await expect(status(page)).toContainText("1 selecionado(s): 30.0 × 30.0 mm");
    const x0 = Number((await xField(page).inputValue()).replace(",", "."));
    await page.keyboard.press("Control+c");
    await page.keyboard.press("Control+v");
    await count(page, 4);
    expect(Number((await xField(page).inputValue()).replace(",", "."))).toBeCloseTo(x0 + 5, 1);
    await page.keyboard.press("Control+v");
    await count(page, 5);
    expect(Number((await xField(page).inputValue()).replace(",", "."))).toBeCloseTo(x0 + 10, 1);
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await count(page, 3);
    g.check();
  });

  test("F07-H2 duplicar pelo botão e recortar/colar", async ({ page }) => {
    await page.getByRole("button", { name: "Duplicar (Ctrl+D)" }).click();
    await count(page, 6);
    await expect(status(page)).toContainText("3 selecionado(s)");
    await page.keyboard.press("Control+x");
    await count(page, 3);
    await page.keyboard.press("Control+v");
    await count(page, 6);
  });

  test("F07-H3 agrupar: um clique pega o grupo, que se move junto; desagrupar solta", async ({ page }) => {
    const g = guard(page);
    await page.keyboard.press("Escape");
    await circleEdge(page);
    await squareEdge(page, ["Shift"]);
    await expect(status(page)).toContainText("2 selecionado(s)");
    await page.getByRole("button", { name: "Agrupar (Ctrl+G)" }).click();
    await expect(page.getByRole("button", { name: "Agrupar (Ctrl+G)" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Desagrupar (Ctrl+Shift+G)" })).toBeEnabled();
    await page.keyboard.press("Escape");
    // clicar só no círculo seleciona o grupo
    await circleEdge(page);
    await expect(status(page)).toContainText("2 selecionado(s): 80.0 × 30.0 mm");
    // as setas movem o grupo todo: 10 mm para a direita
    await page.keyboard.press("Shift+ArrowRight");
    // Shift-clique no quadrado (agora em x 95) tira o grupo inteiro da seleção
    await clickAt(page, 95, 25, ["Shift"]);
    await expect(status(page)).toContainText("3 objeto(s)");
    await a11y(page);
    await clickAt(page, 60, 40); // borda direita do círculo, já 10 mm à direita
    await expect(status(page)).toContainText("2 selecionado(s)");
    await page.keyboard.press("Control+Shift+g");
    await page.keyboard.press("Escape");
    await clickAt(page, 60, 40);
    await expect(status(page)).toContainText("1 selecionado(s): 30.0 × 30.0 mm");
    g.check();
  });

  test("F07-E1 grupo copiado vira grupo novo; o grupo fica salvo no projeto", async ({ page }) => {
    await page.keyboard.press("Control+g");
    await page.keyboard.press("Control+d");
    await count(page, 6);
    await page.keyboard.press("Escape");
    await circleEdge(page);
    // o original continua um grupo de 3 só (a cópia é outro grupo)
    await expect(status(page)).toContainText("3 selecionado(s): 110.0 × 70.0 mm");
    await mock(page, (m) => m.pickFile(null));
    await page.keyboard.press("Control+s");
    await expect(page.locator(".doc-name")).toHaveText("projeto.lzp");
    const saved = JSON.parse(Object.values(await mock(page, (m) => m.files()))[0]);
    const groups = new Set(saved.shapes.map((s: { group?: string }) => s.group));
    expect(groups.size).toBe(2);
    expect(groups.has(undefined)).toBe(false);
  });

  test("F07-N1 sem seleção nada é copiado; colar sem ter copiado não faz nada", async ({ page }) => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+v");
    await count(page, 3);
    await page.keyboard.press("Control+c");
    await page.keyboard.press("Control+v");
    await count(page, 3);
    await expect(page.getByRole("button", { name: "Duplicar (Ctrl+D)" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Desagrupar (Ctrl+Shift+G)" })).toBeDisabled();
  });
});
