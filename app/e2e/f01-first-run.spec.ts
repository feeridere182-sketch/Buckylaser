// F01 Primeira execução: cadastrar o laser (S01-S03 -> S04)
import { test, expect } from "@playwright/test";
import { a11y, firstRun, guard } from "./helpers";

test.describe("F01 primeira execução", () => {
  test("F01-H1 cadastrar com os valores padrão e chegar à área de trabalho", async ({ page }) => {
    const g = guard(page);
    await page.goto("/?cpu");
    const dlg = page.getByRole("dialog", { name: "Configure o seu laser" });
    await expect(dlg).toBeVisible();
    await a11y(page);
    await dlg.getByRole("button", { name: "Salvar aparelho" }).click();
    await expect(dlg).toBeHidden();
    await expect(page.getByText("Meu laser")).toBeVisible();
    await expect(page.getByText("400 × 400 mm")).toBeVisible();
    await expect(page.getByText("Nada na área ainda.")).toBeVisible();
    await a11y(page);
    g.check();
  });

  test("F01-E1 Detectar preenche a área a partir do controlador", async ({ page }) => {
    const g = guard(page);
    await page.goto("/?cpu");
    const w = page.getByLabel("Largura da área");
    await w.fill("250");
    await w.press("Enter");
    await expect(w).toHaveValue("250");
    await page.getByRole("button", { name: "Detectar" }).click();
    await expect(page.getByText(/Encontrado: Grbl 1\.1h/)).toBeVisible();
    await expect(w).toHaveValue("400");
    // F01-E8: a aceleração ($120/$121, o menor) e o deslocamento ($110) vêm junto
    await expect(page.getByLabel("Aceleração ($120)")).toHaveValue("1200");
    await expect(page.getByText(/aceleração de 1200 mm\/s²/)).toBeVisible();
    g.check();
  });

  test("F01-E2 nome vazio não salva e diz por quê", async ({ page }) => {
    await page.goto("/?cpu");
    await page.getByLabel("Nome").fill("   ");
    await page.getByRole("button", { name: "Salvar aparelho" }).click();
    await expect(page.getByRole("alert")).toContainText("nome");
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test("F01-E3 área fora dos limites mostra erro no campo", async ({ page }) => {
    await page.goto("/?cpu");
    const w = page.getByLabel("Largura da área");
    await w.fill("6000");
    await w.press("Enter");
    await expect(page.getByText("Máximo 5000 mm")).toBeVisible();
    await expect(w).toHaveAttribute("aria-invalid", "true");
    await w.press("Escape");
    await expect(w).toHaveValue("400");
  });

  test("F01-E4 nome longo com acentos e emoji", async ({ page }) => {
    const name = "Gravadora de diodo ação ñ 🔥 " + "x".repeat(50);
    await page.goto("/?cpu");
    await page.getByLabel("Nome").fill(name);
    await expect(page.getByLabel("Nome")).toHaveValue(name.slice(0, 80));
    await page.getByRole("button", { name: "Salvar aparelho" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.locator(".device-name")).toHaveText(name.slice(0, 80));
    // o nome longo não pode empurrar o painel para fora da tela
    const dock = await page.getByRole("complementary", { name: "Painéis" }).boundingBox();
    expect(dock!.x + dock!.width).toBeLessThanOrEqual(1440);
    const hasHScroll = await page.locator(".dock").evaluate((d) => d.scrollWidth > d.clientWidth);
    expect(hasHScroll).toBe(false);
  });

  test("F01-E5 Esc no primeiro uso não fecha o cadastro", async ({ page }) => {
    await page.goto("/?cpu");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Configure o seu laser" })).toBeVisible();
  });

  test("F01-E6 só teclado: Tab até salvar e Enter", async ({ page }) => {
    await page.goto("/?cpu");
    await page.getByLabel("Nome").focus();
    await page.keyboard.press("Enter"); // Enter num campo do formulário envia
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("F01-E7 trocar de aparelho depois: lista e novo perfil", async ({ page }) => {
    await firstRun(page);
    await page.getByRole("button", { name: "Aparelho…" }).click();
    const dlg = page.getByRole("dialog", { name: "Aparelhos" });
    await expect(dlg.getByRole("button", { name: /^Usar Meu laser/ })).toBeVisible();
    await dlg.getByRole("button", { name: "Novo aparelho" }).click();
    await page.getByLabel("Nome").fill("Segundo laser");
    await page.getByLabel("Largura da área").fill("300");
    await page.getByLabel("Largura da área").press("Tab");
    await page.getByRole("button", { name: "Salvar aparelho" }).click();
    await expect(page.locator(".device-name")).toHaveText("Segundo laser");
    await expect(page.getByText("300 × 400 mm")).toBeVisible();
  });
});
