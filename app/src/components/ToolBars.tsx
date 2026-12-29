// Barras que aparecem sobre o desenho com as ferramentas Emendar, Pontes e Régua.

import type { ReactNode } from "react";
import type { JoinHow } from "../join";
import { MAX_BRIDGE_MM } from "../bridges";
import { NumberField } from "./controls";

function Bar({ name, onDone, children }: { name: string; onDone: () => void; children: ReactNode }) {
  return (
    <div className="ws-nodes" role="group" aria-label={name}>
      {children}
      <button type="button" className="btn primary sm" onClick={onDone}>Pronto</button>
    </div>
  );
}

const HOWS: [JoinHow, string][] = [["line", "Reta"], ["curve", "Curva"], ["extend", "Esticar"]];
export function JoinBar({ how, picked, ends, onHow, onDone }: { how: JoinHow; picked: boolean; ends: number; onHow: (h: JoinHow) => void; onDone: () => void }) {
  return (
    <Bar name="Emendar" onDone={onDone}>
      {HOWS.map(([h, name]) => <button key={h} type="button" className="btn ghost sm" aria-pressed={how === h} onClick={() => onHow(h)}>{name}</button>)}
      <span role="status">
        {!ends ? "Nenhuma ponta solta no desenho."
          : how === "extend" ? "Clique numa ponta: ela segue reto até a linha da frente."
          : picked ? "Agora clique na outra ponta." : "Clique numa ponta solta e depois na outra."}
      </span>
    </Bar>
  );
}

export function BridgeBar({ width, msg, onWidth, onDone }: { width: number; msg: string | null; onWidth: (w: number) => void; onDone: () => void }) {
  return (
    <Bar name="Pontes" onDone={onDone}>
      <NumberField label="Largura" unit="mm" value={width} min={0.1} max={MAX_BRIDGE_MM} decimals={2} onCommit={onWidth} />
      <span role="status">{msg ?? "Clique na linha para pôr uma ponte. Clique nela de novo para tirar."}</span>
    </Bar>
  );
}

export function MeasureBar({ text, ready, onKeep, onDone }: { text: string | null; ready: boolean; onKeep: () => void; onDone: () => void }) {
  return (
    <Bar name="Régua" onDone={onDone}>
      <span role="status">{text ?? "Clique no primeiro ponto e depois no segundo. Shift mede reto."}</span>
      <button type="button" className="btn secondary sm" disabled={!ready} title="A medida fica escrita na tela e nunca é gravada" onClick={onKeep}>Deixar no desenho</button>
    </Bar>
  );
}
