// Barra numérica: posição (X, Y), tamanho e ângulo da seleção, digitados com precisão.
// X e Y são o centro da seleção em coordenadas da máquina, as mesmas da cabeça do laser.

import { useKeys } from "../shortcuts";
import { useState } from "react";
import type { Device } from "../types";
import type { Action, AlignHow, Doc } from "../project";
import { resizeFactors, selectionAngle, selectionBounds, units } from "../project";
import { toMachine, toProject } from "../placement";
import { NumberField } from "./controls";
import { Icon } from "./Icon";

const ALIGN_BTNS: [AlignHow, string, string][] = [
  ["left", "al-left", "Alinhar à esquerda"],
  ["hcenter", "al-hcenter", "Alinhar os centros na horizontal"],
  ["right", "al-right", "Alinhar à direita"],
  ["top", "al-top", "Alinhar em cima"],
  ["vcenter", "al-vcenter", "Alinhar os centros na vertical"],
  ["bottom", "al-bottom", "Alinhar embaixo"],
];

type Props = { doc: Doc; selection: string[]; device: Device; dispatch: (a: Action) => void };

export function NumericBar({ doc, selection, device, dispatch }: Props) {
  const keys = useKeys();
  const [keepRatio, setKeepRatio] = useState(true);
  const sb = selectionBounds(doc, selection);
  const w = sb ? sb.maxX - sb.minX : NaN, h = sb ? sb.maxY - sb.minY : NaN;
  const center = sb ? { x: (sb.minX + sb.maxX) / 2, y: (sb.minY + sb.maxY) / 2 } : null;
  const mc = center ? toMachine(center, device) : null;
  const angle = selectionAngle(doc, selection);
  const none = !sb;
  const pieces = units(doc, selection).length;
  const align = (how: AlignHow) => dispatch({ type: "align", how });

  const moveTo = (x: number | null, y: number | null) => {
    if (!center || !mc) return;
    const target = toProject({ x: x ?? mc.x, y: y ?? mc.y }, device);
    const dx = target.x - center.x, dy = target.y - center.y;
    if (dx || dy) dispatch({ type: "move_selection", dx, dy, commit: true });
  };
  // o canto de cima à esquerda (na tela) fica no lugar
  const resize = (newW: number | null, newH: number | null) => {
    if (!sb) return;
    const { sx, sy } = resizeFactors(w, h, newW, newH, keepRatio);
    if (sx !== 1 || sy !== 1) dispatch({ type: "scale_selection", sx, sy, px: sb.minX, py: sb.minY, commit: true });
  };
  const rotate = (deg: number) => {
    if (center && deg) dispatch({ type: "rotate_selection", deg, cx: center.x, cy: center.y, commit: true });
  };

  return (
    <section className="numbar" aria-label="Barra numérica">
    <div className="nb-inner" role="toolbar" aria-label="Posição, tamanho e ângulo da seleção">
      <div className="nb-group" role="group" aria-label="Posição da seleção" title="Centro da seleção, em coordenadas da máquina">
        <NumberField label="X" value={mc ? mc.x : NaN} unit="mm" decimals={2} disabled={none} onCommit={(v) => moveTo(v, null)} />
        <NumberField label="Y" value={mc ? mc.y : NaN} unit="mm" decimals={2} disabled={none} onCommit={(v) => moveTo(null, v)} />
      </div>
      <span className="sep" />
      <div className="nb-group size-bar" role="group" aria-label="Tamanho da seleção">
        <NumberField label="Largura" value={w} unit="mm" min={0.1} max={10000} decimals={2} disabled={!(w > 0)} onCommit={(v) => resize(v, null)} />
        <button className="tbb sm" aria-pressed={keepRatio} onClick={() => setKeepRatio((v) => !v)} aria-label="Manter proporção" title={keepRatio ? "Proporção travada: mudar a largura muda a altura junto" : "Proporção livre: largura e altura mudam separadas"}><Icon name={keepRatio ? "lock" : "unlock"} /></button>
        <NumberField label="Altura" value={h} unit="mm" min={0.1} max={10000} decimals={2} disabled={!(h > 0)} onCommit={(v) => resize(null, v)} />
      </div>
      <span className="sep" />
      <div className="nb-group" role="group" aria-label="Giro e espelho da seleção">
        <NumberField label="Ângulo" value={angle} unit="°" min={-360} max={360} decimals={2} disabled={none} onCommit={(v) => rotate(v - (Number.isFinite(angle) ? angle : 0))} />
        <button className="tbb sm" disabled={none} onClick={() => rotate(90)} aria-label="Girar 90° no sentido anti-horário" title="Girar 90° no sentido anti-horário"><Icon name="rotate-ccw" /></button>
        <button className="tbb sm" disabled={none} onClick={() => rotate(-90)} aria-label="Girar 90° no sentido horário" title="Girar 90° no sentido horário"><Icon name="rotate-cw" /></button>
        <button className="tbb sm" disabled={none} onClick={() => dispatch({ type: "mirror", axis: "x" })} aria-label="Espelhar na horizontal" title={`Espelhar na horizontal: troca esquerda e direita${keys.mirror_h ? ` (${keys.mirror_h})` : ""}`}><Icon name="mirror-h" /></button>
        <button className="tbb sm" disabled={none} onClick={() => dispatch({ type: "mirror", axis: "y" })} aria-label="Espelhar na vertical" title={`Espelhar na vertical: troca cima e baixo${keys.mirror_v ? ` (${keys.mirror_v})` : ""}`}><Icon name="mirror-v" /></button>
      </div>
      <span className="sep" />
      <div className="nb-group" role="group" aria-label="Alinhar e distribuir" title="Cada grupo conta como uma peça">
        {ALIGN_BTNS.map(([how, icon, label]) => (
          <button key={how} className="tbb sm" disabled={pieces < 2} onClick={() => align(how)} aria-label={label} title={`${label} (precisa de 2 peças ou mais)`}><Icon name={icon} /></button>
        ))}
        <button className="tbb sm" disabled={pieces < 3} onClick={() => dispatch({ type: "distribute", axis: "x" })} aria-label="Distribuir na horizontal" title="Espaços iguais entre as peças, da esquerda para a direita (3 peças ou mais)"><Icon name="dist-h" /></button>
        <button className="tbb sm" disabled={pieces < 3} onClick={() => dispatch({ type: "distribute", axis: "y" })} aria-label="Distribuir na vertical" title="Espaços iguais entre as peças, de cima para baixo (3 peças ou mais)"><Icon name="dist-v" /></button>
        <button className="tbb sm" disabled={none} onClick={() => dispatch({ type: "align", how: "center", area: { w: device.width_mm, h: device.height_mm } })} aria-label="Centralizar na área da máquina" title="Leva a seleção para o meio da área de trabalho"><Icon name="center-area" /></button>
      </div>
      {none && <span className="muted small nb-hint">Selecione uma arte para editar a posição, o tamanho e o ângulo.</span>}
    </div>
    </section>
  );
}
