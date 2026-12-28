// S20 Ajustes da placa: lê os $ do GRBL, explica cada um e grava um por vez, com confirmação.

import { tIn } from "../i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { commandRisk } from "../console";
import type { MachineView } from "../machine";
import { RiskDialog } from "./ConsolePanel";

/** Nomes e unidades dos ajustes do GRBL 1.1 (documentação pública do projeto). */
const NAMES: Record<number, [string, string?]> = {
  0: ["Pulso do motor", "µs"], 1: ["Espera para soltar os motores", "ms"], 2: ["Inverter o pulso", "máscara"], 3: ["Inverter o sentido dos eixos", "máscara"],
  4: ["Inverter o sinal que liga os motores", "0 ou 1"], 5: ["Inverter os fins de curso", "0 ou 1"], 6: ["Inverter a sonda", "0 ou 1"],
  10: ["O que vai no relatório de estado", "máscara"], 11: ["Desvio nas curvas", "mm"], 12: ["Tolerância dos arcos", "mm"], 13: ["Relatório em polegadas", "0 ou 1"],
  20: ["Limites por software", "0 ou 1"], 21: ["Limites por chave", "0 ou 1"], 22: ["Home (fins de curso)", "0 ou 1"], 23: ["Sentido do Home", "máscara"],
  24: ["Home: velocidade fina", "mm/min"], 25: ["Home: velocidade de busca", "mm/min"], 26: ["Home: espera da chave", "ms"], 27: ["Home: recuo", "mm"],
  30: ["S máximo (100 % de potência)"], 31: ["S mínimo"], 32: ["Modo laser", "0 ou 1"],
  100: ["Passos por mm em X", "passos/mm"], 101: ["Passos por mm em Y", "passos/mm"], 102: ["Passos por mm em Z", "passos/mm"],
  110: ["Velocidade máxima em X", "mm/min"], 111: ["Velocidade máxima em Y", "mm/min"], 112: ["Velocidade máxima em Z", "mm/min"],
  120: ["Aceleração em X", "mm/s²"], 121: ["Aceleração em Y", "mm/s²"], 122: ["Aceleração em Z", "mm/s²"],
  130: ["Curso em X", "mm"], 131: ["Curso em Y", "mm"], 132: ["Curso em Z", "mm"],
};
/** O que pode dar errado nos ajustes mais perigosos. */
const CARE: Record<number, string> = {
  32: "Com o modo laser desligado, o laser fica aceso quando a cabeça para.",
  30: "O S máximo precisa ser igual ao do Aparelho no app, ou a potência sai errada.",
  100: "Com o valor errado, as medidas saem erradas.", 101: "Com o valor errado, as medidas saem erradas.",
};

type Props = { machine: MachineView; onSend: (line: string) => Promise<void>; onClose: () => void };

export function BoardDialog({ machine, onSend, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [since] = useState(() => machine.console[machine.console.length - 1]?.n ?? 0);
  const [draft, setDraft] = useState<Record<number, string>>({});
  const [asking, setAsking] = useState<{ n: number; value: string } | null>(null);
  const [copied, setCopied] = useState("");
  const send = useRef(onSend);
  useEffect(() => { ref.current?.showModal(); void send.current("$$"); }, []);

  // o que a placa respondeu desde que a janela abriu; o último valor vale
  const values = useMemo(() => {
    const v = new Map<number, string>();
    for (const l of machine.console) { const m = l.n > since && l.kind === "got" ? /^\$(\d+)=([^\s(]+)/.exec(l.text) : null; if (m) v.set(Number(m[1]), m[2]); }
    return [...v].sort((a, b) => a[0] - b[0]);
  }, [machine.console, since]);
  const error = [...machine.console].reverse().find((l) => l.n > since && l.kind === "error");
  const ready = machine.connected && machine.ready && !machine.job;

  const write = async (n: number, value: string) => {
    await onSend(`$${n}=${value}`);
    await onSend("$$"); // a tela mostra o que ficou guardado, não o que foi pedido
    setDraft(({ [n]: _, ...rest }) => rest);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(values.map(([n, v]) => `$${n}=${v}`).join("\n")); setCopied("Copiado. Cole num arquivo de texto para ter de volta se precisar."); } catch { setCopied("Não deu para copiar."); }
  };

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="board-h" onCancel={(e) => { if (asking) e.preventDefault(); else onClose(); }}>
      <h2 id="board-h" className="dialog-h">Ajustes da placa</h2>
      <div className="dialog-b stack">
        <p className="hint">Estes valores ficam dentro da placa do laser e valem para qualquer programa. Copie a lista antes de mudar qualquer coisa.</p>
        {!values.length ? <p role="status">{ready ? "Lendo a placa…" : "A máquina não está pronta."}</p> : (
          <div className="board-scroll" tabIndex={0} role="region" aria-label="Lista de ajustes">
            <table className="board">
              <thead><tr><th scope="col">Código</th><th scope="col">Ajuste</th><th scope="col">Valor</th><th scope="col"><span className="sr-only">{tIn("Gravar", "placa")}</span></th></tr></thead>
              <tbody>
                {values.map(([n, v]) => {
                  const now = draft[n] ?? v, ok = /^-?\d+(\.\d+)?$/.test(now.replace(",", "."));
                  const label = NAMES[n]?.[0] ?? "Ajuste próprio desta placa";
                  return (
                    <tr key={n}>
                      <td className="mono">${n}</td>
                      <th scope="row">{label}{NAMES[n]?.[1] && <span className="muted small"> ({NAMES[n][1]})</span>}</th>
                      <td><input className="text mono" autoComplete="off" aria-label={`$${n} ${label}`} aria-invalid={!ok || undefined} value={now} disabled={!ready} onChange={(e) => setDraft({ ...draft, [n]: e.target.value })} /></td>
                      <td><button type="button" className="btn secondary sm" aria-label={`Gravar $${n}`} disabled={!ready || !ok || Number(now.replace(",", ".")) === Number(v)} onClick={() => setAsking({ n, value: now.replace(",", ".") })}>{tIn("Gravar", "placa")}</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="dialog-f">
          {error && <p role="alert" className="notice error">{error.text}</p>}
          <span className="small" role="status">{copied}</span>
          <button type="button" className="btn secondary" disabled={!values.length} onClick={copy}>Copiar lista</button>
          <button type="button" className="btn primary" onClick={onClose}>Fechar</button>
        </div>
      </div>
      {asking && <RiskDialog action="Gravar na placa" risk={`${commandRisk(`$${asking.n}=${asking.value}`)!.split("\n\n")[0]}\n\nMuda "${NAMES[asking.n]?.[0] ?? `$${asking.n}`}" de ${values.find(([n]) => n === asking.n)?.[1]} para ${asking.value} e continua valendo depois de desligar. ${CARE[asking.n] ?? ""}`}
        onAnswer={(yes) => { const a = asking; setAsking(null); if (yes) void write(a.n, a.value); }} />}
    </dialog>
  );
}
