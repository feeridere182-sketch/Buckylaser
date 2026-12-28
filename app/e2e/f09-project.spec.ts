// F09 lembrado entre usos: salvar e abrir o projeto (.lzp), com aviso de alterações não salvas.
import { test, expect, type Page } from "@playwright/test";
import { a11y, firstRun, guard, importArt, mock } from "./helpers";

const docName = (p: Page) => p.locator(".doc-name");
const width = (p: Page) => p.getByRole("textbox", { name: /^Largura/ });
const objects = (p: Page) => p.locator(".statusbar");
/** Aceita (ou recusa) o próximo diálogo de confirmação. */
const answer = (p: Page, yes: boolean) => p.once("dialog", (d) => (yes ? d.accept() : d.dismiss()));

async function editAndSave(page: Page) {
  await importArt(page);
  await width(page).fill("55");
  await width(page).press("Enter");
  await width(page).press("Tab");
  await page.keyboard.press("Control+s");
  await expect(page.getByText("Projeto salvo: projeto.lzp.")).toBeVisible();
}

test.describe("F09 arquivo de projeto", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
  });

  test("F09-H2 salvar, começar outro e abrir de volta", async ({ page }) => {
    const g = guard(page);
    await expect(docName(page)).toHaveText("Sem título");
    await editAndSave(page);
    await expect(docName(page)).toHaveText("projeto.lzp");
    await expect(page).toHaveTitle(/^projeto\.lzp — /);

    // mexer marca como não salvo
    await page.keyboard.press("ArrowRight");
    await expect(docName(page)).toContainText("•");
    await expect(page).toHaveTitle(/^• projeto\.lzp/);

    answer(page, true);
    await page.getByRole("button", { name: /Novo projeto/ }).click();
    await expect(docName(page)).toHaveText("Sem título");
    await expect(page.getByText("Nada na área ainda.")).toBeVisible();

    await page.getByRole("button", { name: /Abrir projeto/ }).click();
    await expect(page.getByText("Projeto aberto: projeto.lzp.")).toBeVisible();
    await expect(docName(page)).toHaveText("projeto.lzp");
    await expect(page.locator("table.layers tbody tr")).toHaveCount(2);
    await page.keyboard.press("Control+a");
    await expect(width(page)).toHaveValue("55"); // o tamanho salvo, sem o passo dado depois
    await expect(page.getByRole("button", { name: /Desfazer/ })).toBeDisabled(); // histórico novo
    await a11y(page);
    g.check();
  });

  test("F09-E1 recusar o aviso mantém o trabalho atual", async ({ page }) => {
    await editAndSave(page);
    await page.keyboard.press("ArrowRight");
    answer(page, false);
    await page.keyboard.press("Control+n");
    await expect(docName(page)).toContainText("•");
    await expect(objects(page)).toContainText("3 selecionado(s)");
  });

  test("F09-E2 desfazer até o estado salvo tira a marca de não salvo", async ({ page }) => {
    await editAndSave(page);
    await page.keyboard.press("ArrowRight");
    await expect(docName(page)).toContainText("•");
    await page.keyboard.press("Control+z");
    await expect(docName(page)).toHaveText("projeto.lzp");
  });

  test("F09-E3 Ctrl+S dentro de um campo salva o valor digitado", async ({ page }) => {
    await importArt(page);
    await width(page).fill("77");
    await page.keyboard.press("Control+s"); // sem Enter
    await expect(page.getByText("Projeto salvo: projeto.lzp.")).toBeVisible();
    const scale = await mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).shapes[0].transform[0]);
    expect(scale).toBeCloseTo(77 / 110, 5);
  });

  test("F09-E4 projeto feito para outra máquina avisa", async ({ page }) => {
    await editAndSave(page);
    await mock(page, (m) => {
      const f = JSON.parse(m.files()["C:/Projetos/projeto.lzp"]);
      f.device_hint = { name: "Laser pequeno", width_mm: 200, height_mm: 150 };
      m.putFile("C:/Projetos/pequeno.lzp", JSON.stringify(f));
      m.pickFile("C:/Projetos/pequeno.lzp");
    });
    await page.keyboard.press("Control+o");
    await expect(page.getByText(/feito para "Laser pequeno" \(200 × 150 mm\)/)).toBeVisible();
    await expect(docName(page)).toHaveText("pequeno.lzp");
  });

  test("F09-N1 arquivo de versão mais nova não abre e não estraga o atual", async ({ page }) => {
    await editAndSave(page);
    await mock(page, (m) => { m.putFile("C:/Projetos/novo.lzp", JSON.stringify({ format: "lzp", version: 9 })); m.pickFile("C:/Projetos/novo.lzp"); });
    await page.keyboard.press("Control+o");
    await expect(page.getByText(/versão mais nova do app/)).toBeVisible();
    await expect(docName(page)).toHaveText("projeto.lzp");
    await expect(objects(page)).toContainText("3 selecionado(s)");
  });

  test("F09-E5 a barra de cima ainda cabe a 1024 px", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 700 });
    await editAndSave(page);
    const over = await page.locator(".topbar").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(over).toBeLessThanOrEqual(0);
    await expect(docName(page)).toBeInViewport();
  });
});
