import { expect, test } from "@playwright/test";
import conf from "../src-tauri/tauri.conf.json" with { type: "json" };

test("F13-H1 Opções mostra a versão e a licença", async ({ page }) => {
  await page.goto("/?cpu");
  await page.getByRole("button", { name: "Salvar aparelho" }).click();
  await page.getByRole("button", { name: "Opções…" }).click();
  const box = page.getByRole("group", { name: "Sobre" });
  await expect(box).toContainText(`Bucky Laser ${conf.version}`);
  await expect(box).toContainText("GPL-3.0");
});
