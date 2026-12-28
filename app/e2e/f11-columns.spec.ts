import { expect, test } from "@playwright/test";
import { a11y, connectSim, firstRun, guard, importArt, mock } from "./helpers";
import { cleanLayout, DEFAULT_LAYOUT, dockSize, movePanel } from "../src/layout";

test("F11-H6 janela larga: painéis em duas colunas, sem rolar; estreita volta a uma", async ({ page }) => {
  const g = guard(page);
  await page.setViewportSize({ width: 1920, height: 1010 });
  await firstRun(page);
  await importArt(page);
  await connectSim(page);
  await page.getByRole("button", { name: "Marcar origem" }).click();
  await expect(page.getByRole("group", { name: "Origem salva" })).toBeVisible();
  const at = async (name: string) => (await page.getByRole("region", { name, exact: true }).boundingBox())!;
  const dock = page.getByRole("complementary", { name: "Painéis" });
  const [layers, laser, job] = [await at("Camadas"), await at("Laser"), await at("Trabalho")];
  expect(laser.x).toBeGreaterThan(layers.x + layers.width);
  expect(laser.y).toBe(layers.y);
  expect(job.x).toBe(layers.x);
  expect(job.y - layers.y - layers.height, "sem vão entre os painéis da esquerda").toBeLessThan(12);
  expect(await dock.locator(".dock-col").evaluateAll((l) => Math.max(...l.map((d) => d.scrollHeight - d.clientHeight)))).toBeLessThanOrEqual(0);
  await a11y(page);
  await page.screenshot({ path: "test-results/colunas-1920.png" });

  await page.setViewportSize({ width: 1100, height: 700 });
  expect((await at("Laser")).x).toBe((await at("Camadas")).x);
  expect((await at("Laser")).y).toBeLessThan((await at("Trabalho")).y);
  g.check();
});

test("F03-H18 Tracejado no Modo da camada: liga, ajusta, grava menos e volta para Linha", async ({ page }) => {
  const g = guard(page);
  await firstRun(page);
  await importArt(page);
  const mode = page.getByRole("combobox", { name: "Modo da camada 00" });
  await page.getByRole("button", { name: /Editar camada 00/ }).click();
  await expect(page.getByRole("group", { name: "Tracejado" })).toHaveCount(0);
  await mode.selectOption("Tracejado");
  await expect(mode).toHaveValue("dash");
  const box = page.getByRole("group", { name: "Tracejado" });
  await expect(box.getByRole("textbox", { name: "Traço" })).toHaveValue("2");
  await box.getByRole("textbox", { name: "Espaço" }).fill("0,5");
  await box.getByRole("textbox", { name: "Espaço" }).press("Enter");
  await a11y(page);
  await page.screenshot({ path: "test-results/tracejado.png" });
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/Projeto salvo/)).toBeVisible();
  const saved = () => mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).layers.find((l: { index: number }) => l.index === 0));
  expect(await saved()).toMatchObject({ mode: "line", cut: { perf_on_mm: 2, perf_off_mm: 0.5 } });
  await mode.selectOption("Linha");
  await expect(box).toHaveCount(0);
  await page.keyboard.press("Control+s");
  await expect.poll(async () => (await saved()).cut.perf_on_mm).toBe(0);
  g.check();
});

