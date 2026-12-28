// F08: a tela recarregada com a máquina ligada volta a mostrar a conexão e o Parar.
import { expect, test } from "@playwright/test";
import { a11y, firstRun, guard, importArt } from "./helpers";
import { initialMachine, machineReducer, type MachineView } from "../src/machine";
import type { MachineState } from "../src/types";

const device = {
  id: "d1", name: "Laser da oficina", firmware: "grbl", port: "COM3", baud_rate: 115200, width_mm: 300, height_mm: 300,
  origin_corner: "front_left", has_homing: false, auto_home: false, s_max: 1000, max_speed_mm_s: 100, accel_mm_s2: 1000,
  start_gcode: "", end_gcode: "", air_assist_supported: false, laser_on_when_framing: false, framing_power_pct: 1, rotary: null,
};

test("F08-E9 recarregar no meio do trabalho mantém a conexão, o progresso e o Parar", async ({ page }) => {
  const g = guard(page);
  await page.addInitScript((d) => { (window as unknown as { __laserSeed: unknown }).__laserSeed = { device: d, job: true }; }, device);
  await page.goto("/?cpu");
  await expect(page.getByText("A tela foi recarregada. A máquina continua conectada.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Desconectar" })).toBeDisabled();
  await expect(page.locator(".status-text")).toContainText(/Rodando 4\d%/);
  await expect(page.getByRole("combobox", { name: "Porta" })).toHaveValue("simulador"); // a porta em uso, não a guardada no aparelho
  await a11y(page);
  await page.getByRole("button", { name: "Parar", exact: true }).click();
  await expect(page.getByText(/parado pelo usuário/).first()).toBeVisible();
  await page.getByRole("button", { name: "Desconectar" }).click();
  await expect(page.getByRole("button", { name: "Conectar" })).toBeVisible();
  g.check();
});

test("F08-E11 um relatório atrasado de alarme não deixa a faixa vermelha presa depois de desbloquear", () => {
  const status = (m: MachineView, state: MachineState) => machineReducer(m, { type: "event", e: { kind: "status", status: { state, mpos: null, wpos: null, feed: null, spindle: null } } });
  let m = machineReducer({ ...initialMachine, connected: true, ready: true }, { type: "event", e: { kind: "alarm", code: 3, message: "reiniciou andando" } });
  m = status(m, "alarm");
  expect(m.alarm?.code).toBe(3); // o relatório não apaga o motivo
  m = status(machineReducer(m, { type: "clear_alarm" }), "alarm"); // saiu antes do desbloqueio
  m = status(m, "idle");
  expect(m.alarm).toBeNull();
});

test("F08-E10 F5, Ctrl+R e o menu do botão direito não recarregam a tela", async ({ page }) => {
  await firstRun(page);
  await importArt(page);
  const blocked = await page.evaluate(() => {
    const send = (e: Event) => !document.body.dispatchEvent(e);
    const k = (key: string, o = {}) => send(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o }));
    const input = document.querySelector("input")!;
    return {
      f5: k("F5"), ctrlR: k("r", { ctrlKey: true }), ctrlShiftR: k("R", { ctrlKey: true, shiftKey: true }), r: k("r"),
      menu: send(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
      menuInField: !input.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
    };
  });
  expect(blocked).toMatchObject({ f5: true, ctrlR: true, ctrlShiftR: true, menu: true, menuInField: false });
});
