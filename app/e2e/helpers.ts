import { expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/** Falha o teste em qualquer erro de console ou exceção não tratada na página. */
export function guard(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`); });
  return { check: () => expect(errors, "erros na página").toEqual([]) };
}

export async function a11y(page: Page) {
  // espera as transições de cor (ex.: troca de tema) para não medir contraste no meio do caminho
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const r = await new AxeBuilder({ page }).analyze();
  const v = r.violations.map((x) => `${x.id} (${x.impact}): ${x.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`);
  expect(v, "violações de acessibilidade").toEqual([]);
}

type Mock = {
  setSpeed(n: number): void;
  alarm(code: number, message: string): void;
  unplug(): void;
  hold(): void;
  glitch(): void;
  commandError(code: number, message: string): void;
  jogLog: string[];
  runLog: string[];
  position(): [number, number];
  files(): Record<string, string>;
  pickFile(path: string | null): void;
  putFile(path: string, json: string): void;
  importImage(): void;
  setPorts(paths: string[], laser: string | null, busy?: string): void;
  probeLog: string[];
};
export const mock = <T>(page: Page, f: (m: Mock) => T) =>
  page.evaluate(`(${f.toString()})(window.__laserMock)`) as Promise<T>;

/** F01 pelo caminho mais curto: abre o app e salva o perfil padrão. */
export async function firstRun(page: Page) {
  await page.goto("/?cpu");
  await expect(page.getByRole("heading", { name: "Configure o seu laser" })).toBeVisible();
  await page.getByRole("button", { name: "Salvar aparelho" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
}

export async function importArt(page: Page) {
  await page.getByRole("button", { name: /Importar/ }).click();
  await expect(page.getByText("3 selecionado(s)")).toBeVisible();
}

export async function connectSim(page: Page) {
  await page.getByRole("button", { name: "Conectar" }).click();
  await expect(page.getByText("Controlador pronto")).toBeVisible();
}
