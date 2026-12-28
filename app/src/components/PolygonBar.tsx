// Quantos lados o polígono vai ter. Aparece sobre o desenho enquanto a ferramenta Polígono está ligada.

import { MAX_SIDES, MIN_SIDES } from "../draw";
import { NumberField } from "./controls";

const QUICK: [number, string][] = [[3, "Triângulo"], [5, "Pentágono"], [6, "Hexágono"], [8, "Octógono"], [12, "12 lados"]];

export function PolygonBar({ sides, onChange }: { sides: number; onChange: (n: number) => void }) {
  return (
    <div className="poly-bar" role="group" aria-label="Escolher os lados do polígono">
      <b>Quantos lados?</b>
      <button type="button" className="btn secondary" aria-label="Um lado a menos" disabled={sides <= MIN_SIDES} onClick={() => onChange(sides - 1)}>−</button>
      <NumberField label="Lados do polígono" hideLabel value={sides} unit="lados" min={MIN_SIDES} max={MAX_SIDES} decimals={0} onCommit={(v) => onChange(Math.round(v))} />
      <button type="button" className="btn secondary" aria-label="Um lado a mais" disabled={sides >= MAX_SIDES} onClick={() => onChange(sides + 1)}>+</button>
      {QUICK.map(([n, name]) => <button key={n} type="button" className="btn ghost" aria-pressed={sides === n} onClick={() => onChange(n)}>{name}</button>)}
    </div>
  );
}
