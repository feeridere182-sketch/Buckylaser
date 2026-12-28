// Nomes e números (texto variável): a seleção é o modelo, e cada linha da lista vira uma peça.

import { useEffect, useMemo, useRef, useState } from "react";
import type { Bridge } from "../bridge";
import type { Device, Shape, TextAlign } from "../types";
import { type Doc, shapeBounds as boundsOf } from "../project";
import { type Batch, type Numbering, type Slot, type Source, MAX_PIECES, buildBatch, cachedRender, decodeList, numberText, parseList, roomFor, textsOf } from "../batch";
import { NumberField } from "./controls";
import { locale } from "../i18n";

export type BatchResult = { pieces: Shape[][]; cols: number; dx: number; dy: number };
type Props = { bridge: Bridge; doc: Doc; selection: string[]; device: Device; onDone: (r: BatchResult) => void; onCancel: () => void };

const EPS = 1e-6;
const MAX_PREVIEW_POINTS = 150_000;
const fmt = (v: number) => (Math.round(v * 10) / 10).toLocaleString(locale());
const short = (s: string) => { const one = s.replace(/\s+/g, " ").trim(); return one.length > 24 ? `${one.slice(0, 23)}…` : one; };

export function BatchDialog({ bridge, doc, selection, device, onDone, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLTextAreaElement>(null);
  // showModal põe o cursor no primeiro campo; quem abre esta janela quer escrever a lista
  useEffect(() => { ref.current?.showModal(); listRef.current?.focus(); }, []);
  const render = useMemo(() => cachedRender(bridge), [bridge]);
  const texts = useMemo(() => textsOf(doc, selection), [doc, selection]);

  const [list, setList] = useState("");
  // só o que a pessoa escolheu; o resto segue a lista (1º texto = 1ª coluna, 2º texto = 2ª coluna…)
  const [picked, setPicked] = useState<Record<string, Source>>({});
  const [widths, setWidths] = useState<Record<string, number>>(() => Object.fromEntries(texts.map((t) => [t.id, roomFor(doc, selection, t)])));
  const [anchor, setAnchor] = useState<TextAlign>("center");
  const [num, setNum] = useState<Numbering>({ start: 1, step: 1, digits: 3, before: "", after: "" });
  const [howMany, setHowMany] = useState(10);
  const [cols, setCols] = useState<number | null>(null); // null = quantas couberem
  const [gap, setGap] = useState({ x: 2, y: 2 });
  const [fileError, setFileError] = useState<string | null>(null);
  const [built, setBuilt] = useState<{ key: unknown; batch?: Batch; error?: string } | null>(null);

  const rows = useMemo(() => parseList(list), [list]);
  const nCols = Math.max(1, ...rows.map((r) => r.length));
  const slots: Slot[] = texts.map((t, i) => ({ id: t.id, source: picked[t.id] ?? (i < nCols ? i : "fixed"), maxWidth: widths[t.id] ?? 0 }));
  const usesList = slots.some((s) => typeof s.source === "number"), usesNumber = slots.some((s) => s.source === "number");
  const count = usesList ? rows.length : howMany;
  const problem = !usesList && !usesNumber ? "Escolha pelo menos um texto para trocar."
    : count > MAX_PIECES ? `São ${count} peças: faça no máximo ${MAX_PIECES} por vez.`
    : null;

  const key = JSON.stringify([slots, rows, count, num, anchor]);
  const ready = !problem && count > 0;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    const t = setTimeout(() => buildBatch(doc, selection, slots, rows, count, num, anchor, render)
      .then((batch) => { if (live) setBuilt({ key, batch }); })
      .catch((e) => { if (live) setBuilt({ key, error: String(e) }); }), 250);
    return () => { live = false; clearTimeout(t); };
  }, [key, ready, render]); // eslint-disable-line react-hooks/exhaustive-deps

  const fresh = ready && built?.key === key;
  const batch = ready ? built?.batch : undefined; // enquanto refaz, a prévia antiga continua na tela
  const left = batch ? Math.min(...batch.pieces.flat().map((s) => boundsOf(s).minX)) : 0;
  const top = batch ? Math.min(...batch.pieces.flat().map((s) => boundsOf(s).minY)) : 0;
  const dx = (batch?.width ?? 0) + gap.x, dy = (batch?.height ?? 0) + gap.y;
  const fits = (from: number, pitch: number, space: number, area: number) => Math.max(0, Math.floor((area - from + space + EPS) / pitch));
  const fitCols = batch ? fits(left, dx, gap.x, device.width_mm) : 1;
  const n = batch?.pieces.length ?? 0;
  const useCols = Math.max(1, Math.min(cols ?? fitCols, n || 1));
  const useRows = Math.ceil(n / useCols);
  const inArea = !batch || left < -EPS || top < -EPS ? 0 : Math.min(useCols, fitCols) * Math.min(useRows, fits(top, dy, gap.y, device.height_mm));
  const outside = !!batch && (useCols > fitCols || inArea < n);
  const w = useCols * dx - gap.x, h = useRows * dy - gap.y;

  const path = useMemo(() => {
    if (!batch || batch.pieces.flat().reduce((k, s) => k + s.polylines.reduce((j, p) => j + p.points.length, 0), 0) > MAX_PREVIEW_POINTS) return null;
    return batch.pieces.map((piece) => piece.map((s) => {
      const [a, b, c, d, e, f] = s.transform;
      return s.polylines.map((p) => "M" + p.points.map((q) => `${(a * q.x + c * q.y + e).toFixed(2)} ${(b * q.x + d * q.y + f).toFixed(2)}`).join("L") + (p.closed ? "Z" : "")).join("");
    }).join(""));
  }, [batch]);

  const openFile = async (f: File | undefined) => {
    if (!f) return;
    setFileError(null);
    if (/\.(xlsx?|ods)$/i.test(f.name)) { setFileError("Planilhas não abrem direto: copie as células e cole aqui, ou salve como CSV."); return; }
    if (f.size > 1_000_000) { setFileError("O arquivo é grande demais para uma lista."); return; }
    setList(decodeList(await f.arrayBuffer()));
  };
  const error = problem ?? fileError ?? (fresh ? built?.error : undefined);
  const setN = (p: Partial<Numbering>) => setNum((o) => ({ ...o, ...p }));
  const vx = Math.min(0, left), vy = Math.min(0, top);

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="batch-h" onCancel={(e) => { if (e.target === ref.current) onCancel(); }}>
      <h2 id="batch-h" className="dialog-h">Nomes e números</h2>
      <div className="dialog-b stack">
        <p className="hint">A seleção é o modelo: o app cria uma peça para cada nome ou número e troca só o texto.</p>

        <fieldset className="box">
          <legend>{texts.length === 1 ? "Texto que muda" : "Textos do modelo"}</legend>
          {slots.map((s, i) => (
            <div className="row" key={s.id}>
              <label className="f grow">
                <span>{`"${short(texts[i].text!.text)}" vira`}</span>
                <select value={String(s.source)} onChange={(e) => { const v = e.target.value; setPicked((o) => ({ ...o, [s.id]: v === "fixed" || v === "number" ? v : Number(v) })); }}>
                  {Array.from({ length: Math.max(nCols, typeof s.source === "number" ? s.source + 1 : 1) }, (_, c) => <option key={c} value={c}>{nCols > 1 || c > 0 ? `Lista, coluna ${c + 1}` : "Nome da lista"}</option>)}
                  <option value="number">Número em sequência</option>
                  {texts.length > 1 && <option value="fixed">Não muda</option>}
                </select>
              </label>
              {s.source !== "fixed" && (
                <NumberField label="Largura máxima" unit="mm" value={s.maxWidth} min={0} max={1000} decimals={1} onCommit={(v) => setWidths((o) => ({ ...o, [s.id]: v }))} />
              )}
            </div>
          ))}
          <div className="row">
            <label className="f">
              <span>Alinhar os textos</span>
              <select value={anchor} onChange={(e) => setAnchor(e.target.value as TextAlign)}>
                <option value="center">Pelo centro</option>
                <option value="left">Pela esquerda</option>
                <option value="right">Pela direita</option>
              </select>
            </label>
          </div>
          <p className="hint">Texto mais largo que o máximo é diminuído para caber. 0 = sem limite.</p>
        </fieldset>

        {usesList && (
          <div className="stack">
            <label className="f">
              <span>Lista (uma peça por linha)</span>
              <textarea className="text-area" rows={5} ref={listRef} value={list} placeholder={"Ana\nBruno\nÉrica"} onChange={(e) => { setFileError(null); setList(e.target.value); }} />
            </label>
            <div className="row">
              <button type="button" className="btn secondary" onClick={() => file.current?.click()}>Abrir lista…</button>
              <input ref={file} type="file" accept=".txt,.csv,.tsv" hidden aria-label="Arquivo da lista" onChange={(e) => { openFile(e.target.files?.[0]); e.target.value = ""; }} />
              <p className="hint grow">Dá para colar direto do Excel. Escrevendo à mão, separe as colunas com ponto e vírgula: Ana; Vendas.</p>
            </div>
          </div>
        )}

        {usesNumber && (
          <fieldset className="box">
            <legend>Número</legend>
            <div className="row">
              <NumberField label="Começa em" unit="" value={num.start} min={0} max={999_999_999} decimals={0} onCommit={(v) => setN({ start: Math.round(v) })} />
              <NumberField label="Soma" unit="" value={num.step} min={1} max={100_000} decimals={0} onCommit={(v) => setN({ step: Math.round(v) })} />
              <NumberField label="Dígitos" unit="" value={num.digits} min={1} max={12} decimals={0} onCommit={(v) => setN({ digits: Math.round(v) })} />
              {!usesList && <NumberField label="Quantas peças" unit="" value={howMany} min={1} max={MAX_PIECES} decimals={0} onCommit={(v) => setHowMany(Math.round(v))} />}
            </div>
            <div className="row">
              <label className="f"><span>Escrever antes</span><input className="text" value={num.before} maxLength={40} placeholder="Nº " onChange={(e) => setN({ before: e.target.value })} /></label>
              <label className="f"><span>Escrever depois</span><input className="text" value={num.after} maxLength={40} onChange={(e) => setN({ after: e.target.value })} /></label>
            </div>
            <p className="hint">{`Fica assim: ${numberText(num, 0)}, ${numberText(num, 1)}, ${numberText(num, 2)}…`}</p>
          </fieldset>
        )}

        <fieldset className="box">
          <legend>Posição das peças</legend>
          <div className="row">
            <NumberField label="Colunas" unit="" value={useCols} min={1} max={MAX_PIECES} decimals={0} onCommit={(v) => setCols(Math.round(v))} />
            <NumberField label="Espaço entre colunas" unit="mm" value={gap.x} min={0} max={1000} decimals={2} onCommit={(v) => setGap((o) => ({ ...o, x: v }))} />
            <NumberField label="Espaço entre linhas" unit="mm" value={gap.y} min={0} max={1000} decimals={2} onCommit={(v) => setGap((o) => ({ ...o, y: v }))} />
          </div>
          {cols !== null && <button type="button" className="btn secondary grid-fill" onClick={() => setCols(null)}>Usar quantas colunas couberem</button>}
        </fieldset>

        <svg className="grid-mini" viewBox={`${vx} ${vy} ${Math.max(device.width_mm, left + w) - vx} ${Math.max(device.height_mm, top + h) - vy}`} aria-hidden>
          <rect className="area" x={0} y={0} width={device.width_mm} height={device.height_mm} />
          {batch?.pieces.map((_, i) => {
            const x = (i % useCols) * dx, y = Math.floor(i / useCols) * dy;
            return path ? <path key={i} className="piece" d={path[i]} transform={`translate(${x} ${y})`} />
              : <rect key={i} className="copy" x={left + x} y={top + y} width={batch.width} height={batch.height} />;
          })}
        </svg>
        <p className="muted small" role="status">
          {!ready ? (problem ? "" : "Escreva ou cole a lista para ver as peças.")
            : !fresh ? "Montando as peças…"
            : batch ? `${n} ${n === 1 ? "peça" : "peças"}: ${fmt(w)} × ${fmt(h)} mm no total.${batch.shrunk ? ` ${batch.shrunk} ${batch.shrunk === 1 ? "texto diminuído" : "textos diminuídos"} para caber.` : ""}` : ""}
        </p>
        <div className="dialog-f">
          {(error || (fresh && outside)) && (
            <p role="alert" className={error ? "notice error" : "warning-text"}>
              {error ?? (inArea > 0 ? `Só ${inArea} de ${n} peças ficam dentro da área do aparelho. Diminua o espaço ou faça a lista em partes.` : "As peças passam da área do aparelho. Mova o modelo para o canto de cima, à esquerda.")}
            </p>
          )}
          <button type="button" className="btn secondary" onClick={onCancel}>Cancelar</button>
          <button type="button" className="btn primary" disabled={!fresh || !batch || !!problem} onClick={() => batch && onDone({ pieces: batch.pieces, cols: useCols, dx, dy })}>Criar peças</button>
        </div>
      </div>
    </dialog>
  );
}
