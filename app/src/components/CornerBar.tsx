// Ferramenta Cantos: que forma e que tamanho o canto vai ter. Aparece sobre o desenho.

import type { CornerStyle } from "../corners";
import { NumberField } from "./controls";

const STYLES: [CornerStyle, string][] = [["round", "Arredondado"], ["flat", "Corte reto"], ["bite", "Para dentro"]];
export type CornerSet = { style: CornerStyle; size: number };

const KEY = "laser.cantos";
export function loadCorner(): CornerSet {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "") as CornerSet;
    if (STYLES.some(([s]) => s === v.style) && v.size >= 0.1 && v.size <= 500) return v;
  } catch { /* primeira vez */ }
  return { style: "round", size: 5 };
}

export function CornerBar({ value, count, msg, onChange, onAll, onDone }: { value: CornerSet; /** cantos na seleção */ count: number; msg: string | null; onChange: (v: CornerSet) => void; onAll: () => void; onDone: () => void }) {
  const set = (v: CornerSet) => { localStorage.setItem(KEY, JSON.stringify(v)); onChange(v); };
  return (
    <div className="ws-nodes" role="group" aria-label="Cantos">
      {STYLES.map(([s, name]) => <button key={s} type="button" className="btn ghost sm" aria-pressed={value.style === s} onClick={() => set({ ...value, style: s })}>{name}</button>)}
      <NumberField label={value.style === "round" ? "Raio" : "Tamanho"} value={value.size} unit="mm" min={0.1} max={500} decimals={2} onCommit={(size) => set({ ...value, size })} />
      <button type="button" className="btn secondary sm" disabled={!count} title="Muda de uma vez todos os cantos das peças selecionadas" onClick={onAll}>Todos os cantos</button>
      <button type="button" className="btn primary sm" onClick={onDone}>Pronto</button>
      <span role="status" className="bar-msg">{msg ?? "Clique num canto para mudar só ele."}</span>
    </div>
  );
}
