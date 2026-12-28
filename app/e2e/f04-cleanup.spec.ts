// F04 Limpar linhas. A conta roda direto aqui (é TypeScript puro) e a janela é testada na página.
import { expect, test, type Page } from "@playwright/test";
import { cleanup, type CleanupOptions } from "../src/cleanup";
import type { Shape } from "../src/types";
import { a11y, firstRun, guard, importArt, mock } from "./helpers";

const ALL: CleanupOptions = { duplicates: true, join: true, gap_mm: 0.2 };
let n = 0;
type XY = [number, number];
const shape = (lines: { p: XY[]; closed?: boolean }[], extra: Partial<Shape> = {}): Shape => ({
  id: `t${n++}`, layer: 0, transform: [1, 0, 0, 1, 0, 0], hidden: false,
  polylines: lines.map((l) => ({ points: l.p.map(([x, y]) => ({ x, y })), closed: !!l.closed })), ...extra,
});
const SQ: XY[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
const square = (extra?: Partial<Shape>) => shape([{ p: SQ, closed: true }], extra);
const run = (shapes: Shape[], o: Partial<CleanupOptions> = {}, ids: string[] = []) => cleanup({ layers: [], shapes }, ids, { ...ALL, ...o });

test.describe("F04 limpar linhas: conta", () => {
  test("F04-H26 repetida sai mesmo começando em outro ponto, ao contrário e com outra transformação", () => {
    const a = square();
    const b = shape([{ p: [[5, 5], [5, 0], [0, 0], [0, 2.5], [0, 5]], closed: true }], { transform: [2, 0, 0, 2, 0.02, 0] });
    const r = run([a, b]);
    expect(r.removed).toBe(1);
    expect(r.shapes).toEqual([a]);
    // camadas diferentes, tamanho diferente e quem só divide uma borda ficam
    for (const other of [square({ layer: 1 }), square({ transform: [1.05, 0, 0, 1, 0, 0] }), square({ transform: [1, 0, 0, 1, 10, 0] })]) {
      const doc = [a, other];
      expect(run(doc).shapes).toBe(doc);
    }
  });

  test("F04-H27 quatro riscos soltos viram um quadrado fechado, na forma do primeiro", () => {
    const parts: XY[][] = [[[0, 0], [10, 0]], [[10, 10], [10.1, 0]], [[10, 10], [0, 10]], [[0, 0.1], [0, 10]]];
    // a primeira forma está girada e ampliada: o resultado continua no sistema dela
    const first = shape([{ p: [[0, 0], [0, -5]] }], { transform: [0, 2, -2, 0, 0, 0] });
    const r = run([first, ...parts.slice(1).map((p) => shape([{ p }]))]);
    expect([r.joined, r.closed, r.removed, r.openEnds.length]).toEqual([3, 1, 0, 0]);
    expect(r.shapes).toHaveLength(1);
    expect(r.shapes[0].id).toBe(first.id);
    expect(r.shapes[0].polylines[0].closed).toBe(true);
    const xs = r.shapes[0].polylines[0].points.map((q) => -2 * q.y);
    expect(Math.max(...xs)).toBeCloseTo(10.1, 6);
    // o quadrado feito de riscos em cima de um inteiro também sai
    const exact = SQ.map((p, i) => shape([{ p: [p, SQ[(i + 1) % 4]] }]));
    const both = run([square(), ...exact]);
    expect([both.shapes.length, both.removed]).toEqual([1, 1]);
  });

  test("F04-E22 folga maior que o limite fica solta; risquinho e desligados não mudam; ponta igual não duplica ponto", () => {
    const c = [shape([{ p: [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0.5]] }])];
    expect(run(c).shapes).toBe(c);
    expect(run(c).openEnds).toHaveLength(2);
    expect(run(c, { gap_mm: 0.6 }).closed).toBe(1);
    expect(run(c, { gap_mm: 0.6, join: false }).shapes).toBe(c);
    const tiny = [shape([{ p: [[0, 0], [0.1, 0], [0.1, 0.1]] }])];
    expect(run(tiny).shapes).toBe(tiny);
    const z = run([shape([{ p: [...SQ, [0, 0]] }])]);
    expect(z.shapes[0].polylines[0]).toEqual({ closed: true, points: SQ.map(([x, y]) => ({ x, y })) });
    expect(run([square(), square()], { duplicates: false }).removed).toBe(0);
  });

  test("F04-E23 texto fica no lugar do desenho igual e nunca perde só uma letra; imagem, escondida e fora da seleção não mudam", () => {
    const text = { text: "o", family: "Arial", size_mm: 5, bold: false, italic: false, align: "left" as const, letter_spacing_mm: 0, line_spacing: 1 };
    const far: XY[] = SQ.map(([x, y]) => [x + 50, y]);
    const word = shape([{ p: SQ, closed: true }, { p: far, closed: true }], { text });
    const drawn = square();
    expect(run([drawn, word]).shapes).toEqual([word]);
    const twoWords = [word, shape([{ p: SQ, closed: true }], { text }), shape([{ p: far, closed: true }, { p: [[80, 0], [90, 0], [90, 9]], closed: true }], { text })];
    expect(run(twoWords).shapes).toEqual([twoWords[0], twoWords[2]]);
    const same = [square(), square({ hidden: true }), square({ image: { width_px: 1, height_px: 1, width_mm: 10, height_mm: 10, gray: "AA==" } })];
    expect(run(same).shapes).toBe(same);
    const three = [square(), square(), square()];
    expect(run(three, {}, [three[1].id, three[2].id]).shapes).toEqual([three[0], three[1]]);
  });

  test("F04-E24 desenho grande: 20 mil riscos em menos de 2 s", () => {
    const circle = (k: number, i: number): XY => [(k % 20) * 12 + 5 * Math.cos((i / 100) * 2 * Math.PI), Math.floor(k / 20) * 12 + 5 * Math.sin((i / 100) * 2 * Math.PI)];
    const lines = Array.from({ length: 20000 }, (_, i) => ({ p: [circle(Math.floor(i / 100) % 100, i % 100), circle(Math.floor(i / 100) % 100, (i % 100) + 1)] }));
    const t = Date.now();
    const r = run([shape(lines)]);
    expect(Date.now() - t).toBeLessThan(2000);
    expect([r.removed, r.joined, r.closed]).toEqual([10000, 9900, 100]);
  });
});

