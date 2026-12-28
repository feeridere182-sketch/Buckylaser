import { expect, test } from "@playwright/test";
import { a11y, firstRun, guard, importArt, mock } from "./helpers";

test("F08-H20 porta de verdade: espera a placa ficar estável antes de liberar o movimento", async ({ page }) => {
  const g = guard(page);
  await page.clock.install();
  await firstRun(page);
  await importArt(page);
  await page.getByRole("combobox", { name: "Porta" }).selectOption("COM3");
  await page.getByRole("button", { name: "Conectar" }).click();
  await page.clock.runFor(1000);
  const wait = page.getByRole("group", { name: "Espera ao conectar" });
  const start = page.getByRole("button", { name: /^Iniciar/ }), frame = page.getByRole("button", { name: "Enquadrar" });
  await expect(wait).toContainText(/2\d s/);
  for (const b of [start, frame]) await expect(b).toBeDisabled();
  await expect(page.getByRole("button", { name: "Parar", exact: true })).toBeEnabled();
  await page.screenshot({ path: "test-results/espera.png" });
  await page.clock.runFor(20_000);
  await expect(wait).toContainText(/\D[6-9] s/);
  // a placa muda um ajuste sozinha: recomeça
  await mock(page, (m) => m.glitch());
  await page.clock.runFor(1000);
  await expect(wait).toContainText(/(29|30) s/);
  await expect(wait).toContainText("a contagem recomeçou");
  await page.clock.runFor(31_000);
  await expect(wait).toHaveCount(0);
  await expect(start).toBeEnabled();
  await expect(frame).toBeEnabled();
  await expect(page.getByText("A placa está estável. Pode usar.")).toBeVisible();
  // falhou de novo depois de liberada: volta a esperar; pular vale até desconectar
  await mock(page, (m) => m.glitch());
  await page.clock.runFor(1000);
  await expect(start).toBeDisabled();
  await wait.getByRole("button", { name: "Pular a espera" }).click();
  await expect(start).toBeEnabled();
  await mock(page, (m) => m.glitch());
  await page.clock.runFor(1000);
  await expect(wait).toHaveCount(0);
  await page.getByRole("button", { name: "Desconectar" }).click();
  await page.getByRole("button", { name: "Conectar" }).click();
  await page.clock.runFor(1000);
  await expect(wait).toBeVisible();
  g.check();
});

test("F08-E20 o simulador não espera, e a espera passa no teste de acessibilidade", async ({ page }) => {
  const g = guard(page);
  await firstRun(page);
  await importArt(page);
  await page.getByRole("button", { name: "Conectar" }).click();
  await expect(page.getByRole("button", { name: /^Iniciar/ })).toBeEnabled();
  await expect(page.getByRole("group", { name: "Espera ao conectar" })).toHaveCount(0);
  await page.getByRole("button", { name: "Desconectar" }).click();
  await page.getByRole("combobox", { name: "Porta" }).selectOption("COM3");
  await page.getByRole("button", { name: "Conectar" }).click();
  await expect(page.getByRole("group", { name: "Espera ao conectar" })).toBeVisible();
  await a11y(page);
  g.check();
});

test("F08-H21 em Opções a espera muda de tempo ou desliga, na hora, e fica guardado", async ({ page }) => {
  const g = guard(page);
  await firstRun(page);
  await importArt(page);
  const wait = page.getByRole("group", { name: "Espera ao conectar" }), start = page.getByRole("button", { name: /^Iniciar/ });
  const dl = page.getByRole("dialog", { name: "Opções" }), on = dl.getByRole("switch", { name: /Esperar a placa/ });
  const connect = async () => {
    await page.getByRole("combobox", { name: "Porta" }).selectOption("COM3");
    await page.getByRole("button", { name: "Conectar" }).click();
  };
  await connect();
  await expect(wait).toBeVisible();
  // desligar no meio da contagem libera na hora
  await page.getByRole("button", { name: "Opções…" }).click();
  await expect(dl.getByRole("textbox", { name: "Tempo da espera" })).toHaveValue("30");
  await a11y(page);
  await on.click();
  await expect(dl.getByRole("textbox", { name: "Tempo da espera" })).toHaveCount(0);
  await page.screenshot({ path: "test-results/opcao-espera.png" });
  await page.keyboard.press("Escape");
  await expect(wait).toHaveCount(0);
  await expect(start).toBeEnabled();
  await mock(page, (m) => m.glitch());
  await page.waitForTimeout(500);
  await expect(start).toBeEnabled();
  // continua desligada depois de reabrir
  await firstRun(page);
  await importArt(page);
  await connect();
  await expect(start).toBeEnabled();
  await page.getByRole("button", { name: "Desconectar" }).click();
  // ligada com 5 s: libera sozinha
  await page.getByRole("button", { name: "Opções…" }).click();
  await on.click();
  await dl.getByRole("textbox", { name: "Tempo da espera" }).fill("5");
  await page.keyboard.press("Enter");
  await dl.getByRole("button", { name: "Fechar" }).click();
  await connect();
  await expect(wait).toContainText(/[45] s/);
  await expect(start).toBeEnabled({ timeout: 8000 });
  g.check();
});
