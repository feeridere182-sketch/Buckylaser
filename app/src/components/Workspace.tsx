// S04 Workspace: canvas com a área da máquina, grade, formas por camada,
// seleção, arrasto, zoom e pan. Cores vêm dos tokens (CSS custom properties).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Bounds, Device, PlanSummary, Polyline, Pt, Shape } from "../types";
import type { Action, Doc } from "../project";
import { layerModes, selectionAngle, selectionBounds, shapeBounds, withGroups } from "../project";
import type { Drawn, Tool } from "../draw";
import { drawShape, isDrawTool } from "../draw";
import { bitmapOf } from "../image";
import { rasterCanvas } from "../raster";
import { STRIDE } from "../sim";
import { Simulation, type Live } from "./Simulation";
import type { Box, Guide } from "../snap";
import { useKeys } from "../shortcuts";
import { Icon } from "./Icon";
import type { Bend, NodeAt, Part } from "../nodes";
import { bend, bendHandles, boxPart, clip, closePath, cutAt, deleteNode, edgeNear, edgeNodes, edgesBetween, insertNode, moveNode, moveNodes, shownNodes, splitPart, straighten, stretchAt, toLocal, toWorld } from "../nodes";
import { snapBox, snapPoint, snapTargets } from "../snap";
import { locale } from "../i18n";
import { snip, snipAt, snipPath, worldLines, type Snip } from "../trim";
import { applyCorners, cornerPath, cornersOf, type Corner } from "../corners";
import { CornerBar, loadCorner } from "./CornerBar";
import { ahead, extendEnd, joinEnds, link, looseEnds, sameEnd, type End, type JoinHow } from "../join";
import { addBridge, dropBridge, gapOf } from "../bridges";
import { BridgeBar, JoinBar, MeasureBar } from "./ToolBars";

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
  sim: SimInfo;
  head: { x: number; y: number } | null;
  /** Ferramenta ativa; fora de "select", arrastar desenha uma forma nova. */
  tool?: Tool;
  /** Lados do polígono. */
  sides?: number;
  /** Uma forma acabou de ser desenhada (o app volta para Selecionar). */
  onDrawn?: () => void;
  /** Terminou de editar nós (botão Pronto). */
  onNodesDone?: () => void;
  /** Duplo clique numa linha: abre a edição dela. */
  onNodesOpen?: () => void;
  /** Ferramenta Texto: clicou em (x, y) mm, onde o texto novo vai começar. */
  onTextAt?: (p: Pt) => void;
  /** Duplo clique num texto ou numa imagem: editar. */
  onEdit?: (id: string) => void;
  dispatch: (a: Action) => void;
  onCursor: (p: { x: number; y: number } | null) => void;
};

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const layerColor = (i: number) => css(`--layer-${String(i).padStart(2, "0")}`);

/** O que a simulação precisa saber do trabalho. */
export type SimInfo = { live: Live | null; finished: string | null; busy: boolean; startBar: boolean; onStartBar: () => void };

