// S08 Controle, um quadro dentro do painel Laser: potência, enquadrar, mover a cabeça (jog), Home e a origem do usuário.
// As setas seguem a tela: "para cima" é para o topo da área de trabalho, qualquer que seja o canto de origem.

import { Fragment, useState, type ReactNode } from "react";
import type { Device, Layer } from "../types";
import { screenToMachineDelta } from "../placement";
import { NumberField, Toggle } from "./controls";
import { useSpeedUnit } from "../units";
import { Icon } from "./Icon";
import type { SectionId } from "../layout";
import { locale } from "../i18n";

export type MoveProps = {
  device: Device;
  /** Conectado, controlador respondeu e nenhum trabalho rodando. */
  canMove: boolean;
  why: string;
  mpos: [number, number] | null;
  userOrigin: [number, number] | null;
  onJog: (dx: number, dy: number, feedMmMin: number) => void;
  onJogTo: (x: number, y: number, feedMmMin: number) => void;
  onJogCancel: () => void;
  onHome: () => void;
  /** Volta ao zero contado pela placa. Sem fim de curso, é onde a cabeça estava ao ligar a máquina. */
  onZero: (feedMmMin: number) => void;
  onMarkOrigin: () => void;
  onClearOrigin: () => void;
  /** Origem digitada, sem levar a cabeça até lá. */
  onSetOrigin: (o: [number, number]) => void;
  /** Mudar a origem mudaria o plano no meio do trabalho. */
  jobRunning: boolean;
  autoReturn: boolean;
  onAutoReturn: (v: boolean) => void;
  layers: Layer[];
  onPower: (layer: number, pct: number) => void;
  /** As partes à vista, na ordem escolhida em Organizar. */
  sections: SectionId[];
};

/** O que depende do estado do trabalho vem pronto do painel Laser. */
type Slots = { actions: ReactNode; goBack: ReactNode; frameLit: ReactNode; frameOptions: ReactNode };

const nn = (i: number) => String(i).padStart(2, "0");

const STEPS = [0.1, 1, 10, 50];
const MORE_KEY = "laser.maisOpcoes";
const fmt = (v: number) => v.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 2 });