const dlg = (p: Page) => p.getByRole("dialog", { name: "Limpar linhas" });
const openBtn = (p: Page) => p.getByRole("button", { name: "Limpar linhas" });
const status = (p: Page) => dlg(p).getByRole("status");
const total = async (p: Page) => {
  await p.keyboard.press("Control+s");
  await expect(p.getByText(/Projeto salvo/)).toBeVisible();
  return mock(p, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).shapes.length);
};

test.describe("F04 limpar linhas: janela", () => {
  test("F04-H28 arte importada duas vezes: mostra, limpa e Ctrl+Z desfaz", async ({ page }) => {
    const g = guard(page);
    await firstRun(page);
    await expect(openBtn(page)).toBeDisabled();
    await importArt(page);
    await openBtn(page).click();
    await expect(status(page)).toContainText("Nada para limpar");
    await expect(dlg(page).getByRole("button", { name: "Limpar", exact: true })).toBeDisabled();
    await a11y(page);
    await dlg(page).getByRole("button", { name: "Cancelar" }).click();

    // a cópia volta para cima da original
    const x = page.getByRole("textbox", { name: /^X/ });
    const before = await x.inputValue();
    await page.keyboard.press("Control+d");
    await expect(x).not.toHaveValue(before);
    for (const [name, d] of [[/^X/, -5], [/^Y/, 5]] as const) {
      const f = page.getByRole("textbox", { name });
      const v = Number((await f.inputValue()).replace(",", "."));
      await f.fill(String(v + d).replace(".", ",")); await f.press("Enter");
    }
    await page.getByRole("textbox", { name: /^Y/ }).blur(); // com o cursor no campo, Ctrl+A seleciona o texto dele
    await page.keyboard.press("Control+a");
    await expect(page.getByText(/^6 selecionado\(s\)/)).toBeVisible();
    await openBtn(page).click();
    await expect(status(page)).toContainText("3 linhas repetidas saem");
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await dlg(page).getByRole("checkbox", { name: /Apagar linhas repetidas/ }).uncheck();
    await expect(status(page)).toContainText("Nada para limpar");
    await dlg(page).getByRole("checkbox", { name: /Apagar linhas repetidas/ }).check();
    await dlg(page).getByRole("button", { name: "Limpar", exact: true }).click();
    await expect(dlg(page)).toBeHidden();
    expect(await total(page)).toBe(3);
    await page.keyboard.press("Control+z");
    expect(await total(page)).toBe(6);
    g.check();
  });
});