export function Workspace({ doc, selection, device, preview, showPreview, sim, head, jobBox, origin, tool = "select", sides = 6, onDrawn, onNodesDone, onNodesOpen, onTextAt, onEdit, dispatch, onCursor }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ zoom: 2, panX: 40, panY: 40 });
  const [size, setSize] = useState({ w: 800, h: 600, measured: false });
  const drag = useRef<null | MoveDrag | { kind: "pan"; sx: number; sy: number; px: number; py: number } | { kind: "draw"; start: Pt; targets: Box[] } | ScaleDrag | RotateDrag | NodeDrag | PartDrag | BendDrag | BoxDrag>(null);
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
  const drawing = (isDrawTool(tool) || tool === "text") && !showPreview;
  const trimming = tool === "trim" && !showPreview, cornering = tool === "corner" && !showPreview;
  const joining = tool === "join" && !showPreview, bridging = tool === "bridge" && !showPreview, measuring = tool === "measure" && !showPreview;
  /** Ferramentas de clicar, sem arrastar nem selecionar. */
  const clicking = trimming || cornering || joining || bridging || measuring;
  const seen = (s: Shape) => s.measure || !s.hidden && doc.layers.find((x) => x.index === s.layer)?.show !== false;
  // tesoura: as linhas à vista e o pedaço que o clique tira
  const lines = useMemo(() => (trimming || joining ? worldLines(doc.shapes.filter(seen)) : []), [trimming, joining, doc]); // eslint-disable-line react-hooks/exhaustive-deps
  const [cutHover, setCutHover] = useState<Snip | null>(null);
  // cantos: os que dá para mexer, o que está sob o ponteiro e o aviso do último
  const corners = useMemo(() => (cornering ? doc.shapes.filter((s) => seen(s) && !s.measure).flatMap((s) => cornersOf(s).map((c) => ({ id: s.id, c }))) : []), [cornering, doc]); // eslint-disable-line react-hooks/exhaustive-deps
  const [cornerHover, setCornerHover] = useState<{ id: string; c: Corner } | null>(null);
  const [cornerSet, setCornerSet] = useState(loadCorner);
  const [cornerMsg, setCornerMsg] = useState<string | null>(null);
  const pressed = useRef<Pt | null>(null); // onde o botão desceu, para arrasto não valer como clique
  useEffect(() => { setCutHover(null); setCornerHover(null); }, [doc, tool, showPreview]);
  useEffect(() => setCornerMsg(null), [tool, cornerSet]);
  // emendar: pontas soltas, a primeira escolhida e a que está sob o ponteiro
  const ends = useMemo(() => (joining ? looseEnds(doc.shapes.filter(seen)) : []), [joining, doc]); // eslint-disable-line react-hooks/exhaustive-deps
  const [how, setHow] = useState<JoinHow>("line");
  const [endA, setEndA] = useState<End | null>(null);
  const [endHover, setEndHover] = useState<End | null>(null);
  useEffect(() => { setEndA(null); setEndHover(null); }, [doc, tool, showPreview, how]);
  // pontes: largura, onde cairia a próxima e o aviso
  const [bridgeW, setBridgeW] = useState(() => { const v = Number(localStorage.getItem(BRIDGE_KEY)); return v >= 0.1 && v <= 20 ? v : 0.5; });
  const [bridgeAt, setBridgeAt] = useState<{ id: string; p: Pt; old: number } | null>(null);
  const [bridgeMsg, setBridgeMsg] = useState<string | null>(null);
  useEffect(() => { setBridgeAt(null); }, [doc, tool, showPreview]);
  useEffect(() => setBridgeMsg(null), [tool, bridgeW]);
  // régua: os dois pontos e o ponteiro
  const [rule, setRule] = useState<{ a: Pt; b: Pt | null } | null>(null);
  const [ruleAt, setRuleAt] = useState<Pt | null>(null);
  useEffect(() => { setRule(null); setRuleAt(null); }, [tool, showPreview]);
  const chosen = corners.filter((x) => selection.includes(x.id));
  // caixa de seleção sendo arrastada, e a forma sob o ponteiro
  const [boxSel, setBoxSel] = useState<Box | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  // editar linhas: a forma aberta, o nó escolhido nela, ou o pedaço de linha escolhido
  const [nodeId, setNodeId] = useState<string | null>(null);
  const [node, setNode] = useState<NodeAt | null>(null);
  const [partSel, setPart] = useState<Part | null>(null);
  const [hoverPart, setHoverPart] = useState<string>("");
  const opening = useRef<string | null>(null); // forma do duplo clique
  useEffect(() => { setNode(null); setPart(null); setHoverPart(""); setHover(null); setNodeId(tool === "nodes" ? opening.current ?? selection.find((id) => doc.shapes.some((s) => s.id === id && !s.image)) ?? null : null); opening.current = null; }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps
  const nodeShape = editing ? doc.shapes.find((s) => s.id === nodeId) ?? null : null;
  // Desfazer pode ter tirado o ponto que estava escolhido
  const picked = node && nodeShape?.polylines[node[0]]?.points[node[1]] ? node : null;
  const setPoints = (polylines: Polyline[] | null, next: NodeAt | null = null) => {
    if (!nodeShape || !polylines) return;
    dispatch({ type: "set_points", id: nodeShape.id, polylines, commit: true });
    setNode(next);
    setPart(null);
  };
  const part = partSel && nodeShape?.polylines === partSel.base ? partSel : null;
  const shown = useMemo(() => (nodeShape ? shownNodes(nodeShape, view.zoom) : []), [nodeShape, view.zoom]);
  const bends = useMemo(() => (nodeShape && part ? bendHandles(nodeShape, part, view.zoom) : []), [nodeShape, part, view.zoom]);
  const bendUnder = (mm: Pt) => bends.find((h) => Math.hypot(h.p.x - mm.x, h.p.y - mm.y) * view.zoom <= HANDLE_HIT + 2) ?? null;
  /** Nó que aparece na tela, sob o ponteiro. */
  const nodeUnder = (mm: Pt): NodeAt | null => {
    let best: NodeAt | null = null, d = NODE_HIT / view.zoom;
    for (const at of nodeShape ? [...shown, ...(picked ? [picked] : [])] : []) {
      const w = toWorld(nodeShape!, nodeShape!.polylines[at[0]].points[at[1]]), q = Math.hypot(w.x - mm.x, w.y - mm.y);
      if (q <= d) { d = q; best = at; }
    }
    return best;
  };
  /** O pedaço andou `by` mm: a forma nova e o que segue escolhido nela. */
  const movePart = (s: Shape, p: Part, by: Pt): Part => {
    const from = p.nodes.length ? p.base : p.lines, nodes = p.nodes.length ? p.nodes : edgeNodes(p.lines, p.edges);
    const lines = moveNodes(s, from, nodes, by);
    return { base: lines, lines, nodes, edges: p.nodes.length ? edgesBetween(lines, nodes) : p.edges };
  };
  const dropPart = (keep: boolean) => {
    if (!nodeShape || !part) return;
    const { piece, rest } = splitPart(part);
    dispatch({ type: "split_shape", id: nodeShape.id, rest, piece: keep ? piece : [] });
    setPart(null);
    if (keep || !rest.length) onNodesDone?.(); // o pedaço separado já fica selecionado, pronto para mover ou trocar de camada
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

  // simulação: chega perto da arte ao abrir e volta à vista de antes ao fechar
  const simulating = showPreview && !!preview && preview.segments.length > 0;
  const rasters = useMemo(() => (preview?.rasters ?? []).filter((r) => doc.layers.find((l) => l.index === r.layer)?.show !== false), [preview, doc.layers]);
  const [light, setLight] = useState(() => matchMedia(LIGHT).matches);
  useEffect(() => { const m = matchMedia(LIGHT), f = () => setLight(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);
  const [travel, setTravel] = useState(() => localStorage.getItem(TRAVEL_KEY) === "1");
  const before = useRef<View | null>(null);
  useEffect(() => {
    if (!showPreview) {
      if (before.current) setView(before.current);
      before.current = null;
      return;
    }
    const b = preview?.bounds;
    if (before.current || !b || !size.measured) return;
    before.current = view;
    const left = 96, right = 32, top = 72, bottom = 136; // botões à esquerda, barras em cima e embaixo
    const w = Math.max(b.max.x - b.min.x, 1), h = Math.max(b.max.y - b.min.y, 1);
    const zoom = Math.min(12, Math.max(80, size.w - left - right) / w, Math.max(80, size.h - top - bottom) / h);
    setView({ zoom, panX: left + (size.w - left - right - w * zoom) / 2 - b.min.x * zoom, panY: top + (size.h - top - bottom - h * zoom) / 2 - b.min.y * zoom });
  }, [showPreview, preview, size]); // eslint-disable-line react-hooks/exhaustive-deps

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

    const line = (pts: Pt[]) => { g.beginPath(); pts.forEach((p, i) => (i === 0 ? g.moveTo(X(p.x), Y(p.y)) : g.lineTo(X(p.x), Y(p.y)))); g.stroke(); };
    const drawBridge = (path: Pt[], clear: string | null) => {
      const color = g.strokeStyle, width = g.lineWidth;
      if (clear) { g.strokeStyle = clear; g.lineWidth = 4; line(path); }
      g.strokeStyle = css("--color-success");
      g.lineWidth = 2.5;
      for (const [p, q] of [[path[0], path[1]], [path[path.length - 1], path[path.length - 2]]]) {
        const L = Math.hypot(q.x - p.x, q.y - p.y) || 1, nx = (-(q.y - p.y) / L) * 6, ny = ((q.x - p.x) / L) * 6;
        g.beginPath();
        g.moveTo(X(p.x) - nx, Y(p.y) - ny);
        g.lineTo(X(p.x) + nx, Y(p.y) + ny);
        g.stroke();
      }
      g.strokeStyle = color;
      g.lineWidth = width;
    };
    /** Linha de medida: setas nas pontas e o tamanho escrito no meio. */
    const drawRule = (p: Pt, q: Pt, color: string) => {
      const ax = X(p.x), ay = Y(p.y), bx = X(q.x), by = Y(q.y), L = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / L, uy = (by - ay) / L;
      g.strokeStyle = color;
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(ax, ay);
      g.lineTo(bx, by);
      for (const [x, y, s] of [[ax, ay, 1], [bx, by, -1]]) {
        g.moveTo(x - uy * 7, y + ux * 7);
        g.lineTo(x + uy * 7, y - ux * 7);
        if (L > 30) { g.moveTo(x + s * (ux * 8 - uy * 4), y + s * (uy * 8 + ux * 4)); g.lineTo(x, y); g.lineTo(x + s * (ux * 8 + uy * 4), y + s * (uy * 8 - ux * 4)); }
      }
      g.stroke();
      const label = `${fmt2(Math.hypot(q.x - p.x, q.y - p.y))} mm`;
      g.font = `12px ${css("--font-mono") || "monospace"}`;
      const w = g.measureText(label).width, out = L < w + 30 ? 18 : 0; // medida curta: o número vai para o lado
      const tx = (ax + bx) / 2 + uy * out * (Math.abs(uy) > 0.5 ? w / 24 : 1), ty = (ay + by) / 2 - Math.abs(ux) * out;
      g.fillStyle = css("--color-surface");
      g.fillRect(tx - w / 2 - 4, ty - 9, w + 8, 18);
      g.fillStyle = css("--color-text");
      g.fillText(label, tx - w / 2, ty + 4);
    };

    // formas
    const layerOf = new Map(doc.layers.map((l) => [l.index, l]));
    g.lineWidth = 1.5;
    g.lineJoin = "round";
    const dims: [Pt, Pt][] = [];
    for (const s of simulating ? [] : doc.shapes) {
      const l = layerOf.get(s.layer);
      if (s.measure) { dims.push([toWorld(s, s.polylines[0].points[0]), toWorld(s, s.polylines[0].points[1])]); continue; }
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
      // pontes: a linha some no vão, entre dois risquinhos
      if (!showPreview) for (const b of s.bridges ?? []) { const gap = gapOf(s, b); if (gap) drawBridge(gap.path, css("--color-work-area")); }
    }
    g.globalAlpha = 1;
    if (!showPreview) for (const [p, q] of dims) drawRule(p, q, css("--color-text"));

    // simulação: por baixo, tudo o que falta gravar; o rastro vai por cima, noutra tela (Simulation)
    if (simulating) {
      g.imageSmoothingEnabled = false;
      g.globalAlpha = 0.25;
      for (const r of rasters) g.drawImage(rasterCanvas(r, css("--color-preview-done")), X(r.x), Y(r.y), r.cols * r.cell_mm * zoom, r.rows * r.cell_mm * zoom);
      g.globalAlpha = 1;
      g.imageSmoothingEnabled = true;
      const segs = preview!.segments;
      for (const kind of travel ? [1, 0] : [0]) {
        g.strokeStyle = kind === 0 ? css("--color-preview-todo") : css("--color-preview-rapid");
        g.setLineDash(kind === 1 ? [4, 4] : []);
        g.lineWidth = 1;
        g.beginPath();
        for (let i = 0; i < segs.length; i += STRIDE) {
          if (segs[i + 4] !== kind) continue;
          g.moveTo(X(segs[i]), Y(segs[i + 1]));
          g.lineTo(X(segs[i + 2]), Y(segs[i + 3]));
        }
        g.stroke();
      }
      g.setLineDash([]);
    }

    // sob o ponteiro: é esta linha que o clique vai pegar
    const glow = (s: Shape, lines: Polyline[], take: ((k: number, i: number) => boolean) | null, width: number) => {
      g.strokeStyle = css("--color-selection");
      g.lineWidth = width;
      g.beginPath();
      lines.forEach((pl, k) => pl.points.forEach((p, i) => {
        const q = pl.points[i + 1] ?? (pl.closed ? pl.points[0] : null);
        if (!q || (take && !take(k, i))) return;
        const a = toWorld(s, p), b = toWorld(s, q);
        g.moveTo(X(a.x), Y(a.y));
        g.lineTo(X(b.x), Y(b.y));
      }));
      g.stroke();
    };
    const under = hover && !showPreview && !editing && !selection.includes(hover) ? doc.shapes.find((s) => s.id === hover) : null;
    if (under) glow(under, under.polylines, null, 3);
    if (nodeShape && hoverPart) { const on = new Set(hoverPart.split(",")); glow(nodeShape, nodeShape.polylines, (k, i) => on.has(`${k}:${i}`), 3); }
    if (nodeShape && part) glow(nodeShape, part.lines, (k, i) => part.edges.has(`${k}:${i}`), 5);

    // tesoura: o que vai sair
    const cutShape = cutHover && doc.shapes.find((s) => s.id === cutHover.id);
    if (cutShape) {
      g.strokeStyle = css("--color-danger");
      g.lineWidth = 5;
      g.beginPath();
      for (const pl of snipPath(cutShape, cutHover)) {
        pl.points.forEach((p, i) => (i === 0 ? g.moveTo(X(p.x), Y(p.y)) : g.lineTo(X(p.x), Y(p.y))));
        if (pl.closed) g.closePath();
      }
      g.stroke();
    }

    // cantos: um ponto em cada um, e como fica o que está sob o ponteiro
    if (cornering) {
      const dots = chosen.length ? chosen : corners;
      g.fillStyle = css("--color-handle");
      g.strokeStyle = css("--color-selection");
      g.lineWidth = 1.5;
      if (dots.length <= MAX_DOTS) for (const { c } of dots) { g.beginPath(); g.arc(X(c.p.x), Y(c.p.y), 3.5, 0, Math.PI * 2); g.fill(); g.stroke(); }
      if (cornerHover) {
        g.lineWidth = 4;
        g.beginPath();
        cornerPath(cornerHover.c, cornerSet.style, cornerSet.size).points.forEach((p, i) => (i === 0 ? g.moveTo(X(p.x), Y(p.y)) : g.lineTo(X(p.x), Y(p.y))));
        g.stroke();
      }
    }

    // emendar: as pontas soltas, e como fica a ligação
    if (joining) {
      g.strokeStyle = css("--color-selection");
      g.lineWidth = 3;
      if (endHover) {
        const to = how === "extend" ? ahead(lines, endHover) : null;
        if (to) line([endHover.p, to]);
        else if (endA && how !== "extend" && !sameEnd(endA, endHover)) line(link(endA, endHover, how));
      }
      g.lineWidth = 2;
      for (const e of ends) {
        const on = (endA && sameEnd(endA, e)) || (endHover && sameEnd(endHover, e));
        g.fillStyle = css(on ? "--color-selection" : "--color-handle");
        g.beginPath();
        g.arc(X(e.p.x), Y(e.p.y), on ? 6.5 : 5, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
    }

    // pontes: onde cairia a próxima, ou a que sai
    const onBridge = bridgeAt && doc.shapes.find((s) => s.id === bridgeAt.id);
    if (onBridge) {
      const old = onBridge.bridges?.[bridgeAt.old], gap = gapOf(onBridge, old ?? { ...toLocal(onBridge, bridgeAt.p), w: bridgeW });
      if (gap && old) { g.strokeStyle = css("--color-danger"); g.lineWidth = 5; line(gap.path); }
      else if (gap) drawBridge(gap.path, null);
    }

    // régua
    if (measuring) {
      const to = rule && (rule.b ?? ruleAt);
      if (rule && to && Math.hypot(to.x - rule.a.x, to.y - rule.a.y) > 1e-9) drawRule(rule.a, to, css("--color-selection"));
      if (ruleAt) { g.strokeStyle = css("--color-selection"); g.lineWidth = 2; g.beginPath(); g.arc(X(ruleAt.x), Y(ruleAt.y), 5, 0, Math.PI * 2); g.stroke(); }
    }

    // seleção
    const sb = selectionBounds(doc, selection);
    if (sb && !showPreview && !editing && !clicking) {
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
      for (const [k, i] of picked && !shown.some((n) => n[0] === picked[0] && n[1] === picked[1]) ? [...shown, picked] : shown) {
        const w = toWorld(nodeShape, nodeShape.polylines[k].points[i]), on = picked?.[0] === k && picked[1] === i, r = on ? 5 : 3.5;
        const x = X(w.x), y = Y(w.y);
        if (x < -8 || y < -8 || x > size.w + 8 || y > size.h + 8) continue;
        g.fillStyle = css(on ? "--color-selection" : "--color-handle");
        g.fillRect(x - r, y - r, r * 2, r * 2);
        g.strokeRect(x - r, y - r, r * 2, r * 2);
      }
    }

    // bolinhas de dobrar; enquanto se puxa uma, só ela
    const pull = drag.current?.kind === "bend" && drag.current.started ? drag.current : null;
    for (const { p } of pull ? [{ p: pull.now }] : bends) {
      g.fillStyle = css(pull ? "--color-selection" : "--color-handle");
      g.strokeStyle = css("--color-selection");
      g.lineWidth = 2;
      g.beginPath();
      g.arc(X(p.x), Y(p.y), 5.5, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }

    // caixa de seleção
    if (boxSel) {
      const x = X(boxSel.minX), y = Y(boxSel.minY), w = (boxSel.maxX - boxSel.minX) * zoom, h = (boxSel.maxY - boxSel.minY) * zoom;
      g.strokeStyle = g.fillStyle = css("--color-selection");
      g.globalAlpha = 0.12;
      g.fillRect(x, y, w, h);
      g.globalAlpha = 1;
      g.lineWidth = 1;
      g.setLineDash([4, 3]);
      g.strokeRect(x, y, w, h);
      g.setLineDash([]);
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
    const apart = !simulating || (sim.busy && !sim.live); // na simulação, a cabeça anda em cima da arte
    if (jobBox && apart) {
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
    if (head && apart) {
      g.fillStyle = css("--color-head");
      g.beginPath();
      g.arc(X(head.x), Y(head.y), 5, 0, Math.PI * 2);
      g.fill();
    }
  }, [doc, selection, device, view, size, preview, showPreview, simulating, rasters, travel, light, sim.busy, !sim.live, head, jobBox, origin, draft, guides, editing, nodeShape, shown, part, bends, hover, hoverPart, boxSel, picked?.[0], picked?.[1], cutHover, cornering, corners, cornerHover, cornerSet, joining, ends, endA, endHover, how, lines, bridgeAt, bridgeW, measuring, rule, ruleAt]);

  // ---------- interação ----------
  const hit = (mm: Pt) => {
    const tol = LINE_HIT / view.zoom;
    const near = doc.shapes.filter((s) => {
      const b = boundsOf(s);
      return mm.x >= b.minX - tol && mm.x <= b.maxX + tol && mm.y >= b.minY - tol && mm.y <= b.maxY + tol && seen(s);
    }).reverse(); // a de cima primeiro
    // a linha mais perto do ponteiro ganha; empatadas, a de cima
    let best: string | null = null, d = tol + 1e-9;
    for (const s of near) {
      const e = edgeNear(s, mm, d), q = e && Math.hypot(e.p.x - mm.x, e.p.y - mm.y);
      if (q !== null && q < d - 1e-9) { d = q; best = s.id; }
    }
    if (best) return best;
    for (const s of near) {
      // texto: clicar em qualquer ponto da caixa seleciona (as letras são finas demais para acertar o contorno)
      if (s.text) return s.id;
      const p = toLocal(s, mm);
      // imagem: clicar em qualquer ponto dela seleciona
      if (s.image && p.x >= 0 && p.y >= 0 && p.x <= s.image.width_mm && p.y <= s.image.height_mm) return s.id;
      // preenchimento: clicar na parte pintada seleciona
      const l = doc.layers.find((x) => x.index === s.layer);
      if (l && layerModes(l).includes("fill") && inside(s.polylines, p)) return s.id;
      // formas pequenas: clicar dentro da caixa também seleciona
      const b = boundsOf(s);
      if ((b.maxX - b.minX) * view.zoom < 24 && (b.maxY - b.minY) * view.zoom < 24) return s.id;
    }
    return null;
  };
  /** Formas que a caixa toca. */
  const inBox = (r: Box) => doc.shapes.filter((s) => {
    const b = boundsOf(s);
    if (b.maxX < r.minX || b.minX > r.maxX || b.maxY < r.minY || b.minY > r.maxY || !seen(s)) return false;
    if (s.text || s.image) return true;
    return s.polylines.some((pl) => {
      const w = pl.points.map((p) => toWorld(s, p));
      return w.some((p, i) => { const q = w[i + 1] ?? (pl.closed ? w[0] : null); return !!q && !!clip(p, q, r); });
    });
  }).map((s) => s.id);

  const cutUnder = (mm: Pt): Snip | null => {
    const s = doc.shapes.find((x) => x.id === hit(mm) && !x.image && !x.measure), edge = s && edgeNear(s, mm, LINE_HIT / view.zoom);
    return s && edge ? snipAt(lines, s.id, edge.at, edge.p) : null;
  };
  const cornerUnder = (mm: Pt) => {
    let best: (typeof corners)[number] | null = null, d = CORNER_HIT / view.zoom;
    for (const x of corners) { const q = Math.hypot(x.c.p.x - mm.x, x.c.p.y - mm.y); if (q < d) { d = q; best = x; } }
    return best;
  };
  const endUnder = (mm: Pt) => {
    let best: End | null = null, d = CORNER_HIT / view.zoom;
    for (const e of ends) { const q = Math.hypot(e.p.x - mm.x, e.p.y - mm.y); if (q < d && !(endA && sameEnd(endA, e))) { d = q; best = e; } }
    return best;
  };
  /** Linha sob o ponteiro, e a ponte que já está ali (-1 = nenhuma). */
  const bridgeUnder = (mm: Pt) => {
    const s = doc.shapes.find((x) => x.id === hit(mm) && !x.image && !x.measure), edge = s && edgeNear(s, mm, LINE_HIT / view.zoom);
    if (!s || !edge) return null;
    const old = (s.bridges ?? []).findIndex((b) => { const w = toWorld(s, b); return Math.hypot(w.x - mm.x, w.y - mm.y) <= Math.max(b.w / 2, LINE_HIT / view.zoom); });
    return { id: s.id, p: edge.p, old };
  };
  /** Ponto da régua: gruda nos nós, no centro das peças e nas linhas. Com Shift, só na horizontal ou na vertical. */
  const rulePoint = (mm: Pt, shift: boolean): Pt => {
    const tol = NODE_HIT / view.zoom, near = doc.shapes.filter((s) => { const b = boundsOf(s); return seen(s) && !s.measure && mm.x > b.minX - tol && mm.x < b.maxX + tol && mm.y > b.minY - tol && mm.y < b.maxY + tol; });
    let p = mm, d = tol;
    for (const s of near) {
      const b = boundsOf(s), mid = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
      for (const q of [mid, ...s.polylines.flatMap((pl) => pl.points.map((x) => toWorld(s, x)))]) { const k = Math.hypot(q.x - mm.x, q.y - mm.y); if (k < d) { d = k; p = q; } }
    }
    if (p === mm) for (const s of near) { const e = edgeNear(s, mm, d); if (e) { d = Math.hypot(e.p.x - mm.x, e.p.y - mm.y); p = e.p; } }
    if (shift && rule && !rule.b) p = Math.abs(p.x - rule.a.x) > Math.abs(p.y - rule.a.y) ? { x: p.x, y: rule.a.y } : { x: rule.a.x, y: p.y };
    return p;
  };
  /** Muda os cantos dados, de uma vez só no Desfazer. */
  const makeCorners = (list: typeof corners) => {
    let small = 0;
    const shapes = doc.shapes.map((s) => {
      const mine = list.filter((x) => x.id === s.id).map((x) => x.c);
      if (!mine.length) return s;
      const made = applyCorners(s, mine, cornerSet.style, cornerSet.size), { text: _, ...plain } = s;
      small += made.small;
      return { ...plain, polylines: made.polylines };
    });
    dispatch({ type: "set_shapes", shapes });
    setCornerMsg(small ? "O lado é curto para esse tamanho: ficou o maior que coube." : null);
  };
  /** Clique com uma ferramenta de clicar. */
  const onClick = (e: React.MouseEvent) => {
    const from = pressed.current;
    pressed.current = null;
    if (!clicking || !from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > DRAG_MIN) return;
    const r = canvasRef.current!.getBoundingClientRect(), mm = toMm(e.clientX - r.left, e.clientY - r.top);
    if (trimming) {
      const cut = cutUnder(mm);
      if (cut) dispatch({ type: "set_shapes", shapes: snip(doc.shapes, cut) });
      return;
    }
    if (joining) {
      const e2 = endUnder(mm);
      if (!e2) { setEndA(null); return; }
      if (how === "extend") { const to = ahead(lines, e2); if (to) dispatch({ type: "set_shapes", shapes: extendEnd(doc.shapes, e2, to) }); return; }
      if (endA) dispatch({ type: "set_shapes", shapes: joinEnds(doc.shapes, endA, e2, how) }); else setEndA(e2);
      return;
    }
    if (bridging) {
      const b = bridgeUnder(mm), s = b && doc.shapes.find((x) => x.id === b.id);
      if (!b || !s) return;
      const made = b.old >= 0 ? dropBridge(s, b.old) : addBridge(s, b.p, bridgeW);
      if (typeof made === "string") { setBridgeMsg(made); return; }
      const l = doc.layers.find((x) => x.index === s.layer);
      setBridgeMsg(l && !layerModes(l).includes("line") ? "Pontes só valem em camada de Linha, e esta é de outro modo." : null);
      dispatch({ type: "set_shapes", shapes: doc.shapes.map((x) => (x.id === s.id ? made : x)) });
      return;
    }
    if (measuring) {
      const p = rulePoint(mm, e.shiftKey);
      setRule(!rule || rule.b ? { a: p, b: null } : Math.hypot(p.x - rule.a.x, p.y - rule.a.y) > 1e-6 ? { a: rule.a, b: p } : rule);
      return;
    }
    const at = cornerUnder(mm);
    if (at) { makeCorners([at]); return; }
    // fora de um canto: escolhe a peça, para o botão Todos os cantos
    const id = hit(mm), unit = id ? withGroups(doc, [id]) : [];
    dispatch({ type: "select", ids: e.shiftKey ? [...new Set([...selection, ...unit])] : unit });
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
    if (clicking) { pressed.current = { x: e.clientX, y: e.clientY }; return; }
    if (editing) {
      const pull = bendUnder(mm);
      if (nodeShape && part && pull) {
        drag.current = { kind: "bend", id: nodeShape.id, part, handle: pull, start: mm, now: pull.p, started: false };
        return;
      }
      const at = nodeUnder(mm);
      if (nodeShape && at && !e.shiftKey) {
        const p = toWorld(nodeShape, nodeShape.polylines[at[0]].points[at[1]]);
        setNode(at);
        setPart(null);
        drag.current = { kind: "node", id: nodeShape.id, lines: nodeShape.polylines, at, start: mm, grab: { x: mm.x - p.x, y: mm.y - p.y }, targets: [...targetsFor([nodeShape.id]), ...(snapOn ? pointTargets(nodeShape, at) : [])], started: false };
        return;
      }
      setNode(null);
      setHoverPart("");
      // o trecho sob o ponteiro; se não for desta forma, abre a outra e já pega o trecho dela
      const tol = LINE_HIT / view.zoom;
      const id = nodeShape && edgeNear(nodeShape, mm, tol) ? nodeShape.id : hit(mm);
      const s = doc.shapes.find((x) => x.id === id && !x.image && !x.measure);
      if (!s) {
        if (!e.shiftKey) setPart(null);
        drag.current = { kind: "box", start: mm, add: e.shiftKey };
        return;
      }
      if (s.id !== nodeId) { setNodeId(s.id); dispatch({ type: "select", ids: withGroups(doc, [s.id]) }); }
      const old = s.id === nodeId ? part : null, lines = old?.lines ?? s.polylines;
      const edge = edgeNear({ ...s, polylines: lines }, mm, tol);
      if (!edge) { setPart(null); return; }
      const k = `${edge.at[0]}:${edge.at[1]}`;
      if (old && !e.shiftKey && old.edges.has(k)) { drag.current = { kind: "part", id: s.id, part: old, start: mm, box: null, targets: [], started: false }; return; }
      if (old && e.shiftKey) {
        // Shift soma o trecho, ou tira se já estava
        const more = stretchAt(lines, edge.at), edges = new Set(old.edges), off = old.edges.has(k);
        more.forEach((x) => (off ? edges.delete(x) : edges.add(x)));
        setPart(edges.size ? { ...old, edges, nodes: [] } : null);
        return;
      }
      const at0 = edgeNear(s, mm, tol)!.at, next: Part = { base: s.polylines, lines: s.polylines, edges: stretchAt(s.polylines, at0), nodes: [] };
      setPart(next);
      drag.current = { kind: "part", id: s.id, part: next, start: mm, box: null, targets: [], started: false };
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
    } else {
      if (!e.shiftKey) dispatch({ type: "select", ids: [] });
      drag.current = { kind: "box", start: mm, add: e.shiftKey };
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const cx = e.clientX - r.left, cy = e.clientY - r.top;
    const mm = toMm(cx, cy);
    onCursor(mm);
    const d = drag.current;
    if (!d && trimming) { const cut = cutUnder(mm); setCutHover(cut); setCursorStyle(cut ? "pointer" : "crosshair"); return; }
    if (!d && joining) { const e2 = endUnder(mm); setEndHover(e2); setCursorStyle(e2 ? "pointer" : undefined); return; }
    if (!d && bridging) { const b = bridgeUnder(mm); setBridgeAt(b); setCursorStyle(b ? "pointer" : undefined); return; }
    if (!d && measuring) { setRuleAt(rulePoint(mm, e.shiftKey)); setCursorStyle("crosshair"); return; }
    if (!d && cornering) { const at = cornerUnder(mm); setCornerHover(at); setCursorStyle(at || hit(mm) ? "pointer" : undefined); return; }
    if (!d && editing) {
      if (bendUnder(mm)) { setHoverPart(""); setCursorStyle("grab"); return; }
      const at = nodeUnder(mm), edge = !at && nodeShape ? edgeNear(nodeShape, mm, LINE_HIT / view.zoom) : null;
      setHoverPart(edge && nodeShape ? [...stretchAt(nodeShape.polylines, edge.at)].join(",") : "");
      setCursorStyle(at || edge ? "move" : hit(mm) ? "pointer" : undefined);
      return;
    }
    if (d?.kind === "box") {
      if (Math.hypot(mm.x - d.start.x, mm.y - d.start.y) * view.zoom < DRAG_MIN) { setBoxSel(null); return; }
      setBoxSel(boxOf(d.start, mm));
      return;
    }
    if (d?.kind === "bend") {
      if (!nodeShape || nodeShape.id !== d.id) return;
      let by = { x: mm.x - d.start.x, y: mm.y - d.start.y };
      if (!d.started) {
        if (Math.hypot(by.x, by.y) * view.zoom < DRAG_MIN) return;
        d.started = true;
        dispatch({ type: "begin_drag" });
      }
      if (e.shiftKey) { if (Math.abs(by.x) > Math.abs(by.y)) by = { x: by.x, y: 0 }; else by = { x: 0, y: by.y }; }
      d.now = { x: d.handle.p.x + by.x, y: d.handle.p.y + by.y };
      const next = bend(nodeShape, d.part, d.handle, by);
      dispatch({ type: "set_points", id: d.id, polylines: next.lines, commit: false });
      setPart({ ...next, base: next.lines });
      return;
    }
    if (d?.kind === "part") {
      if (!nodeShape || nodeShape.id !== d.id) return;
      let dx = mm.x - d.start.x, dy = mm.y - d.start.y;
      if (!d.started) {
        if (Math.hypot(dx, dy) * view.zoom < DRAG_MIN) return;
        d.started = true;
        const from = d.part.nodes.length ? d.part.base : d.part.lines, at = d.part.nodes.length ? d.part.nodes : edgeNodes(d.part.lines, d.part.edges);
        d.box = shapeBounds({ ...nodeShape, polylines: [{ closed: false, points: at.map(([k, i]) => from[k].points[i]) }] });
        d.targets = targetsFor([d.id]);
        dispatch({ type: "begin_drag" });
      }
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; } // Shift: só na horizontal ou na vertical
      const q = snapping && !e.shiftKey && !e.ctrlKey && !e.metaKey && d.box ? snapBox({ minX: d.box.minX + dx, minY: d.box.minY + dy, maxX: d.box.maxX + dx, maxY: d.box.maxY + dy }, d.targets, snapTol, snapGrid) : null;
      setGuides(q?.guides ?? []);
      const next = movePart(nodeShape, d.part, { x: dx + (q?.dx ?? 0), y: dy + (q?.dy ?? 0) });
      dispatch({ type: "set_points", id: d.id, polylines: next.base, commit: false });
      setPart(next.edges.size ? next : null);
      setHoverPart("");
      return;
    }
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
    if (!d) {
      const handle = drawing ? undefined : onRotateHandle(cx, cy) ? "grab" : handleCursor(handleAt(cx, cy));
      const over = drawing || showPreview || handle ? null : hit(mm);
      setHover(over);
      setCursorStyle(handle ?? (over ? "move" : undefined));
      return;
    }
    if (d.kind === "draw") {
      const q = drawPoint(mm, d.targets, e.shiftKey);
      setGuides(q.guides);
      if (isDrawTool(tool)) setDraft(drawShape(tool, d.start, q.p, { shift: e.shiftKey, fromCenter: e.ctrlKey || e.metaKey }, sides));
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
    if (d?.kind === "bend" && d.started) setPart((p) => (p ? { ...p } : p)); // volta a mostrar todas as bolinhas
    if (d?.kind === "box") {
      setBoxSel(null);
      const r = canvasRef.current!.getBoundingClientRect(), mm = toMm(e.clientX - r.left, e.clientY - r.top), box = boxOf(d.start, mm);
      if (Math.hypot(mm.x - d.start.x, mm.y - d.start.y) * view.zoom < DRAG_MIN) return;
      if (!editing) { const ids = withGroups(doc, inBox(box)); dispatch({ type: "select", ids: d.add ? [...new Set([...selection, ...ids])] : ids }); return; }
      if (nodeShape) setPart(boxPart(nodeShape, box, d.add ? part : null) ?? (d.add ? part : null));
      return;
    }
    if (d?.kind !== "draw" || !isDrawTool(tool)) return;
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
    if (!nodeShape || (!picked && !part) || e.ctrlKey || e.metaKey) return;
    if (part && (e.key === "Delete" || e.key === "Backspace")) { dropPart(false); return; }
    if (picked && (e.key === "Delete" || e.key === "Backspace")) { setPoints(deleteNode(nodeShape.polylines, picked)); return; }
    const k = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    const step = ({ ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, -k], ArrowDown: [0, k] } as Record<string, [number, number]>)[e.key];
    if (!step) return;
    if (part) {
      const next = movePart(nodeShape, part, { x: step[0], y: step[1] });
      setPoints(next.base);
      if (next.edges.size) setPart(next);
      return;
    }
    if (!picked) return;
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
        onClick={onClick}
        onPointerLeave={() => { onCursor(null); setHover(null); setHoverPart(""); setCutHover(null); setCornerHover(null); setEndHover(null); setBridgeAt(null); setRuleAt(null); }}
        onWheel={onWheel}
        onDoubleClick={(e) => {
          if (drawing || clicking || showPreview) return;
          const r = canvasRef.current!.getBoundingClientRect();
          const mm = toMm(e.clientX - r.left, e.clientY - r.top);
          if (editing) {
            // duplo clique na linha põe um nó ali (em cima de um nó que já existe, não)
            if (!nodeShape || nodeUnder(mm)) return;
            const edge = edgeNear(nodeShape, mm, LINE_HIT / view.zoom);
            if (edge) setPoints(insertNode(nodeShape.polylines, edge.at, toLocal(nodeShape, edge.p)), [edge.at[0], edge.at[1] + 1]);
            return;
          }
          const id = hit(mm);
          const s = doc.shapes.find((x) => x.id === id);
          if (s?.text || s?.image) onEdit?.(s.id);
          else if (s && !s.measure) { opening.current = s.id; onNodesOpen?.(); }
        }}
        onContextMenu={(e) => e.preventDefault()}
      />
      {simulating && <Simulation view={view} size={size} segments={preview!.segments} rasters={rasters} live={sim.live} finished={sim.finished} busy={sim.busy}
        travel={travel} onTravel={(v) => { localStorage.setItem(TRAVEL_KEY, v ? "1" : "0"); setTravel(v); }} startBar={sim.startBar} onStartBar={sim.onStartBar} theme={light} />}
      {doc.shapes.length === 0 && (
        <div className="workspace-empty">
          <p>Nada na área ainda.</p>
          <p className="muted">Importe um SVG, PDF, AI ou uma imagem (PNG, JPG, BMP) pelo botão <b>Importar</b>{importKey && <> ou com <kbd>{importKey}</kbd></>}, ou desenhe com as ferramentas da barra de cima.</p>
        </div>
      )}
      <div className="sr-only" aria-live="polite">{announce}</div>
      {editing && (
        <div className="ws-nodes" role="group" aria-label="Editar linhas">
          {!nodeShape ? <span>Clique numa linha para editar.</span> : (
            <>
              <span role="status">
                {part ? "Pedaço escolhido: arraste para mover, ou puxe uma bolinha para curvar. Shift e clique soma outro."
                  : picked ? `Nó ${picked[1] + 1} de ${nodeShape.polylines[picked[0]].points.length}.`
                  : "Clique numa linha para pegar o trecho, ou faça uma caixa em volta para pegar só um pedaço. Duplo clique põe um nó."}
                {nodeShape.text && " Ao mexer, este texto vira desenho e não dá mais para reescrever."}
              </span>
              {part && (
                <>
                  <button className="btn secondary sm" title="Tira só este pedaço da linha (Delete)" onClick={() => dropPart(false)}>Apagar pedaço</button>
                  <button className="btn secondary sm" title="Vira uma peça à parte, para mover ou trocar de camada" onClick={() => dropPart(true)}>Separar</button>
                  <button className="btn secondary sm" title="Troca o pedaço por uma linha reta entre as pontas" disabled={!straighten(part)} onClick={() => setPoints(straighten(part))}>Deixar reto</button>
                </>
              )}
              {picked && (
                <>
                  <button className="btn secondary sm" disabled={!deleteNode(nodeShape.polylines, picked)} onClick={() => setPoints(deleteNode(nodeShape.polylines, picked))}>Apagar nó</button>
                  <button className="btn secondary sm" disabled={!cutAt(nodeShape.polylines, picked)} title="Abre o caminho neste ponto" onClick={() => setPoints(cutAt(nodeShape.polylines, picked))}>Cortar no nó</button>
                  <button className="btn secondary sm" disabled={!closePath(nodeShape.polylines, picked[0])} title="Liga as duas pontas do caminho deste nó" onClick={() => setPoints(closePath(nodeShape.polylines, picked[0]))}>Fechar caminho</button>
                </>
              )}
            </>
          )}
          <button className="btn primary sm" onClick={onNodesDone}>Pronto</button>
        </div>
      )}
      {trimming && (
        <div className="ws-nodes" role="group" aria-label="Tesoura">
          <span>Clique no pedaço que quer tirar. Ele some até onde cruza com outra linha, e as pontas se juntam numa peça só.</span>
          <button className="btn primary sm" onClick={onNodesDone}>Pronto</button>
        </div>
      )}
      {cornering && <CornerBar value={cornerSet} count={chosen.length} msg={cornerMsg} onChange={setCornerSet} onAll={() => makeCorners(chosen)} onDone={() => onNodesDone?.()} />}
      {joining && <JoinBar how={how} picked={!!endA} ends={ends.length} onHow={setHow} onDone={() => onNodesDone?.()} />}
      {bridging && <BridgeBar width={bridgeW} msg={bridgeMsg} onWidth={(w) => { localStorage.setItem(BRIDGE_KEY, String(w)); setBridgeW(w); }} onDone={() => onNodesDone?.()} />}
      {measuring && <MeasureBar text={rule?.b ? ruleText(rule.a, rule.b) : null} ready={!!rule?.b} onDone={() => onNodesDone?.()}
        onKeep={() => { if (rule?.b) { dispatch({ type: "add_measure", a: rule.a, b: rule.b }); onNodesDone?.(); } }} />}
      <div className="ws-tools" role="group" aria-label="Ver a grade">
        <button className="btn ghost" aria-pressed={snapOn} onClick={toggleSnap} title="Ao arrastar, esticar ou desenhar, a peça gruda nas bordas e no centro das outras e da área. Segure Ctrl para soltar."><Icon name="magnet" size={20} />Encaixe</button>
        <button className="btn ghost" aria-pressed={gridOn} onClick={toggleGrid} title={`Grudar nas linhas da grade (${gridStep} mm)`}><Icon name="grid" size={20} />Grade</button>
        <button className="btn ghost" onClick={fit} title="Mostrar a área toda (Ctrl+0)"><Icon name="frame" size={20} />Ajustar à tela</button>
      </div>
    </div>
  );
}

const fmt = (v: number) => (Math.round(v * 10) / 10).toLocaleString(locale());
const fmt2 = (v: number) => (Math.round(v * 100) / 100).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 2 });
/** Distância, lados e ângulo (0° para a direita, subindo no sentido anti-horário). */
function ruleText(a: Pt, b: Pt) {
  const dx = b.x - a.x, dy = b.y - a.y, deg = ((Math.atan2(-dy, dx) * 180) / Math.PI + 360) % 360;
  return `${fmt2(Math.hypot(dx, dy))} mm. Na horizontal ${fmt2(Math.abs(dx))}, na vertical ${fmt2(Math.abs(dy))}, ângulo ${fmt(deg)}°.`;
}
const LIGHT = "(prefers-color-scheme: light)";
const TRAVEL_KEY = "laser.simulacaoSemGravar";
const BRIDGE_KEY = "laser.ponte";
const SNAP_KEY = "laser.encaixe", GRID_KEY = "laser.encaixeGrade";
const SNAP_PX = 6; // distância na tela em que a peça gruda
const DRAG_MIN = 3; // px que o ponteiro anda até o clique virar arrasto
const BOX_PAD = 4; // px entre a arte e a caixa de seleção
const HANDLE_HIT = 6; // px de tolerância para pegar uma alça
const CORNER_HIT = 14; // px de tolerância para pegar um canto
const MAX_DOTS = 400; // mais cantos que isso à vista viram poluição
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
type PartDrag = { kind: "part"; id: string; /** antes de arrastar */ part: Part; start: Pt; box: Box | null; targets: Box[]; started: boolean };
type BendDrag = { kind: "bend"; id: string; /** antes de puxar */ part: Part; handle: Bend; start: Pt; now: Pt; started: boolean };
type BoxDrag = { kind: "box"; start: Pt; add: boolean };
const NODE_HIT = 7; // px de tolerância para pegar um nó
const LINE_HIT = 8; // px de tolerância para pegar uma linha

const boxOf = (a: Pt, b: Pt): Box => ({ minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) });

// as formas não mudam por dentro: a caixa de cada uma se calcula uma vez só
const boxes = new WeakMap<Shape, Box>();
function boundsOf(s: Shape): Box {
  let b = boxes.get(s);
  if (!b) boxes.set(s, (b = shapeBounds(s)));
  return b;
}

/** O ponto está na parte pintada? Par-ímpar, como no núcleo. */
function inside(lines: Polyline[], p: Pt) {
  let odd = false;
  for (const { points, closed } of lines) {
    if (!closed) continue;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i], b = points[j];
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) odd = !odd;
    }
  }
  return odd;
}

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
