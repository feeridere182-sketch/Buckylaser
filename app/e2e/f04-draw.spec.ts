// F04 Desenhar formas no canvas: retângulo, elipse, polígono e linha, arrastando.
// Depois de cada forma o app volta para Selecionar, com a forma nova selecionada.
import { test, expect, type Page } from "@playwright/test";
import { a11y, firstRun, guard, mock } from "./helpers";

const field = (p: Page, name: RegExp) => p.getByRole("toolbar", { name: /Posição, tamanho e ângulo/ }).getByRole("textbox", { name });
const num = async (p: Page, name: RegExp) => Number((await field(p, name).inputValue()).replace(",", "."));
const toolBtn = (p: Page, name: RegExp) => p.getByRole("group", { name: "Ferramentas de desenho" }).getByRole("button", { name });

async function toPage(page: Page, x: number, y: number) {
  const c = page.getByRole("img", { name: /Área de trabalho/ });
  const [zoom, panX, panY] = (await c.getAttribute("data-view"))!.split(",").map(Number);
  const box = (await c.boundingBox())!;
  return { x: box.x + panX + x * zoom, y: box.y + panY + y * zoom };
}

/** Arrasta no canvas de (x0, y0) a (x1, y1), em mm do projeto, com teclas seguradas. */
async function drag(page: Page, x0: number, y0: number, x1: number, y1: number, keys: string[] = []) {
  const a = await toPage(page, x0, y0), b = await toPage(page, x1, y1);
  for (const k of keys) await page.keyboard.down(k);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 3 });
  await page.mouse.move(b.x, b.y, { steps: 3 });
  await page.mouse.up();
  for (const k of keys) await page.keyboard.up(k);
}

test.describe("F04 desenhar formas", () => {
  test.beforeEach(async ({ page }) => {
    await firstRun(page);
  });

  test("F04-H8 retângulo arrastado vira forma selecionada e gravável", async ({ page }) => {
    const g = guard(page);
    await toolBtn(page, /^Retângulo/).click();
    await expect(toolBtn(page, /^Retângulo/)).toHaveAttribute("aria-pressed", "true");
    await drag(page, 20, 20, 60, 50);
    await expect(page.getByText("1 selecionado(s): 40.0 × 30.0 mm")).toBeVisible();
    await expect(toolBtn(page, /^Selecionar/)).toHaveAttribute("aria-pressed", "true");
    expect(await num(page, /^Largura/)).toBeCloseTo(40, 0);
    expect(await num(page, /^Altura/)).toBeCloseTo(30, 0);
    // vai para a camada 00, que passa a existir e tem o que gravar
    await expect(page.getByRole("button", { name: /Editar camada 00/ })).toBeVisible();
    await expect(page.getByText("Nada para gravar")).toHaveCount(0);
    await a11y(page);
    await page.keyboard.press("Control+z");
    await expect(page.getByText("0 objeto(s)")).toBeVisible();
    g.check();
  });

  test("F04-H9 elipse com Shift vira círculo", async ({ page }) => {
    await page.keyboard.press("e");
    await expect(toolBtn(page, /^Elipse/)).toHaveAttribute("aria-pressed", "true");
    await drag(page, 100, 100, 130, 120, ["Shift"]);
    await expect(page.getByText("1 selecionado(s): 30.0 × 30.0 mm")).toBeVisible();
  });

  test("F04-H10 polígono: lados no campo, tamanho pelo raio", async ({ page }) => {
    await toolBtn(page, /^Polígono/).click();
    const sides = page.getByRole("textbox", { name: "Lados do polígono" });
    await expect(sides).toHaveValue("6");
    // hexágono com um vértice à direita: 2·r de largura, 2·r·sen 60° de altura
    await drag(page, 100, 100, 130, 100);
    await expect(page.getByText("1 selecionado(s): 60.0 × 52.0 mm")).toBeVisible();
    await expect(sides).toBeHidden();
    await toolBtn(page, /^Polígono/).click();
    await sides.fill("4");
    await sides.press("Enter");
    await drag(page, 50, 150, 70, 150);
    await expect(page.getByText("1 selecionado(s): 40.0 × 40.0 mm")).toBeVisible();
    await expect(page.getByText("2 objeto(s)")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByText("2 objeto(s)")).toBeVisible();
  });

  test("F04-H11 linha com Shift fica reta; sem altura, o campo Altura desliga", async ({ page }) => {
    await page.keyboard.press("l");
    await drag(page, 20, 100, 60, 104, ["Shift"]);
    // o comprimento do arrasto se mantém (√(40² + 4²) ≈ 40,2); só o ângulo é travado
    await expect(page.getByText("1 selecionado(s): 40.2 × 0.0 mm")).toBeVisible();
    await expect(field(page, /^Altura/)).toBeDisabled();
  });

  test("F04-E5 Ctrl desenha a partir do centro; clique sem arrastar não cria nada; Esc volta a Selecionar", async ({ page }) => {
    await page.keyboard.press("r");
    await drag(page, 100, 100, 110, 105, ["Control"]);
    await expect(page.getByText("1 selecionado(s): 20.0 × 10.0 mm")).toBeVisible();
    // X/Y são o centro (em coordenadas da máquina, origem embaixo): o centro ficou onde o arrasto começou
    expect(await num(page, /^X/)).toBeCloseTo(100, 0);
    await page.keyboard.press("r");
    const p = await toPage(page, 200, 120);
    await page.mouse.click(p.x, p.y);
    await expect(page.getByText("1 selecionado(s): 20.0 × 10.0 mm")).toBeVisible();
    await expect(page.getByRole("img", { name: /com 1 objetos/ })).toBeVisible();
    await expect(toolBtn(page, /^Retângulo/)).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(toolBtn(page, /^Selecionar/)).toHaveAttribute("aria-pressed", "true");
  });

  test("F04-E6 desenhar com uma camada de Imagem ativa usa outra camada", async ({ page }) => {
    await mock(page, (m) => m.importImage());
    await page.getByRole("button", { name: /Importar/ }).click();
    await expect(page.getByText("1 selecionado(s)")).toBeVisible();
    await page.keyboard.press("r");
    await drag(page, 150, 150, 170, 170);
    await expect(page.getByText("1 selecionado(s): 20.0 × 20.0 mm")).toBeVisible();
    await expect(page.getByRole("button", { name: /Editar camada 01/ })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Modo da camada 01" })).toHaveValue("line");
    await expect(page.getByText(/não são gravadas/)).toHaveCount(0);
  });
});
