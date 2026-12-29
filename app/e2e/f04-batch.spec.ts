// F04 Nomes e números: a seleção é o modelo e cada linha da lista vira uma peça.
// Na imitação, um texto de n letras com altura h mede (0,6 n − 0,1) × h.
import { expect, test, type Page } from "@playwright/test";
import { a11y, firstRun, guard, mock } from "./helpers";

type S = { id: string; text?: { text: string; size_mm: number }; transform: number[]; polylines: { points: { x: number; y: number }[] }[] };
const dlg = (p: Page) => p.getByRole("dialog", { name: "Nomes e números" });
const openBtn = (p: Page) => p.getByRole("button", { name: "Nomes e números" });
const list = (p: Page) => dlg(p).getByRole("textbox", { name: /^Lista/ });
const create = (p: Page) => dlg(p).getByRole("button", { name: "Criar peças" });
const status = (p: Page) => dlg(p).getByRole("status");
const field = async (p: Page, name: string, v: string, nth = 0) => { const f = dlg(p).getByRole("textbox", { name: new RegExp(`^${name}`) }).nth(nth); await f.fill(v); await f.press("Enter"); };

async function at(page: Page, x: number, y: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [zoom, panX, panY] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const box = (await c.boundingBox())!;
  return { x: box.x + panX + x * zoom, y: box.y + panY + y * zoom };
}
async function addText(page: Page, x: number, y: number, text: string) {
  await page.keyboard.press("t");
  const p = await at(page, x, y);
  await page.mouse.click(p.x, p.y);
  const d = page.getByRole("dialog", { name: "Novo texto" });
  await d.getByRole("textbox", { name: "Texto" }).fill(text);
  await d.getByRole("button", { name: "Inserir" }).click();
  await expect(d).toBeHidden();
}
/** Placa de 60 × 40 mm com um texto no meio dela. */
async function plate(page: Page, texts: [number, number, string][] = [[31, 25, "ANA"]]) {
  await page.keyboard.press("r");
  const a = await at(page, 10, 10), b = await at(page, 70, 50);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
  for (const t of texts) await addText(page, ...t);
  await page.keyboard.press("Control+a");
}
async function shapes(p: Page): Promise<S[]> {
  await p.keyboard.press("Control+s");
  await expect(p.getByText(/Projeto salvo/)).toBeVisible();
  return mock(p, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).shapes);
}
const box = (s: S) => {
  const q = s.polylines.flatMap((l) => l.points.map((pt) => [pt.x * s.transform[0] + s.transform[4], pt.y * s.transform[3] + s.transform[5]]));
  const xs = q.map((v) => v[0]), ys = q.map((v) => v[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
};

test.describe("F04 nomes e números", () => {
  test.beforeEach(async ({ page }) => { await firstRun(page); });

  test("F04-H20 lista de nomes: uma placa por nome, centralizada, nome comprido diminui, um Ctrl+Z desfaz", async ({ page }) => {
    const g = guard(page);
    await plate(page);
    await openBtn(page).click();
    await expect(list(page)).toBeFocused();
    await expect(create(page)).toBeDisabled();
    await list(page).fill("EVA\n\n  MARIANA  \nMAXIMILIANO\n");
    await expect(status(page)).toContainText("3 peças");
    await expect(status(page)).toContainText("1 texto diminuído");
    await a11y(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await field(page, "Colunas", "2");
    await create(page).click();
    await expect(page.getByText(/^6 selecionado\(s\)/)).toBeVisible();
    const all = await shapes(page);
    const plates = all.filter((s) => !s.text).map(box), names = all.filter((s) => s.text);
    expect(names.map((s) => s.text!.text)).toEqual(["EVA", "MARIANA", "MAXIMILIANO"]);
    expect(new Set(all.map((s) => s.id)).size).toBe(6);
    // 2 colunas, com 2 mm entre as placas
    expect(plates[1].x - plates[0].r).toBeCloseTo(2, 6);
    expect(plates[2].x).toBeCloseTo(plates[0].x, 6);
    expect(plates[2].y - plates[0].b).toBeCloseTo(2, 6);
    names.map(box).forEach((b, i) => {
      expect((b.x + b.r) / 2 - plates[i].x).toBeCloseTo(39.5 - 10, 0);
      expect(b.x).toBeGreaterThan(plates[i].x);
      expect(b.r).toBeLessThan(plates[i].r);
    });
    // a linha de base é a mesma; o nome diminuído fica no meio da mesma altura
    const base = names.map((s, i) => box(s).b - plates[i].y);
    expect(base[1]).toBeCloseTo(base[0], 6);
    const mid = names.map((s, i) => (box(s).y + box(s).b) / 2 - plates[i].y);
    expect(mid[2]).toBeCloseTo(mid[0], 6);
    expect(names[0].text!.size_mm).toBe(10);
    expect(names[2].text!.size_mm).toBeLessThan(9);
    await page.keyboard.press("Control+z");
    await expect(page.getByText(/^2 (objeto|selecionado)\(s\)/)).toBeVisible();
    g.check();
  });

  test("F04-H21 números em sequência, com texto antes", async ({ page }) => {
    await addText(page, 10, 10, "X");
    await openBtn(page).click();
    await dlg(page).getByRole("combobox", { name: /"X" vira/ }).selectOption("number");
    await expect(list(page)).toHaveCount(0);
    await field(page, "Começa em", "8");
    await field(page, "Soma", "2");
    await field(page, "Quantas peças", "3");
    await dlg(page).getByRole("textbox", { name: "Escrever antes" }).fill("Nº ");
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    // campo no tema do app, não o branco padrão do navegador
    expect(await dlg(page).getByRole("textbox", { name: "Escrever antes" }).evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe("rgb(255, 255, 255)");
    await expect(dlg(page).getByText("Fica assim: Nº 008, Nº 010, Nº 012…")).toBeVisible();
    await expect(status(page)).toContainText("3 peças");
    await create(page).click();
    await expect(page.getByText(/^3 selecionado\(s\)/)).toBeVisible();
    expect((await shapes(page)).map((s) => s.text!.text)).toEqual(["Nº 008", "Nº 010", "Nº 012"]);
  });

  test("F04-H22 duas colunas coladas do Excel vão para os dois textos; célula vazia fica sem texto", async ({ page }) => {
    await plate(page, [[31, 15, "ANA"], [31, 32, "RH"]]);
    await openBtn(page).click();
    // com uma coluna só, o segundo texto não muda
    await list(page).fill("EVA");
    await expect(dlg(page).getByRole("combobox", { name: /"RH" vira/ })).toHaveValue("fixed");
    await list(page).fill('EVA\tTI\r\n"SILVA; ""ZE"""\tRH; SP\r\nIVO\t\r\n');
    await expect(dlg(page).getByRole("combobox", { name: /"RH" vira/ })).toHaveValue("1");
    await expect(status(page)).toContainText("3 peças");
    await create(page).click();
    await expect(page.getByText(/^8 selecionado\(s\)/)).toBeVisible();
    expect((await shapes(page)).filter((s) => s.text).map((s) => s.text!.text)).toEqual(["EVA", "TI", 'SILVA; "ZE"', "RH; SP", "IVO"]);
  });

  test("F04-E20 abrir CSV do Excel antigo (acentos) e recusar planilha", async ({ page }) => {
    await addText(page, 10, 10, "X");
    await openBtn(page).click();
    const input = dlg(page).locator("input[type=file]");
    await input.setInputFiles({ name: "nomes.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("PK") });
    await expect(dlg(page).getByRole("alert")).toContainText("salve como CSV");
    await input.setInputFiles({ name: "nomes.csv", mimeType: "text/csv", buffer: Buffer.from("\xc9rica;RH\r\nJo\xe3o;TI\r\n", "latin1") });
    await expect(list(page)).toHaveValue(/Érica;RH\s+João;TI/);
    await expect(dlg(page).getByRole("alert")).toHaveCount(0);
    await expect(status(page)).toContainText("2 peças");
  });

  test("F04-N20 sem texto não aparece; peças demais, fora da área e cancelar", async ({ page }) => {
    await plate(page, []);
    await expect(openBtn(page)).toHaveCount(0);
    await addText(page, 31, 15, "ANA");
    await addText(page, 31, 32, "RH");
    await page.keyboard.press("Control+a");
    await openBtn(page).click();
    await list(page).fill(Array.from({ length: 501 }, (_, i) => `N${i}`).join("\n"));
    await expect(dlg(page).getByRole("alert")).toContainText("no máximo 500");
    await expect(create(page)).toBeDisabled();
    await list(page).fill(Array.from({ length: 100 }, (_, i) => `N${i}`).join("\n"));
    await expect(dlg(page).getByRole("alert")).toContainText(/Só \d+ de 100 peças ficam dentro/);
    await dlg(page).getByRole("combobox", { name: /"ANA" vira/ }).selectOption("fixed");
    await expect(dlg(page).getByRole("alert")).toContainText("Escolha pelo menos um texto");
    await dlg(page).getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByText(/^3 selecionado\(s\)/)).toBeVisible();
  });

  test("F04-E21 a barra de cima não passa da janela com 1024 px", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 700 });
    await addText(page, 10, 10, "X");
    await expect(openBtn(page)).toBeVisible();
    const r = (await openBtn(page).boundingBox())!;
    expect(r.x + r.width).toBeLessThanOrEqual(1024);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1024);
    // quando os botões não cabem, descem para outra linha, inteiros
    const cut = await page.locator(".topbar").evaluate((t) => { const o = t.getBoundingClientRect(); return [...t.querySelectorAll("button")].filter((b) => { const q = b.getBoundingClientRect(); return q.right > o.right || q.top < o.top || q.bottom > o.bottom; }).length; });
    expect(cut).toBe(0);
    await openBtn(page).click();
    await expect(create(page)).toBeInViewport();
  });
});
