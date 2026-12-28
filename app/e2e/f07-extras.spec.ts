// F07 Mais ferramentas: códigos (lidos de volta por outra biblioteca), texto em curva, cópias num caminho, juntar e deformar.
import { expect, test, type Page } from "@playwright/test";
import { BinaryBitmap, Code128Reader, HybridBinarizer, QRCodeReader, RGBLuminanceSource } from "@zxing/library";
import { a11y, firstRun, guard, importArt, mock } from "./helpers";
import { buildCode, defaultCode } from "../src/codes";
import { along, applyNest, bend, copyPlaces, letters, nest, startFraction, textOnPath, track } from "../src/curves";
import type { Polyline, Pt, Shape } from "../src/types";

/** Desenha os contornos (dentro/fora alternado, como o preenchimento) e lê com a ZXing. */
function read(lines: Polyline[], w: number, h: number, kind: "qr" | "bar", dark = true, k = kind === "qr" ? 8 : 12) {
  const m = 8, W = Math.round((w + 2 * m) * k), H = Math.round((h + 2 * m) * k);
  const px = new Uint8ClampedArray(W * H).fill(dark ? 255 : 0);
  for (let y = 0; y < H; y++) {
    const py = (y + 0.5) / k - m, xs: number[] = [];
    for (const l of lines) l.points.forEach((a, i) => {
      const b = l.points[(i + 1) % l.points.length];
      if (a.y <= py !== b.y <= py) xs.push(a.x + ((py - a.y) * (b.x - a.x)) / (b.y - a.y));
    });
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.ceil((xs[i] + m) * k - 0.5); x < (xs[i + 1] + m) * k - 0.5; x++) px[y * W + x] = dark ? 0 : 255;
  }
  const bmp = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(px, W, H)));
  return (kind === "qr" ? new QRCodeReader() : new Code128Reader()).decode(bmp).getText();
}

test("F07-H20 QR e barras são lidos de volta, com acento, números e o fundo gravado", () => {
  for (const text of ["https://exemplo.com.br/peça?n=1", "Olá, Conceição ✓", "1".repeat(300)])
    for (const level of ["L", "H"] as const) {
      const c = buildCode({ ...defaultCode, text, level, size_mm: 60 });
      // 10 pixels por módulo, para o leitor achar também os códigos densos
      expect(read(c.polylines, c.width_mm, c.height_mm, "qr", true, 10 / c.module_mm), `${level} ${text}`).toBe(text);
    }
  const neg = buildCode({ ...defaultCode, text: "fundo", negative: true });
  expect(read(neg.polylines, neg.width_mm, neg.height_mm, "qr", false)).toBe("fundo");
  const all = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("");
  for (const text of ["12345678", "123", "AB-1234567-x", "9", all.slice(0, 32), all.slice(32, 64), all.slice(64), "00112233445566778899", "10213243546576879809"]) {
    const c = buildCode({ ...defaultCode, kind: "bar", text, size_mm: 120, height_mm: 10 });
    expect(read(c.polylines, c.width_mm, c.height_mm, "bar")).toBe(text);
  }
  expect(() => buildCode({ ...defaultCode, kind: "bar", text: "ação" })).toThrow(/sem acento/);
  expect(() => buildCode({ ...defaultCode, text: "x".repeat(4000) })).toThrow(/longo demais/);
});

const circle = (r: number, n = 360, cw = true): Polyline => ({ closed: true, points: Array.from({ length: n }, (_, i) => { const a = ((cw ? i : -i) * 2 * Math.PI) / n; return { x: r * Math.cos(a), y: r * Math.sin(a) }; }) });
const box = (x: number, y: number, w: number, h: number): Polyline => ({ closed: true, points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] });
const mean = (l: Polyline): Pt => ({ x: l.points.reduce((s, p) => s + p.x, 0) / l.points.length, y: l.points.reduce((s, p) => s + p.y, 0) / l.points.length });
const shape = (id: string, p: Polyline): Shape => ({ id, layer: 0, transform: [1, 0, 0, 1, 0, 0], polylines: [p], hidden: false });

