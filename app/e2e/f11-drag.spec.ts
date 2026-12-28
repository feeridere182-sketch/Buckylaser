import { expect, test, type Page } from "@playwright/test";
import { a11y, connectSim, firstRun, guard, importArt } from "./helpers";
import { DEFAULT_LAYOUT, dockSize, movePanel } from "../src/layout";

const box = async (page: Page, name: string) => (await page.getByRole("region", { name, exact: true }).boundingBox())!;
const drag = async (page: Page, from: [number, number], to: [number, number], drop = true) => {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 3 });
  await page.mouse.move(...to, { steps: 3 });
  if (drop) await page.mouse.up();
};
const title = async (page: Page, name: string): Promise<[number, number]> => { const b = await box(page, name); return [b.x + 120, b.y + 14]; };
const grip = async (page: Page, name: string): Promise<[number, number]> => { const b = (await page.getByRole("separator", { name, exact: true }).boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2]; };

test("F11-H9 arrastar pelo título muda a ordem e a coluna; fica guardado; Esc desiste", async ({ page }) => {
  const g = guard(page);
  await page.setViewportSize({ width: 1920, height: 1010 });
  await firstRun(page);
  const layers = await box(page, "Camadas");
  // Trabalho para cima de Camadas
  await drag(page, await title(page, "Trabalho"), [layers.x + 100, layers.y + 5], false);
  await expect(page.locator(".drag-tag")).toHaveText("Trabalho");
  await expect(page.locator(".drop-mark")).toBeVisible();
  await page.screenshot({ path: "test-results/arrastando.png" });
  await page.keyboard.press("Escape");
  await expect(page.locator(".drag-tag")).toHaveCount(0);
  await page.mouse.up();
  expect((await box(page, "Camadas")).y).toBeLessThan((await box(page, "Trabalho")).y);
  await drag(page, await title(page, "Trabalho"), [layers.x + 100, layers.y + 5]);
  expect((await box(page, "Trabalho")).y).toBeLessThan((await box(page, "Camadas")).y);
  // Console para baixo do Laser; arrastar não abre nem fecha o quadro
  const laser = await box(page, "Laser");
  const consoleOpen = await page.getByRole("button", { name: "Console" }).getAttribute("aria-expanded");
  await drag(page, await title(page, "Console"), [laser.x + 60, 960]);
  expect((await box(page, "Console")).x).toBe(laser.x);
  expect((await box(page, "Console")).y).toBeGreaterThan((await box(page, "Laser")).y);
  await expect(page.getByRole("button", { name: "Console" })).toHaveAttribute("aria-expanded", consoleOpen!);
  // um clique sem arrastar continua abrindo
  await page.getByRole("button", { name: "Console" }).click();
  await expect(page.getByRole("button", { name: "Console" })).toHaveAttribute("aria-expanded", consoleOpen === "true" ? "false" : "true");
  // solto no desenho, longe dos quadros: nada muda
  await drag(page, await title(page, "Trabalho"), [400, 500]);
  expect((await box(page, "Trabalho")).x).toBe(layers.x);
  await a11y(page);
  await firstRun(page);
  expect((await box(page, "Console")).x).toBe(laser.x);
  expect((await box(page, "Trabalho")).y).toBeLessThan((await box(page, "Camadas")).y);
  g.check();
});

