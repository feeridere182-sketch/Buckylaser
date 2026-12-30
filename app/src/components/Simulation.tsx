// A simulação sobre a área de trabalho: o que a cabeça já gravou, onde ela está, e a barra para
// rodar, parar e arrastar no tempo. Durante um trabalho, o mesmo rastro segue a máquina de verdade.
// Fica em telas próprias, por cima do desenho: numa, os trechos prontos, pintados uma vez só; noutra, o
// pedaço do trecho de agora, refeito a cada quadro (emendar pedacinhos deixaria a linha com nós).

import { useCallback, useEffect, useRef, useState } from "react";
import type { Pt, RasterPreview } from "../types";
import { done, headAt, indexAt, STRIDE, totalSeconds, track } from "../sim";
import { rasterCanvas } from "../raster";
import { Icon } from "./Icon";

/** O trabalho rodando agora na máquina (ou no simulador). */
export type Live = {
  id: string;
  /** Onde a cabeça está, em coordenadas do desenho; null = não dá para saber. */
  at: Pt | null;
  running: boolean;
  /** Linhas confirmadas, de 0 a 1: serve quando a posição não é conhecida. */
  part: number;
};
type View = { zoom: number; panX: number; panY: number };
type Props = {
  view: View;
  size: { w: number; h: number };
  segments: number[];
  rasters: RasterPreview[];
  live: Live | null;
  /** O último trabalho chegou ao fim: o desenho fica todo gravado. */
  finished: string | null;
  /** A máquina está ocupada com outra coisa: a barra some. */
  busy: boolean;
  travel: boolean;
  onTravel: (v: boolean) => void;
  startBar: boolean;
  onStartBar: () => void;
  /** Muda quando o tema claro ou escuro muda. */
  theme: boolean;
};

const SPEED_KEY = "laser.simulacaoRapidez";
const SPEEDS: [number, string][] = [[1, "1×"], [5, "5×"], [20, "20×"], [0, "Máx."]];
const MAX_SECONDS = 10; // no "Máx.", o trabalho inteiro passa nesse tempo
const AHEAD_S = 0.25; // entre dois relatórios da máquina, o rastro segue sozinho no máximo isso

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const clock = (s: number) => {
  const v = Math.floor(s + 1e-6), mm = Math.floor(v / 60), two = (n: number) => String(n).padStart(2, "0");
  return mm >= 60 ? `${Math.floor(mm / 60)}:${two(mm % 60)}:${two(v % 60)}` : `${mm}:${two(v % 60)}`;
};

