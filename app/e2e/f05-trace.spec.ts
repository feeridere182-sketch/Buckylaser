// F05 Traçar imagem. Na imitação o traço é a caixa dos pixels escuros (a conta de verdade é testada em Rust).
import { expect, test, type Page } from "@playwright/test";
import { a11y, firstRun, guard, mock } from "./helpers";

const dlg = (p: Page) => p.getByRole("dialog", { name: "Traçar imagem" });
const openBtn = (p: Page) => p.getByRole("button", { name: "Traçar imagem" });
const create = (p: Page) => dlg(p).getByRole("button", { name: "Criar linhas" });
const field = async (p: Page, name: string, v: string) => { const f = dlg(p).getByRole("textbox", { name }); await f.fill(v); await f.press("Enter"); };
async function shapes(p: Page): Promise<{ layer: number; image?: object; transform: number[]; polylines: { points: { x: number; y: number }[] }[] }[]> {
  await p.keyboard.press("Control+s");
  await expect(p.getByText(/Projeto salvo/)).toBeVisible();
  return mock(p, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).shapes);
}

test.describe("F05 traçar imagem", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
    await expect(openBtn(page)).toHaveCount(0);
    await mock(page, (m) => m.importImage());
    await page.getByRole("button", { name: /Importar/ }).click();
    await expect(page.getByText("1 selecionado(s)")).toBeVisible();
  });

  test("F05-H16 o logo vira linhas numa camada de corte e a imagem sai; Ctrl+Z traz de volta", async ({ page }) => {
    const g = guard(page);
    await openBtn(page).click();
    await expect(dlg(page).getByRole("status")).toContainText("2 peças: ");
    await expect(dlg(page).getByRole("status")).toContainText("camada 01");
    await expect(dlg(page).getByRole("slider", { name: "Pegar tons até" })).toHaveValue("50"); // achado sozinho
    await a11y(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await create(page).click();
    await expect(dlg(page)).toBeHidden();
    const s = await shapes(page);
    expect(s).toHaveLength(1);
    expect(s[0].image).toBeUndefined();
    expect(s[0].layer).toBe(1);
    expect(s[0].polylines).toHaveLength(2);
    await expect(page.getByRole("combobox", { name: "Modo da camada 01" })).toHaveValue("line");
    await page.keyboard.press("Control+z");
    await expect(openBtn(page)).toHaveCount(0); // desfeito: a imagem voltou, sem seleção
    expect((await shapes(page))[0].image).toBeDefined();
    g.check();
  });

  test("F05-H17 mudar o tom muda o traço; manter a imagem deixa as duas", async ({ page }) => {
    await openBtn(page).click();
    const status = dlg(page).getByRole("status");
    await expect(status).toContainText("2 peças");
    await field(page, "Pegar tons até", "20");
    await expect(dlg(page).getByRole("slider", { name: "Pegar tons até" })).toHaveValue("20");
    await dlg(page).getByRole("checkbox", { name: /Manter a imagem/ }).check();
    await create(page).click();
    const s = await shapes(page);
    expect(s.map((v) => [v.layer, !!v.image])).toEqual([[0, true], [1, false]]);
    // no degradê da esquerda (20 mm de preto a branco), tons até 20 % ocupam 4 mm
    expect(Math.max(...s[1].polylines[0].points.map((q) => q.x))).toBeCloseTo(4, 1);
  });

  test("F05-N13 nada para traçar explica e não deixa criar; faixa e cancelar", async ({ page }) => {
    await openBtn(page).click();
    await expect(create(page)).toBeEnabled();
    await field(page, "Ignorar manchas menores que", "50");
    await expect(dlg(page).getByRole("alert")).toContainText("Nenhuma linha com esses ajustes");
    await expect(create(page)).toBeDisabled();
    await field(page, "Suavidade", "11");
    await expect(dlg(page).getByText(/Máximo 10/)).toBeVisible();
    await dlg(page).getByRole("checkbox", { name: /partes claras/ }).check();
    await expect(dlg(page).getByRole("slider", { name: "Pegar tons mais claros que" })).toBeVisible();
    await dlg(page).getByRole("button", { name: "Cancelar" }).click();
    expect((await shapes(page))[0].image).toBeDefined();
  });
});