test("F11-H10 puxar as bordas muda larguras e alturas; o que não cabe rola dentro; volta ao padrão", async ({ page }) => {
  const g = guard(page);
  await page.setViewportSize({ width: 1920, height: 1010 });
  await firstRun(page);
  await importArt(page);
  await connectSim(page);
  const before = { job: await box(page, "Trabalho"), laser: await box(page, "Laser") };
  let [x, y] = await grip(page, "Largura da coluna da esquerda");
  await drag(page, [x, y], [x - 100, y]);
  expect((await box(page, "Trabalho")).width).toBeCloseTo(before.job.width + 100, 0);
  expect((await box(page, "Laser")).width).toBe(before.laser.width);
  [x, y] = await grip(page, "Largura da coluna da direita");
  await drag(page, [x, y], [x - 60, y]);
  expect((await box(page, "Laser")).width).toBeCloseTo(before.laser.width + 60, 0);
  // nunca menor que o mínimo
  await drag(page, await grip(page, "Largura da coluna da direita"), [1900, y]);
  expect((await box(page, "Laser")).width).toBeGreaterThan(260);
  // altura do Trabalho: encolhe e rola por dentro, com o título à vista
  const whole = (await box(page, "Trabalho")).height;
  [x, y] = await grip(page, "Altura de Trabalho");
  await drag(page, [x, y], [x, y - 120]);
  const job = await box(page, "Trabalho");
  expect(job.height).toBeCloseTo(whole - 120, 0);
  const panel = page.getByRole("region", { name: "Trabalho", exact: true });
  await panel.evaluate((e) => { e.scrollTop = 9999; });
  expect(await panel.evaluate((e) => e.scrollTop)).toBeGreaterThan(50);
  await expect(panel.getByRole("heading", { name: "Trabalho" })).toBeInViewport({ ratio: 1 });
  await a11y(page);
  await page.screenshot({ path: "test-results/tamanhos.png" });
  // pelo teclado, sem mover a arte
  const sep = page.getByRole("separator", { name: "Altura de Trabalho" });
  await sep.focus();
  await page.keyboard.press("ArrowUp");
  expect((await box(page, "Trabalho")).height).toBeCloseTo(job.height - 16, 0);
  await sep.dblclick();
  await expect(sep).toHaveAttribute("aria-valuetext", "automática");
  // o Laser não encolhe: Iniciar e Parar sempre inteiros
  await expect(page.getByRole("separator", { name: /Altura de Laser/ })).toHaveCount(0);
  // janela menor: as colunas se ajustam e o desenho não some
  await page.setViewportSize({ width: 1300, height: 760 });
  expect((await page.locator("canvas").first().boundingBox())!.width).toBeGreaterThanOrEqual(415);
  await expect(page.getByRole("button", { name: /^Iniciar/ })).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1920, height: 1010 });
  await page.getByRole("button", { name: "Organizar" }).click();
  await page.getByRole("button", { name: "Voltar ao padrão" }).click();
  await page.getByRole("button", { name: "Pronto" }).click();
  expect((await box(page, "Trabalho")).width).toBe(before.job.width);
  g.check();
});

test("F11-E3 sem quadro à esquerda a coluna some, e arrastar para lá cria de novo; em uma coluna também arrasta", async ({ page }) => {
  const g = guard(page);
  await page.addInitScript(() => localStorage.setItem("laser.arranjo", JSON.stringify({ left: [], right: ["layers", "job", "console", "macros", "quick"], laser: [], hidden: ["quick"] })));
  await page.setViewportSize({ width: 1920, height: 1010 });
  await firstRun(page);
  const dock = page.getByRole("complementary", { name: "Painéis" });
  expect((await dock.boundingBox())!.width).toBe(320);
  await page.locator(".dock-col").nth(1).evaluate((e) => { e.scrollTop = 0; });
  await page.getByRole("region", { name: "Camadas", exact: true }).scrollIntoViewIfNeeded();
  await drag(page, await title(page, "Camadas"), [1500, 500], false);
  await expect(page.locator(".drop-mark")).toHaveText("Nova coluna");
  await page.mouse.up();
  expect((await dock.boundingBox())!.width).toBe(640);
  expect((await box(page, "Camadas")).x).toBeLessThan((await box(page, "Laser")).x);
  await page.setViewportSize({ width: 1100, height: 1000 });
  const laser = await box(page, "Laser");
  await drag(page, await title(page, "Camadas"), [laser.x + 100, laser.y + laser.height - 20]);
  expect((await box(page, "Camadas")).x).toBe((await box(page, "Laser")).x);
  await a11y(page);
  g.check();
});

test("F11-N3 mover e medir: contas do arranjo", () => {
  expect(movePanel(DEFAULT_LAYOUT, "job", "right", null)).toMatchObject({ left: ["layers", "console", "macros", "quick"], right: ["job"] });
  expect(movePanel(DEFAULT_LAYOUT, "macros", "left", "layers").left).toEqual(["macros", "layers", "job", "console", "quick"]);
  const big = { ...DEFAULT_LAYOUT, width: { left: 640, right: 640 } };
  expect(dockSize(big, 1920, true).total).toBe(1280);
  expect(dockSize(big, 1280, true)).toEqual({ left: 430, right: 430, total: 860 });
  expect(dockSize(big, 1280, false)).toEqual({ left: 0, right: 640, total: 640 });
  expect(dockSize(big, 600, true).total).toBe(280);
});