test("F11-H7 Organizar: muda a ordem, a coluna e o que aparece; fica guardado e volta ao padrão", async ({ page }) => {
  const g = guard(page);
  await page.setViewportSize({ width: 1920, height: 1010 });
  await firstRun(page);
  const box = async (name: string) => (await page.getByRole("region", { name, exact: true }).boundingBox())!;
  const dl = page.getByRole("dialog");
  const open = () => page.getByRole("button", { name: "Organizar" }).click();
  await open();
  await a11y(page);
  await expect(dl.getByRole("switch", { name: /Iniciar/ })).toHaveCount(0);
  await dl.getByRole("button", { name: "Subir Trabalho" }).click();
  await dl.getByRole("button", { name: "Passar Macros para a direita" }).click();
  await dl.getByRole("switch", { name: "Mostrar Atalhos" }).click();
  await dl.getByRole("switch", { name: "Mostrar Console" }).click();
  await dl.getByRole("button", { name: "Subir Origem salva" }).click();
  await page.screenshot({ path: "test-results/organizar.png" });
  await dl.getByRole("button", { name: "Pronto" }).click();
  const check = async () => {
    expect((await box("Trabalho")).y).toBeLessThan((await box("Camadas")).y);
    expect((await box("Macros")).x).toBe((await box("Laser")).x);
    await expect(page.getByRole("region", { name: "Atalhos" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Console" })).toHaveCount(0);
    expect((await page.getByRole("group", { name: "Origem salva" }).boundingBox())!.y).toBeLessThan((await page.getByRole("heading", { name: "Mover a cabeça" }).boundingBox())!.y);
  };
  await check();
  await a11y(page);
  await firstRun(page); // recarrega a página: o arranjo continua
  await check();
  // com o Trabalho escondido, os avisos dele aparecem no Laser
  await importArt(page);
  await connectSim(page);
  await open();
  await dl.getByRole("switch", { name: "Mostrar Trabalho" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Laser", exact: true }).getByText(/Sem fim de curso/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Iniciar/ })).toBeVisible();
  // coluna mais alta que a janela: rolar até o fim não esconde Iniciar nem Parar
  await page.setViewportSize({ width: 1440, height: 640 });
  for (const col of await page.locator(".dock-col").all()) await col.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  for (const name of [/^Iniciar/, /^Parar$/]) await expect(page.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: /^Parar$/ }).click({ trial: true });
  await page.setViewportSize({ width: 1920, height: 1010 });
  await open();
  await dl.getByRole("button", { name: "Voltar ao padrão" }).click();
  await dl.getByRole("button", { name: "Pronto" }).click();
  expect((await box("Camadas")).y).toBeLessThan((await box("Trabalho")).y);
  await expect(page.getByRole("region", { name: "Atalhos" })).toHaveCount(0);
  g.check();
});

test("F11-N2 arranjo guardado estragado: conserta sem perder quadro", () => {
  expect(cleanLayout(null)).toEqual(DEFAULT_LAYOUT);
  const l = cleanLayout({ left: ["macros", "macros", "xis", 3], right: ["layers"], laser: "não", hidden: ["macros", "laser", "toString"], width: { left: 5, right: "x" }, height: { job: 200, console: null, xis: 3 } });
  expect(l).toEqual({ left: ["macros", "job", "console", "quick"], right: ["layers"], laser: DEFAULT_LAYOUT.laser, hidden: ["macros", "quick"], width: { left: 280, right: 320 }, height: { job: 200 } });
});

test("F11-H8 a faixa do alto mostra tudo com nome, até na janela menor", async ({ page }) => {
  const g = guard(page);
  await firstRun(page);
  const bar = page.getByRole("toolbar", { name: "Menu" });
  for (const width of [1920, 1440, 1024]) {
    await page.setViewportSize({ width, height: 700 });
    for (const name of ["Nova página", "Biblioteca…", "Mais ferramentas…", "Organizar", "Opções…"]) {
      const b = bar.getByRole("button", { name, exact: true });
      await expect(b).toBeInViewport({ ratio: 1 });
      await expect(b).toHaveText(name);
      expect((await b.boundingBox())!.y).toBeLessThan(40);
    }
    // Encaixe, Grade e Ajustar à tela ficam na borda esquerda da mesa, no meio da altura
    const mesa = (await page.locator("canvas").first().boundingBox())!;
    const tools = page.getByRole("group", { name: "Ver a grade" });
    for (const name of ["Encaixe", "Grade", "Ajustar à tela"]) await expect(tools.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
    const t = (await tools.boundingBox())!;
    expect(t.x + t.width - mesa.x).toBeLessThanOrEqual(80);
    // a dica da mesa vazia não fica atrás deles
    expect((await page.getByText(/^Importe um SVG/).boundingBox())!.x).toBeGreaterThan(t.x + t.width);
    expect(Math.abs(t.y + t.height / 2 - mesa.y - mesa.height / 2)).toBeLessThan(2);
  }
  await a11y(page);
  await bar.getByRole("button", { name: "Nova página" }).click();
  expect((await page.getByRole("navigation", { name: "Páginas do projeto" }).boundingBox())!.y).toBeLessThan(140);
  g.check();
});
