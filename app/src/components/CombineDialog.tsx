// Combinar formas: unir numa peça só, recortar, ficar com a parte em comum ou fazer um contorno em volta.

import { useEffect, useMemo, useRef, useState } from "react";
import type { Bridge } from "../bridge";
import { type Combined, type CombineOp, LAYER_COUNT, type Polyline, type Shape } from "../types";
import { type Doc, selectionBounds } from "../project";
import { NumberField } from "./controls";
import { locale } from "../i18n";

export type CombineResult = { polylines: Polyline[]; layer: number; keep: boolean };
type Kind = CombineOp["op"];
type Props = { bridge: Bridge; doc: Doc; selection: string[]; onDone: (r: CombineResult) => void; onCancel: () => void };

const HINTS: Record<Kind, string> = {
  union: "Formas que se encostam viram uma peça só, sem linhas de corte no meio. Bom para letra cursiva.",
  subtract: "A forma maior perde a parte coberta pelas outras.",
  intersect: "Fica só o pedaço que todas as formas cobrem.",
  outline: "Cria uma linha em volta da arte, para cortar uma borda ou uma base. A arte original fica.",
};
const fmt = (v: number) => (Math.round(v * 10) / 10).toLocaleString(locale());
const toPath = (lines: Polyline[], t: Shape["transform"] = [1, 0, 0, 1, 0, 0]) =>
  lines.map((p) => "M" + p.points.map((q) => `${(t[0] * q.x + t[2] * q.y + t[4]).toFixed(3)} ${(t[1] * q.x + t[3] * q.y + t[5]).toFixed(3)}`).join("L") + (p.closed ? "Z" : "")).join("");

export function CombineDialog({ bridge, doc, selection, onDone, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const shapes = useMemo(() => { const sel = new Set(selection); return doc.shapes.filter((s) => sel.has(s.id) && !s.measure); }, [doc, selection]);
  const [kind, setKind] = useState<Kind>(shapes.length > 1 ? "union" : "outline");
  const [side, setSide] = useState<"out" | "in">("out");
  const [distance, setDistance] = useState(3);
  const [round, setRound] = useState(true);
  const [fillHoles, setFillHoles] = useState(true);
  const [built, setBuilt] = useState<{ op: CombineOp; result?: Combined; error?: string } | null>(null);

  const op = useMemo<CombineOp>(() => (kind === "outline"
    ? { op: "outline", distance_mm: side === "out" ? distance : -distance, round, fill_holes: side === "out" && fillHoles }
    : { op: kind }), [kind, side, distance, round, fillHoles]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => bridge.combineShapes(shapes, op)
      .then((result) => { if (live) setBuilt({ op, result }); })
      .catch((e) => { if (live) setBuilt({ op, error: String(e) }); }), 150);
    return () => { live = false; clearTimeout(t); };
  }, [bridge, shapes, op]);

  const fresh = built?.op === op;
  const result = built?.result; // enquanto refaz, a prévia antiga continua na tela
  const box = selectionBounds({ layers: [], shapes: [{ id: "r", layer: 0, transform: [1, 0, 0, 1, 0, 0], polylines: result?.polylines ?? [], hidden: false }] }, ["r"])!;
  const art = selectionBounds(doc, selection)!;
  const x0 = Math.min(art.minX, box.minX), y0 = Math.min(art.minY, box.minY), x1 = Math.max(art.maxX, box.maxX), y1 = Math.max(art.maxY, box.maxY);
  const pad = Math.max(x1 - x0, y1 - y0) * 0.04 || 1;

  // o contorno vai para uma camada livre: quase sempre é o corte, com outra potência
  const layer = useMemo(() => {
    const base = shapes[result?.base ?? 0]?.layer ?? 0;
    if (kind !== "outline") return base;
    const used = new Set(doc.shapes.map((s) => s.layer));
    return Array.from({ length: LAYER_COUNT }, (_, i) => i).find((i) => !used.has(i)) ?? base;
  }, [doc, shapes, kind, result]);
  const hasText = kind !== "outline" && shapes.some((s) => s.text);
  const many = (result?.pieces ?? 0) > 1;

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="comb-h" onCancel={onCancel}>
      <h2 id="comb-h" className="dialog-h">Combinar formas</h2>
      <div className="dialog-b stack">
        <label className="f">
          <span>O que fazer</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            <option value="union">Unir em uma peça só</option>
            <option value="subtract" disabled={shapes.length < 2}>Recortar uma forma com a outra</option>
            <option value="intersect" disabled={shapes.length < 2}>Só a parte em comum</option>
            <option value="outline">Contorno em volta</option>
          </select>
        </label>
        <p className="hint">{HINTS[kind]}{hasText && " O texto vira desenho: depois não dá mais para mudar as palavras."}</p>

        {kind === "outline" && (
          <fieldset className="box">
            <legend>Contorno</legend>
            <div className="row">
              <NumberField label="Distância" unit="mm" value={distance} min={0.01} max={100} step={0.5} decimals={2} onCommit={setDistance} />
              <label className="f">
                <span>Lado</span>
                <select value={side} onChange={(e) => setSide(e.target.value as typeof side)}>
                  <option value="out">Por fora</option>
                  <option value="in">Por dentro</option>
                </select>
              </label>
              <label className="f">
                <span>Cantos</span>
                <select value={round ? "round" : "sharp"} onChange={(e) => setRound(e.target.value === "round")}>
                  <option value="round">Arredondados</option>
                  <option value="sharp">Vivos</option>
                </select>
              </label>
            </div>
            {side === "out" && <label className="check"><input type="checkbox" checked={fillHoles} onChange={(e) => setFillHoles(e.target.checked)} /> Tampar os furos (base inteira)</label>}
            <p className="hint">{`O contorno entra na camada ${String(layer).padStart(2, "0")}, para você escolher a potência de corte dele.`}</p>
          </fieldset>
        )}

        <svg className="grid-mini" viewBox={`${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`} aria-hidden>
          {result && !(fresh && built?.error) && <path className="result" d={toPath(result.polylines)} />}
          {shapes.map((s) => <path key={s.id} className="before" d={toPath(s.polylines, s.transform)} />)}
        </svg>
        <p className="muted small" role="status">
          {!fresh ? "Calculando…" : result ? `${result.pieces} ${many ? "peças separadas" : "peça"}: ${fmt(box.maxX - box.minX)} × ${fmt(box.maxY - box.minY)} mm.${
            many && kind === "outline" && side === "out" ? " Aumente a distância para juntar tudo." : many && kind === "union" ? " As que não se encostam continuam separadas: aproxime ou use o contorno." : ""}` : ""}
        </p>
        <div className="dialog-f">
          {fresh && built?.error && <p role="alert" className="notice error">{built.error.charAt(0).toUpperCase() + built.error.slice(1)}.</p>}
          <button type="button" className="btn secondary" onClick={onCancel}>Cancelar</button>
          <button type="button" className="btn primary" disabled={!fresh || !result} onClick={() => result && onDone({ polylines: result.polylines, layer, keep: kind === "outline" })}>
            {kind === "outline" ? "Criar contorno" : "Aplicar"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