export function Simulation({ view, size, segments, rasters, live, finished, busy, travel, onTravel, startBar, onStartBar, theme }: Props) {
  const total = totalSeconds(segments);
  const canvas = useRef<HTMLCanvasElement>(null), tip = useRef<HTMLCanvasElement>(null), head = useRef<HTMLDivElement>(null);
  const time = useRef(0);
  /** Quantos trechos inteiros já estão na tela. */
  const painted = useRef(0);
  const [shown, setShown] = useState(0);
  const [playing, setPlaying] = useState(() => !live && !busy && !matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [speed, setSpeedState] = useState(() => { const v = Number(localStorage.getItem(SPEED_KEY) ?? 5); return SPEEDS.some(([s]) => s === v) ? v : 5; });
  const setSpeed = (v: number) => { localStorage.setItem(SPEED_KEY, String(v)); setSpeedState(v); };

  const color = useRef("");
  /** Pinta os trechos `from` até antes de `to`, só até o instante `b`. */
  const burn = useCallback((c: HTMLCanvasElement, from: number, to: number, b: number) => {
    const g = c.getContext("2d")!, { zoom, panX, panY } = view;
    const X = (x: number) => panX + x * zoom, Y = (y: number) => panY + y * zoom;
    g.strokeStyle = color.current;
    g.lineWidth = 2.5;
    g.lineCap = "round";
    g.beginPath();
    // linhas de imagem inteiras e vizinhas saem numa pintada só
    let band: { r: RasterPreview; x0: number; x1: number; y0: number; y1: number } | null = null;
    const flush = () => {
      if (!band) return;
      const { r, x0, x1, y0, y1 } = band, c = r.cell_mm;
      const i0 = Math.max(0, Math.floor((x0 - r.x) / c + 0.001)), i1 = Math.min(r.cols, Math.ceil((x1 - r.x) / c - 0.001));
      const j0 = Math.max(0, Math.floor((y0 - r.y) / c + 0.001)), j1 = Math.min(r.rows, Math.floor((y1 - r.y) / c + 0.001) + 1);
      if (i1 > i0 && j1 > j0) g.drawImage(rasterCanvas(r, color.current), i0, j0, i1 - i0, j1 - j0, X(r.x + i0 * c), Y(r.y + j0 * c), (i1 - i0) * c * zoom, (j1 - j0) * c * zoom);
      band = null;
    };
    g.imageSmoothingEnabled = false;
    for (let i = from; i < to; i++) {
      const k = i * STRIDE, kind = segments[k + 4];
      if (kind === 1) continue;
      const f1 = done(segments, i, b), x0 = segments[k], y0 = segments[k + 1];
      if (f1 <= 0) continue;
      const x1 = segments[k] + (segments[k + 2] - segments[k]) * f1, y1 = segments[k + 1] + (segments[k + 3] - segments[k + 1]) * f1;
      if (kind === 0) { g.moveTo(X(x0), Y(y0)); g.lineTo(X(x1), Y(y1)); continue; }
      const lo = Math.min(x0, x1), hi = Math.max(x0, x1), y = y1;
      const last: { r: RasterPreview; x0: number; x1: number; y0: number; y1: number } | null = band;
      if (last && y >= last.y0 && y - last.y1 <= last.r.cell_mm * 1.01) { last.x0 = Math.min(last.x0, lo); last.x1 = Math.max(last.x1, hi); last.y1 = y; continue; }
      flush();
      const r = rasters.find((q) => y >= q.y - 1e-3 && y <= q.y + q.rows * q.cell_mm + 1e-3 && (lo + hi) / 2 >= q.x - 1e-3 && (lo + hi) / 2 <= q.x + q.cols * q.cell_mm + 1e-3);
      if (r) band = { r, x0: lo, x1: hi, y0: y, y1: y };
    }
    flush();
    g.stroke();
  }, [segments, rasters, view]);

  const show = useCallback((t: number) => {
    const c = canvas.current, e = tip.current, h = head.current;
    if (!c || !e || !h) return;
    const i = indexAt(segments, t);
    if (i < painted.current) { c.getContext("2d")!.clearRect(0, 0, size.w, size.h); painted.current = 0; }
    if (i > painted.current) { burn(c, painted.current, i, t); painted.current = i; }
    e.getContext("2d")!.clearRect(0, 0, size.w, size.h);
    if (i < segments.length / STRIDE) burn(e, i, i + 1, t);
    const p = headAt(segments, t);
    h.hidden = !p;
    if (p) {
      h.style.transform = `translate(${view.panX + p.x * view.zoom}px, ${view.panY + p.y * view.zoom}px)`;
      h.dataset.on = String(p.on);
    }
    c.dataset.time = t.toFixed(2);
  }, [burn, segments, view, size]);

  const go = useCallback((t: number) => { time.current = t; show(t); setShown(t); }, [show]);

  // outra vista, outro tamanho ou outro plano: pinta de novo desde o começo
  const plan = useRef({ segments, total });
  useEffect(() => {
    const dpr = window.devicePixelRatio || 1;
    for (const c of [canvas.current!, tip.current!]) {
      c.width = size.w * dpr;
      c.height = size.h * dpr;
      c.getContext("2d")!.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    color.current = css("--color-preview-done");
    painted.current = 0;
    if (plan.current.segments !== segments) {
      // o desenho mudou: fica no mesmo ponto, em proporção
      time.current = plan.current.total > 0 ? Math.min(total, (time.current / plan.current.total) * total) : 0;
      plan.current = { segments, total };
      setShown(time.current);
    }
    show(time.current);
  }, [show, segments, total, size, theme]);

  // rodando na barra
  useEffect(() => {
    if (!playing || live || !total) return;
    let id = 0, last = performance.now(), told = 0;
    const rate = speed || Math.max(20, total / MAX_SECONDS);
    const step = (now: number) => {
      const t = Math.min(total, time.current + (Math.max(0, now - last) / 1000) * rate);
      last = now;
      time.current = t;
      show(t);
      if (t >= total) { setShown(t); setPlaying(false); return; }
      if (now - told > 100) { told = now; setShown(t); }
      id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [playing, live, total, speed, show]);
  useEffect(() => { if (busy || live) setPlaying(false); }, [busy, live]);

  // seguindo a máquina
  const seen = useRef<{ id: string; t: number; now: number } | null>(null);
  useEffect(() => {
    if (!live) return;
    const now = performance.now();
    if (seen.current?.id !== live.id) { seen.current = { id: live.id, t: 0, now }; go(0); }
    const s = seen.current!;
    const t = live.at ? track(segments, s.t, live.at, s.t + 3 + ((now - s.now) / 1000) * 2) : Math.max(s.t, live.part * total);
    if (t !== null) { s.t = t; s.now = now; }
  }, [live, segments, total, go]);
  const following = !!live, moving = !!live?.running;
  useEffect(() => {
    if (!following) return;
    let id = 0;
    const step = () => {
      const s = seen.current;
      if (s) {
        const t = Math.min(total, s.t + (moving && s.t > 0 ? Math.min(AHEAD_S, (performance.now() - s.now) / 1000) : 0));
        if (t > time.current) { time.current = t; show(t); }
      }
      id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [following, moving, total, show]);
  useEffect(() => { if (!live && finished && finished === seen.current?.id) go(total); else if (!live) setShown(time.current); }, [live, finished, total, go]);

  const ended = shown >= total - 1e-6;
  const toggle = () => { if (!playing && ended) go(0); setPlaying(!playing); };
  return (
    <>
      <canvas ref={canvas} className="sim-trail" style={{ width: size.w, height: size.h }} data-testid="rastro" aria-hidden />
      <canvas ref={tip} className="sim-trail" style={{ width: size.w, height: size.h }} aria-hidden />
      <div ref={head} className="sim-head" aria-hidden hidden><i /></div>
      {(live || !busy) && total > 0 && (
        <div className={`sim-bar${live ? " small" : ""}`} role="group" aria-label="Simulação do trabalho">
          {!live && (
            <div className="sim-row">
              <button type="button" className="btn primary" onClick={toggle}><Icon name={playing ? "pause" : "play"} />{playing ? "Pausar simulação" : ended ? "Ver de novo" : "Ver simulação"}</button>
              <input type="range" min={0} max={total} step={total / 1000} value={shown} aria-label="Ponto da simulação" aria-valuetext={`${clock(shown)} de ${clock(total)}`} onChange={(e) => go(Math.min(total, Number(e.target.value)))} />
              <span className="mono sim-clock">{`${clock(shown)} de ${clock(total)}`}</span>
            </div>
          )}
          <div className="sim-row">
            {!live && (
              <div className="sim-speeds" role="group" aria-label="Rapidez da simulação">
                <span>Rapidez</span>
                {SPEEDS.map(([v, name]) => <button key={v} type="button" className="btn ghost sm" aria-pressed={speed === v} onClick={() => setSpeed(v)}>{name}</button>)}
              </div>
            )}
            <span className="sim-key"><i data-k="done" />Já gravou</span>
            <span className="sim-key"><i data-k="todo" />Falta</span>
            {!live && <label className="sim-key"><input type="checkbox" checked={travel} onChange={(e) => onTravel(e.target.checked)} />Movimentos sem gravar</label>}
            {!live && <button type="button" className="btn ghost sm" aria-pressed={startBar} onClick={onStartBar} title="Gravar só de um ponto em diante, para continuar um trabalho que parou">Começar no meio…</button>}
          </div>
        </div>
      )}
    </>
  );
}
