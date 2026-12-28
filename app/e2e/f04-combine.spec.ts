// F04 Combinar formas. Na imitação cada forma vale pela caixa dela (a conta de verdade é testada em Rust).
import { expect, test, type Page } from "@playwright/test";
import { a11y, firstRun, guard, mock } from "./helpers";

type S = { id: string; layer: number; text?: object; transform: number[]; polylines: { points: { x: number; y: number }[] }[] };
const dlg = (p: Page) => p.getByRole("dialog", { name: "Combinar formas" });
const openBtn = (p: Page) => p.getByRole("button", { name: "Combinar formas" });
const what = (p: Page) => dlg(p).getByRole("combobox", { name: "O que fazer" });
const status = (p: Page) => dlg(p).getByRole("status");

async function rect(page: Page, x0: number, y0: number, x1: number, y1: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [zoom, panX, panY] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const o = (await c.boundingBox())!;
  const at = (x: number, y: number) => [o.x + panX + x * zoom, o.y + panY + y * zoom] as const;
  await page.keyboard.press("r");
  await page.mouse.move(...at(x0, y0));
  await page.mouse.down();
  await page.mouse.move(...at(x1, y1), { steps: 4 });
  await page.mouse.up();
}
async function layers(p: Page): Promise<S[]> {
  await p.keyboard.press("Control+s");
  await expect(p.getByText(/Projeto salvo/)).toBeVisible();
  return mock(p, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).shapes);
}

test.describe("F04 combinar formas", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
    await expect(openBtn(page)).toBeDisabled();
    await rect(page, 20, 20, 60, 60);
    await rect(page, 40, 40, 90, 80);
  });

  test("F04-H24 unir: duas formas viram uma, na camada da maior, e Ctrl+Z desfaz", async ({ page }) => {
    const g = guard(page);
    await page.keyboard.press("Control+a");
    await openBtn(page).click();
    await expect(what(page)).toHaveValue("union");
    await expect(status(page)).toContainText(/1 peça: (69|70|71)/);
    await a11y(page);
    await dlg(page).getByRole("button", { name: "Aplicar" }).click();
    await expect(page.getByText(/^1 selecionado\(s\)/)).toBeVisible();
    const s = await layers(page);
    expect(s).toHaveLength(1);
    // guardada como as outras formas: canto em (0, 0) e a posição na transformação
    expect(Math.min(...s[0].polylines.flatMap((l) => l.points.map((q) => q.x)))).toBeCloseTo(0, 6);
    expect(Math.abs(s[0].transform[4] - 20)).toBeLessThan(1);
    await page.keyboard.press("Control+z");
    await expect(page.getByText(/^2 (objeto|selecionado)\(s\)/)).toBeVisible();
    g.check();
  });

  test("F04-H25 contorno: mantém a arte, entra em camada livre e avisa quando não junta", async ({ page }) => {
    await rect(page, 120, 20, 140, 40);
    await page.keyboard.press("Control+a");
    await openBtn(page).click();
    await what(page).selectOption("outline");
    await expect(status(page)).toContainText("2 peças separadas");
    await expect(status(page)).toContainText("Aumente a distância");
    await expect(dlg(page).getByText(/entra na camada 01/)).toBeVisible();
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    const d = dlg(page).getByRole("textbox", { name: /^Distância/ });
    await d.fill("20"); await d.press("Enter");
    await expect(status(page)).toContainText("1 peça");
    await dlg(page).getByRole("button", { name: "Criar contorno" }).click();
    await expect(page.getByText(/^1 selecionado\(s\)/)).toBeVisible();
    expect((await layers(page)).map((s) => s.layer)).toEqual([0, 0, 0, 1]);
    await expect(page.getByRole("combobox", { name: "Modo da camada 01" })).toHaveValue("line");
  });

  test("F04-N21 uma forma só, nada em comum, imagem e cancelar", async ({ page }) => {
    await openBtn(page).click(); // só o segundo retângulo está selecionado
    await expect(what(page)).toHaveValue("outline");
    await expect(what(page).locator("option:disabled")).toHaveText(["Recortar uma forma com a outra", "Só a parte em comum"]);
    // para dentro, mais do que cabe
    await dlg(page).getByRole("combobox", { name: "Lado" }).selectOption("in");
    const d = dlg(page).getByRole("textbox", { name: /^Distância/ });
    await d.fill("50"); await d.press("Enter");
    await expect(dlg(page).getByRole("alert")).toHaveText("Não sobra nada com essa escolha.");
    await expect(dlg(page).getByRole("button", { name: "Criar contorno" })).toBeDisabled();
    await dlg(page).getByRole("button", { name: "Cancelar" }).click();
    await expect(dlg(page)).toBeHidden();
    await mock(page, (m) => m.importImage());
    await page.getByRole("button", { name: /^Importar/ }).click();
    await expect(openBtn(page)).toBeEnabled();
    await openBtn(page).click();
    await expect(dlg(page).getByRole("alert")).toContainText("formas fechadas");
  });
});
