// Começar no meio do trabalho: aparece sobre o preview, que já mostra só o que falta cortar.

import { NumberField } from "./controls";
import { fmtTime } from "./LaserPanel";
import { locale } from "../i18n";

type Props = { value: number; seconds: number | null; onChange: (v: number) => void };

export function StartAtBar({ value, seconds, onChange }: Props) {
  const pct = Math.round(value * 1000) / 10;
  const set = (v: number) => onChange(Math.min(99.9, Math.max(0, v)) / 100);
  return (
    <div className="ws-nodes start-at" role="group" aria-label="Começar no meio do trabalho">
      <label className="row tight">
        <span>Começar em</span>
        <input type="range" min={0} max={99.9} step={0.1} value={pct} aria-label="Ponto de começo" aria-valuetext={`${pct.toLocaleString(locale())} % do corte`} onChange={(e) => set(Number(e.target.value))} />
      </label>
      <NumberField label="Ponto de começo" hideLabel unit="%" value={pct} min={0} max={99.9} step={0.1} decimals={1} onCommit={set} />
      <span role="status">{value > 0 ? `Falta ${seconds === null ? "—" : fmtTime(seconds)}. O que já foi cortado sai do preview.` : "Trabalho inteiro."}</span>
      {value > 0 && <button type="button" className="btn secondary sm" onClick={() => onChange(0)}>Do começo</button>}
    </div>
  );
}
