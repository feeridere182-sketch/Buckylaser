// Mais ferramentas que criam peças: caixa de encaixe, embutir uma peça na outra, texturas e madeira que dobra.

import { useEffect, useMemo, useState } from "react";
import { buildBox, type BoxSpec } from "../box";
import { applyNest, nest } from "../curves";
import { clipInside, patternLines, type Hinge, type PatternKind } from "../pattern";
import type { CombineOp, Polyline, Shape } from "../types";
import { Frame, boxOf, br, flat, type Result, type ToolProps } from "./ExtrasDialog";
import { NumberField, Toggle } from "./controls";
import { locale } from "../i18n";

/** Limite de trechos de uma textura: acima disso o trabalho levaria horas. */
const MAX_LINES = 20_000;
const fail = (problem: string): Result => ({ lines: [], status: "", problem, run: () => {} });
const move = (lines: Polyline[], x: number, y: number) => lines.map((l) => ({ ...l, points: l.points.map((q) => ({ x: q.x + x, y: q.y + y })) }));
const KERF_HINT = "Para medir a largura do corte: com ela em 0, corte um quadrado de 20 mm e meça. O que faltar para 20 é a largura.";

/** Formas selecionadas que têm um dentro e um fora. */
export const solid = (sel: Shape[]) => sel.filter((s) => !s.image && !s.measure && s.polylines.length > 0 && s.polylines.every((p) => p.closed));

/** Pede as contas de contorno ao núcleo; a resposta velha some quando o pedido muda. */
function useCombine(p: ToolProps, shapes: Shape[], ops: CombineOp[]) {
  const [got, setGot] = useState<{ ops: CombineOp[]; lines?: Polyline[][]; error?: string } | null>(null);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => Promise.all(ops.map((op) => p.bridge.combineShapes(shapes, op)))
      .then((r) => { if (live) setGot({ ops, lines: r.map((x) => x.polylines) }); }, (e) => { if (live) setGot({ ops, error: String(e) }); }), 120);
    return () => { live = false; clearTimeout(t); };
  }, [p.bridge, shapes, ops]);
  return got?.ops === ops ? got : null;
}

export function BoxTool(p: ToolProps) {
  const [s, setS] = useState<BoxSpec>({ width: 100, height: 60, depth: 80, t: 3, finger: 10, lid: true, inside: false });
  const [kerf, setKerf] = useState(0.1);
  const set = (x: Partial<BoxSpec>) => setS((o) => ({ ...o, ...x }));
  const r = useMemo<Result>(() => {
    const b = buildBox(s);
    if (typeof b === "string") return fail(b);
    // arruma os lados na chapa, com espaço para o corte
    const shapes = b.panels.map((q): Shape => ({ id: q.name, layer: 0, transform: [1, 0, 0, 1, 0, 0], hidden: false, polylines: [q.line] }));
    const doc = { layers: [], shapes }, n = nest(doc, shapes.map((x) => x.id), { w: p.device.width_mm, h: p.device.height_mm }, 4, true);
    if (n.left) return fail("Os lados não cabem todos na área do aparelho. Diminua a caixa.");
    const placed = applyNest(doc, n).map((x) => move(flat([x]), 2, 2)), all = placed.flat(), size = boxOf(all);
    return {
      lines: all, status: `${b.panels.length} peças em ${br(size.w)} × ${br(size.h)} mm. Por fora, a caixa fica com ${br(b.w)} × ${br(b.d)} × ${br(b.h)} mm.`,
      run: () => p.dispatch({ type: "add_parts", drop: [], parts: [{ name: "Caixa", from: "active", kerf_mm: kerf, pieces: placed }] }),
    };
  }, [s, kerf, p.device, p.dispatch]);
  return (
    <Frame p={p} r={r} action="Criar caixa">
      <div className="row">
        <NumberField label="Largura" unit="mm" value={s.width} min={10} max={2000} decimals={2} onCommit={(width) => set({ width })} />
        <NumberField label="Fundo" unit="mm" value={s.depth} min={10} max={2000} decimals={2} onCommit={(depth) => set({ depth })} />
        <NumberField label="Altura" unit="mm" value={s.height} min={10} max={2000} decimals={2} onCommit={(height) => set({ height })} />
      </div>
      <div className="row">
        <NumberField label="Espessura da madeira" unit="mm" value={s.t} min={0.5} max={30} decimals={2} onCommit={(t) => set({ t })} />
        <NumberField label="Largura dos dentes" unit="mm" value={s.finger} min={2} max={200} decimals={1} onCommit={(finger) => set({ finger })} />
        <NumberField label="Largura do corte" unit="mm" value={kerf} min={0} max={2} decimals={3} onCommit={setKerf} />
      </div>
      <Toggle showLabel label="Com tampa" checked={s.lid} onChange={(lid) => set({ lid })} />
      <Toggle showLabel label="As medidas são do espaço de dentro" checked={s.inside} onChange={(inside) => set({ inside })} />
      <p className="hint">Meça a espessura de verdade: MDF de 3 mm pode ter 2,8.</p>
      <p className="hint">{KERF_HINT}</p>
      <p className="hint">Encaixe frouxo: aumente a largura do corte. Apertado demais: diminua.</p>
    </Frame>
  );
}

