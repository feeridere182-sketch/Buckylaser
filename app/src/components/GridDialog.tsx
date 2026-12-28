// S16 Grade de cópias: repete a seleção em colunas (para a direita) e linhas (para baixo).
// A peça original é a primeira da grade e não sai do lugar.

import { useEffect, useRef, useState } from "react";
import type { Device } from "../types";
import type { Doc } from "../project";
import { selectionBounds } from "../project";
import { NumberField } from "./controls";
import { locale } from "../i18n";

export type GridSpec = { cols: number; rows: number; dx: number; dy: number };
type Props = { doc: Doc; selection: string[]; device: Device; onKind: (k: "grid" | "circle") => void; onDone: (g: GridSpec) => void; onCancel: () => void };

const MAX_SIDE = 100;
// acima disso a tela e o cálculo do trabalho ficam lentos demais
export const MAX_SHAPES = 10_000, MAX_POINTS = 1_000_000;
const EPS = 1e-6;
const fmt = (v: number) => (Math.round(v * 10) / 10).toLocaleString(locale());

/** Troca entre as duas janelas de cópias. */
export function ArrayKind({ kind, onKind }: { kind: "grid" | "circle"; onKind: (k: "grid" | "circle") => void }) {
  return (
    <div className="seg array-kind" role="radiogroup" aria-label="Tipo de repetição">
      {([["grid", "Em grade"], ["circle", "Em círculo"]] as const).map(([k, label]) => (
        <button key={k} type="button" role="radio" aria-checked={kind === k} className="seg-b" onClick={() => k !== kind && onKind(k)}>{label}</button>
      ))}
    </div>
  );
}

export function GridDialog({ doc, selection, device, onKind, onDone, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [g, setG] = useState({ cols: 3, rows: 2, gapX: 2, gapY: 2 });
  const set = (p: Partial<typeof g>) => setG((o) => ({ ...o, ...p }));
  useEffect(() => { ref.current?.showModal(); }, []);

  const b = selectionBounds(doc, selection)!;
  const w = b.maxX - b.minX, h = b.maxY - b.minY;
  const dx = w + g.gapX, dy = h + g.gapY;
  const right = b.minX + (g.cols - 1) * dx + w, bottom = b.minY + (g.rows - 1) * dy + h;
  const total = g.cols * g.rows;

  const sel = new Set(selection);
  const pieces = doc.shapes.filter((s) => sel.has(s.id));
  const points = pieces.reduce((n, s) => n + s.polylines.reduce((k, p) => k + p.points.length, 0), 0);
  const problem = total < 2 ? "Use pelo menos 2 colunas ou 2 linhas."
    : (g.cols > 1 && dx < EPS) || (g.rows > 1 && dy < EPS) ? "Uma linha reta precisa de espaço, para as cópias não caírem uma em cima da outra."
    : pieces.length * total > MAX_SHAPES || points * total > MAX_POINTS ? "São cópias demais para esta peça. Use menos linhas ou colunas."
    : null;
  const outside = b.minX < -EPS || b.minY < -EPS || right > device.width_mm + EPS || bottom > device.height_mm + EPS;

  const fits = (from: number, size: number, gap: number, area: number) =>
    size + gap < EPS ? 1 : Math.min(MAX_SIDE, Math.max(1, Math.floor((area - from + gap + EPS) / (size + gap))));

  // miniatura: a área do aparelho e a caixa de cada peça
  const x0 = Math.min(0, b.minX), y0 = Math.min(0, b.minY);
  const vw = Math.max(device.width_mm, right) - x0, vh = Math.max(device.height_mm, bottom) - y0;

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="grid-h" onCancel={onCancel}>
      <h2 id="grid-h" className="dialog-h">Grade de cópias</h2>
      <div className="dialog-b stack">
        <ArrayKind kind="grid" onKind={onKind} />
        <p className="hint">Repete a seleção para a direita e para baixo. A peça original fica onde está e conta como a primeira.</p>
        <div className="row">
          <NumberField label="Colunas" unit="" value={g.cols} min={1} max={MAX_SIDE} decimals={0} onCommit={(v) => set({ cols: Math.round(v) })} />
          <NumberField label="Linhas" unit="" value={g.rows} min={1} max={MAX_SIDE} decimals={0} onCommit={(v) => set({ rows: Math.round(v) })} />
          <NumberField label="Espaço entre colunas" unit="mm" value={g.gapX} min={0} max={1000} decimals={2} onCommit={(v) => set({ gapX: v })} />
          <NumberField label="Espaço entre linhas" unit="mm" value={g.gapY} min={0} max={1000} decimals={2} onCommit={(v) => set({ gapY: v })} />
        </div>
        <button type="button" className="btn secondary grid-fill" title="Usa quantas colunas e linhas couberem da peça até o fim da área do aparelho"
          onClick={() => set({ cols: fits(b.minX, w, g.gapX, device.width_mm), rows: fits(b.minY, h, g.gapY, device.height_mm) })}>Preencher a área</button>
        <svg className="grid-mini" viewBox={`${x0} ${y0} ${vw} ${vh}`} aria-hidden>
          <rect className="area" x={0} y={0} width={device.width_mm} height={device.height_mm} />
          {!problem && Array.from({ length: total }, (_, i) => (
            <rect key={i} className={i ? "copy" : "first"} x={b.minX + (i % g.cols) * dx} y={b.minY + Math.floor(i / g.cols) * dy} width={Math.max(w, 0.5)} height={Math.max(h, 0.5)} />
          ))}
        </svg>
        <p className="muted small" role="status">{total} {total === 1 ? "peça" : "peças"}: {fmt(right - b.minX)} × {fmt(bottom - b.minY)} mm no total.</p>
        <div className="dialog-f">
          {(problem || outside) && <p role="alert" className={problem ? "notice error" : "warning-text"}>{problem ?? "A grade passa da área do aparelho."}</p>}
          <button type="button" className="btn secondary" onClick={onCancel}>Cancelar</button>
          <button type="button" className="btn primary" disabled={!!problem} onClick={() => onDone({ cols: g.cols, rows: g.rows, dx, dy })}>Criar cópias</button>
        </div>
      </div>
    </dialog>
  );
}
