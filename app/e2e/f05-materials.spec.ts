import { expect, test, type Page } from "@playwright/test";
import { a11y, firstRun, guard, importArt, mock } from "./helpers";

const dlg = (page: Page) => page.getByRole("dialog", { name: /Materiais: camada/ });
const open = (page: Page) => page.getByRole("button", { name: "Materiais…" }).click();
const speed = (page: Page) => page.getByRole("textbox", { name: /^Velocidade mm/ });
const power = (page: Page) => page.getByRole("textbox", { name: /^Potência máx/ });

async function fillIn(page: Page, material: string, mm: string, use: string) {
  await dlg(page).getByLabel("Material", { exact: true }).fill(material);
  await dlg(page).getByLabel("Espessura (mm)").fill(mm);
  await dlg(page).getByLabel("Uso").fill(use);
  await dlg(page).getByRole("button", { name: "Guardar" }).click();
}
async function set(page: Page, s: string, p: string) {
  await speed(page).fill(s); await speed(page).press("Enter");
  await power(page).fill(p); await power(page).press("Enter");
}

test.describe("F05 biblioteca de materiais", () => {
  test("F05-H11 guardar, aplicar, desfazer, trocar e apagar", async ({ page }) => {
    const g = guard(page);
    await firstRun(page);
    await importArt(page);
    await set(page, "300", "90");
    await open(page);
    await expect(dlg(page).getByText("Nenhum ajuste guardado ainda.")).toBeVisible();
    await fillIn(page, "Compensado", "3", "Cortar");
    await expect(dlg(page).getByRole("status")).toHaveText("Compensado, 3 mm (Cortar) guardado.");
    await expect(dlg(page).getByRole("button", { name: "Em uso: Compensado, 3 mm, Cortar" })).toBeDisabled();
    await dlg(page).getByRole("button", { name: "Fechar" }).click();

    await set(page, "1500", "20");
    await open(page);
    await dlg(page).getByRole("button", { name: "Aplicar: Compensado, 3 mm, Cortar" }).click();
    await expect(dlg(page).getByRole("status")).toContainText("aplicado na camada");
    await a11y(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await dlg(page).getByRole("button", { name: "Fechar" }).click();
    await expect(speed(page)).toHaveValue("300");
    await expect(power(page)).toHaveValue("90");
    await page.keyboard.press("Control+z");
    await expect(speed(page)).toHaveValue("1500");
    await expect(power(page)).toHaveValue("20");

    // o mesmo nome, com outra caixa, troca o que existe em vez de duplicar
    await open(page);
    page.once("dialog", (d) => d.dismiss());
    await fillIn(page, "compensado", "3,0", "cortar");
    await expect(dlg(page).getByText(/300 mm\/min · 90 %/)).toBeVisible();
    page.once("dialog", (d) => d.accept());
    await dlg(page).getByRole("button", { name: "Guardar" }).click();
    await expect(dlg(page).getByRole("listitem")).toHaveCount(1);
    await expect(dlg(page).getByRole("listitem")).toContainText("1500 mm/min · 20 %");

    page.once("dialog", (d) => d.accept());
    await dlg(page).getByRole("button", { name: /^Apagar:/ }).click();
    await expect(dlg(page).getByText("Nenhum ajuste guardado ainda.")).toBeVisible();
    g.check();
  });

  test("F05-E11 ajuste de desenho não entra em camada de imagem; o modo vai junto", async ({ page }) => {
    await firstRun(page);
    await importArt(page);
    const mode = page.getByRole("combobox", { name: /^Modo da camada/ }).first();
    await page.getByRole("button", { name: /^Editar camada/ }).first().click();
    await mode.selectOption("fill");
    await open(page);
    await fillIn(page, "MDF", "", "Gravar");
    await dlg(page).getByRole("button", { name: "Fechar" }).click();
    await mode.selectOption("line");
    await open(page);
    await dlg(page).getByRole("button", { name: "Aplicar: MDF, Gravar" }).click();
    await dlg(page).getByRole("button", { name: "Fechar" }).click();
    await expect(mode).toHaveValue("fill");
    await mode.selectOption("image");
    await open(page);
    await expect(dlg(page).getByRole("button", { name: "Aplicar: MDF, Gravar" })).toBeDisabled();
  });

  test("F05-N11 campos vazios e espessura inválida", async ({ page }) => {
    await firstRun(page);
    await importArt(page);
    await open(page);
    await fillIn(page, " ", "3", "Cortar");
    await expect(dlg(page).getByRole("alert")).toHaveText("Escreva o nome do material.");
    await fillIn(page, "MDF", "-1", "Cortar");
    await expect(dlg(page).getByRole("alert")).toContainText("entre 0 e 500 mm");
    await fillIn(page, "MDF", "3", "");
    await expect(dlg(page).getByRole("alert")).toContainText("para que serve");
    await expect(dlg(page).getByRole("listitem")).toHaveCount(0);
  });

  test("F05-H15 a camada lembra do material: avisa quando muda, volta ao guardado e desliga", async ({ page }) => {
    await firstRun(page);
    await importArt(page);
    await set(page, "300", "90");
    await open(page);
    await fillIn(page, "MDF", "3", "Cortar");
    await dlg(page).getByRole("button", { name: "Fechar" }).click();
    const link = page.getByRole("group", { name: "Material da camada" });
    await expect(link).toContainText("MDF, 3 mm (Cortar)");
    await expect(link).not.toContainText("diferentes");
    await set(page, "400", "80");
    await expect(link).toContainText("diferentes dos guardados");
    await a11y(page);
    await page.keyboard.press("Control+s");
    await expect(page.getByText(/Projeto salvo/)).toBeVisible();
    expect(await mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).layers.some((l: { material?: string }) => !!l.material))).toBe(true);
    await link.getByRole("button", { name: "Usar os guardados" }).click();
    await expect(speed(page)).toHaveValue("300");
    await expect(power(page)).toHaveValue("90");
    await expect(link.getByRole("button", { name: "Usar os guardados" })).toBeHidden();
    await link.getByRole("button", { name: "Desligar" }).click();
    await expect(link).toBeHidden();
    await expect(speed(page)).toHaveValue("300");
  });

  test("F05-H16 exportar e importar: nada é trocado, o repetido fica de fora", async ({ page }) => {
    await firstRun(page);
    await importArt(page);
    await set(page, "300", "90");
    await open(page);
    await expect(dlg(page).getByRole("button", { name: "Exportar…" })).toBeDisabled();
    await fillIn(page, "MDF", "3", "Cortar");
    await dlg(page).getByRole("button", { name: "Exportar…" }).click();
    await expect(dlg(page).getByRole("status")).toContainText(".lzmat");
    await dlg(page).getByRole("button", { name: "Importar…" }).click();
    await expect(dlg(page).getByRole("status")).toContainText("0 ajustes importados (1 já existiam iguais)");
    await expect(dlg(page).getByRole("listitem")).toHaveCount(1);
    page.once("dialog", (d) => d.accept());
    await dlg(page).getByRole("button", { name: /^Apagar:/ }).click();
    await dlg(page).getByRole("button", { name: "Importar…" }).click();
    await expect(dlg(page).getByRole("status")).toContainText("1 ajuste importado.");
    await expect(dlg(page).getByRole("listitem")).toContainText("300 mm/min · 90 %");
    await a11y(page);
  });
});
