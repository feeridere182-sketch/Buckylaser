// S04 Workspace: canvas com a área da máquina, grade, formas por camada,
// seleção, arrasto, zoom e pan. Cores vêm dos tokens (CSS custom properties).

import { useCallback, useEffect, useRef, useState } from "react";
import type { Bounds, Device, PlanSummary, Polyline, Pt, RasterPreview, Shape } from "../types";
import type { Action, Doc } from "../project";
import { layerModes, selectionAngle, selectionBounds, shapeBounds, withGroups } from "../project";
import type { Drawn, Tool } from "../draw";
import { drawShape } from "../draw";
import { bitmapOf, fromB64 } from "../image";
import type { Box, Guide } from "../snap";
import { useKeys } from "../shortcuts";
import { Icon } from "./Icon";
import type { NodeAt } from "../nodes";
import { closePath, cutAt, deleteNode, edgeNear, insertNode, moveNode, nodeNear, toLocal, toWorld } from "../nodes";
import { snapBox, snapPoint, snapTargets } from "../snap";
import { locale } from "../i18n";

type View = { zoom: number; panX: number; panY: number }; // zoom = px por mm
type Props = {
  doc: Doc;
  selection: string[];
  device: Device;
  preview: PlanSummary | null;
  /** Onde o trabalho vai rodar com o Start From, em coordenadas do projeto. */
  jobBox?: Bounds | null;
  /** Origem do usuário, em coordenadas do projeto. */
  origin?: Pt | null;
  showPreview: boolean;
  head: { x: number; y: number } | null;
  /** Ferramenta ativa; fora de "select", arrastar desenha uma forma nova. */
  tool?: Tool;
  /** Lados do polígono. */
  sides?: number;
  /** Uma forma acabou de ser desenhada (o app volta para Selecionar). */
  onDrawn?: () => void;
  /** Terminou de editar nós (botão Pronto). */
  onNodesDone?: () => void;
  /** Ferramenta Texto: clicou em (x, y) mm, onde o texto novo vai começar. */
  onTextAt?: (p: Pt) => void;
  /** Duplo clique num texto ou numa imagem: editar. */
  onEdit?: (id: string) => void;
  dispatch: (a: Action) => void;
  onCursor: (p: { x: number; y: number } | null) => void;
};

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const layerColor = (i: number) => css(`--layer-${String(i).padStart(2, "0")}`);

// O preview de uma imagem: pontos na cor do corte, com a força do nível.
let rasterCache: { key: string; color: string; canvas: HTMLCanvasElement } | null = null;
function rasterCanvas(r: RasterPreview, color: string) {
  if (rasterCache?.key === r.levels && rasterCache.color === color) return rasterCache.canvas;
  const c = document.createElement("canvas");
  c.width = r.cols;
  c.height = r.rows;
  const g = c.getContext("2d")!;
  const out = g.createImageData(r.cols, r.rows);
  const probe = document.createElement("canvas").getContext("2d")!;
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [cr, cg, cb] = probe.getImageData(0, 0, 1, 1).data;
  fromB64(r.levels).forEach((v, i) => { out.data[i * 4] = cr; out.data[i * 4 + 1] = cg; out.data[i * 4 + 2] = cb; out.data[i * 4 + 3] = v; });
  g.putImageData(out, 0, 0);
  rasterCache = { key: r.levels, color, canvas: c };
  return c;
}

