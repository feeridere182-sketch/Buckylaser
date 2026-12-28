// F08 Console (S09): registro da conversa e comandos digitados.
import { expect, test, type Page } from "@playwright/test";
import { commandRisk, explain } from "../src/console";
import { a11y, connectSim, firstRun, guard, importArt, mock } from "./helpers";

test("F08-H16 consulta vai direto; o que move, acende ou configura pergunta antes", () => {
  for (const q of ["?", "$$", "$i", " $G ", "$#", "$N", "$", "!", "M5", "m05 s0", "; só comentário"]) expect(commandRisk(q), q).toBeNull();
  for (const q of ["M3 S1000", "m4", "M03", "G1 X10", "G01X1", "G2 X1 I1", "S500", "X10 Y5", "G0 X5 S20", "M(oi)3"]) expect(commandRisk(q), q).toContain("ACENDER O LASER");
  for (const q of ["$H", "$J=G91 X1 F100"]) expect(commandRisk(q), q).toContain("move a cabeça");
  for (const q of ["$30=255", "$RST=*", "$N0=G21"]) expect(commandRisk(q), q).toContain("configuração guardada");
  for (const q of ["G0 X10", "G28", "~", "M8"]) expect(commandRisk(q), q).toContain("pode mover");
  expect(commandRisk("$X")).toContain("destrava");
  expect(explain("<Hold:0|MPos:0,0,0|FS:0,0|Ov:100,25,180>")).toBe("Pausado · avanço 100 %, rápido 25 %, potência 180 %");
  expect(explain("<Idle|MPos:0,0,0|FS:0,0|Ov:100,100,100>")).toBe("Ocioso");
  expect(explain("ok")).toBe("");
});

const log = (p: Page) => p.getByRole("log", { name: "Conversa com o laser" });
const cmd = (p: Page) => p.getByRole("textbox", { name: "Comando" });
const open = (p: Page) => p.getByRole("button", { name: "Console" }).click();

test.describe("F08 console", () => {
  test.beforeEach(async ({ page }) => { await firstRun(page); });

  test("F08-H17 conectar, pedir os ajustes, histórico e registro que fica depois de desconectar", async ({ page }) => {
    const g = guard(page);
    await open(page);
    await expect(log(page)).toContainText("Nada ainda");
    await expect(cmd(page)).toBeDisabled();
    await a11y(page);
    await connectSim(page);
    await page.getByRole("button", { name: "Ajustes da placa" }).click();
    await expect(log(page)).toContainText("$110=6000.000");
    await expect(log(page)).toContainText(/\d\d:\d\d:\d\d\.\d{3} › \$\$/);
    await cmd(page).fill("$I"); await cmd(page).press("Enter");
    await expect(cmd(page)).toHaveValue("");
    await expect(log(page)).toContainText("VER:1.1h");
    await cmd(page).fill("?"); await cmd(page).press("Enter");
    await expect(log(page)).toContainText("Ocioso");
    await cmd(page).press("ArrowUp"); await cmd(page).press("ArrowUp");
    await expect(cmd(page)).toHaveValue("$I");
    await cmd(page).press("ArrowDown"); await cmd(page).press("ArrowDown");
    await expect(cmd(page)).toHaveValue("");
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await mock(page, (m) => m.unplug());
    await expect(page.getByText("Desconectado", { exact: true })).toBeVisible();
    await expect(log(page)).toContainText("$110=6000.000");
    await expect(log(page).locator(".cl-error")).toContainText("O laser pode continuar ligado");
    await page.getByRole("button", { name: "Limpar", exact: true }).click();
    await expect(log(page)).toContainText("Nada ainda");
    g.check();
  });

  test("F08-H18 copiar registro leva tudo para a área de transferência", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(page);
    await connectSim(page);
    await page.getByRole("button", { name: "Copiar registro" }).click();
    await expect(page.getByText("Copiado.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("‹ Grbl 1.1h");
  });

  test("F08-N5 comando perigoso só vai com um sim; acento é recusado; erro explicado; travado durante o trabalho", async ({ page }) => {
    await open(page);
    await connectSim(page);
    const ask = page.getByRole("dialog");
    await cmd(page).fill("M3 S1000"); await cmd(page).press("Enter");
    await expect(ask).toContainText("PODE ACENDER O LASER");
    expect(await ask.evaluate((d) => d.scrollHeight - d.clientHeight)).toBeLessThanOrEqual(0); // inteira, sem rolagem
    await a11y(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await a11y(page);
    await expect(ask.getByRole("button", { name: "Cancelar" })).toBeFocused();
    await page.keyboard.press("Enter"); // um segundo Enter sem querer cancela
    await expect(ask).toBeHidden();
    await expect(cmd(page)).toHaveValue("M3 S1000"); // cancelou: continua no campo e nada foi mandado
    await expect(log(page)).not.toContainText("M3");
    await cmd(page).press("Enter");
    await page.keyboard.press("Escape");
    await expect(ask).toBeHidden();
    await expect(log(page)).not.toContainText("M3");
    await cmd(page).fill("$QX"); await cmd(page).press("Enter");
    await ask.getByRole("button", { name: "Mandar mesmo assim" }).click();
    await expect(log(page).locator(".cl-error")).toContainText("error:3 Comando $ não reconhecido. ($QX)");
    await cmd(page).fill("Gç"); await cmd(page).press("Enter");
    await ask.getByRole("button", { name: "Mandar mesmo assim" }).click();
    await expect(page.getByText(/sem acento/)).toBeVisible();
    await importArt(page);
    await mock(page, (m) => m.setSpeed(0.05));
    await page.getByRole("button", { name: "Iniciar" }).click();
    await expect(log(page)).toContainText(/Trabalho iniciado: \d+ linhas/);
    await expect(page.getByRole("button", { name: "Ajustes da placa" })).toBeDisabled();
    await page.getByRole("button", { name: "Estado", exact: true }).click();
    await expect(log(page)).toContainText("Rodando");
    await page.getByRole("button", { name: "Parar", exact: true }).click();
    await expect(log(page)).toContainText("parado pelo usuário");
  });
});
