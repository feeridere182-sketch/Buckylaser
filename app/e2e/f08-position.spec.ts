// F08 Posicionar o trabalho no material: S08 mover até o canto -> marcar origem -> S07 Start From + ancoragem -> Enquadrar -> Iniciar
import { test, expect, type Page } from "@playwright/test";
import { a11y, connectSim, firstRun, guard, importArt, mock } from "./helpers";

const status = (page: Page) => page.locator(".status-text");
const startBtn = (page: Page) => page.getByRole("button", { name: /^Iniciar/ });
const frameBtn = (page: Page) => page.getByRole("button", { name: "Enquadrar" });
const startFrom = (page: Page) => page.getByLabel("Começar de");
const jogLog = (page: Page) => mock(page, (m) => m.jogLog.slice());
const arrow = (page: Page, dir: "cima" | "baixo" | "esquerda" | "direita") =>
  page.getByRole("button", { name: new RegExp(`^Mover para (a )?${dir}`) });
const head = (page: Page) => page.locator(".status .mono");

test.describe("F08 posicionar no material", () => {
  test("F08-H1 mover até o canto, marcar origem, enquadrar e gravar dali", async ({ page }) => {
    const g = guard(page);
    await firstRun(page);
    await importArt(page);
    await connectSim(page);
    // Passo de 10 mm: duas vezes para a direita e uma para cima.
    await arrow(page, "direita").click();
    await arrow(page, "direita").click();
    await arrow(page, "cima").click();
    await expect(head(page)).toHaveText("X 20.00 Y 10.00");
    // "Para cima" na tela é Y positivo numa máquina com origem na frente à esquerda.
    expect(await jogLog(page)).toEqual(["jog 10 0 F3000", "jog 10 0 F3000", "jog 0 10 F3000"]);

    await page.getByRole("button", { name: "Marcar origem" }).click();
    await expect(page.getByText("Origem marcada em X 20.00 Y 10.00.")).toBeVisible();
    await expect(startFrom(page)).toHaveValue("user_origin");
    await expect(page.getByRole("radio", { name: "embaixo à esquerda" })).toHaveAttribute("aria-checked", "true");
    await a11y(page);

    await frameBtn(page).click();
    await expect(page.getByText("Enquadramento concluído.")).toBeVisible({ timeout: 5_000 });
    // A arte tem 110 × 70 mm: a caixa começa na origem marcada.
    expect((await jogLog(page)).at(-1)).toBe("frame 20,10 130,10 130,80 20,80 20,10 F3000");

    await mock(page, (m) => m.setSpeed(40));
    await startBtn(page).click();
    await expect(page.getByText("Trabalho concluído.")).toBeVisible({ timeout: 10_000 });
    g.check();
  });

  test("F08-H22 o quadro Controle junta potência, enquadrar, voltar e mover", async ({ page }) => {
    const g = guard(page);
    await firstRun(page);
    await importArt(page);
    await connectSim(page);
    const box = page.getByRole("group", { name: "Controle", exact: true });
    for (const name of ["Enquadrar", "Voltar à origem", "Marcar origem", "Ir para o zero", "Iniciar", "Parar"])
      await expect(box.getByRole("button", { name, exact: true })).toBeVisible();
    await expect(arrow(page, "cima")).toBeVisible();
    // um campo por camada que grava, com o mesmo valor do painel Camadas
    const power = box.getByLabel(/^Potência da camada/);
    const n = await power.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) { await power.nth(i).fill("0"); await power.nth(i).press("Enter"); }
    await expect(page.getByLabel("Potência máx.")).toHaveValue("0");
    // camada com a saída desligada não grava, então sai do quadro
    await page.getByRole("switch", { name: /^Saída da camada/ }).first().click();
    await expect(power).toHaveCount(n - 1);
    await page.getByRole("switch", { name: /^Saída da camada/ }).first().click();
    await box.scrollIntoViewIfNeeded();
    if (process.env.FOTO) await page.locator("aside.dock").evaluate((e) => { (e as HTMLElement).scrollTop = 420; }).then(() => page.screenshot({ path: process.env.FOTO }));
    await mock(page, (m) => m.setSpeed(0.2));
    await startBtn(page).click();
    await expect(power.first()).toBeDisabled();
    await a11y(page);
    g.check();
  });

  test("F08-E1 ancoragem no centro move a caixa do enquadramento", async ({ page }) => {
    await firstRun(page);
    await importArt(page);
    await connectSim(page);
    await page.getByText("50 mm", { exact: true }).click();
    for (let i = 0; i < 4; i++) await arrow(page, "direita").click();
    for (let i = 0; i < 4; i++) await arrow(page, "cima").click();
    await expect(head(page)).toHaveText("X 200.00 Y 200.00");
    await startFrom(page).selectOption("current_position");
    await page.getByRole("radio", { name: "no centro" }).click();
    await expect(page.getByText(/Ponto da arte que fica na cabeça: no centro/)).toBeVisible();
    await frameBtn(page).click();
    await expect(page.getByText("Enquadramento concluído.")).toBeVisible({ timeout: 5_000 });
    expect((await jogLog(page)).at(-1)).toBe("frame 145,165 255,165 255,235 145,235 145,165 200,200 F3000");
  });

  test("F08-E4 sem fim de curso, X negativo não bloqueia: avisa o espaço e enquadra", async ({ page }) => {
    const g = guard(page);
    await page.goto("/?cpu");
    await page.getByRole("dialog").getByText("Enquadrar com o laser aceso").click();
    await page.getByRole("button", { name: "Salvar aparelho" }).click();
    await importArt(page);
    await connectSim(page);
    await arrow(page, "esquerda").click();
    await arrow(page, "esquerda").click();
    await expect(head(page)).toHaveText("X -20.00 Y 0.00");
    await page.getByRole("button", { name: "Marcar origem" }).click();
    await expect(page.getByText(/Confira na máquina se há 110 × 70 mm livres/)).toBeVisible();
    await expect(page.getByText(/^Laser aceso \(/)).toBeVisible();
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await frameBtn(page).click();
    await expect(page.getByText("Enquadramento concluído.")).toBeVisible({ timeout: 5_000 });
    expect((await jogLog(page)).at(-1)).toBe("frame -20,0 90,0 90,70 -20,70 -20,0 F3000");
    // a origem é o padrão do aparelho: continua salva ao reconectar
    await page.getByRole("button", { name: "Desconectar" }).click();
    await expect(page.getByText("Laser desconectado.")).toBeVisible();
    await connectSim(page);
    await page.getByRole("button", { name: "Editar a origem" }).click();
    await expect(page.getByLabel("Origem X")).toHaveValue("-20");
    await expect(page.getByText(/ela só vale se a cabeça estiver sempre no mesmo canto/)).toBeVisible();
    g.check();
  });

  test("F08-H5 voltar à origem depois do teste e velocidade do contorno", async ({ page }) => {
    await firstRun(page);
    await importArt(page);
    await connectSim(page);
    const back = page.getByRole("button", { name: "Voltar à origem" });
    await expect(page.getByText(/Sem fim de curso, a cabeça vai longe/)).toBeVisible();
    await expect(back).toBeDisabled();
    await arrow(page, "direita").click();
    await expect(head(page)).toHaveText("X 10.00 Y 0.00");
    await startFrom(page).selectOption("current_position");
    await expect(page.getByText(/Sem fim de curso, a cabeça vai longe/)).toBeHidden();
    await page.getByText("Velocidade e contorno").click();
    await page.getByLabel("Velocidade do contorno").fill("1200");
    await page.getByLabel("Velocidade do contorno").press("Enter");
    await frameBtn(page).click();
    await expect(page.getByText("Enquadramento concluído.")).toBeVisible({ timeout: 5_000 });
    expect((await jogLog(page)).at(-1)).toMatch(/ F1200$/);
    // sem origem marcada: volta para onde o teste começou
    await arrow(page, "cima").click();
    await expect(head(page)).toHaveText("X 10.00 Y 10.00");
    await back.click();
    await expect(head(page)).toHaveText("X 10.00 Y 0.00");
    expect((await jogLog(page)).at(-1)).toBe("jogTo 10 0 F1200");
    // com origem marcada, vai para ela
    await arrow(page, "direita").click();
    await expect(head(page)).toHaveText("X 20.00 Y 0.00");
    await page.getByRole("button", { name: "Marcar origem" }).click();
    await arrow(page, "cima").click();
    await back.click();
    await expect(head(page)).toHaveText("X 20.00 Y 0.00");
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
  });

  test("F08-E5 máquina em pausa sem trabalho: diz o que fazer e Parar solta", async ({ page }) => {
    await firstRun(page);
    await importArt(page);
    await connectSim(page);
    await mock(page, (m) => m.hold());
    await expect(page.getByText("A máquina está em pausa e não anda. Clique em Parar para soltar.")).toBeVisible();
    await expect(arrow(page, "direita")).toBeDisabled();
    await expect(frameBtn(page)).toBeDisabled();
    await page.getByRole("button", { name: "Parar", exact: true }).click();
    await expect(arrow(page, "direita")).toBeEnabled();
    await expect(frameBtn(page)).toBeEnabled();
  });

  test("F08-E2 a partir da cabeça perto da borda, a arte sai da área", async ({ page }) => {
    await page.goto("/?cpu");
    await page.getByRole("dialog").getByText("Tem chaves de fim de curso (Home)").click(); // o nome ao lado também liga a chave
    await page.getByRole("button", { name: "Salvar aparelho" }).click();
    await importArt(page);
    await connectSim(page);
    await page.getByText("50 mm", { exact: true }).click();
    for (let i = 0; i < 7; i++) await arrow(page, "direita").click();
    await expect(head(page)).toHaveText("X 350.00 Y 0.00");
    await startFrom(page).selectOption("current_position");
    await expect(page.getByText(/sai da área da máquina a partir desse ponto/)).toBeVisible();
    await expect(startBtn(page)).toBeDisabled();
    await expect(frameBtn(page)).toBeDisabled();
  });

  test("F08-E3 origem do usuário sem origem marcada", async ({ page }) => {
    await firstRun(page);
    await importArt(page);
    await connectSim(page);
    await startFrom(page).selectOption("user_origin");
    await expect(page.getByText(/Ainda não há origem do usuário/)).toBeVisible();
    await expect(startBtn(page)).toBeDisabled();
    await expect(startBtn(page)).toHaveAttribute("title", "Falta a posição de referência");
  });

  test("F08-E4 setas travadas sem conexão e durante um trabalho", async ({ page }) => {
    await firstRun(page);
    await importArt(page);
    await expect(arrow(page, "cima")).toBeDisabled();
    await expect(page.getByText("Conecte a máquina para mover a cabeça.")).toBeVisible();
    await connectSim(page);
    await expect(arrow(page, "cima")).toBeEnabled();
    await mock(page, (m) => m.setSpeed(1));
    await startBtn(page).click();
    await expect(status(page)).toContainText("Rodando");
    await expect(arrow(page, "cima")).toBeDisabled();
    await expect(page.getByText("A cabeça não se move à mão durante um trabalho.")).toBeVisible();
    await expect(startFrom(page)).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(arrow(page, "cima")).toBeEnabled();
    expect(await jogLog(page)).toEqual([]);
  });

  test("F08-E5 Home só com chaves de fim de curso", async ({ page }) => {
    await firstRun(page);
    await connectSim(page);
    await expect(page.getByRole("button", { name: "Ir para o zero" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Home" })).toHaveCount(0);
  });

  test("F08-E6 Home com chaves de fim de curso volta ao zero", async ({ page }) => {
    await page.goto("/?cpu");
    await page.getByRole("switch", { name: "Tem chaves de fim de curso (Home)" }).click();
    await page.getByRole("button", { name: "Salvar aparelho" }).click();
    await connectSim(page);
    await arrow(page, "direita").click();
    await expect(head(page)).toHaveText("X 10.00 Y 0.00");
    await page.getByRole("button", { name: "Home" }).click();
    await expect(head(page)).toHaveText("X 0.00 Y 0.00");
    expect((await jogLog(page)).at(-1)).toBe("home");
  });

  test("F08-H7 origem salva: digitada, guardada no aparelho, e a cabeça volta para ela ao terminar", async ({ page }) => {
    const g = guard(page);
    await firstRun(page);
    await page.getByRole("button", { name: "Digitar a origem" }).click();
    for (const [name, v] of [["Origem X", "15"], ["Origem Y", "25"]]) {
      await page.getByLabel(name).fill(v);
      await page.getByLabel(name).press("Enter");
    }
    await startFrom(page).selectOption("user_origin");
    const saved = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([k]) => /^laser\.(origem|comecar)\./.test(k))));
    expect(Object.values(saved).map((v) => JSON.parse(v as string))).toEqual(expect.arrayContaining([[15, 25], { start_from: "user_origin", anchor: "bottom_left" }]));

    // Outro lugar para a arte: a volta não depende do Começar de.
    await startFrom(page).selectOption("absolute");
    await importArt(page);
    await connectSim(page);
    const auto = page.getByRole("switch", { name: "Voltar para ela ao terminar" });
    await expect(auto).toBeChecked();
    await a11y(page);

    // Contorno não volta sozinho; trabalho terminado, sim, uma vez só.
    await frameBtn(page).click();
    await expect(page.getByText("Enquadramento concluído.")).toBeVisible({ timeout: 5_000 });
    await page.waitForTimeout(600);
    expect((await jogLog(page)).filter((l) => l.startsWith("jogTo"))).toEqual([]);
    await mock(page, (m) => m.setSpeed(400));
    await startBtn(page).click();
    await expect(page.getByText("Trabalho concluído.")).toBeVisible({ timeout: 10_000 });
    await expect(head(page)).toHaveText("X 15.00 Y 25.00");
    await page.waitForTimeout(600);
    expect((await jogLog(page)).filter((l) => l.startsWith("jogTo"))).toEqual(["jogTo 15 25 F3000"]);

    // Desligado, fica onde terminou.
    await auto.click();
    await mock(page, (m) => m.setSpeed(40));
    await startBtn(page).click();
    await expect(status(page)).toContainText("Rodando");
    await expect(status(page)).toContainText("Ocioso", { timeout: 10_000 });
    await page.waitForTimeout(600);
    expect((await jogLog(page)).filter((l) => l.startsWith("jogTo"))).toHaveLength(1);

    // Parado no meio: não volta, para poder retomar.
    await auto.click();
    await mock(page, (m) => m.setSpeed(5));
    await startBtn(page).click();
    await expect(status(page)).toContainText("Rodando");
    await page.getByRole("button", { name: "Parar", exact: true }).click();
    await expect(status(page)).toContainText("Ocioso");
    await page.waitForTimeout(600);
    expect((await jogLog(page)).filter((l) => l.startsWith("jogTo"))).toHaveLength(1);
    g.check();
  });

  test("F08-H6 ir para o zero sem fim de curso: avisa antes e leva a cabeça", async ({ page }) => {
    const g = guard(page);
    await firstRun(page);
    const zero = page.getByRole("button", { name: "Ir para o zero" });
    await expect(zero).toBeDisabled();
    await connectSim(page);
    await arrow(page, "direita").click();
    await expect(head(page)).toHaveText("X 10.00 Y 0.00");
    await arrow(page, "cima").click();
    await expect(head(page)).toHaveText("X 10.00 Y 10.00");

    // Cancelar: a cabeça fica onde está.
    page.once("dialog", (d) => d.dismiss());
    await zero.click();
    expect((await jogLog(page)).at(-1)).toBe("jog 0 10 F3000");

    page.once("dialog", (d) => { expect(d.message()).toContain("quando a máquina foi ligada"); d.accept(); });
    await zero.click();
    await expect(head(page)).toHaveText("X 0.00 Y 0.00");
    expect((await jogLog(page)).at(-1)).toBe("jogTo 0 0 F3000");
    await a11y(page);
    g.check();
  });

  test("F08-E7 enquadrar aceso pede confirmação e respeita o teto de 5 %", async ({ page }) => {
    await page.goto("/?cpu");
    await page.getByRole("switch", { name: "Enquadrar com o laser aceso" }).click();
    const power = page.getByLabel("Potência do enquadramento");
    await power.fill("6");
    await power.press("Enter");
    await expect(page.getByText("Máximo 5 %")).toBeVisible();
    await power.fill("2");
    await power.press("Enter");
    await page.getByRole("button", { name: "Salvar aparelho" }).click();
    await importArt(page);
    await connectSim(page);
    await page.getByRole("switch", { name: /Laser aceso \(2 %\)/ }).click();

    // Cancelar: nada acontece.
    page.once("dialog", (d) => d.dismiss());
    await frameBtn(page).click();
    await expect(status(page)).not.toContainText("Enquadrando");
    expect(await jogLog(page)).toEqual([]);

    // Confirmar: enquadra aceso.
    page.once("dialog", (d) => { expect(d.message()).toContain("2 %"); d.accept(); });
    await frameBtn(page).click();
    await expect(page.getByText("Enquadramento concluído.")).toBeVisible({ timeout: 5_000 });
    expect((await jogLog(page)).at(-1)).toMatch(/^frame aceso /);
  });

  test("F08-E8 sem a opção no aparelho não há enquadramento aceso", async ({ page }) => {
    await firstRun(page);
    await importArt(page);
    await connectSim(page);
    await expect(page.getByRole("switch", { name: /Laser aceso/ })).toHaveCount(0);
    await frameBtn(page).click();
    await expect(page.getByText("Enquadramento concluído.")).toBeVisible({ timeout: 5_000 });
    expect((await jogLog(page)).at(-1)).toMatch(/^frame 5,325 /);
  });
});
