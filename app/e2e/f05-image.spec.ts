// F05 Gravar uma foto: importar imagem, camada no modo Imagem, pontilhado, intervalo.
// A imagem da imitação tem 40 × 20 mm: metade esquerda em degradê, um disco preto de 7,5 mm de raio
// à direita. Área escura ≈ 10 × 20 mm + π·7,5² ≈ 377 mm²: a 0,1 mm dá ≈ 3,8 m de gravação.
import { test, expect, type Page } from "@playwright/test";
import { a11y, connectSim, firstRun, guard, importArt, mock } from "./helpers";

const cutMeters = async (p: Page) => {
  const t = await p.locator("dt", { hasText: /^Corte$/ }).locator("+ dd").textContent();
  return Number(t!.replace(" m", ""));
};
async function toPage(page: Page, x: number, y: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [zoom, panX, panY] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const box = (await c.boundingBox())!;
  return { x: box.x + panX + x * zoom, y: box.y + panY + y * zoom };
}
const canvasPixels = (p: Page) => p.locator("canvas").first().evaluate((c: HTMLCanvasElement) => c.toDataURL());

async function importImage(page: Page) {
  await mock(page, (m) => m.importImage());
  await page.getByRole("button", { name: /Importar/ }).click();
  await expect(page.getByText("1 selecionado(s)")).toBeVisible();
}

test.describe("F05 imagem", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
  });

  test("F05-H1 importar uma imagem cria camada no modo Imagem e grava até o fim", async ({ page }) => {
    const g = guard(page);
    const empty = await canvasPixels(page);
    await importImage(page);
    await expect(page.getByRole("combobox", { name: "Modo da camada 00" })).toHaveValue("image");
    await expect(page.getByRole("group", { name: "Imagem" })).toBeVisible();
    await expect(page.getByLabel("Pontilhado")).toHaveValue("jarvis");
    // a imagem aparece no espaço de trabalho
    expect(await canvasPixels(page)).not.toEqual(empty);
    await expect.poll(() => cutMeters(page)).toBeGreaterThan(3.5);
    expect(await cutMeters(page)).toBeLessThan(4.1);
    await page.getByRole("button", { name: /Preview do trabalho/ }).click();
    await a11y(page);
    await connectSim(page);
    await mock(page, (m) => m.setSpeed(400));
    await page.getByRole("button", { name: /^Iniciar/ }).click();
    await expect(page.getByText("Trabalho concluído.")).toBeVisible({ timeout: 20_000 });
    g.check();
  });

  test("F05-H2 intervalo maior grava menos; tons de cinza mostram a potência mínima", async ({ page }) => {
    await importImage(page);
    await expect.poll(() => cutMeters(page)).toBeGreaterThan(3.5);
    await page.getByLabel("Intervalo").fill("0,5");
    await page.getByLabel("Intervalo").press("Enter");
    // a mesma área com pontos 5× maiores: 1/5 do caminho
    await expect.poll(() => cutMeters(page)).toBeLessThan(0.9);
    expect(await cutMeters(page)).toBeGreaterThan(0.6);
    await expect(page.getByLabel("Potência mín.")).toHaveCount(0);
    await page.getByLabel("Pontilhado").selectOption("grayscale");
    await expect(page.getByLabel("Potência mín.")).toBeVisible();
  });

  test("F05-E1 imagem e SVG juntos: cada um na sua camada; imagem fora do modo Imagem é avisada", async ({ page }) => {
    await importArt(page);
    await importImage(page);
    // o SVG usa as camadas 00 e 01; a imagem vai para a 02
    await expect(page.getByRole("combobox", { name: "Modo da camada 02" })).toHaveValue("image");
    await expect(page.getByRole("combobox", { name: "Modo da camada 00" })).toHaveValue("line");
    await page.getByRole("combobox", { name: "Modo da camada 02" }).selectOption("line");
    await expect(page.getByText(/tem imagem, mas não está no modo Imagem/)).toBeVisible();
  });

  test("F05-E2 clicar dentro da imagem seleciona; o projeto salvo guarda a imagem", async ({ page }) => {
    await importImage(page);
    // limpa a seleção clicando longe da imagem (ela fica de 0 a 40 × 0 a 20 mm)
    let p = await toPage(page, 150, 150);
    await page.mouse.click(p.x, p.y);
    await expect(page.getByText("1 selecionado(s)")).toHaveCount(0);
    // um clique no meio da imagem (longe da borda) seleciona
    p = await toPage(page, 20, 10);
    await page.mouse.click(p.x, p.y);
    await expect(page.getByText("1 selecionado(s)")).toBeVisible();
    await page.keyboard.press("Control+s");
    const files = await mock(page, (m) => m.files());
    const saved = JSON.parse(Object.values(files)[0]);
    expect(saved.shapes[0].image.width_px).toBe(80);
    expect(saved.layers[0].mode).toBe("image");
  });
});