test("F07-H21 contas: letras em pé no círculo, cópias espaçadas, peças sem encostar", () => {
  // cinco letras de 4 × 10 mm, linha de base em y = 10
  const word = Array.from({ length: 5 }, (_, i) => box(i * 6, 0, 4, 10));
  expect(letters([...word, box(1, 2, 2, 2)])).toHaveLength(5);
  for (const cw of [true, false]) {
    const c = circle(50, 360, cw);
    const out = textOnPath(word, 10, c, { at: startFraction(c), gap_mm: 1, under: false });
    const m = out.map(mean);
    // a do meio fica no alto, a base a 1 mm do círculo e a leitura vai para a direita
    expect(Math.abs(m[2].x)).toBeLessThan(0.1); expect(m[2].y).toBeCloseTo(-56, 1);
    expect(m[0].x).toBeLessThan(m[4].x);
    out.forEach((l) => expect(Math.min(...l.points.map((p) => Math.hypot(p.x, p.y)))).toBeCloseTo(51, 0));
    const inside = textOnPath(word, 10, c, { at: startFraction(c), gap_mm: 1, under: true });
    inside.forEach((l) => l.points.forEach((p) => expect(Math.hypot(p.x, p.y)).toBeLessThan(49.2)));
    expect(mean(inside[0]).x).toBeLessThan(mean(inside[4]).x);
  }
  const line: Polyline = { closed: false, points: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 60 }] };
  expect(copyPlaces(line, 3, true)).toEqual([{ x: 0, y: 0, deg: 0 }, { x: 60, y: 0, deg: 0 }, { x: 60, y: 60, deg: 90 }]);
  expect(along(track(line), 90).p).toEqual({ x: 60, y: 30 });
  expect(copyPlaces(circle(10), 4, false).map((q) => Math.round(q.x) + 0)).toEqual([10, 0, -10, 0]);

  const shapes = [box(5, 5, 40, 20), box(0, 0, 10, 50), box(90, 9, 30, 30), box(1, 1, 12, 12), box(0, 0, 500, 5)].map((p, i) => shape(`s${i}`, p));
  const doc = { layers: [], shapes }, ids = shapes.map((s) => s.id);
  const n = nest(doc, ids, { w: 100, h: 100 }, 2, true);
  expect(n.left).toBe(1);
  const b = applyNest(doc, n).slice(0, 4).map((s) => { const q = s.polylines[0].points.map((p) => ({ x: s.transform[0] * p.x + s.transform[2] * p.y + s.transform[4], y: s.transform[1] * p.x + s.transform[3] * p.y + s.transform[5] })); return { x0: Math.min(...q.map((p) => p.x)), x1: Math.max(...q.map((p) => p.x)), y0: Math.min(...q.map((p) => p.y)), y1: Math.max(...q.map((p) => p.y)) }; });
  b.forEach((p, i) => {
    expect(p.x0).toBeGreaterThanOrEqual(-1e-9); expect(p.y0).toBeGreaterThanOrEqual(-1e-9); expect(p.x1).toBeLessThanOrEqual(100); expect(p.y1).toBeLessThanOrEqual(100);
    b.slice(i + 1).forEach((q) => expect(p.x1 + 1.999 < q.x0 || q.x1 + 1.999 < p.x0 || p.y1 + 1.999 < q.y0 || q.y1 + 1.999 < p.y0, JSON.stringify([p, q])).toBe(true));
  });

  // arco de 100 %: a linha do meio vira meia volta, com o mesmo comprimento
  const mid = shape("m", { closed: false, points: [{ x: 0, y: 5 }, { x: 100, y: 5 }] });
  const arc = bend([mid], { minX: 0, minY: 0, maxX: 100, maxY: 10 }, { kind: "arc", amount: 100 })[0].polylines[0];
  expect(track(arc).length).toBeCloseTo(100, 1);
  expect(arc.points[0].x).toBeCloseTo(50 - 100 / Math.PI, 3);
  expect(arc.points[0].y).toBeGreaterThan(5);
});

