// S15 Traçar imagem: as partes escuras (ou claras) de um logo ou desenho viram linhas fechadas.

import { useEffect, useMemo, useRef, useState } from "react";
import type { Bridge } from "../bridge";
import { LAYER_COUNT, type Shape, type Traced, type TraceOptions } from "../types";
import { layerModes, type Doc, shapeBounds } from "../project";
import { bitmapOf } from "../image";
import { SliderField, NumberField } from "./controls";
import type { CombineResult } from "./CombineDialog";
import { locale } from "../i18n";

type Props = { bridge: Bridge; doc: Doc; shape: Shape; onDone: (r: CombineResult) => void; onCancel: () => void };
const fmt = (v: number) => (Math.round(v * 10) / 10).toLocaleString(locale());

export function TraceDialog({ bridge, doc, shape, onDone, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const img = shape.image!;
  const photo = useMemo(() => bitmapOf(img).toDataURL(), [img]);
  // sem tom escolhido, o núcleo acha o que melhor separa o desenho do fundo
  const [opts, setOpts] = useState<TraceOptions>({ threshold_pct: null, light: false, smooth: 3, speck_mm: 0.3 });
  const [keep, setKeep] = useState(false);
  const [built, setBuilt] = useState<{ opts: TraceOptions; result?: Traced; error?: string } | null>(null);
  const [found, setFound] = useState(50); // último tom usado, para o controle mostrar
  const set = (p: Partial<TraceOptions>) => setOpts((o) => ({ ...o, ...p }));

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => bridge.traceImage(shape, opts)
      .then((result) => { if (live) { setBuilt({ opts, result }); setFound(result.threshold_pct); } })
      .catch((e) => { if (live) setBuilt({ opts, error: String(e) }); }), 150);
    return () => { live = false; clearTimeout(t); };
  }, [bridge, shape, opts]);

  const fresh = built?.opts === opts;
  const result = built?.result; // enquanto refaz, a prévia antiga continua na tela
  const path = useMemo(() => result?.polylines.map((p) => "M" + p.points.map((q) => `${q.x.toFixed(3)} ${q.y.toFixed(3)}`).join("L") + "Z").join("") ?? "", [result]);
  const size = useMemo(() => (result ? shapeBounds({ id: "", layer: 0, transform: [1, 0, 0, 1, 0, 0], polylines: result.polylines, hidden: false }) : null), [result]);
  const box = shapeBounds(shape);
  const w = box.maxX - box.minX, h = box.maxY - box.minY, pad = Math.max(w, h) * 0.02;

  // as linhas vão para uma camada livre: a da imagem está no modo Imagem e não corta
  const layer = useMemo(() => {
    const used = new Set(doc.shapes.map((s) => s.layer));
    return Array.from({ length: LAYER_COUNT }, (_, i) => i).find((i) => !used.has(i))
      ?? doc.layers.find((l) => layerModes(l).some((m) => m !== "image"))?.index ?? LAYER_COUNT - 1;
  }, [doc]);

  return (
    <dialog ref={ref} className="dialog img-dialog" aria-labelledby="trace-h" onCancel={onCancel}>
      <h2 id="trace-h" className="dialog-h">Traçar imagem</h2>
      <div className="dialog-b stack">
        <p className="hint">Transforma um logo ou desenho em linhas de corte. Foto não fica boa assim: para foto, grave a própria imagem.</p>
        <svg className="grid-mini trace" viewBox={`${box.minX - pad} ${box.minY - pad} ${w + 2 * pad} ${h + 2 * pad}`} role="img" aria-label="Linhas por cima da imagem" aria-busy={!fresh}>
          <image href={photo} width={img.width_mm} height={img.height_mm} preserveAspectRatio="none" transform={`matrix(${shape.transform.join(" ")})`} opacity={0.35} />
          {result && <path className="result" d={path} />}
        </svg>
        <p className="muted small" role="status">
          {!fresh ? "Calculando…" : result && size
            ? `${result.pieces} ${result.pieces === 1 ? "peça" : "peças"}: ${fmt(size.maxX - size.minX)} × ${fmt(size.maxY - size.minY)} mm. As linhas entram na camada ${String(layer).padStart(2, "0")}.` : ""}
        </p>
        <SliderField label={opts.light ? "Pegar tons mais claros que" : "Pegar tons até"} unit="%" min={1} max={99} step={1} value={opts.threshold_pct ?? found} onChange={(v) => set({ threshold_pct: v })} />
        <SliderField label="Suavidade" unit="" min={0} max={10} step={0.5} decimals={1} value={opts.smooth} onChange={(v) => set({ smooth: v })} />
        <NumberField label="Ignorar manchas menores que" unit="mm" min={0} max={50} step={0.1} decimals={2} value={opts.speck_mm} onCommit={(v) => set({ speck_mm: v })} />
        <label className="check"><input type="checkbox" checked={opts.light} onChange={(e) => set({ light: e.target.checked, threshold_pct: null })} /> Traçar as partes claras (desenho claro em fundo escuro)</label>
        <label className="check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Manter a imagem também (ela continua sendo gravada)</label>
        <p className="hint">No tom, 0 é preto e 100 é branco. Um traço fino vira duas linhas, uma de cada lado: para gravar ele cheio, ponha a camada em Preenchimento.</p>
        <div className="dialog-f">
          {fresh && built?.error && <p role="alert" className="notice error">{built.error.charAt(0).toUpperCase() + built.error.slice(1)}.</p>}
          <button type="button" className="btn secondary" onClick={onCancel}>Cancelar</button>
          <button type="button" className="btn primary" disabled={!fresh || !result} onClick={() => result && onDone({ polylines: result.polylines, layer, keep })}>Criar linhas</button>
        </div>
      </div>
    </dialog>
  );
}
