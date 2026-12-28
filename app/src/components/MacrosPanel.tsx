// S24 Macros: botões com GCode do usuário. Rodam como um trabalho curto, então Pausar e Parar valem.
// Ficam guardadas neste computador.

import { useRef, useState } from "react";
import { commandRisk } from "../console";
import type { MachineView } from "../machine";
import { RiskDialog } from "./ConsolePanel";
import { Icon } from "./Icon";

export type Macro = { id: string; name: string; gcode: string };
const KEY = "laser.macros";
const load = (): Macro[] => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((m) => m && typeof m.id === "string" && typeof m.name === "string" && typeof m.gcode === "string") : [];
  } catch { return []; }
};
const linesOf = (g: string) => g.split("\n").map((l) => l.trim()).filter(Boolean);
/** O pior risco entre as linhas; sempre pergunta, mesmo quando é só consulta. */
function riskOf(m: Macro): string {
  const risks = linesOf(m.gcode).map(commandRisk).filter((r): r is string => !!r).map((r) => r.split("\n\n")[1]);
  const why = risks.find((r) => r.includes("ACENDER")) ?? risks[0] ?? "Só consulta a máquina ou apaga o laser.";
  return `Rodar a macro "${m.name}"?\n\n${why.replace("Este comando", "Esta macro")}`;
}

type Props = { machine: MachineView; onRun: (gcode: string) => Promise<void>; onCheck: (gcode: string) => Promise<void> };

export function MacrosPanel({ machine, onRun, onCheck }: Props) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(load);
  const [edit, setEdit] = useState<Macro | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<Macro | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const ready = machine.connected && machine.ready && !machine.job && !machine.alarm && !machine.settling;
  const save = (l: Macro[]) => { localStorage.setItem(KEY, JSON.stringify(l)); setList(l); };
  const close = () => { setEdit(null); setError(null); add.current?.focus(); };
  const submit = async () => {
    const m = { ...edit!, name: edit!.name.trim() };
    if (!m.name) { setError("Dê um nome para a macro."); return; }
    if (!linesOf(m.gcode).length) { setError("Escreva pelo menos uma linha."); return; }
    try { await onCheck(m.gcode); } catch (e) { setError(String(e)); return; }
    save(list.some((x) => x.id === m.id) ? list.map((x) => (x.id === m.id ? m : x)) : [...list, m]);
    close();
  };

  return (
    <section className="panel" aria-labelledby="macros-h">
      <h2 className="panel-h" id="macros-h">
        <button type="button" className="panel-toggle" aria-expanded={open} aria-controls="macros-b" onClick={() => setOpen(!open)}><span className="ph"><Icon name="play" />Macros</span><span aria-hidden>{open ? "▾" : "▸"}</span></button>
      </h2>
      {open && (
        <div className="panel-b stack" id="macros-b">
          {!list.length && !edit && <p className="hint">Guarde aqui comandos que você repete, como levar a cabeça para trocar a peça.</p>}
          {list.map((m) => (
            <div key={m.id} className="row tight">
              <button type="button" className="btn secondary grow" disabled={!ready} title={ready ? m.gcode : "Conecte a máquina, sem trabalho rodando"} onClick={() => setAsking(m)}>{m.name}</button>
              <button type="button" className="btn ghost" aria-label={`Editar a macro ${m.name}`} onClick={() => { setEdit(m); setError(null); }}>Editar</button>
            </div>
          ))}
          {edit ? (
            <form className="box stack" aria-label="Macro" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
              <label className="f"><span>Nome</span><input className="text" value={edit.name} maxLength={40} autoFocus onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
              <label className="f"><span>GCode, uma linha por comando</span><textarea className="text-area mono" rows={4} spellCheck={false} value={edit.gcode} onChange={(e) => setEdit({ ...edit, gcode: e.target.value })} /></label>
              {error && <p role="alert" className="notice error">{error}</p>}
              <div className="row between">
                {list.some((x) => x.id === edit.id) ? <button type="button" className="btn ghost" onClick={() => { save(list.filter((x) => x.id !== edit.id)); close(); }}>Apagar</button> : <span />}
                <span className="row tight">
                  <button type="button" className="btn secondary" onClick={close}>Cancelar</button>
                  <button type="submit" className="btn primary">Guardar</button>
                </span>
              </div>
            </form>
          ) : <button ref={add} type="button" className="btn secondary" onClick={() => setEdit({ id: crypto.randomUUID(), name: "", gcode: "" })}>Nova macro</button>}
          <p className="hint">O app pergunta antes de rodar e sempre manda apagar o laser no fim.</p>
        </div>
      )}
      {asking && <RiskDialog risk={riskOf(asking)} action="Rodar macro" onAnswer={(yes) => { const m = asking; setAsking(null); if (yes) void onRun(m.gcode); }} />}
    </section>
  );
}