const open = async (page: Page, name: string) => { await page.getByRole("button", { name: "Mais ferramentas…" }).click(); await page.getByRole("dialog").getByRole("button", { name }).click(); };
type P = { layers: { index: number; name: string; mode: string }[]; shapes: Shape[] };
async function saved(page: Page): Promise<P> {
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/Projeto salvo/)).toBeVisible();
  return mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]));
}
const themes = async (page: Page) => { await a11y(page); await page.emulateMedia({ colorScheme: "dark" }); await a11y(page); await page.emulateMedia({ colorScheme: "light" }); };

test("F07-H22 QR pela janela: camada de preenchimento própria; sem seleção o resto fica travado", async ({ page }) => {
  const g = guard(page);
  await firstRun(page);
  await page.getByRole("button", { name: "Mais ferramentas…" }).click();
  const dlg = page.getByRole("dialog");
  for (const name of ["Texto em curva", "Cópias num caminho", "Juntar peças", "Deformar"]) await expect(dlg.getByRole("button", { name })).toBeDisabled();
  await themes(page);
  await dlg.getByRole("button", { name: "Código QR ou de barras" }).click();
  await expect(dlg.getByRole("button", { name: "Inserir" })).toBeDisabled();
  await dlg.getByLabel("O que o código diz").fill("https://exemplo.com");
  await expect(dlg.getByRole("status")).toContainText("30 × 30 mm");
  await themes(page);
  await dlg.getByRole("button", { name: "Inserir" }).click();
  const p = await saved(page);
  expect(p.layers).toMatchObject([{ name: "Código QR", mode: "fill" }]);
  expect(read(p.shapes[0].polylines, 30, 30, "qr")).toBe("https://exemplo.com");
  g.check();
});

test("F07-H23 cópias num caminho, juntar e deformar pela janela; Ctrl+Z desfaz cada uma", async ({ page }) => {
  await firstRun(page);
  await importArt(page);
  const dlg = page.getByRole("dialog");
  await open(page, "Cópias num caminho");
  await themes(page);
  await dlg.getByRole("textbox", { name: /^Quantidade/ }).fill("5");
  await dlg.getByRole("textbox", { name: /^Quantidade/ }).press("Enter");
  await dlg.getByRole("button", { name: "Criar cópias" }).click();
  await expect(page.getByText("10 selecionado(s)")).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(page.getByText(/^3 (objeto|selecionado)/)).toBeVisible();
  await page.keyboard.press("Control+a");
  await open(page, "Juntar peças");
  await expect(dlg.getByRole("status")).toContainText("3 peças em");
  await dlg.getByRole("button", { name: "Juntar" }).click();
  await open(page, "Deformar");
  await dlg.getByLabel("Jeito").selectOption("wave");
  await themes(page);
  await dlg.getByRole("button", { name: "Deformar" }).click();
  const p = await saved(page);
  expect(p.shapes).toHaveLength(3);
  expect(p.shapes.every((s) => s.transform[4] === 0)).toBe(true);
});

test("F07-H24 texto em curva: vira desenho em volta da forma", async ({ page }) => {
  await firstRun(page);
  await importArt(page);
  await page.keyboard.press("t");
  const box = (await page.locator("canvas").first().boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Texto", { exact: true }).fill("CURVA");
  await dlg.getByRole("button", { name: "Inserir" }).click();
  await page.keyboard.press("v");
  await page.keyboard.press("Control+a");
  await open(page, "Texto em curva");
  await expect(dlg.getByRole("status")).toContainText("vira desenho");
  await themes(page);
  await dlg.getByText("Do outro lado do caminho").click();
  await dlg.getByRole("button", { name: "Curvar texto" }).click();
  const p = await saved(page);
  expect(p.shapes).toHaveLength(4);
  expect(p.shapes.some((s) => s.text)).toBe(false);
  expect(p.shapes[3].polylines).toHaveLength(5);
});
