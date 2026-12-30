// F08 Retomar um trabalho no meio e moldura elástica. Só na imitação: nada aqui fala com um laser.
import { expect, test, type Page } from "@playwright/test";
import { a11y, connectSim, firstRun, guard, importArt, mock } from "./helpers";

const startBtn = (p: Page) => p.getByRole("button", { name: /^Iniciar/ });
const bar = (p: Page) => p.getByRole("group", { name: "Começar no meio do trabalho" });
const log = (p: Page) => mock(p, (m) => m.jogLog.slice());
const runs = (p: Page) => mock(p, (m) => m.runLog.slice());
const offer = (p: Page) => p.getByRole("group", { name: "Retomar o trabalho" });
const pending = (p: Page) => p.getByRole("group", { name: "Começo no meio do trabalho" });

test.describe("F08 retomar e contorno", () => {
  test.beforeEach(async ({ page }) => { await firstRun(page); await importArt(page); await connectSim(page); });

  test("F08-H19 parou no meio: retoma do ponto, com a posição do trabalho original", async ({ page }) => {
    const g = guard(page);
    await page.getByLabel("Começar de").selectOption("current_position");
    await mock(page, (m) => m.setSpeed(3));
    await startBtn(page).click();
    await expect(page.getByText(/^Rodando [1-9]/)).toBeVisible();
    await expect(bar(page)).toBeHidden();
    await page.getByRole("button", { name: "Parar" }).first().click();
    await expect(offer(page)).toContainText(/parou perto de [\d,]+ %/);
    // só prepara: nada roda até Iniciar
    await offer(page).getByRole("button").click();
    expect(await runs(page)).toHaveLength(1);
    await expect(offer(page)).toBeHidden();
    await expect(pending(page)).toBeVisible();
    await expect(bar(page).getByRole("status")).toContainText("Falta");
    await a11y(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await mock(page, (m) => m.setSpeed(200));
    await startBtn(page).click();
    await expect(page.getByText("Trabalho concluído.")).toBeVisible({ timeout: 10_000 });
    const jobs = await runs(page);
    expect(jobs[0]).toBe("job 0.0000 current_position 0,0");
    expect(jobs[1]).toMatch(/^job 0\.\d*[1-9]\d* current_position 0,0$/); // a cabeça parou longe de 0,0
    // terminou: o próximo começa do começo
    await expect(pending(page)).toBeHidden();
    g.check();
  });

  test("F08-H20 escolher o ponto no preview; mexer no desenho volta ao começo", async ({ page }) => {
    await page.keyboard.press("Alt+p");
    await expect(bar(page)).toBeHidden(); // só aparece a quem pede
    await page.getByRole("button", { name: "Começar no meio…" }).click();
    await expect(bar(page).getByRole("status")).toHaveText("Trabalho inteiro.");
    const pct = bar(page).getByRole("textbox", { name: /^Ponto de começo/ });
    await pct.fill("40");
    await pct.press("Enter");
    await expect(pending(page)).toContainText("Vai começar em 40 % do corte");
    await bar(page).getByRole("button", { name: "Do começo" }).click();
    await expect(pending(page)).toBeHidden();
    await bar(page).getByRole("slider").fill("25");
    await expect(pending(page)).toContainText("25 %");
    await page.keyboard.press("Alt+p");
    await page.keyboard.press("Control+a");
    await page.keyboard.press("ArrowRight");
    await expect(pending(page)).toBeHidden();
  });

  test("F08-H21 contorno elástico é guardado e vai no enquadramento", async ({ page }) => {
    const sel = page.getByLabel("Contorno do teste");
    await page.getByText("Velocidade e contorno").click();
    await sel.selectOption("hull");
    await page.getByRole("button", { name: "Enquadrar" }).click();
    await expect(page.getByText("Enquadramento concluído.")).toBeVisible({ timeout: 5_000 });
    expect((await log(page)).at(-1)).toMatch(/^frame elástico /);
    // um enquadramento não oferece retomada
    await expect(offer(page)).toBeHidden();
    await firstRun(page);
    await expect(sel).toHaveValue("hull");
  });
});
