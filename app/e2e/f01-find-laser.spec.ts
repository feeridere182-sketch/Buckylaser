// F01 Procurar o laser em todas as portas: uma por vez, para na primeira que responde.
import { test, expect, type Page } from "@playwright/test";
import { a11y, guard, mock } from "./helpers";

const find = (p: Page) => p.getByRole("button", { name: "Procurar em todas as portas" });
const portOf = (p: Page) => p.getByRole("dialog").getByRole("combobox", { name: "Porta" });

test.describe("F01 procurar o laser", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1372, height: 720 });
    await page.goto("/?cpu");
    await expect(find(page)).toBeVisible();
  });

  test("F01-H10 acha na segunda porta, não mexe na terceira e o painel já usa a porta achada", async ({ page }) => {
    const g = guard(page);
    await mock(page, (m) => m.setPorts(["COM4", "COM7", "COM9"], "COM7@115200"));
    await find(page).click();
    await expect(page.getByText("Testando COM4 (1 de 3)…")).toBeVisible();
    // a janela é mais alta que a tela: o resultado tem de aparecer sem rolar
    await expect(page.getByText(/Encontrado em COM7: Grbl 1\.1h/)).toBeInViewport({ ratio: 1 });
    await expect(portOf(page)).toHaveValue("COM7");
    expect(await mock(page, (m) => m.probeLog)).toEqual(["COM4@115200", "COM7@115200"]);
    await a11y(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await page.getByRole("button", { name: "Salvar aparelho" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("combobox", { name: "Porta" })).toHaveValue("COM7");
    // editar de novo: a janela mostra a porta do perfil, com o cabo ligado…
    await page.getByRole("button", { name: "Aparelho…" }).click();
    await page.getByRole("button", { name: "Editar Meu laser" }).click();
    await expect(portOf(page).locator("option")).toHaveCount(4);
    await page.waitForTimeout(200);
    await expect(portOf(page)).toHaveValue("COM7");
    await page.getByRole("button", { name: "Voltar", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Fechar" }).click();
    // …e também com o cabo fora
    await mock(page, (m) => m.setPorts([], null));
    // o painel não pode mostrar "Simulador" enquanto a escolha ainda é a porta do laser
    const panelPort = page.getByRole("combobox", { name: "Porta" });
    await panelPort.focus();
    await expect(panelPort.locator("option")).toHaveCount(2);
    expect(await panelPort.evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.textContent)).toBe("COM7 — não está ligada agora");
    await page.getByRole("button", { name: "Aparelho…" }).click();
    await page.getByRole("button", { name: "Editar Meu laser" }).click();
    await expect(portOf(page)).toHaveValue("COM7");
    await expect(portOf(page)).toContainText("COM7 — não está ligada agora");
    g.check();
  });

  test("F01-E10 velocidade errada no perfil: tenta também 115200 e corrige", async ({ page }) => {
    await mock(page, (m) => m.setPorts(["COM4"], "COM4@115200"));
    await page.getByRole("combobox", { name: "Baud" }).selectOption("9600");
    await find(page).click();
    await expect(page.getByText(/Encontrado em COM4/)).toBeVisible();
    expect(await mock(page, (m) => m.probeLog)).toEqual(["COM4@9600", "COM4@115200"]);
    await expect(page.getByRole("combobox", { name: "Baud" })).toHaveValue("115200");
  });

  test("F01-E11 cancelar para na hora e não testa o resto", async ({ page }) => {
    await mock(page, (m) => m.setPorts(["COM4", "COM5"], null));
    await find(page).click();
    await expect(page.getByText("Testando COM4 (1 de 2)…")).toBeVisible();
    await page.getByRole("button", { name: "Cancelar busca" }).click();
    await expect(find(page)).toBeEnabled();
    await page.waitForTimeout(900);
    expect(await mock(page, (m) => m.probeLog)).toEqual(["COM4@115200"]);
  });

  test("F01-N10 nada responde: diz o que houve em cada porta; sem portas: fala do cabo e do driver", async ({ page }) => {
    await mock(page, (m) => m.setPorts(["COM4", "COM5"], null, "COM5"));
    await find(page).click();
    await expect(page.getByText(/Nenhum laser encontrado\. COM4: não respondeu como laser; COM5: Sem permissão para abrir COM5/)).toBeVisible();
    await mock(page, (m) => m.setPorts([], null));
    await find(page).click();
    await expect(page.getByText(/não mostra nenhuma porta USB/)).toBeVisible();
  });
});