export function Workspace({ doc, selection, device, preview, showPreview, head, jobBox, origin, tool = "select", sides = 6, onDrawn, onNodesDone, onTextAt, onEdit, dispatch, onCursor }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ zoom: 2, panX: 40, panY: 40 });
  const [size, setSize] = useState({ w: 800, h: 600, measured: false });
  const drag = useRef<null | MoveDrag | { kind: "pan"; sx: number; sy: number; px: number; py: number } | { kind: "draw"; start: Pt; targets: Box[] } | ScaleDrag | RotateDrag | NodeDrag>(null);
  // forma sendo desenhada agora (ainda fora do projeto)
  const [draft, setDraft] = useState<Drawn | null>(null);
  // encaixe: linhas-guia do arrasto atual, e se está ligado
  const [guides, setGuides] = useState<Guide[]>([]);
  const [snapOn, setSnapOn] = useState(() => localStorage.getItem(SNAP_KEY) !== "0");
  const toggleSnap = () => { localStorage.setItem(SNAP_KEY, snapOn ? "0" : "1"); setSnapOn(!snapOn); };
  const [gridOn, setGridOn] = useState(() => localStorage.getItem(GRID_KEY) === "1");
  const toggleGrid = () => { localStorage.setItem(GRID_KEY, gridOn ? "0" : "1"); setGridOn(!gridOn); };
  /** Mesmo passo das linhas finas desenhadas. */
  const gridStep = view.zoom * 10 >= 6 ? 10 : 50;
  const snapping = snapOn || gridOn;
  const editing = tool === "nodes" && !showPreview;
  const drawing = tool !== "select" && tool !== "nodes" && !showPreview;
  // editar nós: a forma aberta e o ponto escolhido nela
  const [nodeId, setNodeId] = useState<string | null>(null);
  const [node, setNode] = useState<NodeAt | null>(null);
  useEffect(() => { setNode(null); setNodeId(tool === "nodes" ? selection.find((id) => doc.shapes.some((s) => s.id === id && !s.image)) ?? null : null); }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps
  const nodeShape = editing ? doc.shapes.find((s) => s.id === nodeId) ?? null : null;
  // Desfazer pode ter tirado o ponto que estava escolhido
  const picked = node && nodeShape?.polylines[node[0]]?.points[node[1]] ? node : null;
  const setPoints = (polylines: Polyline[] | null, next: NodeAt | null = null) => {
    if (!nodeShape || !polylines) return;
    dispatch({ type: "set_points", id: nodeShape.id, polylines, commit: true });
    setNode(next);
  };
  const [cursorStyle, setCursorStyle] = useState<string | undefined>(undefined);
  const spaceDown = useRef(false);
  const importKey = useKeys().import;
  const nodeKeys = useRef<(e: KeyboardEvent) => void>(() => {});

  const fit = useCallback(() => {
    const pad = 32, left = 88; // à esquerda ficam os botões Encaixe, Grade e Ajustar à tela
    const z = Math.min((size.w - left - pad) / device.width_mm, (size.h - pad * 2) / device.height_mm);
    setView({ zoom: z, panX: Math.max(left, (size.w - device.width_mm * z) / 2), panY: (size.h - device.height_mm * z) / 2 });
  }, [size, device.width_mm, device.height_mm]);

  useEffect(() => {
    const el = wrapRef.current!;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(100, e.contentRect.width), h: Math.max(100, e.contentRect.height), measured: true }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // enquadra quando o aparelho muda e na primeira medição real do espaço
  const measured = useRef(false);
  useEffect(fit, [device.id, device.width_mm, device.height_mm]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!measured.current && size.measured) { measured.current = true; fit(); } }, [size, fit]);

  const toMm = (cx: number, cy: number) => ({ x: (cx - view.panX) / view.zoom, y: (cy - view.panY) / view.zoom });

  // ---------- desenho ----------
  useEffect(() => {
    const c = canvasRef.current!;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    // ?cpu força o canvas por CPU: o navegador embutido de testes tem um defeito de GPU que some com traços finos
    const g = c.getContext("2d", { willReadFrequently: new URLSearchParams(location.search).has("cpu") })!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = css("--color-canvas");
    g.fillRect(0, 0, size.w, size.h);
    const { zoom, panX, panY } = view;
    const X = (x: number) => panX + x * zoom;
    const Y = (y: number) => panY + y * zoom;

    // área de trabalho e grade
    g.fillStyle = css("--color-work-area");
    g.fillRect(X(0), Y(0), device.width_mm * zoom, device.height_mm * zoom);
    const minor = gridStep;
    for (const [step, color] of [[minor, css("--color-grid-minor")], [minor * 5, css("--color-grid-major")]] as const) {
      g.strokeStyle = color;
      g.lineWidth = 1;
      g.beginPath();
      for (let x = 0; x <= device.width_mm + 1e-6; x += step) { g.moveTo(Math.round(X(x)) + 0.5, Y(0)); g.lineTo(Math.round(X(x)) + 0.5, Y(device.height_mm)); }
      for (let y = 0; y <= device.height_mm + 1e-6; y += step) { g.moveTo(X(0), Math.round(Y(y)) + 0.5); g.lineTo(X(device.width_mm), Math.round(Y(y)) + 0.5); }
      g.stroke();
    }
    g.strokeStyle = css("--color-work-area-edge");
    g.strokeRect(X(0) + 0.5, Y(0) + 0.5, device.width_mm * zoom, device.height_mm * zoom);

    // formas
    const layerOf = new Map(doc.layers.map((l) => [l.index, l]));
    g.lineWidth = 1.5;
    g.lineJoin = "round";
    for (const s of doc.shapes) {
      const l = layerOf.get(s.layer);
      if (s.hidden || (l && !l.show)) continue;
      g.globalAlpha = showPreview || (l && !l.output) ? 0.35 : 1;
      g.strokeStyle = layerColor(s.layer);
      const [a, b, cc, d, e, f] = s.transform;
      // Imagem: o bitmap no lugar, girado e esticado como a forma; o retângulo vem por cima.
      if (s.image && !showPreview) {
        g.save();
        g.transform(zoom * a, zoom * b, zoom * cc, zoom * d, panX + zoom * e, panY + zoom * f);
        g.drawImage(bitmapOf(s.image), 0, 0, s.image.width_mm, s.image.height_mm);
        g.restore();
      }
      const trace = (closedOnly: boolean) => {
        g.beginPath();
        for (const pl of s.polylines) {
          if (closedOnly && !pl.closed) continue;
          pl.points.forEach((p, i) => {
            const px = X(a * p.x + cc * p.y + e), py = Y(b * p.x + d * p.y + f);
            if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
          });
          if (pl.closed) g.closePath();
        }
      };
      // Preenchimento: a área que vai ser gravada aparece sombreada (par-ímpar, como no núcleo:
      // furos ficam vazios; linhas abertas não preenchem nada). No preview, as linhas de verdade.
      if (l && layerModes(l).includes("fill") && !showPreview) {
        const alpha = g.globalAlpha;
        g.globalAlpha = alpha * 0.45;
        g.fillStyle = layerColor(s.layer);
        trace(true);
        g.fill("evenodd");
        g.globalAlpha = alpha;
      }
      trace(false);
      g.stroke();
    }
    g.globalAlpha = 1;

    // preview: cortes e deslocamentos
    if (showPreview && preview) {
      // imagens: o que vai ser gravado, ponto a ponto
      g.imageSmoothingEnabled = false;
      for (const r of preview.rasters ?? []) {
        if (layerOf.get(r.layer)?.show === false) continue;
        g.drawImage(rasterCanvas(r, css("--color-preview-cut")), X(r.x), Y(r.y), r.cols * r.cell_mm * zoom, r.rows * r.cell_mm * zoom);
      }
      g.imageSmoothingEnabled = true;
      const segs = preview.segments;
      for (const kind of [1, 0]) {
        g.strokeStyle = kind === 0 ? css("--color-preview-cut") : css("--color-preview-rapid");
        g.setLineDash(kind === 1 ? [4, 4] : []);
        g.lineWidth = kind === 0 ? 1.5 : 1;
        g.beginPath();
        for (let i = 0; i < segs.length; i += 5) {
          if (segs[i + 4] !== kind) continue;
          g.moveTo(X(segs[i]), Y(segs[i + 1]));
          g.lineTo(X(segs[i + 2]), Y(segs[i + 3]));
        }
        g.stroke();
      }
      g.setLineDash([]);
    }

    // seleção
    const sb = selectionBounds(doc, selection);
    if (sb && !showPreview && !editing) {
      g.strokeStyle = css("--color-selection");
      g.lineWidth = 1.5;
      g.setLineDash([5, 4]);
      const x0 = X(sb.minX) - BOX_PAD, y0 = Y(sb.minY) - BOX_PAD, w = (sb.maxX - sb.minX) * zoom + BOX_PAD * 2, h = (sb.maxY - sb.minY) * zoom + BOX_PAD * 2;
      g.strokeRect(x0, y0, w, h);
      g.setLineDash([]);
      // alça de girar: um círculo acima do meio da borda de cima
      g.beginPath();
      g.moveTo(x0 + w / 2, y0);
      g.lineTo(x0 + w / 2, y0 - ROT_OFFSET);
      g.stroke();
      g.fillStyle = css("--color-handle");
      g.beginPath();
      g.arc(x0 + w / 2, y0 - ROT_OFFSET, 5, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      for (const [hx, hy] of HANDLES) {
        g.fillRect(x0 + w * hx - 3.5, y0 + h * hy - 3.5, 7, 7);
        g.strokeRect(x0 + w * hx - 3.5, y0 + h * hy - 3.5, 7, 7);
      }
    }

    // nós da forma aberta; o escolhido fica cheio
    if (nodeShape) {
      g.strokeStyle = css("--color-selection");
      g.lineWidth = 1.5;
      nodeShape.polylines.forEach((pl, k) => pl.points.forEach((p, i) => {
        const w = toWorld(nodeShape, p), on = picked?.[0] === k && picked[1] === i, r = on ? 5 : 3.5;
        const x = X(w.x), y = Y(w.y);
        if (x < -8 || y < -8 || x > size.w + 8 || y > size.h + 8) return;
        g.fillStyle = css(on ? "--color-selection" : "--color-handle");
        g.fillRect(x - r, y - r, r * 2, r * 2);
        g.strokeRect(x - r, y - r, r * 2, r * 2);
      }));
    }

    // guias do encaixe
    if (guides.length) {
      g.strokeStyle = css("--color-accent");
      g.lineWidth = 2;
      g.setLineDash([8, 4]);
      g.beginPath();
      for (const q of guides) {
        const at = Math.round(q.axis === "x" ? X(q.at) : Y(q.at)) + 0.5;
        if (q.axis === "x") { g.moveTo(at, Y(q.from) - 24); g.lineTo(at, Y(q.to) + 24); } else { g.moveTo(X(q.from) - 24, at); g.lineTo(X(q.to) + 24, at); }
      }
      g.stroke();
      g.setLineDash([]);
    }

    // forma sendo desenhada, com a medida ao lado
    if (draft) {
      g.strokeStyle = css("--color-selection");
      g.lineWidth = 1.5;
      g.beginPath();
      for (const pl of draft.polylines) {
        pl.points.forEach((p, i) => (i === 0 ? g.moveTo(X(draft.x + p.x), Y(draft.y + p.y)) : g.lineTo(X(draft.x + p.x), Y(draft.y + p.y))));
        if (pl.closed) g.closePath();
      }
      g.stroke();
      const label = `${fmt(draft.w)} × ${fmt(draft.h)} mm`;
      g.font = `12px ${css("--font-mono") || "monospace"}`;
      const tx = X(draft.x + draft.w) + 8, ty = Y(draft.y + draft.h) + 16;
      g.fillStyle = css("--color-surface");
      g.fillRect(tx - 4, ty - 12, g.measureText(label).width + 8, 17);
      g.fillStyle = css("--color-text");
      g.fillText(label, tx, ty);
    }

    // onde o trabalho vai cair (Start From)
    if (jobBox) {
      g.strokeStyle = css("--color-head");
      g.lineWidth = 1.5;
      g.setLineDash([6, 4]);
      g.strokeRect(X(jobBox.min.x), Y(jobBox.min.y), (jobBox.max.x - jobBox.min.x) * zoom, (jobBox.max.y - jobBox.min.y) * zoom);
      g.setLineDash([]);
    }

    // origem do usuário: uma cruz
    if (origin) {
      g.strokeStyle = css("--color-head");
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(X(origin.x) - 8, Y(origin.y)); g.lineTo(X(origin.x) + 8, Y(origin.y));
      g.moveTo(X(origin.x), Y(origin.y) - 8); g.lineTo(X(origin.x), Y(origin.y) + 8);
      g.stroke();
    }

    // cabeça do laser
    if (head) {
      g.fillStyle = css("--color-head");
      g.beginPath();
      g.arc(X(head.x), Y(head.y), 5, 0, Math.PI * 2);
      g.fill();
    }
  }, [doc, selection, device, view, size, preview, showPreview, head, jobBox, origin, draft, guides, editing, nodeShape, picked?.[0], picked?.[1]]);

  // ---------- interação ----------
  const hit = (mm: { x: number; y: number }) => {
    const tol = 5 / view.zoom;
    for (let i = doc.shapes.length - 1; i >= 0; i--) {
      const s = doc.shapes[i];
      const l = doc.layers.find((x) => x.index === s.layer);
      if (s.hidden || (l && !l.show)) continue;
      const b = shapeBounds(s);
      if (mm.x < b.minX - tol || mm.x > b.maxX + tol || mm.y < b.minY - tol || mm.y > b.maxY + tol) continue;
      const [a, bb, c, d, e, f] = s.transform;
      for (const pl of s.polylines) {
        const pts = pl.points.map((p) => ({ x: a * p.x + c * p.y + e, y: bb * p.x + d * p.y + f }));
        const ring = pl.closed ? [...pts, pts[0]] : pts;
        for (let k = 1; k < ring.length; k++) if (distToSeg(mm, ring[k - 1], ring[k]) <= tol) return s.id;
      }
      // texto: clicar em qualquer ponto da caixa seleciona (as letras são finas demais para acertar o contorno)
      if (s.text) return s.id;
      // imagem: clicar em qualquer ponto dela seleciona
      if (s.image) {
        const det = a * d - bb * c, X = mm.x - e, Y = mm.y - f;
        const lx = (d * X - c * Y) / det, ly = (-bb * X + a * Y) / det;
        if (lx >= 0 && ly >= 0 && lx <= s.image.width_mm && ly <= s.image.height_mm) return s.id;
      }
      // formas pequenas: clicar dentro da caixa também seleciona
      if ((b.maxX - b.minX) * view.zoom < 24 && (b.maxY - b.minY) * view.zoom < 24) return s.id;
    }
    return null;
  };

  /** Alça de redimensionar sob o ponteiro (coordenadas da tela), se houver. */
  const handleAt = (cx: number, cy: number): [number, number] | null => {
    const sb = selectionBounds(doc, selection);
    if (!sb || showPreview) return null;
    const x0 = view.panX + sb.minX * view.zoom - BOX_PAD, y0 = view.panY + sb.minY * view.zoom - BOX_PAD;
    const w = (sb.maxX - sb.minX) * view.zoom + BOX_PAD * 2, h = (sb.maxY - sb.minY) * view.zoom + BOX_PAD * 2;
    for (const [hx, hy] of HANDLES) {
      // linha reta: as alças do eixo sem medida não fazem nada
      if ((hx !== 0.5 && sb.maxX - sb.minX <= 0) || (hy !== 0.5 && sb.maxY - sb.minY <= 0)) continue;
      if (Math.abs(cx - (x0 + w * hx)) <= HANDLE_HIT && Math.abs(cy - (y0 + h * hy)) <= HANDLE_HIT) return [hx, hy];
    }
    return null;
  };

  const onRotateHandle = (cx: number, cy: number) => {
    const sb = selectionBounds(doc, selection);
    if (!sb || showPreview) return false;
    const hx = view.panX + ((sb.minX + sb.maxX) / 2) * view.zoom;
    const hy = view.panY + sb.minY * view.zoom - BOX_PAD - ROT_OFFSET;
    return Math.hypot(cx - hx, cy - hy) <= HANDLE_HIT + 2;
  };

  /** Onde a seleção (ou a forma nova) pode grudar agora. */
  const targetsFor = (moving: string[]) => {
    if (!snapOn) return [];
    const lo = toMm(0, 0), hi = toMm(size.w, size.h);
    return snapTargets(doc, moving, { w: device.width_mm, h: device.height_mm }, { minX: lo.x, minY: lo.y, maxX: hi.x, maxY: hi.y });
  };
  const snapTol = SNAP_PX / view.zoom, snapGrid = gridOn ? gridStep : undefined;
  /** Ponteiro ao desenhar, já encaixado. Com Shift a forma é que manda no tamanho, e o encaixe atrapalharia. */
  const drawPoint = (mm: Pt, targets: Box[], shift: boolean) => (snapping && !shift ? snapPoint(mm, targets, snapTol, snapGrid) : { p: mm, guides: [] });

  const onPointerDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const r = canvasRef.current!.getBoundingClientRect();
    const cx = e.clientX - r.left, cy = e.clientY - r.top;
    if (e.button === 1 || spaceDown.current) {
      drag.current = { kind: "pan", sx: cx, sy: cy, px: view.panX, py: view.panY };
      return;
    }
    if (e.button !== 0 || showPreview) return;
    const mm = toMm(cx, cy);
    if (tool === "text" && drawing) {
      // só depois que o clique terminar de mexer no foco, senão o campo da janela abre sem o cursor
      setTimeout(() => onTextAt?.(mm));
      return;
    }
    if (drawing) {
      const targets = targetsFor([]);
      drag.current = { kind: "draw", start: drawPoint(mm, targets, false).p, targets };
      return;
    }
    if (editing) {
      const at = nodeShape && nodeNear(nodeShape, mm, NODE_HIT / view.zoom);
      if (nodeShape && at) {
        const p = toWorld(nodeShape, nodeShape.polylines[at[0]].points[at[1]]);
        setNode(at);
        drag.current = { kind: "node", id: nodeShape.id, lines: nodeShape.polylines, at, start: mm, grab: { x: mm.x - p.x, y: mm.y - p.y }, targets: [...targetsFor([nodeShape.id]), ...(snapOn ? pointTargets(nodeShape, at) : [])], started: false };
        return;
      }
      setNode(null);
      // clicar noutra forma abre os nós dela
      const id = hit(mm);
      if (id && id !== nodeId && !doc.shapes.find((s) => s.id === id)?.image) { setNodeId(id); dispatch({ type: "select", ids: withGroups(doc, [id]) }); }
      return;
    }
    const sb = selectionBounds(doc, selection);
    if (sb && onRotateHandle(cx, cy)) {
      const c = { x: (sb.minX + sb.maxX) / 2, y: (sb.minY + sb.maxY) / 2 };
      drag.current = { kind: "rotate", cx: c.x, cy: c.y, start: visualAngle(c, mm), base: selectionAngle(doc, selection), applied: 0, started: false };
      return;
    }
    const hd = handleAt(cx, cy);
    if (hd && sb) {
      const [hx, hy] = hd;
      const px = hx === 0 ? sb.maxX : hx === 1 ? sb.minX : (sb.minX + sb.maxX) / 2;
      const py = hy === 0 ? sb.maxY : hy === 1 ? sb.minY : (sb.minY + sb.maxY) / 2;
      const corner = { x: hx === 0 ? sb.minX : hx === 1 ? sb.maxX : px, y: hy === 0 ? sb.minY : hy === 1 ? sb.maxY : py };
      drag.current = { kind: "scale", hx, hy, w: sb.maxX - sb.minX, h: sb.maxY - sb.minY, px, py, corner, grab: { x: mm.x - corner.x, y: mm.y - corner.y }, applied: { sx: 1, sy: 1 }, started: false, targets: targetsFor(selection) };
      return;
    }
    const id = hit(mm);
    if (id) {
      // Shift tira ou põe o objeto (ou o grupo inteiro dele) na seleção
      const unit = withGroups(doc, [id]);
      const ids = e.shiftKey ? (selection.includes(id) ? selection.filter((x) => !unit.includes(x)) : [...selection, ...unit]) : selection.includes(id) ? selection : unit;
      dispatch({ type: "select", ids });
      drag.current = { kind: "move", start: mm, box: null, targets: [], applied: { x: 0, y: 0 } };
    } else if (!e.shiftKey) {
      dispatch({ type: "select", ids: [] });
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const cx = e.clientX - r.left, cy = e.clientY - r.top;
    const mm = toMm(cx, cy);
    onCursor(mm);
    const d = drag.current;
    if (!d && editing) { setCursorStyle(nodeShape && nodeNear(nodeShape, mm, NODE_HIT / view.zoom) ? "move" : undefined); return; }
    if (d?.kind === "node") {
      if (!nodeShape || nodeShape.id !== d.id) return;
      if (!d.started) {
        if (Math.hypot(mm.x - d.start.x, mm.y - d.start.y) * view.zoom < DRAG_MIN) return;
        d.started = true;
        dispatch({ type: "begin_drag" });
      }
      const free = { x: mm.x - d.grab.x, y: mm.y - d.grab.y };
      const q = snapping && !e.ctrlKey && !e.metaKey ? snapPoint(free, d.targets, snapTol, snapGrid) : { p: free, guides: [] };
      setGuides(q.guides);
      dispatch({ type: "set_points", id: d.id, polylines: moveNode(d.lines, d.at, toLocal(nodeShape, q.p)), commit: false });
      return;
    }
    if (!d) { setCursorStyle(drawing ? (tool === "text" ? "text" : "crosshair") : onRotateHandle(cx, cy) ? "grab" : handleCursor(handleAt(cx, cy))); return; }
    if (d.kind === "draw") {
      const q = drawPoint(mm, d.targets, e.shiftKey);
      setGuides(q.guides);
      if (tool !== "select" && tool !== "text" && tool !== "nodes") setDraft(drawShape(tool, d.start, q.p, { shift: e.shiftKey, fromCenter: e.ctrlKey || e.metaKey }, sides));
      return;
    }
    if (d.kind === "rotate") {
      let deg = visualAngle({ x: d.cx, y: d.cy }, mm) - d.start;
      deg = ((deg + 540) % 360) - 180;
      // Shift: o ângulo final fica em passos de 15°
      if (e.shiftKey) {
        const base = Number.isFinite(d.base) ? d.base : 0;
        deg = Math.round((base + deg) / 15) * 15 - base;
      }
      if (Math.abs(deg - d.applied) < 1e-9) return;
      if (!d.started) { d.started = true; dispatch({ type: "begin_drag" }); }
      dispatch({ type: "rotate_selection", deg: deg - d.applied, cx: d.cx, cy: d.cy, commit: false });
      d.applied = deg;
      return;
    }
    if (d.kind === "scale") {
      const free = { x: mm.x - d.grab.x, y: mm.y - d.grab.y };
      const { sx, sy, guides: g } = snapping && !e.ctrlKey && !e.metaKey ? snapScale(d, free, !e.shiftKey, snapTol, snapGrid) : { ...scaleFor(d, free, !e.shiftKey), guides: [] };
      setGuides(g);
      if (sx === d.applied.sx && sy === d.applied.sy) return;
      if (!d.started) { d.started = true; dispatch({ type: "begin_drag" }); }
      dispatch({ type: "scale_selection", sx: sx / d.applied.sx, sy: sy / d.applied.sy, px: d.px, py: d.py, commit: false });
      d.applied = { sx, sy };
      return;
    }
    if (d.kind === "pan") setView((v) => ({ ...v, panX: d.px + cx - d.sx, panY: d.py + cy - d.sy }));
    else {
      let dx = mm.x - d.start.x, dy = mm.y - d.start.y;
      if (!d.box) {
        // um clique com a mão tremendo não pode mover a peça
        if (Math.hypot(dx, dy) * view.zoom < DRAG_MIN) return;
        const b = selectionBounds(doc, selection);
        if (!b) return;
        d.box = b;
        d.targets = targetsFor(selection);
        dispatch({ type: "begin_drag" });
      }
      const free = !snapping || e.ctrlKey || e.metaKey;
      const s = free ? null : snapBox({ minX: d.box.minX + dx, minY: d.box.minY + dy, maxX: d.box.maxX + dx, maxY: d.box.maxY + dy }, d.targets, snapTol, snapGrid);
      if (s) { dx += s.dx; dy += s.dy; }
      setGuides(s?.guides ?? []);
      dispatch({ type: "move_selection", dx: dx - d.applied.x, dy: dy - d.applied.y, commit: false });
      d.applied = { x: dx, y: dy };
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setGuides([]);
    if (d?.kind !== "draw" || tool === "select" || tool === "text" || tool === "nodes") return;
    const r = canvasRef.current!.getBoundingClientRect();
    const made = drawShape(tool, d.start, drawPoint(toMm(e.clientX - r.left, e.clientY - r.top), d.targets, e.shiftKey).p, { shift: e.shiftKey, fromCenter: e.ctrlKey || e.metaKey }, sides);
    setDraft(null);
    if (!made) return; // um clique sem arrastar não desenha nada
    dispatch({ type: "add_shape", polylines: made.polylines, x: made.x, y: made.y });
    onDrawn?.();
  };
  const onWheel = (e: React.WheelEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const cx = e.clientX - r.left, cy = e.clientY - r.top;
    const k = Math.exp(-e.deltaY * 0.0015);
    setView((v) => {
      const zoom = Math.min(200, Math.max(0.2, v.zoom * k));
      const f = zoom / v.zoom;
      return { zoom, panX: cx - (cx - v.panX) * f, panY: cy - (cy - v.panY) * f };
    });
  };

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isTyping(e) || document.querySelector("dialog[open]")) return;
      nodeKeys.current(e);
      if (e.code === "Space") spaceDown.current = true;
      if ((e.ctrlKey || e.metaKey) && e.key === "0") { e.preventDefault(); fit(); }
    };
    const up = (e: KeyboardEvent) => { if (e.code === "Space") spaceDown.current = false; };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, [fit]);

  // teclado sobre o nó escolhido: setas movem, Delete apaga
  nodeKeys.current = (e) => {
    if (!nodeShape || !picked || e.ctrlKey || e.metaKey) return;
    if (e.key === "Delete" || e.key === "Backspace") { setPoints(deleteNode(nodeShape.polylines, picked)); return; }
    const k = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    const step = ({ ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, -k], ArrowDown: [0, k] } as Record<string, [number, number]>)[e.key];
    if (!step) return;
    const p = toWorld(nodeShape, nodeShape.polylines[picked[0]].points[picked[1]]);
    setPoints(moveNode(nodeShape.polylines, picked, toLocal(nodeShape, { x: p.x + step[0], y: p.y + step[1] })), picked);
  };

  const sb = selectionBounds(doc, selection);
  const announce = sb
    ? `${selection.length} ${selection.length === 1 ? "objeto selecionado" : "objetos selecionados"}, ${(sb.maxX - sb.minX).toFixed(1)} × ${(sb.maxY - sb.minY).toFixed(1)} mm`
    : "Nenhum objeto selecionado";

  return (
    <div className="workspace" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        style={{ width: size.w, height: size.h, cursor: drawing ? (tool === "text" ? "text" : "crosshair") : cursorStyle }}
        data-view={`${view.zoom},${view.panX},${view.panY}`}
        role="img"
        aria-label={`Área de trabalho de ${device.width_mm} × ${device.height_mm} mm com ${doc.shapes.length} objetos`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => onCursor(null)}
        onWheel={onWheel}
        onDoubleClick={(e) => {
          if (drawing || showPreview) return;
          const r = canvasRef.current!.getBoundingClientRect();
          const mm = toMm(e.clientX - r.left, e.clientY - r.top);
          if (editing) {
            // duplo clique na linha põe um nó ali (em cima de um nó que já existe, não)
            if (!nodeShape || nodeNear(nodeShape, mm, NODE_HIT / view.zoom)) return;
            const edge = edgeNear(nodeShape, mm, NODE_HIT / view.zoom);
            if (edge) setPoints(insertNode(nodeShape.polylines, edge.at, toLocal(nodeShape, edge.p)), [edge.at[0], edge.at[1] + 1]);
            return;
          }
          const id = hit(mm);
          const s = doc.shapes.find((x) => x.id === id);
          if (s?.text || s?.image) onEdit?.(s.id);
        }}
        onContextMenu={(e) => e.preventDefault()}
      />
      {doc.shapes.length === 0 && (
        <div className="workspace-empty">
          <p>Nada na área ainda.</p>
          <p className="muted">Importe um SVG, PDF, AI ou uma imagem (PNG, JPG, BMP) pelo botão <b>Importar</b>{importKey && <> ou com <kbd>{importKey}</kbd></>}, ou desenhe com as ferramentas da barra de cima.</p>
        </div>
      )}
      <div className="sr-only" aria-live="polite">{announce}</div>
      {editing && (
        <div className="ws-nodes" role="group" aria-label="Editar nós">
          {!nodeShape ? <span>Clique numa forma para ver os nós dela.</span> : (
            <>
              <span role="status">
                {picked ? `Nó ${picked[1] + 1} de ${nodeShape.polylines[picked[0]].points.length}.` : "Arraste um nó. Duplo clique na linha põe um nó novo."}
                {nodeShape.text && " Ao mexer, este texto vira desenho e não dá mais para reescrever."}
              </span>
              <button className="btn secondary sm" disabled={!picked || !deleteNode(nodeShape.polylines, picked)} onClick={() => setPoints(deleteNode(nodeShape.polylines, picked!))}>Apagar nó</button>
              <button className="btn secondary sm" disabled={!picked || !cutAt(nodeShape.polylines, picked)} title="Abre o caminho neste ponto" onClick={() => setPoints(cutAt(nodeShape.polylines, picked!))}>Cortar no nó</button>
              <button className="btn secondary sm" disabled={!picked || !closePath(nodeShape.polylines, picked[0])} title="Liga as duas pontas do caminho deste nó" onClick={() => setPoints(closePath(nodeShape.polylines, picked![0]))}>Fechar caminho</button>
            </>
          )}
          <button className="btn primary sm" onClick={onNodesDone}>Pronto</button>
        </div>
      )}
      <div className="ws-tools" role="group" aria-label="Ver a grade">
        <button className="btn ghost" aria-pressed={snapOn} onClick={toggleSnap} title="Ao arrastar, esticar ou desenhar, a peça gruda nas bordas e no centro das outras e da área. Segure Ctrl para soltar."><Icon name="magnet" size={20} />Encaixe</button>
        <button className="btn ghost" aria-pressed={gridOn} onClick={toggleGrid} title={`Grudar nas linhas da grade (${gridStep} mm)`}><Icon name="grid" size={20} />Grade</button>
        <button className="btn ghost" onClick={fit} title="Mostrar a área toda (Ctrl+0)"><Icon name="frame" size={20} />Ajustar à tela</button>
      </div>
    </div>
  );
}

