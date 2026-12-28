// S07 Laser: escolher a porta, conectar, iniciar/pausar/parar e acompanhar o trabalho.

import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { Anchor, Device, Placement, PlanSummary, PortInfo, StartFrom } from "../types";
import { ANCHORS, anchorLabel } from "../placement";
import { NumberField, Toggle } from "./controls";
import { useSpeedUnit } from "../units";
import { SIM_PORT } from "../types";
import type { MachineView } from "../machine";
import { remainingSeconds, stateLabel } from "../machine";
import { Icon } from "./Icon";
import { MovePanel, type MoveProps } from "./MovePanel";
import { locale } from "../i18n";

type Props = {
  device: Device;
  machine: MachineView;
  plan: PlanSummary | null;
  hasOutput: boolean;
  listPorts: () => Promise<PortInfo[]>;
  onConnect: (port: string) => void;
  onDisconnect: () => void;
  onStart: () => void;
  onPause: () => void;
  onUnpause: () => void;
  /** Fração do corte em que o trabalho começa; 0 = do começo. */
  startAt: number;
  onStartAt: (v: number) => void;
  /** Onde o último trabalho parou, se dá para retomar. */
  resumeAt: number | null;
  onResume: () => void;
  frameHull: boolean;
  onFrameHull: (v: boolean) => void;
  onStop: () => void;
  /** Fim da espera depois de conectar; `skipped` = a pessoa não quis esperar. */
  onSettled: (skipped: boolean) => void;
  onChangeDevice: () => void;
  placement: Placement;
  /** O quadro Trabalho está escondido: os avisos dele aparecem aqui. */
  warnHere: boolean;
  frameLit: boolean;
  onFrameLit: (v: boolean) => void;
  onFrame: () => void;
  frameSpeed: number;
  onFrameSpeed: (mmS: number) => void;
  /** Para onde "Voltar à origem" leva: a origem marcada ou, sem ela, onde o último teste começou. */
  home: [number, number] | null;
  homeMarked: boolean;
  onReturn: (to: [number, number]) => void;
  move: MoveProps;
};

const startFromLabel: Record<StartFrom, string> = {
  absolute: "Coordenadas da área de trabalho",
  current_position: "Posição atual da cabeça",
  user_origin: "Origem do usuário",
};

