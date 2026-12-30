// F14 Ver a simulação: o olho mostra o trabalho sendo gravado, e durante o trabalho o rastro segue a máquina
import { test, expect, type Page } from "@playwright/test";
import { a11y, connectSim, firstRun, guard, importArt, mock } from "./helpers";
import { headAt, indexAt, totalSeconds, track } from "../src/sim";

const bar = (page: Page) => page.getByRole("group", { name: "Simulação do trabalho" });
const slider = (page: Page) => page.getByRole("slider", { name: "Ponto da simulação" });
const time = async (page: Page) => Number(await page.getByTestId("rastro").getAttribute("data-time"));
/** Quantos pontos da tela o rastro já cobre. */
const burned = (page: Page) => page.locator("canvas.sim-trail").evaluateAll((all) => (all as HTMLCanvasElement[]).reduce((n, c) => {
  const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 100) n++;
  return n;
}, 0));
const viewOf = (page: Page) => page.locator("canvas[data-view]").getAttribute("data-view");

test("F14-U1 a conta: onde a cabeça está em cada instante, e achar o instante pela posição", () => {
  // vai até 10,0; corta 10 mm em 1 s; salta 1 mm; volta cortando; e repete a primeira linha noutra passada
  const s = [
    [0, 0, 10, 0, 1, 0, 1], [10, 0, 20, 0, 0, 1, 2], [20, 1, 10, 1, 0, 2.5, 3.5], [10, 1, 10, 0, 1, 3.5, 3.6], [10, 0, 20, 0, 0, 3.6, 4.6],
  ].flat();
  expect(totalSeconds(s)).toBe(4.6);
  expect(totalSeconds([])).toBe(0);
  expect(headAt([], 1)).toBeNull();
  expect([indexAt(s, 0), indexAt(s, 1), indexAt(s, 2.2), indexAt(s, 99)]).toEqual([0, 1, 2, 5]);
  expect(headAt(s, 0.5)).toEqual({ x: 5, y: 0, on: false });
  expect(headAt(s, 1.5)).toEqual({ x: 15, y: 0, on: true });
  expect(headAt(s, 2.25)).toEqual({ x: 20, y: 0.5, on: false }); // no salto entre as linhas
  expect(headAt(s, 9)).toEqual({ x: 20, y: 0, on: false });
  // a primeira passagem pelo ponto ganha; a segunda só depois que o tempo já passou dela
  expect(track(s, 0, { x: 15, y: 0 }, 9)).toBeCloseTo(1.5);
  expect(track(s, 2, { x: 15, y: 0 }, 9)).toBeCloseTo(4.1);
  expect(track(s, 0, { x: 15, y: 1 }, 9)).toBeCloseTo(3);
  // fora do caminho, ou adiante demais para já ter chegado: não sabe
  expect(track(s, 0, { x: 15, y: 30 }, 9)).toBeNull();
  expect(track(s, 0, { x: 15, y: 1 }, 1)).toBeNull();
  // parada no lugar: não anda sozinha
  expect(track(s, 1.5, { x: 15, y: 0 }, 9)).toBeCloseTo(1.5);
});

test("F14-H1 o olho roda a simulação: para, arrasta, muda a rapidez, vê de novo; fechar devolve a vista", async ({ page }) => {
  const g = guard(page);
  await firstRun(page);
  await importArt(page);
  const before = await viewOf(page);
  await page.keyboard.press("Alt+p");
  await expect(bar(page)).toBeVisible();
  expect(Number((await viewOf(page))!.split(",")[0])).toBeGreaterThan(Number(before!.split(",")[0]) * 1.5); // chegou perto da arte
  await expect.poll(() => time(page)).toBeGreaterThan(1);
  await bar(page).getByRole("button", { name: "Pausar simulação" }).click();
  const t = await time(page);
  await page.waitForTimeout(300);
  expect(await time(page)).toBe(t);
  // arrastar para a frente grava mais; para trás, desfaz
  await slider(page).fill("20");
  const some = await burned(page);
  await slider(page).fill("50");
  const more = await burned(page);
  expect(more).toBeGreaterThan(some * 1.5);
  await slider(page).fill("20");
  expect(await burned(page)).toBe(some);
  await a11y(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await a11y(page);
  // no máximo, chega ao fim em segundos e oferece ver de novo
  await bar(page).getByRole("button", { name: "Máx." }).click();
  await bar(page).getByRole("button", { name: "Ver simulação" }).click();
  await expect(bar(page).getByRole("button", { name: "Ver de novo" })).toBeVisible({ timeout: 12_000 });
  await bar(page).getByRole("button", { name: "Ver de novo" }).click();
  await expect.poll(() => time(page)).toBeLessThan(40);
  await page.keyboard.press("Alt+p");
  await expect(bar(page)).toBeHidden();
  expect(await viewOf(page)).toBe(before);
  // a rapidez escolhida fica guardada
  await page.keyboard.press("Alt+p");
  await expect(bar(page).getByRole("button", { name: "Máx." })).toHaveAttribute("aria-pressed", "true");
  g.check();
});

test("F14-H2 durante o trabalho o rastro segue a cabeça, mesmo rodando noutro canto da mesa; no fim, tudo gravado", async ({ page }) => {
  const g = guard(page);
  await firstRun(page);
  await importArt(page);
  await connectSim(page);
  await page.getByLabel("Começar de").selectOption("current_position");
  await mock(page, (m) => m.setSpeed(1));
  await page.getByRole("button", { name: /^Iniciar/ }).click();
  await expect.poll(() => time(page), { timeout: 10_000 }).toBeGreaterThan(8);
  await expect(slider(page)).toHaveCount(0); // quem manda é a máquina
  const mid = await burned(page);
  expect(mid).toBeGreaterThan(50);
  await page.getByRole("button", { name: /^Pausar/ }).click();
  await page.waitForTimeout(600);
  const t = await time(page);
  await page.waitForTimeout(500);
  expect(await time(page)).toBe(t);
  await mock(page, (m) => m.setSpeed(60));
  await page.getByRole("button", { name: /^Continuar/ }).click();
  await expect(page.getByText("Trabalho concluído.")).toBeVisible({ timeout: 10_000 });
  await expect(bar(page).getByRole("button", { name: "Ver de novo" })).toBeVisible();
  expect(await burned(page)).toBeGreaterThan(mid * 2);
  g.check();
});

test("F14-H3 imagem aparece linha por linha", async ({ page }) => {
  await firstRun(page);
  await mock(page, (m) => m.importImage());
  await page.getByRole("button", { name: /Importar/ }).click();
  await page.getByRole("button", { name: /Preview do trabalho/ }).click();
  await bar(page).getByRole("button", { name: "Pausar simulação" }).click();
  const max = Number(await slider(page).getAttribute("max"));
  await slider(page).fill(String(max));
  const all = await burned(page);
  await slider(page).fill(String(max / 2));
  const half = await burned(page);
  expect(half).toBeGreaterThan(all * 0.2);
  expect(half).toBeLessThan(all * 0.8);
});

test.describe("quem pede menos movimento na tela", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });
  test("F14-E1 a simulação espera o clique", async ({ page }) => {
    await firstRun(page);
    await importArt(page);
    await page.keyboard.press("Alt+p");
    await expect(bar(page).getByRole("button", { name: "Ver simulação" })).toBeVisible();
    expect(await time(page)).toBe(0);
  });
});
