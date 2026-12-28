// S17 Cópias em círculo: repete a seleção em volta de um centro, em ângulos iguais.
// A peça original é a primeira e não sai do lugar.

import { useEffect, useRef, useState } from "react";
import type { Device, Pt } from "../types";
import type { Doc } from "../project";
import { selectionBounds, units } from "../project";
import { NumberField, Toggle } from "./controls";
import { ArrayKind, MAX_POINTS, MAX_SHAPES } from "./GridDialog";
import { locale } from "../i18n";

/** `step`: graus de uma peça até a seguinte, no sentido do relógio. */
export type CircleSpec = { count: number; step: number; cx: number; cy: number; turn: boolean };
type Props = { doc: Doc; selection: string[]; device: Device; onKind: (k: "grid" | "circle") => void; onDone: (c: CircleSpec) => void; onCancel: () => void };
type Center = "around" | "below" | "area";

const EPS = 1e-6;
const fmt = (v: number) => (Math.round(v * 10) / 10).toLocaleString(locale());

export function CircleDialog({ doc, selection, device, onKind, onDone, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);

  const b = selectionBounds(doc, selection)!;
  const w = b.maxX - b.minX, h = b.maxY - b.minY;
  const mid: Pt = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const sel = new Set(selection);
  // a menor peça que envolve a seleção: o disco em que vão os furos
  const [host] = useState(() => units(doc, doc.shapes.filter((s) => !sel.has(s.id) && !s.hidden).map((s) => s.id))
    .filter(({ b: o }) => o.minX <= b.minX && o.maxX >= b.maxX && o.minY <= b.minY && o.maxY >= b.maxY)
    .sort((p, q) => (p.b.maxX - p.b.minX) * (p.b.maxY - p.b.minY) - (q.b.maxX - q.b.minX) * (q.b.maxY - q.b.minY))[0]?.b ?? null);

  const [c, setC] = useState({ count: 6, angle: 360, center: (host ? "around" : "below") as Center, radius: Math.max(20, Math.ceil(Math.max(w, h) * 1.5)), turn: true });
  const set = (p: Partial<typeof c>) => setC((o) => ({ ...o, ...p }));

  const at: Pt = c.center === "around" && host ? { x: (host.minX + host.maxX) / 2, y: (host.minY + host.maxY) / 2 }
    : c.center === "area" ? { x: device.width_mm / 2, y: device.height_mm / 2 } : { x: mid.x, y: mid.y + c.radius };
  const r = Math.hypot(mid.x - at.x, mid.y - at.y);
  // na volta inteira a última não pode cair em cima da primeira; num arco, a última fica no fim dele
  const step = c.angle >= 360 ? 360 / c.count : c.angle / Math.max(1, c.count - 1);

  // miniatura e caixa total
  const boxes = Array.from({ length: c.count }, (_, i) => {
    const t = (i * step * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t);
    const turnAt = (x: number, y: number): Pt => ({ x: at.x + cos * (x - at.x) - sin * (y - at.y), y: at.y + sin * (x - at.x) + cos * (y - at.y) });
    if (c.turn) return [turnAt(b.minX, b.minY), turnAt(b.maxX, b.minY), turnAt(b.maxX, b.maxY), turnAt(b.minX, b.maxY)];
    const m = turnAt(mid.x, mid.y), dx = m.x - mid.x, dy = m.y - mid.y;
    return [{ x: b.minX + dx, y: b.minY + dy }, { x: b.maxX + dx, y: b.minY + dy }, { x: b.maxX + dx, y: b.maxY + dy }, { x: b.minX + dx, y: b.maxY + dy }];
  });
  const xs = boxes.flatMap((q) => q.map((p) => p.x)), ys = boxes.flatMap((q) => q.map((p) => p.y));
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);

  const pieces = doc.shapes.filter((s) => sel.has(s.id));
  const points = pieces.reduce((n, s) => n + s.polylines.reduce((k, p) => k + p.points.length, 0), 0);
  const problem = r < EPS && !c.turn ? "A peça já está no centro do círculo: as cópias cairiam uma em cima da outra."
    : pieces.length * c.count > MAX_SHAPES || points * c.count > MAX_POINTS ? "São cópias demais para esta peça. Use uma quantidade menor." : null;
  const outside = x0 < -EPS || y0 < -EPS || x1 > device.width_mm + EPS || y1 > device.height_mm + EPS;
  // espaço entre os centros de duas vizinhas; se for menor que a peça, elas podem se encostar
  const chord = 2 * r * Math.sin((Math.min(step, 180) * Math.PI) / 360);
  const tight = !problem && chord < Math.min(w, h);
  const vx = Math.min(0, x0), vy = Math.min(0, y0);

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="circ-h" onCancel={onCancel}>
      <h2 id="circ-h" className="dialog-h">Cópias em círculo</h2>
      <div className="dialog-b stack">
        <ArrayKind kind="circle" onKind={onKind} />
        <p className="hint">Repete a seleção em volta de um centro, no sentido do relógio. A peça original fica onde está e conta como a primeira.</p>
        <div className="row">
          <NumberField label="Quantidade" unit="peças" value={c.count} min={2} max={360} decimals={0} onCommit={(v) => set({ count: Math.round(v) })} />
          <NumberField label="Ângulo total" unit="°" value={c.angle} min={1} max={360} decimals={1} onCommit={(v) => set({ angle: v })} />
          <label className="f">
            <span>Centro do círculo</span>
            <select value={c.center} onChange={(e) => set({ center: e.target.value as Center })}>
              {host && <option value="around">Centro da peça em volta</option>}
              <option value="below">Abaixo da peça</option>
              <option value="area">Centro da área</option>
            </select>
          </label>
          {c.center === "below" && <NumberField label="Distância até o centro" unit="mm" value={c.radius} min={0.1} max={2000} decimals={2} onCommit={(v) => set({ radius: v })} />}
        </div>
        <Toggle label="Girar as cópias junto com o círculo" showLabel checked={c.turn} onChange={(turn) => set({ turn })} />
        <svg className="grid-mini" viewBox={`${vx} ${vy} ${Math.max(device.width_mm, x1) - vx} ${Math.max(device.height_mm, y1) - vy}`} aria-hidden>
          <rect className="area" x={0} y={0} width={device.width_mm} height={device.height_mm} />
          {host && <rect x={host.minX} y={host.minY} width={host.maxX - host.minX} height={host.maxY - host.minY} />}
          {!problem && boxes.map((q, i) => <polygon key={i} className={i ? "copy" : "first"} points={q.map((p) => `${p.x},${p.y}`).join(" ")} />)}
          <path className="ends" d={`M${at.x} ${at.y}h0`} />
        </svg>
        <p className="muted small" role="status">{c.count} peças, uma a cada {fmt(step)}°: {fmt(x1 - x0)} × {fmt(y1 - y0)} mm no total.</p>
        <div className="dialog-f">
          {(problem || outside || tight) && <p role="alert" className={problem ? "notice error" : "warning-text"}>{problem ?? (outside ? "O círculo passa da área do aparelho." : "As cópias ficam encostadas ou uma por cima da outra.")}</p>}
          <button type="button" className="btn secondary" onClick={onCancel}>Cancelar</button>
          <button type="button" className="btn primary" disabled={!!problem} onClick={() => onDone({ count: c.count, step, cx: at.x, cy: at.y, turn: c.turn })}>Criar cópias</button>
        </div>
      </div>
    </dialog>
  );
}
