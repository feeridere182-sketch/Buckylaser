// F03 Editor de corte: todos os ajustes de uma camada numa janela (nome, ar, potência mínima,
// overscan, voltar ao padrão). A camada 00 da imitação é um retângulo de 110 × 70 mm.
import { test, expect, type Page } from "@playwright/test";
import { a11y, firstRun, guard, importArt, mock } from "./helpers";

const dlg = (p: Page) => p.getByRole("dialog", { name: /Ajustes de corte: camada 00/ });
const field = (p: Page, name: string) => dlg(p).getByRole("textbox", { name: new RegExp(`^${name}`) });

async function setField(p: Page, name: string, v: string) {
  await field(p, name).fill(v);
  await field(p, name).press("Enter");
}

async function openEditor(page: Page) {
  await importArt(page);
  await page.getByRole("button", { name: /Editar camada 00/ }).click();
  await page.getByRole("button", { name: "Mais ajustes…" }).click();
  await expect(dlg(page)).toBeVisible();
}

test.describe("F03 editor de corte", () => {
  test("F03-H11 nome, preenchimento e overscan sugerido pela aceleração vão para o projeto", async ({ page }) => {
    const g = guard(page);
    await firstRun(page);
    await openEditor(page);
    await field(page, "Nome").fill("Fundo da placa");
    await field(page, "Nome").press("Enter");
    // overscan só aparece em preenchimento e imagem
    await expect(field(page, "Overscan")).toHaveCount(0);
    await dlg(page).getByRole("combobox", { name: /^Modo(?! de)/ }).selectOption("fill");
    await expect(field(page, "Overscan")).toHaveValue("0");
    await expect(dlg(page).getByText("10 linhas por mm (254 DPI).")).toBeVisible();
    // 6000 mm/min = 100 mm/s; com 1000 mm/s²: 100² / 2000 = 5 mm
    await setField(page, "Velocidade", "6000");
    await dlg(page).getByRole("button", { name: "Usar 5 mm" }).click();
    await expect(field(page, "Overscan")).toHaveValue("5");
    await expect(dlg(page).getByRole("button", { name: "Usar 5 mm" })).toBeDisabled();
    // sem assistência de ar no aparelho, o botão fica desligado e diz onde ligar
    await expect(dlg(page).getByRole("switch", { name: "Assistência de ar nesta camada" })).toBeDisabled();
    await expect(dlg(page).getByText(/ative em Aparelho/)).toBeVisible();
    // potência mínima só vale para tons de cinza
    await expect(field(page, "Potência mín.")).toBeDisabled();
    await a11y(page);
    // o app de verdade segue o tema do Windows: confere o contraste no escuro também
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await dlg(page).getByRole("button", { name: "Fechar" }).click();
    await expect(dlg(page)).toBeHidden();
    // o painel já mostra o modo novo, e o arquivo guarda tudo
    await expect(page.getByRole("combobox", { name: "Modo da camada 00" })).toHaveValue("fill");
    await page.keyboard.press("Control+s");
    await expect(page.getByText("Projeto salvo: projeto.lzp.")).toBeVisible();
    const l0 = await mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).layers.find((l: { index: number }) => l.index === 0));
    expect(l0.name).toBe("Fundo da placa");
    expect(l0.mode).toBe("fill");
    expect(l0.cut.overscan_mm).toBe(5);
    expect(l0.cut.speed_mm_s).toBeCloseTo(100, 6);
    g.check();
  });

  test("F03-H12 dois cliques na camada abrem a janela; Desfazer e Voltar ao padrão", async ({ page }) => {
    await firstRun(page);
    await importArt(page);
    await page.getByRole("button", { name: /Editar camada 00/ }).dblclick();
    await expect(dlg(page)).toBeVisible();
    await expect(dlg(page).getByRole("button", { name: "Voltar ao padrão" })).toBeDisabled();
    await setField(page, "Passadas", "3");
    await setField(page, "Potência máx.", "60");
    await expect(dlg(page).getByRole("button", { name: "Voltar ao padrão" })).toBeEnabled();
    await dlg(page).getByRole("button", { name: "Voltar ao padrão" }).click();
    await expect(field(page, "Passadas")).toHaveValue("1");
    await expect(field(page, "Potência máx.")).toHaveValue("20");
    await dlg(page).getByRole("button", { name: "Fechar" }).click();
    // Desfazer volta um passo: antes do "Voltar ao padrão"
    await page.keyboard.press("Control+z");
    await expect(page.getByRole("textbox", { name: /^Passadas/ })).toHaveValue("3");
    await expect(page.getByRole("textbox", { name: /^Potência máx/ })).toHaveValue("60");
  });

  test("F03-E11 imagem em tons de cinza libera a potência mínima; ar fica disponível no aparelho com ar", async ({ page }) => {
    await page.goto("/?cpu");
    await expect(page.getByRole("heading", { name: "Configure o seu laser" })).toBeVisible();
    await page.getByRole("switch", { name: /Tem assistência de ar/ }).click();
    await page.getByRole("button", { name: "Salvar aparelho" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await openEditor(page);
    const air = dlg(page).getByRole("switch", { name: "Assistência de ar nesta camada" });
    await expect(air).toBeEnabled();
    await air.click();
    await expect(air).toHaveAttribute("aria-checked", "true");
    await dlg(page).getByRole("combobox", { name: /^Modo(?! de)/ }).selectOption("image");
    await dlg(page).getByRole("combobox", { name: "Pontilhado" }).selectOption("grayscale");
    await expect(field(page, "Potência mín.")).toBeEnabled();
    // a mínima não passa da máxima
    await setField(page, "Potência mín.", "50");
    await expect(field(page, "Potência mín.")).toHaveValue("20");
    await setField(page, "Potência máx.", "10");
    await expect(field(page, "Potência mín.")).toHaveValue("10");
    // o ângulo é só do preenchimento
    await expect(field(page, "Ângulo da varredura")).toHaveCount(0);
  });

  test("F03-N11 nome vazio volta ao anterior; overscan acima de 50 mm não entra", async ({ page }) => {
    await firstRun(page);
    await openEditor(page);
    const before = await field(page, "Nome").inputValue();
    await field(page, "Nome").fill("   ");
    await field(page, "Nome").press("Enter");
    await expect(field(page, "Nome")).toHaveValue(before);
    await dlg(page).getByRole("combobox", { name: /^Modo(?! de)/ }).selectOption("fill");
    await setField(page, "Overscan", "80");
    await expect(dlg(page).getByText("Máximo 50 mm")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dlg(page)).toBeHidden();
  });

  test("F03-H14 largura do corte: só em Linha, vai para o projeto e para Materiais", async ({ page }) => {
    await firstRun(page);
    await openEditor(page);
    await expect(field(page, "Largura do corte")).toHaveValue("0");
    await expect(dlg(page).getByText(/coloque a largura nas duas/)).toHaveCount(0);
    await setField(page, "Largura do corte", "0,2");
    await expect(dlg(page).getByText(/coloque a largura nas duas/)).toBeVisible();
    await a11y(page);
    await setField(page, "Largura do corte", "3");
    await expect(dlg(page).getByText(/Máximo 2/)).toBeVisible();
    await setField(page, "Largura do corte", "0,2");
    await dlg(page).getByRole("combobox", { name: /^Modo(?! de)/ }).selectOption("fill");
    await expect(field(page, "Largura do corte")).toHaveCount(0);
    await dlg(page).getByRole("combobox", { name: /^Modo(?! de)/ }).selectOption("line");
    await dlg(page).getByRole("button", { name: "Fechar" }).click();
    await page.keyboard.press("Control+s");
    await expect(page.getByText("Projeto salvo: projeto.lzp.")).toBeVisible();
    const cut = await mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).layers.find((l: { index: number }) => l.index === 0).cut);
    expect(cut.kerf_mm).toBe(0.2);
    await page.getByRole("button", { name: "Materiais…" }).click();
    await expect(page.getByRole("dialog").getByText(/corte de 0,2 mm/)).toBeVisible();
  });

  test("F03-H18 varrer tudo junto vem ligado, desliga e fica no projeto", async ({ page }) => {
    const g = guard(page);
    await firstRun(page);
    await openEditor(page);
    const dl = dlg(page);
    await expect(dl.getByRole("switch", { name: "Varrer tudo junto" })).toHaveCount(0);
    await dl.getByRole("combobox", { name: "Modo", exact: true }).selectOption("fill");
    const sw = dl.getByRole("switch", { name: "Varrer tudo junto" });
    await expect(sw).toHaveAttribute("aria-checked", "true");
    await expect(dl.getByText(/atravessa o nome inteiro/)).toBeVisible();
    await a11y(page);
    await sw.click();
    await expect(dl.getByText(/Termina uma letra ou desenho/)).toBeVisible();
    await dl.getByRole("button", { name: "Fechar" }).click();
    await page.keyboard.press("Control+s");
    await expect(page.getByText(/Projeto salvo/)).toBeVisible();
    const l = await mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).layers[0]);
    expect(l).toMatchObject({ mode: "fill", cut: { fill_together: false } });
    g.check();
  });

  test("F03-H17 contornos, pontes, picote e segunda operação ficam no projeto", async ({ page }) => {
    const g = guard(page);
    await firstRun(page);
    await openEditor(page);
    const dl = dlg(page);
    await setField(page, "Pontes por contorno", "4");
    await setField(page, "Largura da ponte", "0,8");
    await dl.getByRole("switch", { name: "Cortar picotado" }).click();
    await setField(page, "Deixa", "1,5");
    await a11y(page);
    await dl.getByRole("button", { name: "+ Operação" }).click();
    await expect(dl.getByRole("radio", { name: "2. Preenchimento" })).toBeChecked();
    await setField(page, "Velocidade", "3000");
    await dl.getByRole("combobox", { name: "Desenho" }).selectOption("rings");
    await expect(field(page, "Overscan")).toHaveCount(0);
    await expect(field(page, "Ângulo")).toHaveCount(0);
    await a11y(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await dl.getByRole("radio", { name: "1. Linha" }).click();
    await expect(field(page, "Velocidade")).toHaveValue("600");
    await dl.getByRole("button", { name: "Fechar" }).click();
    await expect(page.getByRole("row", { name: /Editar camada 00/ })).toContainText("+1");
    await page.keyboard.press("Control+s");
    await expect(page.getByText(/Projeto salvo/)).toBeVisible();
    const l = await mock(page, (m) => JSON.parse(m.files()["C:/Projetos/projeto.lzp"]).layers[0]);
    expect(l.cut).toMatchObject({ tab_count: 4, tab_mm: 0.8, perf_on_mm: 2, perf_off_mm: 1.5, speed_mm_s: 10 });
    expect(l.extra).toHaveLength(1);
    expect(l.extra[0]).toMatchObject({ mode: "fill", cut: { speed_mm_s: 50, fill_contours: true } });
    // tirar a operação volta a camada ao que era, e o Desfazer traz de volta
    await page.getByRole("button", { name: "Mais ajustes…" }).click();
    await dl.getByRole("radio", { name: "2. Preenchimento" }).click();
    await dl.getByRole("button", { name: "Tirar esta operação" }).click();
    await expect(dl.getByRole("radio")).toHaveCount(1);
    await dl.getByRole("button", { name: "Fechar" }).click();
    await page.keyboard.press("Control+z");
    await expect(page.getByRole("row", { name: /Editar camada 00/ })).toContainText("+1");
    g.check();
  });
});
