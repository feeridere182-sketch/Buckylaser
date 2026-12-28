// S23 Opções do app: modo simples e atalhos de teclado.

import { useEffect, useRef, useState } from "react";
import { type CommandId, COMMANDS, comboOf, DEFAULTS, refuse, setKeys, setSettleSeconds, setSimple, SETTLE_DEFAULT, SETTLE_MAX, SETTLE_MIN, useKeys, useSettleSeconds, useSimple } from "../shortcuts";
import { version } from "../../src-tauri/tauri.conf.json";
import { LangField, NumberField, Toggle } from "./controls";

const GROUPS = [...new Set(COMMANDS.map((c) => c.group))];

export function OptionsDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const keys = useKeys(), simple = useSimple(), settle = useSettleSeconds();
  const [recording, setRecording] = useState<CommandId | null>(null);
  const [msg, setMsg] = useState<{ error: boolean; text: string } | null>(null);
  const name = (id: CommandId) => COMMANDS.find((c) => c.id === id)!.name;

  const record = (e: React.KeyboardEvent, id: CommandId) => {
    if (recording !== id) return;
    // Tab segue para o próximo campo, para ninguém ficar preso aqui
    if (e.key === "Tab") { setRecording(null); return; }
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") { setRecording(null); setMsg(null); return; }
    const combo = comboOf(e);
    if (!combo) return;
    const no = refuse(combo, e);
    if (no) { setMsg({ error: true, text: no }); return; }
    const old = COMMANDS.find((c) => c.id !== id && keys[c.id] === combo);
    setKeys({ ...keys, ...(old ? { [old.id]: "" } : {}), [id]: combo });
    setRecording(null);
    setMsg({ error: false, text: old ? `${combo} agora é ${name(id)}. ${old.name} ficou sem atalho.` : `${combo} agora é ${name(id)}.` });
  };
  const changed = COMMANDS.some((c) => keys[c.id] !== DEFAULTS[c.id]);

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="opt-h" onCancel={(e) => { if (recording) { e.preventDefault(); setRecording(null); } else onClose(); }}>
      <h2 id="opt-h" className="dialog-h">Opções</h2>
      <div className="dialog-b stack">
        <fieldset className="box">
          <legend>Tela</legend>
          <LangField />
          <p className="hint">A língua muda na hora, e nada do seu projeto é alterado.</p>
          <Toggle label="Modo simples" showLabel checked={simple} onChange={setSimple} />
          <p className="hint">Esconde o que quase não se usa no começo: combinar formas, limpar linhas, editar nós, console e ajustes finos das camadas. Nada é perdido: o que já estava ajustado continua valendo.</p>
        </fieldset>
        <fieldset className="box">
          <legend>Máquina</legend>
          <Toggle label="Esperar a placa ficar estável ao conectar" showLabel checked={settle > 0} onChange={(on) => setSettleSeconds(on ? SETTLE_DEFAULT : 0)} />
          {settle > 0 && <NumberField label="Tempo da espera" value={settle} unit="s" min={SETTLE_MIN} max={SETTLE_MAX} decimals={0} onCommit={setSettleSeconds} />}
          <p className="hint">Algumas placas falham logo depois de ligadas. A espera segura Enquadrar, Iniciar e as setas até ela passar esse tempo sem mudar nada sozinha. Desligada, você usa na hora. Parar funciona sempre, e um trabalho com defeito continua sendo parado por segurança.</p>
        </fieldset>
        <fieldset className="box">
          <legend>Atalhos de teclado</legend>
          <p className="hint">Clique num atalho e aperte a combinação nova. Esc desiste. Setas, Delete, Esc e Espaço têm função fixa.</p>
          {GROUPS.map((g) => (
            <section key={g} aria-label={g} className="keys">
              <h3>{g}</h3>
              <ul>
                {COMMANDS.filter((c) => c.group === g).map((c) => (
                  <li key={c.id}>
                    <span className="grow">{c.name}</span>
                    <button type="button" className="btn secondary sm mono" aria-label={`Atalho de ${c.name}: ${recording === c.id ? "aperte a combinação" : keys[c.id] || "nenhum"}`}
                      onClick={() => { setRecording(c.id); setMsg(null); }} onKeyDown={(e) => record(e, c.id)} onBlur={() => setRecording((r) => (r === c.id ? null : r))}>
                      {recording === c.id ? "Aperte…" : keys[c.id] || "—"}
                    </button>
                    <button type="button" className="btn ghost sm" disabled={!keys[c.id]} aria-label={`Tirar o atalho de ${c.name}`} onClick={() => { setKeys({ ...keys, [c.id]: "" }); setMsg(null); }}>Tirar</button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </fieldset>
        <fieldset className="box">
          <legend>Sobre</legend>
          <p translate="no">Bucky Laser {version}</p>
          <p className="hint">Software livre, com a licença GPL-3.0 e sem garantia. O texto dela e os das bibliotecas usadas ficam na pasta onde o app foi instalado.</p>
        </fieldset>
        <div className="dialog-f">
          {msg && <p role={msg.error ? "alert" : "status"} className={`notice ${msg.error ? "error" : "success"} mat-msg`}>{msg.text}</p>}
          <button type="button" className="btn secondary" disabled={!changed} onClick={() => { setKeys(DEFAULTS); setMsg({ error: false, text: "Atalhos de volta ao padrão." }); }}>Atalhos padrão</button>
          <button type="button" className="btn primary" autoFocus onClick={onClose}>Fechar</button>
        </div>
      </div>
    </dialog>
  );
}
