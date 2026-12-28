import { expect, test } from "@playwright/test";
import { initialMachine, machineReducer, remainingSeconds, type JobView } from "../src/machine";

const job: JobView = { id: "a", total: 4977, acked: 400, paused: false, startedAt: 0, frame: false, pausedMs: 0, pausedAt: null };

test("BUG-014 o restante segue a estimativa, não a fração de linhas", () => {
  expect(remainingSeconds(job, 201, 5_000)).toBeCloseTo(196);
  expect(remainingSeconds({ ...job, acked: 4000 }, 201, 150_000)).toBeCloseTo(51);
  // pausado: fica parado; depois de voltar, a pausa não conta
  const paused = { ...job, paused: true, pausedAt: 10_000 };
  expect(remainingSeconds(paused, 201, 90_000)).toBeCloseTo(191);
  expect(remainingSeconds({ ...job, pausedMs: 80_000 }, 201, 90_000)).toBeCloseTo(191);
  // sem estimativa ou com ela estourada: pelas linhas
  expect(remainingSeconds({ ...job, total: 1000, acked: 500 }, NaN, 60_000)).toBeCloseTo(60);
  expect(remainingSeconds({ ...job, total: 1000, acked: 500 }, 30, 60_000)).toBeCloseTo(60);
});

test("BUG-014 pausar e retomar soma a pausa uma vez só", () => {
  let m = machineReducer({ ...initialMachine, connected: true }, { type: "event", e: { kind: "job_started", job_id: "a", total: 100 } });
  m = machineReducer(m, { type: "event", e: { kind: "job_paused", job_id: "a" } });
  const at = m.job!.pausedAt;
  expect(at).not.toBeNull();
  m = machineReducer(m, { type: "event", e: { kind: "job_paused", job_id: "a" } });
  expect(m.job!.pausedAt).toBe(at);
  m = machineReducer(m, { type: "event", e: { kind: "job_resumed", job_id: "a" } });
  expect(m.job!.pausedAt).toBeNull();
  expect(m.job!.pausedMs).toBeGreaterThanOrEqual(0);
});
