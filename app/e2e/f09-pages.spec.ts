// S26 Páginas: vários trabalhos no mesmo projeto.
import { expect, test } from "@playwright/test";
import { a11y, firstRun, guard, importArt, mock } from "./helpers";

test("F09-H9 páginas: criar, trocar, renomear, duplicar, desfazer, salvar e abrir", async ({ page }) => {
  const g = guard(page);
  await firstRun(page);
  await importArt(page);
  const bar = page.getByRole("navigation", { name: "Páginas do projeto" });
  const tab = (name: string) => bar.getByRole("button", { name, exact: true });
  const count = (n: number) => expect(page.getByText(`${n} objeto(s)`)).toBeVisible();
  await expect(bar).toHaveCount(0);
  await page.getByRole("button", { name: "Nova página" }).click();
  await expect(tab("Página 2")).toHaveAttribute("aria-current", "page");
  await count(0);
  await a11y(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await a11y(page);
  await tab("Página 1").click();
  await count(3);
  // a cópia é independente
  await bar.getByRole("button", { name: "Duplicar" }).click();
  await expect(tab("Página 1 (cópia)")).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await count(0);
  await tab("Página 1").click();
  await count(3);
  await tab("Página 1 (cópia)").click();
  await bar.getByRole("button", { name: "Renomear" }).click();
  await bar.getByLabel("Nome da página").fill("Verso");
  await page.keyboard.press("Enter");
  await expect(tab("Verso")).toBeVisible();
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/Projeto salvo/)).toBeVisible();
  const f = await mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]) as { version: number; page: number; pages: { name: string; shapes: unknown[] }[] });
  expect([f.version, f.page, f.pages.map((p) => [p.name, p.shapes.length])]).toEqual([2, 1, [["Página 1", 3], ["Verso", 0], ["Página 2", 0]]]);
  // olhar outra página não conta como alteração; apagar conta, e desfazer traz de volta
  const dirty = page.getByText("(alterações não salvas)");
  await tab("Página 1").click();
  await expect(dirty).toHaveCount(0);
  await bar.getByRole("button", { name: "Apagar página" }).click();
  await expect(tab("Página 1")).toHaveCount(0);
  await expect(dirty).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await count(3);
  await expect(tab("Página 1")).toHaveAttribute("aria-current", "page");
  await expect(dirty).toHaveCount(0);
  await page.keyboard.press("Control+o");
  await expect(page.getByText(/Projeto aberto/)).toBeVisible();
  await expect(tab("Verso")).toHaveAttribute("aria-current", "page");
  // a última página sozinha volta a ser um projeto comum
  await bar.getByRole("button", { name: "Apagar página" }).click();
  await bar.getByRole("button", { name: "Apagar página" }).click();
  await expect(bar).toHaveCount(0);
  g.check();
});
