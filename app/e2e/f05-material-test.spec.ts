import { expect, test, type Page } from "@playwright/test";
import { a11y, firstRun, guard, importArt, mock } from "./helpers";

type L = { index: number; name: string; mode: string; cut: { speed_mm_s: number; power_max: number; passes: number; overscan_mm: number } };
type S = { layer: number; transform: number[]; text?: { text: string } };
const dlg = (page: Page) => page.getByRole("dialog", { name: "Teste de material" });
const open = (page: Page) => page.getByRole("button", { name: "Teste de material" }).click();
const field = async (page: Page, name: string, v: string) => { const f = dlg(page).getByRole("textbox", { name: new RegExp(`^${name}`) }); await f.fill(v); await f.press("Enter"); };
const create = (page: Page) => dlg(page).getByRole("button", { name: "Criar grade" });
async function saved(page: Page) {
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/Projeto salvo/)).toBeVisible();
  return (await mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]))) as { layers: L[]; shapes: S[] };
}

test.describe("F05 teste de material", () => {
  test("BUG-013 campo de número não aceita sugestão de valores antigos", async ({ page }) => {
    const g = guard(page);
    await firstRun(page);
    await open(page);
    const boxes = await dlg(page).getByRole("textbox").all();
    expect(boxes.length).toBeGreaterThan(5);
    for (const b of boxes) await expect(b).toHaveAttribute("autocomplete", "off");
    g.check();
  });

  test("F05-H12 grade de gravação: um valor por quadrado, do mais fraco ao mais forte", async ({ page }) => {
    const g = guard(page);
    await firstRun(page);
    await importArt(page);
    await open(page);
    await expect(dlg(page).getByText(/Ctrl\+Z traz de volta/)).toBeVisible();
    await a11y(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await create(page).click();
    await expect(dlg(page)).toBeHidden();
    await expect(page.getByText("36 objeto(s)")).toBeVisible();
    const p = await saved(page);
    expect(p.layers).toHaveLength(26);
    expect(p.layers[0]).toMatchObject({ index: 29, name: "Legendas", mode: "line" });
    const cells = p.layers.slice(1);
    expect(cells[0]).toMatchObject({ name: "6000 mm/min, 20 %", mode: "fill", cut: { speed_mm_s: 100, power_max: 20 } });
    expect(cells[24]).toMatchObject({ name: "1200 mm/min, 100 %", cut: { speed_mm_s: 20, power_max: 100 } });
    const energy = cells.map((l) => l.cut.power_max / l.cut.speed_mm_s);
    expect(energy).toEqual([...energy].sort((a, b) => a - b));
    expect(new Set(cells.map((l) => l.name)).size).toBe(25);
    // a legenda da linha e da coluna é a do quadrado: camada 7 = 2ª linha, 3ª coluna
    const at = (s: S) => [s.transform[4], s.transform[5]];
    const c7 = at(p.shapes.find((s) => s.layer === 7)!);
    const label = (t: string) => at(p.shapes.find((s) => s.text?.text === t)!);
    expect(cells.find((l) => l.index === 7)!.name).toBe("2400 mm/min, 60 %");
    expect(label("2400")[1] - c7[1]).toBeGreaterThan(0);
    expect(label("2400")[1] - c7[1]).toBeLessThan(8);
    expect(label("60")[0] - c7[0]).toBeGreaterThan(0);
    expect(label("60")[0] - c7[0]).toBeLessThan(8);
    await page.keyboard.press("Control+z");
    await expect(page.getByText("3 objeto(s)")).toBeVisible();
    g.check();
  });

  test("F05-H13 corte com faixa própria; o quadrado escolhido vai para Materiais", async ({ page }) => {
    await firstRun(page);
    await open(page);
    await dlg(page).getByLabel("O que testar").selectOption("line");
    await field(page, "Velocidade inicial", "100");
    await field(page, "Velocidade final", "300");
    await field(page, "Linhas", "3");
    await field(page, "Potência inicial", "80");
    await field(page, "Colunas", "2");
    await field(page, "Passadas", "2");
    await create(page).click();
    const p = await saved(page);
    const cells = p.layers.slice(1);
    expect(cells.map((l) => l.name).sort()).toEqual(["100 mm/min, 100 %", "100 mm/min, 80 %", "200 mm/min, 100 %", "200 mm/min, 80 %", "300 mm/min, 100 %", "300 mm/min, 80 %"]);
    expect(cells.every((l) => l.mode === "line" && l.cut.passes === 2 && l.cut.overscan_mm === 0)).toBe(true);
    await page.getByRole("button", { name: "Editar camada 05", exact: true }).click();
    await page.getByRole("button", { name: "Materiais…" }).click();
    await expect(page.getByRole("dialog").getByText("Linha · 300 mm/min · 100 % · 2×")).toBeVisible();
  });

  test("F05-N12 faixas ruins e grade que não cabe", async ({ page }) => {
    await firstRun(page);
    await open(page);
    const alert = dlg(page).getByRole("alert");
    await field(page, "Velocidade inicial", "6500");
    await expect(alert).toContainText("menor que o final");
    await expect(create(page)).toBeDisabled();
    await field(page, "Velocidade inicial", "1200");
    await field(page, "Velocidade final", "9000");
    await expect(alert).toContainText("Este aparelho vai até 6000 mm/min");
    await field(page, "Velocidade final", "1200");
    await expect(alert).toContainText("repetidas");
    await field(page, "Linhas", "1");
    await field(page, "Potência inicial", "100");
    await expect(alert).toContainText("potências ficaram repetidas");
    await field(page, "Potência inicial", "20");
    await field(page, "Lado", "50");
    await field(page, "Espaço", "50");
    await create(page).click();
    await expect(alert).toContainText("não cabe na área");
    await expect(page.getByText("0 objeto(s)")).toBeVisible();
  });
});
