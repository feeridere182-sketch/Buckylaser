import { expect, test, type Page } from "@playwright/test";
import { a11y, firstRun, guard, importArt, mock } from "./helpers";

type S = { id: string; layer: number; group?: string; transform: number[]; polylines: { points: { x: number; y: number }[] }[] };
const dlg = (p: Page) => p.getByRole("dialog", { name: "Grade de cópias" });
const openBtn = (p: Page) => p.getByRole("button", { name: "Cópias em grade ou círculo" });
const create = (p: Page) => dlg(p).getByRole("button", { name: "Criar cópias" });
const field = async (p: Page, name: string, v: string) => { const f = dlg(p).getByRole("textbox", { name: new RegExp(`^${name}`) }); await f.fill(v); await f.press("Enter"); };
async function shapes(p: Page): Promise<S[]> {
  await p.keyboard.press("Control+s");
  await expect(p.getByText(/Projeto salvo/)).toBeVisible();
  return mock(p, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).shapes);
}
const box = (list: S[]) => {
  const q = list.flatMap((s) => s.polylines.flatMap((l) => l.points.map((pt) => [pt.x + s.transform[4], pt.y + s.transform[5]])));
  const xs = q.map((v) => v[0]), ys = q.map((v) => v[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
};

test.describe("F07 grade de cópias", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
    await expect(openBtn(page)).toBeDisabled();
    await importArt(page);
  });

  test("F07-H4 3 × 2 de um grupo: espaço certo, cada cópia com o seu grupo, um Ctrl+Z desfaz", async ({ page }) => {
    const g = guard(page);
    await page.keyboard.press("Control+g");
    await openBtn(page).click();
    await a11y(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await field(page, "Espaço entre colunas", "5");
    await field(page, "Espaço entre linhas", "0");
    await expect(dlg(page).getByRole("status")).toContainText("6 peças");
    await create(page).click();
    await expect(page.getByText("18 selecionado(s)")).toBeVisible();
    const all = await shapes(page);
    expect(new Set(all.map((s) => s.id)).size).toBe(18);
    const groups = [...new Set(all.map((s) => s.group))];
    expect(groups).toHaveLength(6);
    const b = groups.map((id) => box(all.filter((s) => s.group === id)));
    const w = b[0].r - b[0].x, h = b[0].b - b[0].y;
    b.forEach((q, i) => {
      expect(q.x).toBeCloseTo(b[0].x + (i % 3) * (w + 5), 6);
      expect(q.y).toBeCloseTo(b[0].y + Math.floor(i / 3) * h, 6);
    });
    await page.keyboard.press("Control+z");
    await expect(page.getByText(/^3 (objeto|selecionado)\(s\)/)).toBeVisible();
    g.check();
  });

  test("F07-H5 preencher a área usa o máximo que cabe", async ({ page }) => {
    await openBtn(page).click();
    await dlg(page).getByRole("button", { name: "Preencher a área" }).click();
    await expect(dlg(page).getByRole("alert")).toHaveCount(0);
    const cols = Number(await dlg(page).getByRole("textbox", { name: /^Colunas/ }).inputValue());
    const rows = Number(await dlg(page).getByRole("textbox", { name: /^Linhas/ }).inputValue());
    expect(cols * rows).toBeGreaterThan(1);
    // uma a mais já não cabe
    await field(page, "Colunas", String(cols + 1));
    await expect(dlg(page).getByRole("alert")).toContainText("passa da área");
    await field(page, "Colunas", String(cols));
    await field(page, "Linhas", String(rows + 1));
    await expect(dlg(page).getByRole("alert")).toContainText("passa da área");
  });

  test("F07-N2 1 × 1, cópias demais e cancelar", async ({ page }) => {
    await openBtn(page).click();
    await field(page, "Colunas", "1");
    await field(page, "Linhas", "1");
    await expect(dlg(page).getByRole("alert")).toContainText("pelo menos 2");
    await expect(create(page)).toBeDisabled();
    await field(page, "Colunas", "100");
    await field(page, "Linhas", "100");
    await expect(dlg(page).getByRole("alert")).toContainText("cópias demais");
    await expect(create(page)).toBeDisabled();
    await dlg(page).getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByText("3 selecionado(s)")).toBeVisible();
  });
});
