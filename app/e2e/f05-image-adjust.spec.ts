import { expect, test, type Page } from "@playwright/test";
import { a11y, firstRun, guard, mock } from "./helpers";

const dlg = (p: Page) => p.getByRole("dialog", { name: "Ajustar imagem" });
const openBtn = (p: Page) => p.getByRole("button", { name: "Ajustar imagem" });
const pixels = (p: Page, name: string) => dlg(p).getByRole("img", { name }).evaluate((c: HTMLCanvasElement) => {
  const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
  let s = 0;
  for (let i = 0; i < d.length; i += 4) s += d[i];
  return s / (d.length / 4);
});
const field = async (p: Page, name: string, v: string) => { const f = dlg(p).getByRole("textbox", { name }); await f.fill(v); await f.press("Enter"); };
const cut = async (p: Page) => Number((await p.locator("dt", { hasText: /^Corte$/ }).locator("+ dd").textContent())!.replace(" m", ""));
async function savedImage(p: Page) {
  await p.keyboard.press("Control+s");
  await expect(p.getByText(/Projeto salvo/)).toBeVisible();
  return mock(p, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).shapes[0].image);
}

test.describe("F05 ajustar imagem", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
    await expect(openBtn(page)).toHaveCount(0);
    await mock(page, (m) => m.importImage());
    await page.getByRole("button", { name: /Importar/ }).click();
    await expect(page.getByText("1 selecionado(s)")).toBeVisible();
    await expect.poll(() => cut(page)).toBeGreaterThan(3.5);
  });

  test("F05-H14 clarear mostra as duas prévias, grava menos e guarda a foto original", async ({ page }) => {
    const g = guard(page);
    await openBtn(page).click();
    await expect(dlg(page).getByText("Como o laser grava", { exact: true })).toBeVisible();
    const photo = await pixels(page, "Foto ajustada"), dots = await pixels(page, "Como o laser grava");
    await a11y(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await field(page, "Brilho", "30");
    await expect(dlg(page).getByRole("slider", { name: "Brilho" })).toHaveValue("30");
    await expect.poll(() => pixels(page, "Foto ajustada")).toBeGreaterThan(photo + 10);
    await expect.poll(() => pixels(page, "Como o laser grava")).toBeGreaterThan(dots + 10);
    await dlg(page).getByRole("button", { name: "Aplicar" }).click();
    await expect.poll(() => cut(page)).toBeLessThan(3.3);
    const img = await savedImage(page);
    expect(img.adjust).toEqual({ brightness: 30, contrast: 0, gamma: 1, invert: false });
    expect(Buffer.from(img.gray, "base64")[0]).toBe(0); // o original continua preto no canto
    await page.keyboard.press("Control+z");
    await expect.poll(() => cut(page)).toBeGreaterThan(3.5);
    g.check();
  });

  test("F05-H15 negativo inverte o que grava; zerar tira os ajustes", async ({ page }) => {
    const before = await cut(page); // 377 de 800 mm² escuros; no negativo, o resto
    await openBtn(page).click();
    await dlg(page).getByRole("checkbox", { name: /Negativo/ }).check();
    await expect(dlg(page).getByText(/fundo branco da foto também é gravado/)).toBeVisible();
    await dlg(page).getByRole("button", { name: "Aplicar" }).click();
    await expect.poll(() => cut(page)).toBeGreaterThan(before + 0.2);
    expect(await cut(page) + before).toBeCloseTo(8, 0);
    await openBtn(page).click();
    await expect(dlg(page).getByRole("checkbox", { name: /Negativo/ })).toBeChecked();
    await dlg(page).getByRole("button", { name: "Zerar ajustes" }).click();
    await dlg(page).getByRole("button", { name: "Aplicar" }).click();
    await expect.poll(() => cut(page)).toBe(before);
    expect((await savedImage(page)).adjust).toBeUndefined();
  });

  test("F05-E13 duplo clique abre; cancelar não muda nada; valor fora da faixa é recusado", async ({ page }) => {
    const c = page.getByRole("img", { name: /Área de trabalho/ });
    const [zoom, x, y] = (await c.getAttribute("data-view"))!.split(",").map(Number);
    const box = (await c.boundingBox())!;
    await page.mouse.dblclick(box.x + x + 20 * zoom, box.y + y + 10 * zoom);
    await expect(dlg(page)).toBeVisible();
    await field(page, "Gama", "9");
    await expect(dlg(page).getByText(/Máximo 5/)).toBeVisible();
    await field(page, "Contraste", "80");
    await dlg(page).getByRole("button", { name: "Cancelar" }).click();
    expect((await savedImage(page)).adjust).toBeUndefined();
  });
});
