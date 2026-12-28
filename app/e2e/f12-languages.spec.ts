// Línguas: português (padrão dos testes), inglês e espanhol. A tradução acontece ao mostrar.
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { a11y, guard } from "./helpers";

const start = async (page: Page, heading: string, save: string) => {
  await page.goto("/?cpu");
  await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  await page.getByRole("button", { name: save }).click();
};
const pt = /Enquadrar|Iniciar|Camadas|Aparelho|Potência|Conectar|Nenhum|cabeça/;

test("F12-H1 nenhum texto do app ficou sem tradução", () => {
  execFileSync(process.execPath, ["scripts/idiomas.mjs"], { stdio: "pipe" });
});

test.describe("computador em inglês", () => {
  test.use({ locale: "en-US" });
  test("F12-H2 abre em inglês; avisos do núcleo, dicas e números também; trocar vale na hora e fica guardado", async ({ page }) => {
    const g = guard(page);
    await start(page, "Set up your laser", "Save device");
    await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
    await page.getByRole("button", { name: /^Import/ }).click();
    await expect(page.getByText("3 selected")).toBeVisible();
    await expect(page.getByRole("button", { name: "Rectangle (R)" })).toBeVisible();
    // aviso montado com números: chega em português e sai em inglês
    await page.getByRole("textbox", { name: /^X/ }).fill("900.5");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: /^X/ })).toHaveValue("900.5");
    await expect(page.getByText(/The artwork goes outside the machine area/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Options…" }).click();
    await a11y(page);
    expect(await page.locator("body").innerText()).not.toMatch(pt);
    await page.getByRole("combobox", { name: "Language" }).selectOption("es");
    await expect(page.getByRole("heading", { name: "Opciones" })).toBeVisible();
    await page.getByRole("button", { name: "Cerrar" }).click();
    await expect(page.getByRole("button", { name: "Encuadrar" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: /^X/ })).toHaveValue("900,5");
    await expect(page.getByText("3 seleccionado(s)")).toBeVisible();
    await page.goto("/?cpu");
    await expect(page.getByRole("heading", { name: "Configura tu láser" })).toBeVisible();
    g.check();
  });
  test("F12-E1 quem já usava o app em português continua em português", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("laser.modoSimples", "0"));
    await start(page, "Configure o seu laser", "Salvar aparelho");
    await expect(page.getByRole("button", { name: "Enquadrar" })).toBeVisible();
  });
  test("F12-E2 na primeira tela dá para escolher outra língua", async ({ page }) => {
    await page.goto("/?cpu");
    await page.getByRole("combobox", { name: "Language" }).selectOption("pt");
    await expect(page.getByRole("heading", { name: "Configure o seu laser" })).toBeVisible();
  });
  test("F12-E3 nome dado pela pessoa não é traduzido", async ({ page }) => {
    await page.goto("/?cpu");
    await page.getByRole("textbox", { name: "Name" }).fill("Trabalho");
    await page.getByRole("button", { name: "Save device" }).click();
    await expect(page.locator(".device-name")).toHaveText("Trabalho");
    await expect(page.getByRole("heading", { name: "Job", exact: true })).toBeVisible();
  });
});

test.describe("computador em outra língua", () => {
  test.use({ locale: "de-DE" });
  test("F12-E4 abre em inglês", async ({ page }) => {
    await page.goto("/?cpu");
    await expect(page.getByRole("heading", { name: "Set up your laser" })).toBeVisible();
  });
});