const fmt = (v: number) => (Math.round(v * 10) / 10).toLocaleString(locale());
const SNAP_KEY = "laser.encaixe", GRID_KEY = "laser.encaixeGrade";
const SNAP_PX = 6; // distância na tela em que a peça gruda
const DRAG_MIN = 3; // px que o ponteiro anda até o clique virar arrasto
const BOX_PAD = 4; // px entre a arte e a caixa de seleção
const HANDLE_HIT = 6; // px de tolerância para pegar uma alça
const HANDLES: [number, number][] = [[0, 0], [0.5, 0], [1, 0], [0, 0.5], [1, 0.5], [0, 1], [0.5, 1], [1, 1]];
const MIN_SIZE_MM = 0.1;
const ROT_OFFSET = 22; // px da alça de girar acima da caixa

type MoveDrag = {
  kind: "move";
  start: Pt;
  /** caixa da seleção antes de mover; null enquanto ainda é só um clique */
  box: Box | null;
  targets: Box[];
  /** deslocamento total já aplicado, em mm */
  applied: Pt;
};

type NodeDrag = {
  kind: "node";
  id: string;
  /** a forma antes de arrastar */
  lines: Polyline[];
  at: NodeAt;
  start: Pt; grab: Pt;
  targets: Box[];
  started: boolean;
};
const NODE_HIT = 7; // px de tolerância para pegar um nó ou uma linha

