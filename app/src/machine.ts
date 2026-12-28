// Estado da máquina na interface, montado a partir dos eventos do núcleo.

import { SIM_PORT, type MachineEvent, type MachineLink, type Status } from "./types";

export type JobView = { id: string; total: number; acked: number; paused: boolean; startedAt: number; frame: boolean; /** Pausas já encerradas, em ms. */ pausedMs: number; pausedAt: number | null; /** Já estava rodando quando a tela abriu. */ restored?: boolean };
export type Notice = { kind: "info" | "success" | "warning" | "error"; text: string; at: number };
/** `n` só cresce (serve de chave na lista). */
export type LogLine = { n: number; at: number; kind: "sent" | "got" | "error" | "note"; text: string };
const LOG_MAX = 2000;
/** Padrão de quanto a placa precisa ficar sem mudar nada sozinha, depois de conectar, para o app liberar movimento. No registro
 *  de 28/12 as falhas do começo vieram a até 20 s uma da outra. */
const SETTLE_MS = 30_000;
export type MachineView = {
  connected: boolean;
  /** O controlador já respondeu (boas-vindas). Antes disso, nada é enviado: a placa pode estar reiniciando. */
  ready: boolean;
  port: string | null;
  status: Status | null;
  job: JobView | null;
  /** Como o último trabalho terminou; null enquanto nenhum terminou. Alarme não conta como parada: a posição se perdeu. */
  ended: { id: string; how: "done" | "stopped" | "alarm"; acked: number } | null;
  alarm: { code: number; message: string } | null;
  notice: Notice | null;
  /** A conversa com o controlador; continua depois de desconectar, para descobrir o que houve. */
  console: LogLine[];
  /** Esperando a placa ficar estável: desde quando ela está quieta e se a contagem já recomeçou. null = liberada. */
  settling: { since: number; again: boolean } | null;
  /** A pessoa pulou a espera: não volta até conectar de novo. */
  settleSkipped: boolean;
  /** Tempo da espera, escolhido em Opções; 0 = desligada. */
  settleMs: number;
};

export const initialMachine: MachineView = { connected: false, ready: false, port: null, status: null, job: null, ended: null, alarm: null, notice: null, console: [], settling: null, settleSkipped: false, settleMs: SETTLE_MS };

export type MachineAction =
  | { type: "event"; e: MachineEvent }
  | { type: "connected"; port: string }
  | { type: "disconnected" }
  | { type: "restored"; link: MachineLink }
  | { type: "notice"; notice: Notice | null }
  | { type: "clear_console" }
  | { type: "clear_alarm" }
  | { type: "settled"; skipped: boolean }
  | { type: "settle_time"; ms: number };

/**
 * Segundos que faltam. A estimativa do plano menos o tempo já gravado, sem as pausas; as linhas não servem de
 * medida, porque mil linhas curtas de texto passam num instante. Só quando não há estimativa, ou ela já estourou,
 * calcula pelas linhas. Não acompanha a velocidade mudada durante o trabalho.
 */
export function remainingSeconds(job: JobView, est: number, now: number): number {
  const active = ((job.pausedAt ?? now) - job.startedAt - job.pausedMs) / 1000;
  if (est > active) return est - active;
  return job.acked > 20 ? (active / job.acked) * (job.total - job.acked) : NaN;
}

const note = (kind: Notice["kind"], text: string): Notice => ({ kind, text, at: Date.now() });

