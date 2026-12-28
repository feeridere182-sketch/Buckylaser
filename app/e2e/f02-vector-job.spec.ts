// F02 Gravar/cortar uma arte vetorial: S04 importar -> S05 camadas -> preview -> S07 iniciar
import { test, expect, type Page } from "@playwright/test";
import { a11y, connectSim, firstRun, guard, importArt, mock } from "./helpers";

const status = (page: Page) => page.locator(".status-text");
const startBtn = (page: Page) => page.getByRole("button", { name: /^Iniciar/ });

test.describe("F02 trabalho vetorial", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
  });

  test("F02-H1 importar, ajustar a camada, iniciar e concluir", async ({ page }) => {
    const g = guard(page);
    await importArt(page);
    const rows = page.locator("table.layers tbody tr");
    await expect(rows).toHaveCount(2); // duas cores no arquivo = duas camadas
    await page.getByRole("textbox", { name: /^Velocidade mm/ }).fill("1200");
    await page.getByRole("textbox", { name: /^Velocidade mm/ }).press("Enter");
    await expect(rows.first()).toContainText("1200 / 20%");
    await page.getByRole("button", { name: /Preview do trabalho/ }).click();
    await expect(page.getByRole("button", { name: /Preview do trabalho/ })).toHaveAttribute("aria-pressed", "true");
    await connectSim(page);
    await a11y(page);
    await mock(page, (m) => m.setSpeed(20));
    await startBtn(page).click();
    await expect(page.getByRole("progressbar")).toBeVisible();
    await expect(page.getByText("Trabalho concluído.")).toBeVisible({ timeout: 10_000 });
    await expect(startBtn(page)).toBeEnabled();
    g.check();
  });

  test("F02-E1 arte fora da área bloqueia o início", async ({ page }) => {
    await importArt(page);
    await connectSim(page);
    for (let i = 0; i < 30; i++) await page.keyboard.press("Shift+ArrowRight");
    await expect(page.getByText(/A arte sai da área da máquina/)).toBeVisible();
    await expect(startBtn(page)).toBeDisabled();
  });

  test("F02-E2 velocidade é mostrada e editada em mm/min", async ({ page }) => {
    await importArt(page);
    await expect(page.getByRole("textbox", { name: /^Velocidade mm/ })).toHaveValue("600"); // padrão 10 mm/s
    await page.getByRole("textbox", { name: /^Velocidade mm/ }).fill("50*60");
    await page.getByRole("textbox", { name: /^Velocidade mm/ }).press("Enter");
    await expect(page.getByRole("textbox", { name: /^Velocidade mm/ })).toHaveValue("3000");
  });

  test("F02-E3 sem nenhuma camada com saída não dá para iniciar nem salvar", async ({ page }) => {
    await importArt(page);
    await connectSim(page);
    for (const sw of await page.getByRole("switch", { name: /Saída da camada/ }).all()) await sw.click();
    await expect(startBtn(page)).toBeDisabled();
    await expect(page.getByRole("button", { name: "Salvar GCode…" })).toBeDisabled();
  });

  test("F02-E4 cabo solto no meio do trabalho avisa que o laser pode estar ligado", async ({ page }) => {
    await importArt(page);
    await connectSim(page);
    await startBtn(page).click();
    await expect(status(page)).toContainText("Rodando");
    await mock(page, (m) => m.unplug());
    await expect(page.locator(".notice.error")).toContainText("O laser pode continuar ligado");
    await expect(status(page)).toHaveText("Desconectado");
    await page.getByRole("button", { name: "Conectar" }).click();
    await expect(page.getByText("Controlador pronto")).toBeVisible();
  });

  test("F02-E5 pausar e continuar", async ({ page }) => {
    await importArt(page);
    await connectSim(page);
    await startBtn(page).click();
    await page.getByRole("button", { name: "Pausar" }).click();
    await expect(status(page)).toContainText("Pausado em");
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(status(page)).toContainText("Rodando");
  });

  test("F02-E6 Esc para o trabalho mesmo com o foco num campo", async ({ page }) => {
    await importArt(page);
    await connectSim(page);
    await startBtn(page).click();
    await page.getByLabel("Potência máx.").focus();
    await page.keyboard.press("Escape");
    await expect(page.getByText(/Trabalho interrompido \(parado pelo usuário\)/)).toBeVisible();
  });

  test("F02-E7 clique duplo em Iniciar não pausa o trabalho", async ({ page }) => {
    await importArt(page);
    await connectSim(page);
    await startBtn(page).dblclick();
    await page.waitForTimeout(600);
    await expect(status(page)).toContainText("Rodando");
    // e clique duplo em Pausar não solta de novo; um clique só, solta
    await page.getByRole("button", { name: "Pausar" }).dblclick();
    await page.waitForTimeout(600);
    await expect(status(page)).toContainText("Pausado");
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await expect(status(page)).toContainText("Rodando");
  });

  test("F02-E8 alarme no meio do trabalho: faixa, bloqueio e desbloqueio confirmado", async ({ page }) => {
    await importArt(page);
    await connectSim(page);
    await startBtn(page).click();
    await mock(page, (m) => m.alarm(1, "Fim de curso acionado."));
    const banner = page.getByRole("alert").filter({ hasText: "travou por segurança" });
    await expect(banner).toContainText("alarme 1");
    await expect(startBtn(page)).toBeDisabled();
    await a11y(page);
    page.once("dialog", (d) => d.dismiss()); // cancelar mantém o alarme
    await banner.getByRole("button", { name: "Desbloquear…" }).click();
    await expect(banner).toBeVisible();
    page.once("dialog", (d) => d.accept());
    await banner.getByRole("button", { name: "Desbloquear…" }).click();
    await expect(banner).toBeHidden();
    await expect(startBtn(page)).toBeEnabled();
  });

  test("F02-E9 erro do controlador interrompe e mostra a mensagem", async ({ page }) => {
    await importArt(page);
    await connectSim(page);
    await startBtn(page).click();
    await mock(page, (m) => m.commandError(20, "Comando não suportado."));
    await expect(page.getByText(/Trabalho interrompido \(erro do controlador\)/)).toBeVisible();
    await expect(startBtn(page)).toBeEnabled();
  });

  test("F02-E10 camada em Preenchimento já não fica de fora (era um aviso antes do F03)", async ({ page }) => {
    await importArt(page);
    await page.getByRole("combobox", { name: "Modo da camada 00" }).selectOption("fill");
    await expect(page.getByRole("group", { name: "Preenchimento" })).toBeVisible();
    await expect(page.getByText(/ficaram de fora/)).toHaveCount(0);
  });

  test("F02-E11 paleta, desfazer, refazer e apagar", async ({ page }) => {
    await importArt(page);
    await page.getByRole("button", { name: "Camada 05" }).click();
    await expect(page.locator("table.layers tbody tr")).toHaveCount(1);
    await page.keyboard.press("Control+z");
    await expect(page.locator("table.layers tbody tr")).toHaveCount(2);
    await page.keyboard.press("Delete");
    await expect(page.getByText("0 objeto(s)")).toBeVisible();
    await page.keyboard.press("Control+z");
    await expect(page.getByText("3 objeto(s)")).toBeVisible();
    await page.keyboard.press("Control+y");
    await expect(page.getByText("0 objeto(s)")).toBeVisible();
  });

  test("F02-E12 janela na largura mínima (1024 × 640) sem nada cortado", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 640 });
    await importArt(page);
    const hasHScroll = await page.locator(".dock").evaluate((d) => d.scrollWidth > d.clientWidth);
    expect(hasHScroll).toBe(false);
    await expect(page.getByRole("button", { name: "Conectar" })).toBeInViewport();
  });
});

test("F09-H1 salvar GCode informa quantas linhas", async ({ page }) => {
  await firstRun(page);
  await importArt(page);
  await page.getByRole("button", { name: "Salvar GCode…" }).click();
  await expect(page.getByText(/GCode salvo \(\d+ linhas\)/)).toBeVisible();
});
