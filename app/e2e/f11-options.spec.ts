// S23 Opções: atalhos editáveis e modo simples.
import { expect, test, type Page } from "@playwright/test";
import { a11y, firstRun, guard, importArt } from "./helpers";
import { comboOf, commandFor, COMMANDS, DEFAULTS } from "../src/shortcuts";

const dlg = (p: Page) => p.getByRole("dialog", { name: "Opções" });
const open = (p: Page) => p.getByRole("button", { name: "Opções…" }).click();
const close = (p: Page) => dlg(p).getByRole("button", { name: "Fechar" }).click();
const key = (p: Page, name: string) => dlg(p).getByRole("button", { name: new RegExp(`^Atalho de ${name}:`) });
const tool = (p: Page, name: string) => p.getByRole("group", { name: "Ferramentas de desenho" }).getByRole("button", { name: new RegExp(`^${name}`) });

test.describe("S23 opções", () => {
  test("F11-H1 trocar, conflito, tirar, padrão; a dica do botão acompanha e fica guardado", async ({ page }) => {
    const g = guard(page);
    await firstRun(page);
    await open(page);
    await a11y(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await key(page, "Retângulo").click();
    await page.keyboard.press("q");
    await expect(dlg(page).getByRole("status")).toHaveText("Q agora é Retângulo.");
    // E era da Elipse, que fica sem
    await key(page, "Linha").click();
    await page.keyboard.press("e");
    await expect(dlg(page).getByRole("status")).toHaveText("E agora é Linha. Elipse ficou sem atalho.");
    await key(page, "Limpar linhas").click();
    await page.keyboard.press("Control+l");
    await close(page);
    await expect(tool(page, "Retângulo")).toHaveAccessibleName("Retângulo (Q)");
    await expect(tool(page, "Elipse")).toHaveAccessibleName("Elipse");
    await page.keyboard.press("r");
    await expect(tool(page, "Retângulo")).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("q");
    await expect(tool(page, "Retângulo")).toHaveAttribute("aria-pressed", "true");
    await firstRun(page);
    await importArt(page);
    await page.keyboard.press("Control+l");
    await expect(page.getByRole("dialog", { name: "Limpar linhas" })).toBeVisible();
    await page.keyboard.press("Escape");
    await open(page);
    await dlg(page).getByRole("button", { name: "Tirar o atalho de Retângulo" }).click();
    await expect(key(page, "Retângulo")).toHaveText("—");
    await dlg(page).getByRole("button", { name: "Atalhos padrão" }).click();
    await expect(key(page, "Retângulo")).toHaveText("R");
    expect(await page.evaluate(() => localStorage.getItem("laser.atalhos"))).toBeNull();
    g.check();
  });

  test("F11-N1 teclas fixas são recusadas; Esc desiste sem fechar; guardado estragado vale o padrão", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("laser.atalhos", "{estragado"));
    await firstRun(page);
    await open(page);
    await key(page, "Texto").click();
    await page.keyboard.press("Delete");
    await expect(dlg(page).getByRole("alert")).toContainText("função fixa");
    await page.keyboard.press("Escape");
    await expect(dlg(page)).toBeVisible();
    await expect(key(page, "Texto")).toHaveText("T");
    const used = COMMANDS.map((c) => c.key as string).filter(Boolean);
    expect(new Set(used).size).toBe(used.length);
    const e = (k: string, ctrlKey = false, shiftKey = false) => ({ key: k, ctrlKey, shiftKey, altKey: false, metaKey: false });
    expect(comboOf(e("Shift", false, true))).toBeNull();
    expect(commandFor(DEFAULTS, comboOf(e("Z", true, true)))).toBe("redo");
    expect(commandFor({ ...DEFAULTS, cleanup: "Ctrl+Shift+Z" }, "Ctrl+Shift+Z")).toBe("cleanup");
  });

  test("F11-H2 modo simples esconde o avançado, mas nunca um ajuste em uso", async ({ page }) => {
    await firstRun(page);
    await importArt(page);
    const console_ = page.getByRole("button", { name: /^Console/ });
    await expect(console_).toBeVisible();
    await open(page);
    await dlg(page).getByRole("switch", { name: "Modo simples" }).click();
    await close(page);
    await expect(console_).toBeHidden();
    await expect(page.getByRole("button", { name: "Combinar formas" })).toBeHidden();
    await expect(page.getByRole("button", { name: "Mais ajustes…" })).toBeHidden();
    await expect(page.getByRole("combobox", { name: "Potência" })).toHaveCount(0);
    await a11y(page);
    await open(page);
    await dlg(page).getByRole("switch", { name: "Modo simples" }).click();
    await close(page);
    await page.getByRole("button", { name: "Mais ajustes…" }).click();
    const kerf = page.getByRole("dialog").getByRole("textbox", { name: /^Largura do corte/ });
    await kerf.fill("0,2");
    await kerf.press("Enter");
    await page.getByRole("dialog").getByRole("button", { name: "Fechar" }).click();
    await open(page);
    await dlg(page).getByRole("switch", { name: "Modo simples" }).click();
    await close(page);
    await expect(page.getByRole("button", { name: "Mais ajustes…" })).toBeVisible();
  });
});