export function machineReducer(m: MachineView, a: MachineAction): MachineView {
  const log = (kind: LogLine["kind"], text: string) => [...m.console.slice(1 - LOG_MAX), { n: (m.console[m.console.length - 1]?.n ?? 0) + 1, at: Date.now(), kind, text }];
  switch (a.type) {
    case "connected":
      // A resposta do controlador pode chegar antes desta ação: não perder o "pronto".
      return { ...initialMachine, settleMs: m.settleMs, connected: true, ready: m.ready, status: m.status, settling: a.port === SIM_PORT || !m.settleMs ? null : { since: Date.now(), again: false }, console: log("note", `Conectado: ${a.port}`), port: a.port, notice: m.ready ? m.notice : note("info", "Conectado. Esperando a resposta do controlador…") };
    case "restored": {
      const { port, ready, status, job, alarm } = a.link;
      return {
        ...initialMachine, settleMs: m.settleMs, connected: true, port, ready, status, alarm,
        job: job && { id: job.id, total: job.total, acked: job.acked, paused: job.paused, startedAt: Date.now() - job.elapsed_ms, frame: job.id.startsWith("frame-"), pausedMs: 0, pausedAt: job.paused ? Date.now() : null, restored: true },
        console: log("note", `A tela foi recarregada com a máquina conectada: ${port}`),
        notice: note("warning", "A tela foi recarregada. A máquina continua conectada."),
      };
    }
    case "disconnected":
      return { ...initialMachine, settleMs: m.settleMs, console: log("note", "Desconectado."), notice: note("info", "Laser desconectado.") };
    case "clear_console":
      return { ...m, console: [] };
    case "notice":
      return { ...m, notice: a.notice };
    case "settle_time":
      return { ...m, settleMs: a.ms, settling: a.ms ? m.settling : null };
    case "settled":
      return { ...m, settling: null, settleSkipped: a.skipped || m.settleSkipped, notice: a.skipped ? note("warning", "Espera pulada. Se a máquina falhar, pare e espere um minuto.") : note("success", "A placa está estável. Pode usar."), console: a.skipped ? log("note", "Espera ao conectar: pulada.") : m.console };
    case "clear_alarm":
      return { ...m, alarm: null };
    case "event": {
      const e = a.e;
      switch (e.kind) {
        case "welcome":
          return { ...m, ready: true, settling: m.settling && !m.ready ? { since: Date.now(), again: false } : m.settling, notice: note("success", `Controlador pronto: ${e.text}`), console: log("got", e.text) };
        case "status": {
          // ninguém no app mexe nesses ajustes: fora de 100 %, chegou à placa um comando que não foi mandado
          const odd = !!e.status.overrides?.some((v) => v !== 100) && m.connected && m.port !== SIM_PORT && !m.settleSkipped && m.settleMs > 0;
          return { ...m, ready: true, settling: odd ? { since: Date.now(), again: true } : m.settling && !m.ready ? { since: Date.now(), again: false } : m.settling, status: e.status, notice: m.connected && !m.ready ? note("success", "Controlador pronto.") : m.notice, // um relatório atrasado pode dizer "alarme" logo depois de desbloquear: o seguinte desfaz o engano
            alarm: e.status.state === "alarm" ? m.alarm ?? { code: 0, message: "A máquina está em alarme e travada por segurança." } : null };
        }
        case "job_started":
          return { ...m, job: { id: e.job_id, total: e.total, acked: 0, paused: false, startedAt: Date.now(), frame: e.job_id.startsWith("frame-"), pausedMs: 0, pausedAt: null }, notice: null, console: log("note", `${e.job_id.startsWith("frame-") ? "Enquadramento" : "Trabalho"} iniciado: ${e.total} linhas.`) };
        case "job_progress":
          return m.job ? { ...m, job: { ...m.job, acked: e.acked, total: e.total } } : m;
        case "job_paused":
          return m.job ? { ...m, job: { ...m.job, paused: true, pausedAt: m.job.pausedAt ?? Date.now() } } : m;
        case "job_resumed":
          return m.job ? { ...m, job: { ...m.job, paused: false, pausedAt: null, pausedMs: m.job.pausedMs + (m.job.pausedAt ? Date.now() - m.job.pausedAt : 0) } } : m;
        case "job_done":
          return { ...m, job: null, ended: { id: e.job_id, how: "done", acked: 0 }, console: log("note", "Terminou."), notice: note("success", m.job?.frame ? "Enquadramento concluído." : "Trabalho concluído.") };
        case "job_stopped":
          return { ...m, job: null, ended: { id: e.job_id, how: "stopped", acked: e.acked }, console: log("note", `Interrompido depois de ${e.acked} linhas: ${e.reason}.`), notice: note("warning", m.job?.frame ? `Enquadramento interrompido (${e.reason}).` : `Trabalho interrompido (${e.reason}). ${e.acked} linhas foram executadas.`) };
        case "alarm":
          return { ...m, job: null, settling: m.settling && { since: Date.now(), again: true }, ended: m.job ? { id: m.job.id, how: "alarm", acked: 0 } : m.ended, alarm: { code: e.code, message: e.message }, console: log("error", `ALARM:${e.code} ${e.message}`) };
        case "command_error":
          return { ...m, notice: note("error", `${e.message}${e.line ? ` Linha: ${e.line}` : ""}`), console: log("error", `${e.code ? `error:${e.code} ` : ""}${e.message}${e.line ? ` (${e.line})` : ""}`) };
        case "console":
          return { ...m, console: log(e.sent ? "sent" : "got", e.text) };
        case "disconnected":
          return { ...initialMachine, settleMs: m.settleMs, console: log("error", e.reason), notice: note("error", e.reason) };
      }
    }
  }
}

export const stateLabel: Record<string, string> = {
  idle: "Ocioso", run: "Rodando", hold: "Pausado", jog: "Movendo", alarm: "Alarme", door: "Porta aberta",
  check: "Modo teste", home: "Fazendo Home", sleep: "Em repouso", unknown: "Desconhecido",
};