/** Os nós vizinhos também puxam, para deixar um lado reto na horizontal ou na vertical. */
function pointTargets(s: Shape, [k, i]: NodeAt): Box[] {
  const { points, closed } = s.polylines[k], n = points.length;
  return [i - 1, i + 1].filter((j) => closed || (j >= 0 && j < n)).map((j) => toWorld(s, points[(j + n) % n])).map((p) => ({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }));
}

type RotateDrag = {
  kind: "rotate";
  /** centro do giro, fixo durante o arrasto */
  cx: number; cy: number;
  /** ângulo do ponteiro no começo, e o da seleção (NaN se misto) */
  start: number; base: number;
  applied: number;
  started: boolean;
};

/** Ângulo anti-horário (na tela) do ponto p visto do centro c, em graus. */
function visualAngle(c: { x: number; y: number }, p: { x: number; y: number }) {
  return (Math.atan2(-(p.y - c.y), p.x - c.x) * 180) / Math.PI;
}

type ScaleDrag = {
  kind: "scale";
  hx: number; hy: number;
  w: number; h: number;
  /** ponto fixo: o lado ou canto oposto à alça */
  px: number; py: number;
  /** canto ou lado agarrado, antes de escalar */
  corner: { x: number; y: number };
  grab: { x: number; y: number };
  applied: { sx: number; sy: number };
  started: boolean;
  targets: Box[];
};