export function MovePanel(p: MoveProps & Slots) {
  const [step, setStep] = useState(10);
  const [feed, setFeed] = useState(3000); // mm/min, como o GRBL recebe
  const sp = useSpeedUnit();
  const [more, setMore] = useState(() => localStorage.getItem(MORE_KEY) === "1");
  const [editing, setEditing] = useState(false);
  const jog = (sx: number, sy: number) => {
    const [dx, dy] = screenToMachineDelta(sx * step, sy * step, p.device);
    p.onJog(dx, dy, feed);
  };
  const arrow = (label: string, icon: string, sx: number, sy: number, area: string) => (
    <button type="button" className="btn secondary jog" style={{ gridArea: area }} disabled={!p.canMove} title={p.canMove ? undefined : p.why}
      aria-label={`${label} ${fmt(step)} mm`} onClick={() => jog(sx, sy)}>
      <Icon name={icon} size={20} />
    </button>
  );

  // todas as que vão gravar: zerar só uma e deixar outra acesa enganaria quem testa sem laser
  const burning = p.layers.filter((l) => l.output);
  const extras = burning.filter((l) => l.extra?.length).map((l) => nn(l.index));

  const parts: Record<SectionId, ReactNode> = {
    power: burning.length > 0 && (
        <div className="sec">
          <h3 className="sec-h"><Icon name="bolt" />Potência</h3>
          <div className="power-grid">
            {burning.map((l) => (
              <div key={l.index} className="power" style={{ borderColor: `var(--layer-${nn(l.index)})` }}>
                <NumberField label={`Potência da camada ${nn(l.index)}`} unit="%" value={l.cut.power_max} min={0} max={100} step={1} decimals={1}
                  disabled={p.jobRunning} onCommit={(v) => p.onPower(l.index, v)} />
              </div>
            ))}
          </div>
          {extras.length > 0 && <p className="hint">A camada {extras.join(", ")} tem outros modos com potência própria: veja em Mais ajustes.</p>}
        </div>
      ),
    move: (
      <div className="sec">
        <h3 className="sec-h"><Icon name="pointer" />Mover a cabeça</h3>
        <div className="move-grid">
          <div className="jog-pad" role="group" aria-label="Mover a cabeça">
            {arrow("Mover para cima", "up", 0, -1, "up")}
            {arrow("Mover para a esquerda", "left", -1, 0, "left")}
            <button type="button" className="btn ghost jog" style={{ gridArea: "mid" }} disabled={!p.canMove} onClick={p.onJogCancel} aria-label="Parar o movimento" title="Parar o movimento">
              <Icon name="stop" />
            </button>
            {arrow("Mover para a direita", "right", 1, 0, "right")}
            {arrow("Mover para baixo", "down", 0, 1, "down")}
          </div>
          <div className="steps" role="radiogroup" aria-label="Distância de cada toque">
            {STEPS.map((s) => (
              <label key={s} className={`step${step === s ? " on" : ""}`}>
                <input type="radio" name="jog-step" className="sr-only" checked={step === s} onChange={() => setStep(s)} />{s.toLocaleString(locale())} mm
              </label>
            ))}
          </div>
        </div>
        <div className="pair">
          {p.goBack}
          <button type="button" className="btn secondary" disabled={!p.canMove || !p.mpos} onClick={p.onMarkOrigin} title="Guardar a posição atual da cabeça como origem do usuário">
            <Icon name="pin" />Marcar origem
          </button>
          <button type="button" className={`btn secondary${p.device.has_homing ? "" : " wide"}`} disabled={!p.canMove || !p.mpos || !!p.device.rotary?.enabled} onClick={() => p.onZero(feed)}
            title={!p.canMove ? p.why : p.device.rotary?.enabled ? "Com o rotativo ligado, o Y giraria a peça" : "Levar a cabeça, com o laser apagado, para X 0 Y 0"}>
            <Icon name="zero" />Ir para o zero
          </button>
          {p.device.has_homing && (
            <button type="button" className="btn secondary" disabled={!p.canMove || !!p.device.rotary?.enabled} onClick={p.onHome}
              title={p.device.rotary?.enabled ? "Com o rotativo ligado não há Home" : "Levar a cabeça até as chaves de fim de curso"}>
              <Icon name="home" />Home
            </button>
          )}
        </div>
        {!p.canMove && <p className="hint">{p.why}</p>}
      </div>
    ),
    origin: (
      <div className="sec" role="group" aria-label="Origem salva">
        <div className="row between">
          <h3 className="sec-h"><Icon name="pin" />Origem salva</h3>
          {p.userOrigin ? (
            <span className="row tight origin-at">
              <span className="mono small muted">X {fmt(p.userOrigin[0])} Y {fmt(p.userOrigin[1])}</span>
              <button type="button" className="btn ghost" aria-expanded={editing} aria-label="Editar a origem" onClick={() => setEditing(!editing)}>Editar</button>
            </span>
          ) : (
            <button type="button" className="btn ghost" disabled={p.jobRunning} onClick={() => { p.onSetOrigin([0, 0]); setEditing(true); }}>Digitar a origem</button>
          )}
        </div>
        {p.userOrigin ? <>
          {editing && <>
            <div className="pair">
              <NumberField label="Origem X" unit="mm" value={p.userOrigin[0]} min={-p.device.width_mm} max={p.device.width_mm} decimals={2} disabled={p.jobRunning} onCommit={(v) => p.onSetOrigin([v, p.userOrigin![1]])} />
              <NumberField label="Origem Y" unit="mm" value={p.userOrigin[1]} min={-p.device.height_mm} max={p.device.height_mm} decimals={2} disabled={p.jobRunning} onCommit={(v) => p.onSetOrigin([p.userOrigin![0], v])} />
              <button type="button" className="btn secondary" disabled={!p.canMove} onClick={() => p.onJogTo(p.userOrigin![0], p.userOrigin![1], feed)}>Ir até ela</button>
              <button type="button" className="btn secondary" disabled={p.jobRunning} onClick={p.onClearOrigin} aria-label="Apagar a origem do usuário"><Icon name="trash" />Apagar</button>
            </div>
            <p className="hint">{p.device.has_homing
              ? "Fica guardada neste aparelho."
              : "Fica guardada neste aparelho. Sem fim de curso, ela só vale se a cabeça estiver sempre no mesmo canto quando você ligar a máquina."}</p>
          </>}
          <Toggle showLabel label="Voltar para ela ao terminar" checked={p.autoReturn} onChange={p.onAutoReturn} />
        </> : <p className="hint">Leve a cabeça até o ponto de início e clique em Marcar origem.</p>}
      </div>
    ),
    more: (
      <details className="sec more" open={more} onToggle={(e) => { const v = e.currentTarget.open; setMore(v); localStorage.setItem(MORE_KEY, v ? "1" : "0"); }}>
        <summary className="sec-h"><Icon name="settings" />Velocidade e contorno</summary>
        <div className="stack tight">
          {p.frameOptions}
          <NumberField label="Velocidade das setas" unit={sp.label} value={sp.show(feed / 60)} min={sp.show(1)} max={sp.show(1000)} decimals={sp.decimals} onCommit={(v) => setFeed(sp.read(v) * 60)} />
        </div>
      </details>
    ),
  };
  return (
    <div role="group" aria-label="Controle" className="stack">
      {p.actions}
      {p.frameLit}
      {p.sections.map((id) => <Fragment key={id}>{parts[id]}</Fragment>)}
    </div>
  );
}
