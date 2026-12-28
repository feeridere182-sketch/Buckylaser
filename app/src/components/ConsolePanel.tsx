// S09 Console: a conversa entre o app e o controlador, com hora, e um campo para mandar comandos.

import { memo, useEffect, useRef, useState } from "react";
import type { LogLine, MachineView } from "../machine";
import { commandRisk, explain } from "../console";
import { Icon } from "./Icon";
import { useLang } from "../i18n";

type Props = {
  machine: MachineView;
  onSend: (line: string) => Promise<void>;
  onClear: () => void;
  onBoard: () => void;
};
const MARK: Record<LogLine["kind"], string> = { sent: "›", got: "‹", error: "!", note: "·" };
const two = (n: number, w = 2) => String(n).padStart(w, "0");
const clock = (at: number) => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${two(d.getMilliseconds(), 3)}`; };
const QUICK = [["Estado", "?"], ["Ajustes da placa", "$$"], ["Versão", "$I"]] as const;

const Log = memo(function Log({ lines }: { lines: LogLine[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useLang(); // guardado pelo memo: sem isto não trocaria de língua
  const follow = useRef(true); // só acompanha se a pessoa não rolou para cima
  useEffect(() => { const el = ref.current; if (el && follow.current) el.scrollTop = el.scrollHeight; }, [lines]);
  return (
    <div ref={ref} className="console-log mono" role="log" aria-live="off" aria-label="Conversa com o laser" tabIndex={0}
      onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}>
      {lines.length === 0 && <p className="muted">Nada ainda. Conecte a máquina para ver a conversa.</p>}
      {lines.map((l) => {
        const why = l.kind === "got" ? explain(l.text) : "";
        return <div key={l.n} className={`cl cl-${l.kind}`}><span className="cl-at">{clock(l.at)}</span> {MARK[l.kind]} <span translate={l.kind === "note" ? undefined : "no"}>{l.text}</span>{why && <span className="cl-why"> {why}</span>}</div>;
      })}
    </div>
  );
});

/** A resposta que já vem selecionada é Cancelar: um Enter repetido não pode acender o laser. */
export function RiskDialog({ risk, action = "Mandar mesmo assim", onAnswer }: { risk: string; action?: string; onAnswer: (yes: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const [ask, why] = risk.split("\n\n");
  return (
    <dialog ref={ref} className="dialog" aria-labelledby="risk-h" onCancel={(e) => { e.preventDefault(); onAnswer(false); }}>
      <h2 id="risk-h" className="dialog-h">{ask}</h2>
      <div className="dialog-b stack">
        <p>{why}</p>
        <div className="dialog-f">
          <button type="button" className="btn secondary" onClick={() => onAnswer(false)}>Cancelar</button>
          <button type="button" className="btn danger" onClick={() => onAnswer(true)}>{action}</button>
        </div>
      </div>
    </dialog>
  );
}

export function ConsolePanel({ machine, onSend, onClear, onBoard }: Props) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [copied, setCopied] = useState<"" | "ok" | "error">("");
  const [pending, setPending] = useState<{ line: string; risk: string } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const history = useRef<string[]>([]);
  const at = useRef(0); // posição no histórico; igual ao tamanho = linha nova
  const lines = machine.console;
  const ready = machine.connected && machine.ready;
  useEffect(() => { if (copied) { const t = setTimeout(() => setCopied(""), 3000); return () => clearTimeout(t); } }, [copied]);

  const submit = () => {
    const line = text.trim();
    if (!line || !ready) return;
    const risk = commandRisk(line);
    if (risk) setPending({ line, risk }); else sendTyped(line);
  };
  const sendTyped = (line: string) => {
    void onSend(line);
    if (history.current[history.current.length - 1] !== line) history.current.push(line);
    at.current = history.current.length;
    setText("");
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(lines.map((l) => `${clock(l.at)} ${MARK[l.kind]} ${l.text}`).join("\n")); setCopied("ok"); } catch { setCopied("error"); }
  };

  return (
    <section className="panel" aria-labelledby="console-h">
      <h2 className="panel-h" id="console-h">
        <button type="button" className="panel-toggle" aria-expanded={open} aria-controls="console-b" onClick={() => setOpen(!open)}><span className="ph"><Icon name="terminal" />Console</span><span aria-hidden>{open ? "▾" : "▸"}</span></button>
      </h2>
      {open && (
        <div className="panel-b stack" id="console-b">
          <Log lines={lines} />
          <div className="row between">
            <button type="button" className="btn secondary" disabled={!lines.length} onClick={copy}>Copiar registro</button>
            <span className="small" role="status">{copied === "ok" ? "Copiado." : copied === "error" ? "Não deu para copiar." : ""}</span>
            <button type="button" className="btn ghost" disabled={!lines.length} onClick={onClear}>Limpar</button>
          </div>
          <div className="row console-quick">
            {QUICK.map(([label, cmd]) => <button key={cmd} type="button" className="btn secondary" disabled={!ready || (!!machine.job && cmd !== "?")} onClick={() => onSend(cmd)} title={`Manda ${cmd}`}>{label}</button>)}
          </div>
          <button type="button" className="btn secondary" disabled={!ready || !!machine.job} onClick={onBoard}>Configurar a placa…</button>
          <form className="row" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <label className="f grow">
              <span>Comando</span>
              <input ref={field} className="text mono" value={text} disabled={!ready} maxLength={126} autoComplete="off" spellCheck={false}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                  e.preventDefault();
                  at.current = Math.min(history.current.length, Math.max(0, at.current + (e.key === "ArrowUp" ? -1 : 1)));
                  setText(history.current[at.current] ?? "");
                }} />
            </label>
            <button type="submit" className="btn secondary align-end" disabled={!ready || !text.trim()}>Enviar</button>
          </form>
          <p className="hint">› o app mandou, ‹ a máquina respondeu. O estado só aparece quando muda, e as linhas do trabalho não são listadas. Se aparecer "Pausado" ou outra potência sem ninguém pedir, copie o registro.</p>
        </div>
      )}
      {pending && <RiskDialog risk={pending.risk} onAnswer={(yes) => {
        setPending(null);
        if (yes) sendTyped(pending.line);
        field.current?.focus();
      }} />}
    </section>
  );
}