/** Escala total (em relação ao início do arrasto) para o ponteiro em p.
 *  Cantos mantêm a proporção, a não ser com Shift; lados mexem num eixo só. Nunca espelha. */
export function scaleFor(d: Pick<ScaleDrag, "hx" | "hy" | "w" | "h" | "px" | "py" | "corner">, p: { x: number; y: number }, keepRatio: boolean) {
  const clampX = (v: number) => (d.w > 0 ? Math.max(v, MIN_SIZE_MM / d.w) : 1);
  const clampY = (v: number) => (d.h > 0 ? Math.max(v, MIN_SIZE_MM / d.h) : 1);
  const isCorner = d.hx !== 0.5 && d.hy !== 0.5;
  if (isCorner && keepRatio) {
    // projeta o ponteiro na diagonal entre o ponto fixo e o canto agarrado
    const vx = d.corner.x - d.px, vy = d.corner.y - d.py;
    const L = vx * vx + vy * vy;
    if (!L) return { sx: 1, sy: 1 };
    const s = ((p.x - d.px) * vx + (p.y - d.py) * vy) / L;
    const k = Math.max(s, d.w > 0 ? MIN_SIZE_MM / d.w : 0, d.h > 0 ? MIN_SIZE_MM / d.h : 0);
    return { sx: d.w > 0 ? k : 1, sy: d.h > 0 ? k : 1 };
  }
  const sx = d.hx === 0.5 ? 1 : clampX((d.hx === 1 ? p.x - d.px : d.px - p.x) / d.w);
  const sy = d.hy === 0.5 ? 1 : clampY((d.hy === 1 ? p.y - d.py : d.py - p.y) / d.h);
  return { sx, sy };
}

