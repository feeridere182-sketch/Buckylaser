// F04 Placa com nome: a ferramenta Texto. Na imitação cada letra vira uma caixa de 0,5 × altura,
// com avanço de 0,6 × altura (o núcleo de verdade usa as fontes do Windows; testado em Rust).
import { test, expect, type Page } from "@playwright/test";
import { a11y, firstRun, guard, mock } from "./helpers";

const toolBtn = (p: Page, name: RegExp) => p.getByRole("group", { name: "Ferramentas de desenho" }).getByRole("button", { name });
const dialog = (p: Page) => p.getByRole("dialog", { name: /texto/i });

async function toPage(page: Page, x: number, y: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [zoom, panX, panY] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const box = (await c.boundingBox())!;
  return { x: box.x + panX + x * zoom, y: box.y + panY + y * zoom };
}

async function newTextAt(page: Page, x: number, y: number) {
  await page.keyboard.press("t");
  await expect(toolBtn(page, /^Texto/)).toHaveAttribute("aria-pressed", "true");
  const p = await toPage(page, x, y);
  await page.mouse.click(p.x, p.y);
  await expect(dialog(page)).toBeVisible();
}

test.describe("F04 texto", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
  });

  test("F04-H12 clicar com a ferramenta Texto, escrever e inserir", async ({ page }) => {
    const g = guard(page);
    await newTextAt(page, 50, 60);
    const d = dialog(page);
    await expect(d.getByRole("combobox", { name: "Fonte" })).toHaveValue("Arial");
    await d.getByRole("textbox", { name: "Texto" }).fill("ANA");
    // 3 letras de 10 mm: 2 avanços de 6 + uma caixa de 5 = 17 mm
    await expect(d.getByText("Fica com 17 × 10 mm.", { exact: false })).toBeVisible();
    await a11y(page);
    await d.getByRole("button", { name: "Inserir" }).click();
    await expect(d).toBeHidden();
    await expect(page.getByText("1 selecionado(s): 17.0 × 10.0 mm")).toBeVisible();
    await expect(toolBtn(page, /^Selecionar/)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Nada para gravar")).toHaveCount(0);
    g.check();
  });

  test("F04-H13 editar pelo duplo clique mantém posição e muda o texto", async ({ page }) => {
    await newTextAt(page, 50, 60);
    await dialog(page).getByRole("textbox", { name: "Texto" }).fill("AB");
    await dialog(page).getByRole("textbox", { name: "Texto" }).press("Control+Enter");
    await expect(page.getByText("1 selecionado(s): 11.0 × 10.0 mm")).toBeVisible();
    const x0 = await page.getByRole("textbox", { name: /^X/ }).inputValue();
    // duplo clique no meio do texto (as letras são finas: a caixa toda vale)
    const p = await toPage(page, 55, 65);
    await page.mouse.dblclick(p.x, p.y);
    await expect(page.getByRole("heading", { name: "Editar texto" })).toBeVisible();
    await expect(dialog(page).getByRole("textbox", { name: "Texto" })).toHaveValue("AB");
    await dialog(page).getByRole("textbox", { name: "Texto" }).fill("ABCD");
    const h = dialog(page).getByRole("textbox", { name: /Altura das maiúsculas/ });
    await h.fill("20");
    await h.press("Tab");
    await dialog(page).getByRole("button", { name: "Aplicar" }).click();
    // 4 letras de 20 mm: 3 × 12 + 10 = 46 mm
    await expect(page.getByText("1 selecionado(s): 46.0 × 20.0 mm")).toBeVisible();
    expect(await page.getByRole("textbox", { name: /^X/ }).inputValue()).not.toBe(x0); // o centro anda, o canto fica
    await page.keyboard.press("Control+z");
    await expect(page.getByText("1 selecionado(s): 11.0 × 10.0 mm")).toBeVisible();
    // o botão da barra também abre a edição
    await page.getByRole("button", { name: "Editar texto" }).click();
    await expect(dialog(page).getByRole("textbox", { name: "Texto" })).toHaveValue("AB");
  });

  test("F04-E7 duas linhas centralizadas, negrito e espaçamento ficam guardados no projeto", async ({ page }) => {
    await newTextAt(page, 20, 20);
    const d = dialog(page);
    await d.getByRole("textbox", { name: "Texto" }).fill("A\nAAA");
    await d.getByRole("radio", { name: "Centro" }).click();
    await d.getByRole("checkbox", { name: "Negrito" }).check();
    await d.getByRole("button", { name: "Inserir" }).click();
    // 2 linhas: 10 + 6 (a segunda começa 16 mm abaixo) = 26 mm de altura
    await expect(page.getByText("1 selecionado(s): 17.0 × 26.0 mm")).toBeVisible();
    await mock(page, (m) => m.pickFile(null));
    await page.keyboard.press("Control+s");
    await expect(page.locator(".doc-name")).toHaveText("projeto.lzp");
    const saved = await mock(page, (m) => m.files());
    const shape = JSON.parse(Object.values(saved)[0]).shapes[0];
    expect(shape.text).toMatchObject({ text: "A\nAAA", align: "center", bold: true, family: "Arial", size_mm: 10 });
  });

  test("F04-N2 texto vazio não insere; Esc cancela sem criar nada", async ({ page }) => {
    await newTextAt(page, 50, 60);
    await expect(dialog(page).getByRole("button", { name: "Inserir" })).toBeDisabled();
    await dialog(page).getByRole("textbox", { name: "Texto" }).fill("   ");
    await expect(dialog(page).getByRole("button", { name: "Inserir" })).toBeDisabled();
    // com a janela aberta, as letras vão para o texto, não viram atalho
    await dialog(page).getByRole("textbox", { name: "Texto" }).fill("");
    await dialog(page).getByRole("textbox", { name: "Texto" }).pressSequentially("rel");
    await expect(dialog(page).getByRole("textbox", { name: "Texto" })).toHaveValue("rel");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByText("0 objeto(s)")).toBeVisible();
    await expect(toolBtn(page, /^Selecionar/)).toHaveAttribute("aria-pressed", "true");
  });

  test("F04-E13 ao clicar com a ferramenta Texto já dá para digitar", async ({ page }) => {
    await page.keyboard.press("t");
    const b = (await page.getByRole("img", { name: /Área de trabalho/ }).boundingBox())!;
    await page.mouse.click(b.x + 200, b.y + 200);
    await expect(page.getByRole("dialog").getByRole("textbox", { name: "Texto", exact: true })).toBeFocused();
    await page.keyboard.type("ANA");
    await page.keyboard.press("Control+Enter");
    await expect(page.getByText("1 selecionado(s)")).toBeVisible();
  });
});
