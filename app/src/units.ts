// Unidade em que as velocidades aparecem na tela (o projeto e o núcleo guardam sempre mm/s).
// Vale para o app todo e fica guardada neste computador.

import { useSyncExternalStore } from "react";

export type SpeedUnit = "mm_min" | "mm_s";
const KEY = "laser.unidadeVelocidade";
const listeners = new Set<() => void>();

export function getSpeedUnit(): SpeedUnit {
  return localStorage.getItem(KEY) === "mm_s" ? "mm_s" : "mm_min";
}
export function setSpeedUnit(u: SpeedUnit) {
  localStorage.setItem(KEY, u);
  listeners.forEach((l) => l());
}

/** Rótulo, conversões e passos dos campos de velocidade na unidade escolhida. */
export function useSpeedUnit() {
  const unit = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, getSpeedUnit);
  const perMin = unit === "mm_min";
  return {
    unit,
    label: perMin ? "mm/min" : "mm/s",
    /** de mm/s para a tela */
    show: (mmS: number) => (perMin ? mmS * 60 : mmS),
    /** da tela para mm/s */
    read: (v: number) => (perMin ? v / 60 : v),
    step: perMin ? 60 : 1,
    decimals: perMin ? 0 : 1,
  };
}