/** `scaleFor` com encaixe: a borda puxada para no alvo. Na proporção travada só um eixo pode encostar: ganha o mais perto. */
export function snapScale(d: ScaleDrag, free: Pt, keepRatio: boolean, tol: number, grid?: number): { sx: number; sy: number; guides: Guide[] } {
  const base = scaleFor(d, free, keepRatio);
  // onde o canto puxado cai, antes do encaixe
  const at = (sx: number, sy: number) => ({ x: d.px + (d.corner.x - d.px) * sx, y: d.py + (d.corner.y - d.py) * sy });
  const p = at(base.sx, base.sy);
  const s = snapPoint(p, d.targets, tol, grid);
  const useX = d.hx !== 0.5 && d.w > 0 && s.p.x !== p.x, useY = d.hy !== 0.5 && d.h > 0 && s.p.y !== p.y;
  const kx = (s.p.x - d.px) / (d.corner.x - d.px), ky = (s.p.y - d.py) / (d.corner.y - d.py);
  let { sx, sy } = base;
  if (keepRatio && d.hx !== 0.5 && d.hy !== 0.5) {
    const byX = useX && (!useY || Math.abs(s.p.x - p.x) <= Math.abs(s.p.y - p.y));
    const k = byX ? kx : useY ? ky : null;
    if (k !== null && k > 0) { if (d.w > 0) sx = k; if (d.h > 0) sy = k; }
  } else {
    if (useX && kx > 0) sx = kx;
    if (useY && ky > 0) sy = ky;
  }
  // só as guias em que o canto realmente parou
  const end = at(sx, sy);
  const guides = s.guides.filter((g) => (g.axis === "x" ? d.hx !== 0.5 && Math.abs(end.x - g.at) < 1e-6 : d.hy !== 0.5 && Math.abs(end.y - g.at) < 1e-6));
  return { sx, sy, guides };
}

function handleCursor(h: [number, number] | null) {
  if (!h) return undefined;
  const [hx, hy] = h;
  if (hx === 0.5) return "ns-resize";
  if (hy === 0.5) return "ew-resize";
  return hx === hy ? "nwse-resize" : "nesw-resize";
}

export function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable);
}

function distToSeg(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