const pctText = (v: number) => `${(v * 100).toLocaleString(locale(), { maximumFractionDigits: 1 })} %`;
export const fmtTime = (s: number) => {
  if (!Number.isFinite(s)) return "—";
  const m = Math.floor(s / 60), r = Math.round(s % 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : m > 0 ? `${m} min ${r} s` : `${r} s`;
};

/** Iniciar, Pausar e Continuar trocam no mesmo lugar: o segundo toque de um clique duplo não pode valer para o botão novo. */
const once = (f: () => void) => (e: MouseEvent) => { if (e.detail < 2) f(); };

export function LaserPanel(p: Props) {
  const { device, machine } = p;
  const sp = useSpeedUnit();
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const [port, setPort] = useState<string>(device.port ?? SIM_PORT);
  // sem isto, com o cabo fora, o campo mostraria "Simulador" e Conectar abriria a porta do laser
  const listed = port === SIM_PORT || ports.some((x) => x.path === port) ? ports : [{ path: port, description: "não está ligada agora", likely_laser: false }, ...ports];
  const refresh = () => p.listPorts().then(setPorts).catch(() => setPorts([]));
  useEffect(() => { refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // trocou de aparelho, ou a porta dele foi achada: a escolha acompanha
  useEffect(() => { if (!machine.connected) { setPort(device.port ?? SIM_PORT); refresh(); } }, [device.id, device.port]); // eslint-disable-line react-hooks/exhaustive-deps

  // conexão recuperada depois de recarregar a tela: mostra a porta que está mesmo em uso
  useEffect(() => { if (machine.connected && machine.port) setPort(machine.port); }, [machine.connected, machine.port]);

  const job = machine.job;
  const running = !!job;
  const st = machine.status?.state;
  // pausa do controlador sem trabalho: nada anda até soltar
  const held = machine.connected && !running && st === "hold";
  const outOfArea = !!p.plan?.warnings.some((w) => w.includes("sai da área"));
  const rotary = !!device.rotary?.enabled;
  const noReference = rotary && p.placement.start_from === "absolute" || p.placement.start_from !== "absolute" && !p.placement.reference;
  const canStart = machine.connected && machine.ready && !machine.settling && !running && !machine.alarm && p.hasOutput && !outOfArea && !noReference && st !== "alarm" && !held;
  const framing = !!job?.frame;
  const startWhy = !machine.connected ? "Conecte a máquina primeiro" : running ? "Espere a cabeça parar" : !machine.ready ? "Esperando o controlador responder" : machine.settling ? "Esperando a placa ficar estável" : held ? "A máquina está em pausa: clique em Parar para soltar" : !p.hasOutput ? "Nada para gravar" : outOfArea ? "A arte sai da área" : noReference ? "Falta a posição de referência" : "Iniciar o trabalho";
  const pct = job && job.total ? Math.round((job.acked / job.total) * 100) : 0;
  const statusClass = "st-" + (!machine.connected ? "muted" : machine.alarm || st === "alarm" ? "danger" : st === "hold" ? "warning" : st === "run" || running ? "accent" : "success");
  const statusText = !machine.connected
    ? "Desconectado"
    : machine.alarm || st === "alarm"
      ? "Alarme"
      : running
        ? framing ? (job!.paused ? "Enquadramento pausado" : "Enquadrando") : job!.paused ? `Pausado em ${pct}%` : `Rodando ${pct}%`
        : st ? stateLabel[st] : "Conectando…";

  return (
    <section className="panel dock-laser" aria-labelledby="laser-h">
      <h2 className="panel-h" id="laser-h"><Icon name="laser" />Laser</h2>
      <div className="panel-b stack">
        <div className="row between">
          <div>
            <div className="device-name" translate="no" title={device.name}>{device.name}</div>
            <div className="muted small mono">{device.width_mm} × {device.height_mm} mm</div>
          </div>
          <button className="btn secondary" onClick={p.onChangeDevice} disabled={machine.connected} title={machine.connected ? "Desconecte para trocar ou ajustar o aparelho" : "Trocar ou ajustar o aparelho"}><Icon name="settings" />Aparelho…</button>
        </div>

        <div className="connect">
          <label className="f">
            <span>Porta</span>
            <select value={port} onChange={(e) => setPort(e.target.value)} disabled={machine.connected} onFocus={refresh}>
              <option value={SIM_PORT}>Simulador (sem laser)</option>
              {listed.map((x) => (
                <option key={x.path} value={x.path}>{x.path} — {x.description}{x.likely_laser ? " ★" : ""}</option>
              ))}
            </select>
          </label>
          {machine.connected ? (
            <button className="btn secondary align-end" onClick={p.onDisconnect} disabled={running}>Desconectar</button>
          ) : (
            <button className="btn primary align-end" onClick={() => p.onConnect(port)}>Conectar</button>
          )}
        </div>

        <div className="status" aria-live="polite">
          <span className={`dot ${statusClass}`} aria-hidden />
          <span className={`status-text ${statusClass}`}>{statusText}</span>
          {machine.status?.mpos && <span className="mono muted">X {machine.status.mpos[0].toFixed(2)} Y {machine.status.mpos[1].toFixed(2)}</span>}
        </div>

        <MovePanel {...p.move}
          actions={<>
        {p.warnHere && <Warnings {...p} />}
        {held && <p className="warn" role="status"><Icon name="alert" />A máquina está em pausa e não anda. Clique em Parar para soltar. Se ela pausa sozinha, confira o cabo USB.</p>}

        {running && (
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Progresso do trabalho">
            <div style={{ width: `${pct}%` }} />
          </div>
        )}

        {machine.ready && machine.settling && <Settling {...machine.settling} ms={machine.settleMs} onSettled={p.onSettled} />}

        <div className="machine-buttons">
          <button type="button" className="btn lg frame" disabled={!canStart} onClick={p.onFrame}
            title={canStart ? "Percorrer o contorno do trabalho para ver onde ele vai cair" : startWhy}><Icon name="frame" size={20} />Enquadrar</button>
          {!running ? (
            <button className="btn lg start" disabled={!canStart} onClick={p.onStart} title={startWhy}>
              <Icon name="play" size={20} />Iniciar
            </button>
          ) : job!.paused ? (
            <button className="btn lg start" onClick={once(p.onUnpause)}><Icon name="play" size={20} />Continuar</button>
          ) : (
            <button className="btn lg pause" onClick={once(p.onPause)}><Icon name="pause" size={20} />Pausar</button>
          )}
          <button className="btn lg danger" disabled={!machine.connected} onClick={p.onStop} title="Parar agora (Esc enquanto roda)">
            <Icon name="stop" size={20} />Parar
          </button>
        </div>

        {!running && p.resumeAt !== null && p.startAt !== p.resumeAt && (
          <div className="box" role="group" aria-label="Retomar o trabalho">
            <p className="small">O trabalho parou perto de {pctText(p.resumeAt)}. Dá para continuar se nem a peça nem a cabeça saíram do lugar à mão.</p>
            <button type="button" className="btn secondary" onClick={p.onResume} title="Prepara o trabalho para começar de onde parou; nada se move até Iniciar">Continuar de onde parou…</button>
          </div>
        )}
        {!running && p.startAt > 0 && (
          <div className="box" role="group" aria-label="Começo no meio do trabalho">
            <p className="warn"><Icon name="alert" />Vai começar em {pctText(p.startAt)} do corte. Confira o ponto no Preview: a emenda pode repetir um trecho curto.</p>
            <button type="button" className="btn secondary sm" onClick={() => p.onStartAt(0)}>Começar do começo</button>
          </div>
        )}
          </>}
          goBack={
            <button type="button" className="btn secondary" disabled={!p.home} onClick={() => p.home && p.onReturn(p.home)}
              title={p.home ? `Levar a cabeça, com o laser apagado, para X ${p.home[0].toFixed(2)} Y ${p.home[1].toFixed(2)} (${p.homeMarked ? "a origem marcada" : "onde o último teste começou"})`
                : !p.move.canMove ? "A cabeça não pode se mover agora" : "Marque uma origem ou enquadre primeiro"}><Icon name="back" />Voltar à origem</button>
          }
          frameLit={device.laser_on_when_framing && (
            <div className="sec"><Toggle showLabel label={`Laser aceso (${device.framing_power_pct.toLocaleString(locale())} %)`} checked={p.frameLit} onChange={p.onFrameLit} disabled={running} /></div>
          )}
          frameOptions={<>
            <div className="pair">
              <label className="f">
                <span>Contorno do teste</span>
                <select value={p.frameHull ? "hull" : "box"} disabled={running} onChange={(e) => p.onFrameHull(e.target.value === "hull")}>
                  <option value="box">Caixa</option>
                  <option value="hull">Rente à arte</option>
                </select>
              </label>
              <NumberField label="Velocidade do contorno" unit={sp.label} value={sp.show(p.frameSpeed)} min={sp.show(5)} max={sp.show(100)} decimals={sp.decimals}
                disabled={running} onCommit={(v) => p.onFrameSpeed(sp.read(v))} />
            </div>
          </>}
        />
      </div>
    </section>
  );
}

/** Conta o tempo em que a placa ficou quieta depois de conectar. */
function Settling({ since, again, ms, onSettled }: { ms: number; since: number; again: boolean; onSettled: (skipped: boolean) => void }) {
  const [now, setNow] = useState(Date.now);
  const left = Math.max(0, since + ms - now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t); }, []);
  useEffect(() => { if (left === 0) onSettled(false); }, [left === 0]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="box settling" role="group" aria-label="Espera ao conectar">
      <p className="row between"><b>Esperando a placa ficar estável</b><span className="mono">{Math.ceil(left / 1000)} s</span></p>
      <div className="progress" aria-hidden><div style={{ width: `${100 - (left / ms) * 100}%` }} /></div>
      <p className="small" role="status">{again ? "A placa mudou um ajuste sozinha: a contagem recomeçou." : "Logo depois de conectar, ela pode falhar. Enquadrar, Iniciar e as setas liberam no fim da contagem."}</p>
      <button type="button" className="btn secondary" onClick={() => onSettled(true)}>Pular a espera</button>
      <p className="hint">Dá para mudar o tempo ou desligar em Opções….</p>
    </div>
  );
}

export type JobProps = Pick<Props, "device" | "machine" | "plan" | "hasOutput" | "placement"> & {
  onPlacement: (p: Placement) => void;
  onRotary: () => void;
  onSaveGcode: () => void;
};

/** O trabalho: números, avisos, onde a arte cai e o arquivo de GCode. */
export function JobPanel(p: JobProps) {
  const { device, machine } = p;
  const job = machine.job;
  const running = !!job;
  const rotary = !!device.rotary?.enabled;
  // a estimativa de quando o trabalho começou: mexer no desenho depois não muda o que está gravando.
  // Trabalho achado no meio (tela recarregada) ou enquadramento: o plano na tela não é o dele.
  const est = useRef({ id: "", seconds: NaN });
  if (job && est.current.id !== job.id) est.current = { id: job.id, seconds: !job.restored && !job.frame ? p.plan?.est_seconds ?? NaN : NaN };
  const remaining = job ? remainingSeconds(job, est.current.seconds, Date.now()) : NaN;

  return (
    <section className="panel" aria-labelledby="job-h">
      <h2 className="panel-h" id="job-h"><Icon name="job" />Trabalho</h2>
      <div className="panel-b stack">
        <dl className="stats">
          <div title={`A estimativa conta a aceleração da máquina (${Math.round(device.accel_mm_s2)} mm/s²) e as curvas. Se o tempo real ficar bem diferente, ajuste a aceleração em Aparelho….`}><dt>Tempo estimado</dt><dd className="mono">{fmtTime(p.plan?.est_seconds ?? NaN)}</dd></div>
          {running && <div><dt>Restante</dt><dd className="mono">{fmtTime(remaining)}</dd></div>}
          <div><dt>Corte</dt><dd className="mono">{p.plan ? `${(p.plan.cut_mm / 1000).toFixed(2)} m` : "—"}</dd></div>
          <div><dt>Linhas de GCode</dt><dd className="mono">{p.plan?.gcode_lines ?? "—"}</dd></div>
        </dl>

        <Warnings {...p} />

        <div className="sec" role="group" aria-label="Onde gravar">
          <h3 className="sec-h"><Icon name="pin" />Onde gravar</h3>
          {rotary && <span className="small">Rotativo: <b>ligado</b></span>}
          {rotary && <p className="warn"><Icon name="alert" />O eixo Y gira a peça. Desligue o rotativo para gravar na mesa.</p>}
          <label className="f">
            <span>Começar de</span>
            <select value={p.placement.start_from} disabled={running}
              onChange={(e) => p.onPlacement({ ...p.placement, start_from: e.target.value as StartFrom })}>
              {(Object.keys(startFromLabel) as StartFrom[]).map((k) => <option key={k} value={k} disabled={rotary && k === "absolute"}>{startFromLabel[k]}</option>)}
            </select>
          </label>
          {p.placement.start_from !== "absolute" && (
            <div className="row between">
              <span className="small muted anchor-caption">Ponto da arte que fica {p.placement.start_from === "current_position" ? "na cabeça" : "na origem"}: <b>{anchorLabel[p.placement.anchor]}</b></span>
              <div className="anchor-grid" role="radiogroup" aria-label="Ponto de ancoragem da arte">
                {ANCHORS.map((a: Anchor) => (
                  <button key={a} type="button" role="radio" aria-checked={p.placement.anchor === a} aria-label={anchorLabel[a]} title={anchorLabel[a]}
                    className={`anchor${p.placement.anchor === a ? " on" : ""}`} disabled={running}
                    onClick={() => p.onPlacement({ ...p.placement, anchor: a })} />
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="pair">
          <button type="button" className="btn secondary" onClick={p.onRotary} disabled={running} title="Gravar em peças redondas, com o acessório que gira"><Icon name="rotate-cw" />Rotativo…</button>
          <button className="btn secondary" onClick={p.onSaveGcode} disabled={!p.hasOutput} title="Guarda o trabalho num arquivo, para usar em outro lugar"><Icon name="save" />Salvar GCode…</button>
        </div>
      </div>
    </section>
  );
}

/** Avisos do plano e o de máquina sem fim de curso. */
function Warnings({ device, machine, plan, placement }: Pick<Props, "device" | "machine" | "plan" | "placement">) {
  return (<>
    {plan?.warnings.map((w) => <p key={w} className="warn" role="status"><Icon name="alert" />{w}</p>)}
    {machine.connected && !device.rotary?.enabled && !device.has_homing && placement.start_from === "absolute" && (
      <p className="warn"><Icon name="alert" />Sem fim de curso, a cabeça vai longe e pode bater: a posição conta de onde ela estava ao ligar. Prefira "{startFromLabel.current_position}".</p>
    )}
  </>);
}