export function InlayTool(p: ToolProps) {
  const shapes = useMemo(() => solid(p.sel), [p.sel]);
  const [kerf, setKerf] = useState(0.1);
  const [slack, setSlack] = useState(0);
  // cortando em cima da linha, o buraco cresce meia largura e a peça encolhe meia: a peça precisa sair maior
  const grow = kerf - slack / 2;
  const ops = useMemo<CombineOp[]>(() => [{ op: "union" }, ...(Math.abs(grow) > 1e-6 ? [{ op: "outline" as const, distance_mm: grow, round: grow > 0, fill_holes: false }] : [])], [grow]);
  const got = useCombine(p, shapes, ops);
  const r = useMemo<Result | null>(() => {
    if (!got) return null;
    if (!got.lines) return fail(got.error!);
    const hole = got.lines[0], own = got.lines[1] ?? hole, a = boxOf(hole), b = boxOf(own);
    // ao lado do buraco, ou embaixo quando não cabe
    const right = a.x + a.w + 5 + b.w <= p.device.width_mm;
    const piece = right ? move(own, a.x + a.w + 5 - b.x, 0) : move(own, 0, a.y + a.h + 5 - b.y);
    const from = shapes[0].layer;
    return {
      lines: [...hole, ...piece], status: `Buraco de ${br(a.w)} × ${br(a.h)} mm. A peça sai ${(2 * grow).toLocaleString(locale(), { maximumFractionDigits: 3 })} mm maior no desenho.`,
      run: () => p.dispatch({ type: "add_parts", drop: shapes.map((s) => s.id), parts: [{ name: "Buraco", from, kerf_mm: 0, pieces: [hole] }, { name: "Peça", from, kerf_mm: 0, pieces: [piece] }] }),
    };
  }, [got, grow, shapes, p.device, p.dispatch]);
  return (
    <Frame p={p} r={r} action="Criar buraco e peça">
      <div className="row">
        <NumberField label="Largura do corte" unit="mm" value={kerf} min={0} max={2} decimals={3} onCommit={setKerf} />
        <NumberField label="Folga" unit="mm" value={slack} min={-0.5} max={2} decimals={3} onCommit={setSlack} />
      </div>
      <p className="hint">O buraco e a peça entram em duas camadas. Desligue a Saída de uma para cortar a outra em outra madeira, da mesma espessura.</p>
      <p className="hint">{KERF_HINT}</p>
    </Frame>
  );
}

const KINDS: [PatternKind, string][] = [["hex", "Colmeia"], ["brick", "Tijolos"], ["wave", "Ondas"], ["diamond", "Losangos"], ["grid", "Quadrados"], ["hinge", "Madeira que dobra"]];

export function PatternTool(p: ToolProps) {
  const shapes = useMemo(() => solid(p.sel), [p.sel]);
  const [kind, setKind] = useState<PatternKind>("hex");
  const [size, setSize] = useState(8);
  const [margin, setMargin] = useState(0);
  const [h, setH] = useState<Hinge>({ cut: 20, gap: 3, step: 2, flat: false });
  const hinge = kind === "hinge", edge = hinge ? 0 : margin;
  const ops = useMemo<CombineOp[]>(() => [edge > 0 ? { op: "outline", distance_mm: -edge, round: false, fill_holes: false } : { op: "union" }], [edge]);
  const got = useCombine(p, shapes, ops);
  const r = useMemo<Result | null>(() => {
    if (!got) return null;
    if (!got.lines) return fail(got.error!);
    const region = got.lines[0], b = boxOf(region);
    const rough = hinge ? (b.w * b.h) / (h.step * (h.cut + h.gap)) : (b.w * b.h) / (size * size);
    if (rough > MAX_LINES) return fail("São linhas demais. Use um desenho maior ou uma forma menor.");
    const lines = clipInside(patternLines(kind, size, b, h), region);
    if (!lines.length) return fail("Nenhuma linha cabe nesta forma com essas medidas.");
    const metres = lines.reduce((n, l) => n + l.points.slice(1).reduce((k, q, i) => k + Math.hypot(q.x - l.points[i].x, q.y - l.points[i].y), 0), 0) / 1000;
    return {
      lines: [...flat(shapes), ...lines], status: `${lines.length} linhas, ${br(metres)} m no total.`,
      run: () => p.dispatch({ type: "add_parts", drop: [], parts: [{ name: hinge ? "Dobra" : "Textura", from: hinge ? shapes[0].layer : null, kerf_mm: 0, pieces: [lines] }] }),
    };
  }, [got, kind, size, h, hinge, shapes, p.dispatch]);
  return (
    <Frame p={p} r={r} action="Encher a forma">
      <label className="f"><span>Padrão</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as PatternKind)}>{KINDS.map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select>
      </label>
      {hinge ? (
        <>
          <div className="row">
            <NumberField label="Comprimento do corte" unit="mm" value={h.cut} min={2} max={300} decimals={1} onCommit={(cut) => setH({ ...h, cut })} />
            <NumberField label="Madeira entre cortes" unit="mm" value={h.gap} min={0.5} max={50} decimals={1} onCommit={(gap) => setH({ ...h, gap })} />
            <NumberField label="Distância entre fileiras" unit="mm" value={h.step} min={0.5} max={50} decimals={1} onCommit={(step) => setH({ ...h, step })} />
          </div>
          <Toggle showLabel label="Cortes deitados" checked={h.flat} onChange={(v) => setH({ ...h, flat: v })} />
          <p className="hint">A madeira dobra em volta de um eixo na direção dos cortes. Fileiras mais juntas e cortes mais longos dobram mais, e quebram mais fácil: teste num pedaço pequeno.</p>
        </>
      ) : (
        <>
          <div className="row">
            <NumberField label="Tamanho do desenho" unit="mm" value={size} min={1} max={200} decimals={1} onCommit={setSize} />
            <NumberField label="Distância da borda" unit="mm" value={margin} min={0} max={100} decimals={1} onCommit={setMargin} />
          </div>
          <p className="hint">Entra numa camada de Linha só dela, com os ajustes de fábrica. Confira velocidade e potência antes de gravar.</p>
        </>
      )}
    </Frame>
  );
}
