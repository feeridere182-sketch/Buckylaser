// Rotativo: a peça gira no lugar do eixo Y. Aqui se diz qual é o tipo, quanto o motor anda por volta
// e os diâmetros; a conta fica no núcleo (core/src/rotary.rs).

import { useEffect, useRef, useState } from "react";
import type { Device, Rotary } from "../types";
import { NumberField, Toggle } from "./controls";
import { locale } from "../i18n";

type Props = {
  device: Device;
  canMove: boolean;
  why: string;
  /** Gira a peça `mm` do eixo Y, laser apagado, para conferir a volta. */
  onTurn: (mm: number) => void;
  onDone: (r: Rotary) => Promise<void>;
  onCancel: () => void;
};

const fresh: Rotary = { enabled: true, kind: "roller", mm_per_turn: 60, roller_diameter_mm: 20, object_diameter_mm: 70, reverse: false };
const br = (v: number, d = 1) => v.toLocaleString(locale(), { maximumFractionDigits: d });

/** mm de motor por mm na superfície da peça (espelho de `Rotary::scale`). */
export const rotaryScale = (r: Rotary) => (r.mm_per_turn / (Math.PI * (r.kind === "roller" ? r.roller_diameter_mm : r.object_diameter_mm))) * (r.reverse ? -1 : 1);

export function RotaryDialog({ device, canMove, why, onTurn, onDone, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [r, setR] = useState<Rotary>(() => (device.rotary ? { ...device.rotary, enabled: true } : fresh));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const set = (p: Partial<Rotary>) => { setError(null); setR((o) => ({ ...o, ...p })); };
  const save = async (enabled: boolean) => { try { await onDone({ ...r, enabled }); } catch (e) { setError(String(e)); } };
  const around = Math.PI * r.object_diameter_mm, turn = around * rotaryScale(r);

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="rot-h" onCancel={onCancel}>
      <h2 id="rot-h" className="dialog-h">Rotativo</h2>
      <div className="dialog-b stack">
        <p className="hint">Para gravar em copos e tubos com o motor do rotativo ligado no lugar do eixo Y. A arte fica em tamanho real, como se a peça estivesse aberta.</p>
        <label className="f">
          <span>Tipo</span>
          <select value={r.kind} onChange={(e) => set({ kind: e.target.value as Rotary["kind"] })}>
            <option value="roller">Rolos (a peça rola por cima)</option>
            <option value="chuck">Placa (a peça gira presa)</option>
          </select>
        </label>
        <div className="row">
          <NumberField label={r.kind === "roller" ? "Avanço por volta do rolo" : "Avanço por volta da placa"} unit="mm" value={r.mm_per_turn} min={0.1} max={10000} decimals={3} onCommit={(v) => set({ mm_per_turn: v })} />
          {r.kind === "roller" && <NumberField label="Diâmetro do rolo" unit="mm" value={r.roller_diameter_mm} min={1} max={1000} decimals={2} onCommit={(v) => set({ roller_diameter_mm: v })} />}
          <NumberField label="Diâmetro da peça" unit="mm" value={r.object_diameter_mm} min={1} max={1000} decimals={2} onCommit={(v) => set({ object_diameter_mm: v })} />
        </div>
        <Toggle showLabel label="Girar ao contrário" checked={r.reverse} onChange={(v) => set({ reverse: v })} />
        <p className="hint" role="status">A volta da peça tem {br(around)} mm. Para dar uma volta, o eixo Y anda {br(Math.abs(turn))} mm.</p>
        <fieldset className="box">
          <legend>Conferir</legend>
          <p className="hint">Risque a peça com caneta e gire uma volta: o risco precisa parar no mesmo lugar. Se passar, diminua o avanço por volta; se faltar, aumente. O laser fica apagado.</p>
          <button type="button" className="btn secondary" disabled={!canMove} title={canMove ? undefined : why} onClick={() => onTurn(turn)}>Girar uma volta</button>
          {!canMove && <p className="hint">{why}</p>}
        </fieldset>
        <p className="hint">Ligue e desligue o motor do rotativo com a máquina fora da tomada. Desligue o rotativo aqui antes de voltar a gravar na mesa.</p>
        <div className="dialog-f">
          {error && <p role="alert" className="notice error">{error}</p>}
          <button type="button" className="btn secondary" onClick={onCancel}>Cancelar</button>
          {device.rotary?.enabled && <button type="button" className="btn secondary" onClick={() => save(false)}>Desligar rotativo</button>}
          <button type="button" className="btn primary" onClick={() => save(true)}>{device.rotary?.enabled ? "Salvar" : "Ligar rotativo"}</button>
        </div>
      </div>
    </dialog>
  );
}
