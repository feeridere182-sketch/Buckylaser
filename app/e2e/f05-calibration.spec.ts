// F05 Testes de intervalo e de foco, e F10 rotativo. Só na imitação.
import { expect, test, type Page } from "@playwright/test";
import { a11y, connectSim, firstRun, guard, importArt, mock } from "./helpers";

type P = { layers: { index: number; name: string; mode: string; cut: { interval_mm: number; speed_mm_s: number } }[]; shapes: { layer: number; transform: number[]; polylines: { points: { x: number; y: number }[] }[]; text?: { text: string } }[] };
async function saved(page: Page): Promise<P> {
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/Projeto salvo/)).toBeVisible();
  return mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]));
}
const dlg = (page: Page) => page.getByRole("dialog");
const field = async (page: Page, name: string, v: string) => { const f = dlg(page).getByRole("textbox", { name: new RegExp(`^${name}`) }); await f.fill(v); await f.press("Enter"); };
const themes = async (page: Page) => { await a11y(page); await page.emulateMedia({ colorScheme: "dark" }); await a11y(page); await page.emulateMedia({ colorScheme: "light" }); };

test("F05-H18 teste de intervalo: um quadrado por distância, o mais fechado por último", async ({ page }) => {
  const g = guard(page);
  await firstRun(page);
  await page.getByRole("button", { name: "Teste de material" }).click();
  await dlg(page).getByLabel("O que testar").selectOption("interval");
  await themes(page);
  await field(page, "Intervalo inicial", "0,2");
  await expect(dlg(page).getByRole("alert")).toContainText("menor que o final");
  await field(page, "Intervalo inicial", "0,1");
  await field(page, "Intervalo final", "0,2");
  await field(page, "Quadrados", "3");
  await dlg(page).getByRole("button", { name: "Criar teste" }).click();
  const p = await saved(page);
  expect(p.layers.map((l) => l.name)).toEqual(["Legendas", "Intervalo 0,2 mm", "Intervalo 0,15 mm", "Intervalo 0,1 mm"]);
  expect(p.layers.slice(1).map((l) => [l.mode, l.cut.interval_mm])).toEqual([["fill", 0.2], ["fill", 0.15], ["fill", 0.1]]);
  // a legenda fica em cima do quadrado dela
  const label = p.shapes.find((s) => s.text?.text === "0,15")!, sq = p.shapes.find((s) => s.layer === 1)!;
  expect(label.transform[4]).toBeGreaterThan(sq.transform[4]);
  expect(label.transform[4]).toBeLessThan(sq.transform[4] + 10);
  expect(label.transform[5]).toBeLessThan(sq.transform[5]);
  g.check();
});

test("F05-H19 teste de foco: linha com alturas marcadas a partir do meio", async ({ page }) => {
  await firstRun(page);
  await page.getByRole("button", { name: "Teste de material" }).click();
  await dlg(page).getByLabel("O que testar").selectOption("focus");
  await themes(page);
  await field(page, "Diferença de altura", "8");
  await field(page, "Marcas", "5");
  await dlg(page).getByRole("button", { name: "Criar teste" }).click();
  const p = await saved(page);
  expect(p.shapes.filter((s) => s.text).map((s) => s.text!.text)).toEqual(["-4", "-2", "0", "+2", "+4"]);
  const line = p.shapes.filter((s) => s.layer === 0);
  expect(line).toHaveLength(1);
  expect(line[0].polylines[0].points).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  // a marca 0 cai no meio da linha
  const ticks = p.shapes.filter((s) => s.layer === 29 && !s.text);
  expect(ticks[2].transform[4]).toBeCloseTo(line[0].transform[4] + 50, 6);
});

test("F10-H14 rotativo: liga, parte da cabeça, avisa e desliga", async ({ page }) => {
  const g = guard(page);
  await firstRun(page);
  await importArt(page);
  const open = page.getByRole("button", { name: "Rotativo…" });
  await open.click();
  await expect(dlg(page).getByRole("button", { name: "Girar uma volta" })).toBeDisabled();
  await themes(page);
  await dlg(page).getByLabel("Tipo").selectOption("chuck");
  await field(page, "Avanço por volta da placa", "100");
  await field(page, "Diâmetro da peça", "20");
  await expect(dlg(page).getByRole("status")).toContainText("62,8 mm. Para dar uma volta, o eixo Y anda 100 mm");
  await dlg(page).getByRole("button", { name: "Ligar rotativo" }).click();
  await expect(page.getByText("Rotativo: ligado")).toBeVisible();
  await expect(page.getByLabel("Começar de")).toHaveValue("current_position");
  await connectSim(page);
  // a arte tem 70 mm e a volta, 62,8
  await expect(page.getByText(/por cima do começo/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Iniciar/ })).toBeEnabled();
  await a11y(page);
  await open.click();
  await dlg(page).getByRole("button", { name: "Girar uma volta" }).click();
  expect(await mock(page, (m) => m.jogLog.slice())).toEqual(["jog 0 100 F600"]);
  await dlg(page).getByText("Girar ao contrário").click();
  await dlg(page).getByRole("button", { name: "Girar uma volta" }).click();
  expect((await mock(page, (m) => m.jogLog.slice())).at(-1)).toBe("jog 0 -100 F600");
  await dlg(page).getByRole("button", { name: "Desligar rotativo" }).click();
  await expect(page.getByText("Rotativo: ligado")).toHaveCount(0);
  await expect(page.getByText(/por cima do começo/)).toBeHidden();
  g.check();
});
