// Limpar linhas: mostra o que vai ser apagado, juntado e fechado antes de aplicar.

import { useEffect, useMemo, useRef, useState } from "react";
import type { Pt, Shape } from "../types";
import { type Doc, selectionBounds } from "../project";
import { cleanup } from "../cleanup";
import { NumberField } from "./controls";

type Props = { doc: Doc; selection: string[]; onDone: (shapes: Shape[]) => void; onCancel: () => void };
const toPath = (lines: Pt[][]) => lines.map((l) => "M" + l.map((q) => `${q.x.toFixed(3)} ${q.y.toFixed(3)}`).join("L")).join("");
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function CleanupDialog({ doc, selection, onDone, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const [duplicates, setDuplicates] = useState(true);
  const [join, setJoin] = useState(true);
  const [gap, setGap] = useState(0.2);
  const r = useMemo(() => cleanup(doc, selection, { duplicates, join, gap_mm: gap }), [doc, selection, duplicates, join, gap]);
  const art = useMemo(() => {
    const sel = new Set(selection);
    return doc.shapes.filter((s) => !s.image && !s.hidden && (!sel.size || sel.has(s.id)));
  }, [doc, selection]);
  const artPath = useMemo(() => art.map((s) => {
    const [a, b, c, d, e, f] = s.transform;
    return toPath(s.polylines.filter((p) => p.points.length).map((p) => (p.closed ? [...p.points, p.points[0]] : p.points).map((q) => ({ x: a * q.x + c * q.y + e, y: b * q.x + d * q.y + f }))));
  }).join(""), [art]);
  const box = (art.length && selectionBounds(doc, art.map((s) => s.id))) || { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  const w = box.maxX - box.minX, h = box.maxY - box.minY, pad = Math.max(w, h) * 0.05 || 1;

  const nothing = !r.removed && !r.joined && !r.closed;
  const did = [
    r.removed && `${count(r.removed, "linha repetida sai", "linhas repetidas saem")}`,
    r.joined && `${count(r.joined, "emenda feita", "emendas feitas")}`,
    r.closed && `${count(r.closed, "desenho passa a fechar", "desenhos passam a fechar")}`,
  ].filter(Boolean).join(", ");
  const ends = r.openEnds.length;

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="clean-h" onCancel={onCancel}>
      <h2 id="clean-h" className="dialog-h">Limpar linhas</h2>
      <div className="dialog-b stack">
        <p className="hint">{selection.length ? "Vale para as formas selecionadas." : "Nada selecionado: vale para o projeto todo."} Cada camada é limpa sozinha, e as imagens não mudam.</p>
        <label className="check"><input type="checkbox" checked={duplicates} onChange={(e) => setDuplicates(e.target.checked)} /> Apagar linhas repetidas, para o laser não passar duas vezes no mesmo lugar</label>
        <label className="check"><input type="checkbox" checked={join} onChange={(e) => setJoin(e.target.checked)} /> Juntar pontas soltas e fechar os desenhos</label>
        <NumberField label="Juntar pontas a até" unit="mm" min={0.01} max={10} step={0.1} decimals={2} value={gap} disabled={!join} onCommit={setGap} />
        <svg className="grid-mini" viewBox={`${box.minX - pad} ${box.minY - pad} ${w + 2 * pad} ${h + 2 * pad}`} aria-hidden>
          <path className="line" d={artPath} />
          <path className="changed" d={toPath(r.changedLines)} />
          <path className="gone" d={toPath(r.removedLines)} />
          <path className="ends" d={r.openEnds.map((q) => `M${q.x.toFixed(3)} ${q.y.toFixed(3)}h0`).join("")} />
        </svg>
        <p className="muted small" role="status">
          {nothing ? "Nada para limpar com esses ajustes." : `${did}.`}
          {ends > 0 && ` ${count(ends, "ponta continua solta", "pontas continuam soltas")} (bolinhas na prévia).`}
        </p>
        <p className="hint">Na prévia: vermelho tem cópia por cima e fica só uma vez; azul foi emendado ou fechado. Só saem linhas inteiras repetidas; peças vizinhas que dividem um pedaço da borda ficam como estão.</p>
        <div className="dialog-f">
          <button type="button" className="btn secondary" onClick={onCancel}>Cancelar</button>
          <button type="button" className="btn primary" disabled={nothing} onClick={() => onDone(r.shapes)}>Limpar</button>
        </div>
      </div>
    </dialog>
  );
}
