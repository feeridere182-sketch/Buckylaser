// F04 Placa com nome: alinhar e distribuir. Cada grupo conta como uma peça.
// Arte da imitação: retângulo 110 × 70 em (5, 5); círculo r 15 em (35, 40); quadrado 30 em (70, 25).
import { test, expect, type Page } from "@playwright/test";
import { a11y, firstRun, guard, importArt } from "./helpers";

const bar = (p: Page) => p.getByRole("group", { name: "Alinhar e distribuir" });
const btn = (p: Page, name: string) => bar(p).getByRole("button", { name });
const status = (p: Page) => p.locator(".statusbar");

async function toPage(page: Page, x: number, y: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [zoom, panX, panY] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const box = (await c.boundingBox())!;
  return { x: box.x + panX + x * zoom, y: box.y + panY + y * zoom };
}
async function clickAt(page: Page, x: number, y: number, shift = false) {
  const p = await toPage(page, x, y);
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.click(p.x, p.y);
  if (shift) await page.keyboard.up("Shift");
}
/** X e Y do centro da seleção (coordenadas da máquina: Y sobe). */
async function center(page: Page) {
  const f = (n: RegExp) => page.getByRole("toolbar", { name: /Posição, tamanho e ângulo/ }).getByRole("textbox", { name: n });
  return { x: Number((await f(/^X/).inputValue()).replace(",", ".")), y: Number((await f(/^Y/).inputValue()).replace(",", ".")) };
}

test.describe("F04 alinhar e distribuir", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
    await importArt(page);
  });

  test("F04-H14 alinhar à esquerda e centros: a caixa da seleção é a referência", async ({ page }) => {
    const g = guard(page);
    await page.keyboard.press("Escape");
    await clickAt(page, 50, 40); // círculo (20..50)
    await clickAt(page, 85, 25, true); // quadrado (70..100)
    await expect(status(page)).toContainText("2 selecionado(s): 80.0 × 30.0 mm");
    await btn(page, "Alinhar à esquerda").click();
    // os dois começam em x 20: a caixa fica com 30 de largura
    await expect(status(page)).toContainText("2 selecionado(s): 30.0 × 30.0 mm");
    await page.keyboard.press("Control+z");
    await expect(status(page)).toContainText("80.0 × 30.0 mm");
    await btn(page, "Alinhar em cima").click();
    // círculo em y 25..55 e quadrado 25..55: já estavam alinhados em cima
    await expect(status(page)).toContainText("80.0 × 30.0 mm");
    await a11y(page);
    g.check();
  });

  test("F04-H15 texto no meio do retângulo: centros na horizontal e na vertical", async ({ page }) => {
    // seleciona o retângulo grande e o quadrado
    await page.keyboard.press("Escape");
    await clickAt(page, 60, 5);
    await clickAt(page, 85, 25, true);
    await btn(page, "Alinhar os centros na horizontal").click();
    await btn(page, "Alinhar os centros na vertical").click();
    // o quadrado vai para o centro do retângulo (60, 40): a caixa é a do retângulo
    await expect(status(page)).toContainText("2 selecionado(s): 110.0 × 70.0 mm");
    await page.keyboard.press("Escape");
    await clickAt(page, 75, 25); // borda de cima do quadrado, agora de 45 a 75 em x e 25 a 55 em y
    await expect(status(page)).toContainText("1 selecionado(s): 30.0 × 30.0 mm");
  });

  test("F04-E28 segurar a seta vira um passo só de desfazer e não apaga o histórico", async ({ page }) => {
    const x = page.getByRole("group", { name: "Posição da seleção" }).getByRole("textbox").first();
    await page.keyboard.press("Escape");
    await clickAt(page, 85, 25);
    await expect(x).toHaveValue("85");
    await page.keyboard.press("ArrowRight");
    for (let i = 0; i < 120; i++) await page.keyboard.down("ArrowRight"); // sem soltar: o navegador marca como repetição
    await page.keyboard.up("ArrowRight");
    await expect(x).toHaveValue("206");
    await page.keyboard.press("Control+z");
    await expect(x).toHaveValue("86");
    await page.keyboard.press("Control+z");
    await expect(x).toHaveValue("85");
    // tecla já presa quando o foco sai do campo: ainda dá para desfazer
    await x.focus();
    await page.keyboard.down("ArrowRight");
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    for (let i = 0; i < 5; i++) await page.keyboard.down("ArrowRight");
    await page.keyboard.up("ArrowRight");
    await expect(x).toHaveValue("90");
    await page.keyboard.press("Control+z");
    await expect(x).toHaveValue("85");
  });

  test("F04-H16 distribuir deixa espaços iguais; grupo conta como uma peça", async ({ page }) => {
    // três peças: retângulo, e o círculo + quadrado juntos não dariam 3. Duplica o quadrado para ter 3 soltas
    await page.keyboard.press("Escape");
    await clickAt(page, 85, 25);
    await page.keyboard.press("Control+d");
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowRight"); // cópia em x 105..135, y 30..60
    await clickAt(page, 50, 40, true);
    await clickAt(page, 85, 25, true);
    await expect(status(page)).toContainText("3 selecionado(s)");
    await btn(page, "Distribuir na horizontal").click();
    // pontas 20 e 135, peças de 30: sobra 25, espaço de 12,5. O quadrado do meio fica em 62,5..92,5
    await page.keyboard.press("Escape");
    await clickAt(page, 77.5, 25);
    await expect(status(page)).toContainText("1 selecionado(s): 30.0 × 30.0 mm");
    // agrupando duas, sobram 2 peças: distribuir desliga
    await clickAt(page, 50, 40, true);
    await page.keyboard.press("Control+g");
    await clickAt(page, 120, 30, true);
    await expect(status(page)).toContainText("3 selecionado(s)");
    await expect(btn(page, "Distribuir na horizontal")).toBeDisabled();
    await expect(btn(page, "Alinhar à esquerda")).toBeEnabled();
  });

  test("F04-E9 centralizar na área funciona com uma peça; com uma só, alinhar desliga", async ({ page }) => {
    await page.keyboard.press("Escape");
    await clickAt(page, 50, 40);
    await expect(btn(page, "Alinhar à esquerda")).toBeDisabled();
    await btn(page, "Centralizar na área da máquina").click();
    const c = await center(page);
    // perfil padrão: 400 × 400 mm
    expect(c.x).toBeCloseTo(200, 1);
    expect(c.y).toBeCloseTo(200, 1);
  });

  test("F04-E10 a barra com os botões de alinhar cabe a 1024 px", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 700 });
    const b = await btn(page, "Centralizar na área da máquina").boundingBox();
    // com folga para a borda da janela
    expect(b!.x + b!.width).toBeLessThanOrEqual(1024 - 8);
  });
});
