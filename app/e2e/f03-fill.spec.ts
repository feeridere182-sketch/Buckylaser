// F03 Gravar uma área cheia: camada em Preenchimento, intervalo, ângulo, ida e volta.
// A camada 00 da imitação é um retângulo de 110 × 70 mm.
import { test, expect, type Page } from "@playwright/test";
import { a11y, connectSim, firstRun, guard, importArt, mock } from "./helpers";

const cutMeters = async (p: Page) => {
  const t = await p.locator("dt", { hasText: /^Corte$/ }).locator("+ dd").textContent();
  return Number(t!.replace(" m", ""));
};
const mode00 = (p: Page) => p.getByRole("combobox", { name: "Modo da camada 00" });

async function fillLayer0(page: Page) {
  await importArt(page);
  await page.getByRole("button", { name: /Editar camada 00/ }).click();
  await expect.poll(() => cutMeters(page)).toBeGreaterThan(0);
  const line = await cutMeters(page);
  await mode00(page).selectOption("fill");
  return line;
}

test.describe("F03 preenchimento", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
  });

  test("F03-H1 trocar para Preenchimento cobre a área e roda até o fim", async ({ page }) => {
    const g = guard(page);
    const line = await fillLayer0(page);
    // 110 × 70 mm com linhas a cada 0,1 mm: 700 linhas de 110 mm = 77 m (+ 0,21 m da camada 01)
    await expect.poll(() => cutMeters(page)).toBeCloseTo(77, 0);
    expect(line).toBeLessThan(1);
    await expect(page.getByRole("group", { name: "Preenchimento" })).toBeVisible();
    await page.getByRole("button", { name: /Preview do trabalho/ }).click();
    await a11y(page);
    await connectSim(page);
    await mock(page, (m) => m.setSpeed(400));
    await page.getByRole("button", { name: /^Iniciar/ }).click();
    await expect(page.getByText("Trabalho concluído.")).toBeVisible({ timeout: 20_000 });
    g.check();
  });

  test("F03-H2 intervalo maior grava menos; voltar para Linha esconde os ajustes", async ({ page }) => {
    await fillLayer0(page);
    await expect.poll(() => cutMeters(page)).toBeCloseTo(77, 0);
    await page.getByLabel("Intervalo").fill("0,5");
    await page.getByLabel("Intervalo").press("Enter");
    // 140 linhas de 110 mm, mais 0,21 m do contorno da camada 01 (círculo e quadrado, em Linha)
    await expect.poll(() => cutMeters(page)).toBeCloseTo(15.4 + 0.214, 1);
    await mode00(page).selectOption("line");
    await expect(page.getByRole("group", { name: "Preenchimento" })).toHaveCount(0);
    await expect.poll(() => cutMeters(page)).toBeLessThan(1);
  });

  test("F03-E1 ângulo e ida e volta ficam guardados na camada e no projeto", async ({ page }) => {
    await fillLayer0(page);
    await page.getByLabel("Ângulo da varredura").fill("45");
    await page.getByLabel("Ângulo da varredura").press("Enter");
    await page.getByRole("switch", { name: "Ida e volta" }).click();
    await expect(page.getByRole("switch", { name: "Ida e volta" })).toHaveAttribute("aria-checked", "false");
    // a 45° a área coberta é a mesma (± borda)
    await expect.poll(() => cutMeters(page)).toBeCloseTo(77, -0.5);
    await page.keyboard.press("Control+s");
    await expect(page.getByText(/Projeto salvo/)).toBeVisible();
    const cut = await mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).layers.find((l: { index: number }) => l.index === 0).cut);
    expect(cut).toMatchObject({ scan_angle_deg: 45, bidirectional: false, interval_mm: 0.1 });
  });

  test("F03-H3 fora do preview a área em Preenchimento aparece sombreada", async ({ page }) => {
    await importArt(page);
    const canvas = page.locator("canvas").first();
    const shot = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
    await page.waitForTimeout(300);
    const asLine = await shot();
    await mode00(page).selectOption("fill");
    await expect.poll(shot).not.toBe(asLine);
    await mode00(page).selectOption("line");
    await expect.poll(shot).toBe(asLine);
  });

  test("F03-N1 intervalo fora da faixa é recusado", async ({ page }) => {
    await fillLayer0(page);
    await page.getByLabel("Intervalo").fill("0");
    await page.getByLabel("Intervalo").press("Enter");
    await expect(page.getByText("Mínimo 0,01 mm")).toBeVisible();
  });
});
