// F01 Configurações do aparelho: editar o perfil (GCode de início e fim, deslocamento, baud, ar),
// unidade das velocidades e apagar perfis.
import { test, expect, type Page } from "@playwright/test";
import { a11y, firstRun, guard, importArt } from "./helpers";

const dlg = (p: Page) => p.getByRole("dialog");
async function openList(page: Page) {
  await page.getByRole("button", { name: "Aparelho…" }).click();
  await expect(dlg(page).getByRole("heading", { name: "Aparelhos" })).toBeVisible();
}

test.describe("F01 configurações do aparelho", () => {
  test.beforeEach(async ({ page }) => { await firstRun(page); });

  test("F01-H5 editar o GCode de início e fim e guardar", async ({ page }) => {
    const g = guard(page);
    await openList(page);
    await dlg(page).getByRole("button", { name: "Editar Meu laser" }).click();
    await expect(dlg(page).getByRole("heading", { name: "Configurações: Meu laser" })).toBeVisible();
    await dlg(page).getByText("GCode de início e de fim").click();
    await dlg(page).getByLabel("Antes de cada trabalho").fill("$H\nG92 X0 Y0");
    await dlg(page).getByLabel("Depois de cada trabalho").fill("G0 X0 Y0");
    await dlg(page).getByLabel("Baud").selectOption("250000");
    await dlg(page).getByRole("switch", { name: /Tem assistência de ar/ }).click();
    await a11y(page);
    await dlg(page).getByRole("button", { name: "Salvar e usar" }).click();
    await expect(dlg(page)).toBeHidden();
    // abre de novo: está tudo lá, e o GCode já aparece aberto
    await openList(page);
    await dlg(page).getByRole("button", { name: "Editar Meu laser" }).click();
    await expect(dlg(page).getByLabel("Antes de cada trabalho")).toHaveValue("$H\nG92 X0 Y0");
    await expect(dlg(page).getByLabel("Depois de cada trabalho")).toHaveValue("G0 X0 Y0");
    await expect(dlg(page).getByLabel("Baud")).toHaveValue("250000");
    await expect(dlg(page).getByRole("switch", { name: /Tem assistência de ar/ })).toHaveAttribute("aria-checked", "true");
    g.check();
  });

  test("F01-H7 limite de velocidade ao andar sem gravar fica guardado e pode ser desligado", async ({ page }) => {
    const g = guard(page);
    const open = async () => { await openList(page); await dlg(page).getByRole("button", { name: "Editar Meu laser" }).click(); };
    const limit = dlg(page).getByRole("switch", { name: /Limitar a velocidade ao andar sem gravar/ });
    const speed = dlg(page).getByRole("textbox", { name: /^Velocidade sem gravar/ });
    await open();
    await expect(limit).toHaveAttribute("aria-checked", "false");
    await expect(speed).toBeDisabled();
    await limit.click();
    await expect(speed).toHaveValue("6000"); // 100 mm/s
    await expect(dlg(page).getByText("Limite: 6000 mm/min = 100 mm/s.")).toBeVisible();
    // quem pensa em mm/s e digita 100 no campo em mm/min é avisado
    await speed.fill("100");
    await speed.press("Tab");
    await expect(dlg(page).getByText(/= 1,7 mm\/s\. É muito devagar: confira a unidade/)).toBeVisible();
    await a11y(page);
    await speed.fill("3000");
    await speed.press("Tab");
    await a11y(page);
    await dlg(page).getByRole("button", { name: "Salvar e usar" }).click();
    await expect(dlg(page)).toBeHidden();
    await open();
    await expect(limit).toHaveAttribute("aria-checked", "true");
    await expect(speed).toHaveValue("3000");
    await limit.click();
    await dlg(page).getByRole("button", { name: "Salvar e usar" }).click();
    await expect(dlg(page)).toBeHidden();
    await open();
    await expect(limit).toHaveAttribute("aria-checked", "false");
    g.check();
  });

  test("F01-N3 GCode que acende o laser parado ou pausa a máquina é recusado", async ({ page }) => {
    await openList(page);
    await dlg(page).getByRole("button", { name: "Editar Meu laser" }).click();
    await dlg(page).getByText("GCode de início e de fim").click();
    const start = dlg(page).getByLabel("Antes de cada trabalho");
    await start.fill("G0 X0\nM3 S1000");
    await dlg(page).getByRole("button", { name: "Salvar e usar" }).click();
    await expect(dlg(page).getByRole("alert")).toContainText("A linha 2 do GCode de início acende o laser parado");
    await start.fill("G0 X0 ; pronto?");
    await dlg(page).getByRole("button", { name: "Salvar e usar" }).click();
    await expect(dlg(page).getByRole("alert")).toContainText("?, ! ou ~");
    // M3 com S0 pode
    await start.fill("M3 S0");
    await dlg(page).getByRole("button", { name: "Salvar e usar" }).click();
    await expect(dlg(page)).toBeHidden();
  });

  test("F01-H6 velocidades em mm/s no app todo", async ({ page }) => {
    await importArt(page);
    const speed = page.getByRole("textbox", { name: /^Velocidade mm/ });
    await expect(page.getByText("mm/min").first()).toBeVisible();
    const before = await speed.inputValue();
    await page.getByRole("button", { name: "Aparelho…" }).click();
    await dlg(page).getByRole("button", { name: "Editar Meu laser" }).click();
    await dlg(page).getByLabel("Mostrar velocidades em").selectOption("mm_s");
    await expect(dlg(page).getByRole("textbox", { name: /^Máxima da máquina/ })).toHaveValue("100");
    await dlg(page).getByRole("button", { name: "Salvar e usar" }).click();
    // mesma velocidade, outro número: mm/min ÷ 60
    await expect(speed).toHaveValue(String(Number(before.replace(",", ".")) / 60).replace(".", ","));
    await speed.fill("20");
    await speed.press("Enter");
    // a escolha fica guardada depois de recarregar
    await page.reload();
    await firstRunOrSkip(page);
    await page.getByText("Velocidade e contorno").click();
    await expect(page.getByRole("group", { name: "Controle" }).getByText("mm/s").first()).toBeVisible();
  });

  test("F01-H7 apagar um aparelho que não está em uso", async ({ page }) => {
    await openList(page);
    await dlg(page).getByRole("button", { name: "Novo aparelho" }).click();
    await dlg(page).getByLabel("Nome").fill("Laser da oficina");
    await dlg(page).getByRole("button", { name: "Salvar aparelho" }).click();
    await expect(dlg(page)).toBeHidden();
    await openList(page);
    // o em uso (o novo) não pode ser apagado; o outro pode, com confirmação
    await expect(dlg(page).getByRole("button", { name: "Apagar Laser da oficina" })).toBeDisabled();
    await dlg(page).getByRole("button", { name: "Apagar Meu laser" }).click();
    await dlg(page).getByRole("button", { name: "Manter" }).click();
    await expect(dlg(page).getByRole("button", { name: /^Usar Meu laser/ })).toBeVisible();
    await dlg(page).getByRole("button", { name: "Apagar Meu laser" }).click();
    await dlg(page).getByRole("group", { name: "Apagar Meu laser?" }).getByRole("button", { name: "Apagar" }).click();
    await expect(dlg(page).getByRole("button", { name: /^Usar Meu laser/ })).toHaveCount(0);
    await expect(dlg(page).getByRole("button", { name: /^Usar Laser da oficina/ })).toBeVisible();
  });
});

/** Depois de recarregar, a imitação começa vazia de novo e pede o primeiro aparelho. */
async function firstRunOrSkip(page: Page) {
  const h = page.getByRole("heading", { name: "Configure o seu laser" });
  if (await h.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: "Salvar aparelho" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  }
}
