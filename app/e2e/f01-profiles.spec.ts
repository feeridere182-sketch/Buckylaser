// F01 Perfis: exportar para um arquivo .lzdev e importar de volta (em outro computador).
import { test, expect, type Page } from "@playwright/test";
import { a11y, firstRun, guard, mock } from "./helpers";

const dlg = (p: Page) => p.getByRole("dialog");
async function openList(page: Page) {
  await page.getByRole("button", { name: "Aparelho…" }).click();
  await expect(dlg(page).getByRole("heading", { name: "Aparelhos" })).toBeVisible();
}

test.describe("F01 importar e exportar perfis", () => {
  test("F01-H8 exportar e importar: o perfil volta com outro nome e sem porta", async ({ page }) => {
    const g = guard(page);
    await firstRun(page);
    await openList(page);
    await dlg(page).getByRole("button", { name: "Exportar…" }).click();
    await expect(dlg(page).getByRole("alert")).toContainText("1 perfil exportado para C:/Perfis/Meu laser.lzdev");
    const file = await mock(page, (m) => m.files()["C:/Perfis/Meu laser.lzdev"]);
    const parsed = JSON.parse(file);
    expect(parsed.format).toBe("lzdev");
    expect(parsed.devices[0].port).toBeNull();
    await dlg(page).getByRole("button", { name: "Importar…" }).click();
    // o nome já existe aqui: ganha um número
    await expect(dlg(page).getByRole("alert")).toContainText("Importado: Meu laser (2)");
    await expect(dlg(page).getByRole("button", { name: /^Usar Meu laser \(2\)/ })).toBeVisible();
    await a11y(page);
    await dlg(page).getByRole("button", { name: /^Usar Meu laser \(2\)/ }).click();
    await expect(page.locator(".device-name")).toHaveText("Meu laser (2)");
    g.check();
  });

  test("F01-H9 no primeiro uso dá para começar importando", async ({ page }) => {
    await page.goto("/?cpu");
    await expect(page.getByRole("heading", { name: "Configure o seu laser" })).toBeVisible();
    const dev = {
      id: "x", name: "Laser do amigo", firmware: "grbl", port: "COM9", baud_rate: 115200, width_mm: 410, height_mm: 390,
      origin_corner: "front_left", has_homing: true, auto_home: false, s_max: 1000, max_speed_mm_s: 100,
      start_gcode: "$H", end_gcode: "", air_assist_supported: true, laser_on_when_framing: false, framing_power_pct: 1,
    };
    await page.evaluate((json) => (window as unknown as { __laserMock: { putFile(p: string, j: string): void } }).__laserMock.putFile("C:/Downloads/amigo.lzdev", json),
      JSON.stringify({ format: "lzdev", version: 1, devices: [dev] }));
    await dlg(page).getByRole("button", { name: "Importar de um arquivo…" }).click();
    await expect(dlg(page).getByRole("heading", { name: "Aparelhos" })).toBeVisible();
    await dlg(page).getByRole("button", { name: /^Usar Laser do amigo/ }).click();
    await expect(dlg(page)).toBeHidden();
    await expect(page.getByText("410 × 390 mm")).toBeVisible();
  });

  test("F01-N4 arquivo errado ou com GCode perigoso não importa nada", async ({ page }) => {
    await firstRun(page);
    await page.evaluate(() => {
      const m = (window as unknown as { __laserMock: { putFile(p: string, j: string): void; pickFile(p: string | null): void } }).__laserMock;
      m.putFile("C:/x/projeto.lzdev", JSON.stringify({ format: "lzp", version: 1 }));
      m.pickFile("C:/x/projeto.lzdev");
    });
    await openList(page);
    await dlg(page).getByRole("button", { name: "Importar…" }).click();
    await expect(dlg(page).getByRole("alert")).toContainText("não é um arquivo de perfis");
    // dois perfis, o segundo acende o laser parado: nenhum dos dois entra
    await dlg(page).getByRole("button", { name: "Exportar…" }).click();
    await page.evaluate(() => {
      const m = (window as unknown as { __laserMock: { files(): Record<string, string>; putFile(p: string, j: string): void; pickFile(p: string | null): void } }).__laserMock;
      const f = JSON.parse(m.files()["C:/Perfis/Meu laser.lzdev"]);
      f.devices.push({ ...f.devices[0], name: "Perigoso", start_gcode: "M3 S1000" });
      m.putFile("C:/x/dois.lzdev", JSON.stringify(f));
      m.pickFile("C:/x/dois.lzdev");
    });
    await dlg(page).getByRole("button", { name: "Importar…" }).click();
    await expect(dlg(page).getByRole("alert")).toContainText("O perfil 2 do arquivo é inválido");
    await expect(dlg(page).getByRole("button", { name: /^Usar / })).toHaveCount(1);
  });
});
