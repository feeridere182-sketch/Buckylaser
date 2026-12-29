// Mais ferramentas: caixa, embutir e texturas (MakeTools), código QR e de barras, texto em curva, cópias num caminho, juntar peças e deformar.
// Uma janela só, com a lista e, por dentro, cada ferramenta com a prévia do resultado.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Bridge } from "../bridge";
import { type Bend, applyNest, bend, copyPlaces, nest, pathOf, startFraction, textOnPath } from "../curves";
import { type CodeSpec, buildCode, defaultCode } from "../codes";
import { type Action, type Doc, rotateAbout, selectionBounds, units } from "../project";
import type { Device, Polyline, Shape, TextOutline } from "../types";
import { MAX_POINTS, MAX_SHAPES } from "./GridDialog";
import { NumberField, SliderField, Toggle } from "./controls";
import { locale } from "../i18n";
import { BoxTool, InlayTool, PatternTool, solid } from "./MakeTools";

type Props = { bridge: Bridge; doc: Doc; selection: string[]; device: Device; dispatch: (a: Action) => void; onClose: () => void };
type Tool = "box" | "inlay" | "pattern" | "code" | "curve" | "along" | "nest" | "bend";
/** O que a ferramenta faria agora: a prévia, o que fica no aviso e a ação do botão. */
export type Result = { lines: Polyline[]; shapes?: Shape[]; status: string; problem?: string | null; warn?: string | null; run: () => void };

const NAMES: Record<Tool, [string, string]> = {
  box: ["Caixa de encaixe", "Digite as medidas e a espessura da madeira: os lados saem com os dentes prontos."],
  inlay: ["Embutir uma peça na outra", "Selecione o desenho para fazer o buraco e a peça que entra justa nele."],
  pattern: ["Texturas e madeira que dobra", "Selecione uma forma fechada para encher com um padrão ou com cortes que deixam a madeira flexível."],
  code: ["Código QR ou de barras", "Link, telefone ou número de peça para ler com o celular."],
  curve: ["Texto em curva", "Selecione um texto de uma linha e a forma que ele vai seguir."],
  along: ["Cópias num caminho", "Selecione a peça e a linha que as cópias vão seguir."],
  nest: ["Juntar peças", "Selecione duas peças ou mais para arrumar em fileiras e gastar menos material."],
  bend: ["Deformar", "Selecione formas para curvar, afinar ou ondular."],
};
export const br = (v: number) => (Math.round(v * 10) / 10).toLocaleString(locale());
const d = (lines: Polyline[], t: Shape["transform"] = [1, 0, 0, 1, 0, 0]) =>
  lines.map((p) => "M" + p.points.map((q) => `${(t[0] * q.x + t[2] * q.y + t[4]).toFixed(2)} ${(t[1] * q.x + t[3] * q.y + t[5]).toFixed(2)}`).join("L") + (p.closed ? "Z" : "")).join("");
export const flat = (s: Shape[]): Polyline[] => s.flatMap((x) => x.polylines.map((p) => ({ ...p, points: p.points.map((q) => { const t = x.transform; return { x: t[0] * q.x + t[2] * q.y + t[4], y: t[1] * q.x + t[3] * q.y + t[5] }; }) })));
export const boxOf = (lines: Polyline[]) => {
  let [a, b, c, e] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const l of lines) for (const p of l.points) { a = Math.min(a, p.x); b = Math.min(b, p.y); c = Math.max(c, p.x); e = Math.max(e, p.y); }
  return { x: a, y: b, w: c - a, h: e - b };
};

export function ExtrasDialog(props: Props) {
  const { doc, selection, onClose } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const [tool, setTool] = useState<Tool | null>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const sel = useMemo(() => { const s = new Set(selection); return doc.shapes.filter((x) => s.has(x.id) && !x.measure); }, [doc, selection]);
  const text = sel.find((s) => s.text && !s.text.text.trim().includes("\n"));
  const can: Record<Tool, boolean> = {
    box: true,
    inlay: solid(sel).length > 0,
    pattern: solid(sel).length > 0,
    code: true,
    curve: !!text && sel.some((s) => s !== text && pathOf(s)),
    along: units(doc, selection).length > 1 && sel.some((s) => pathOf(s)),
    nest: units(doc, selection).length > 1,
    bend: sel.some((s) => !s.image),
  };
  const back = () => setTool(null);
  const View = tool && { box: BoxTool, inlay: InlayTool, pattern: PatternTool, code: CodeTool, curve: CurveTool, along: AlongTool, nest: NestTool, bend: BendTool }[tool];
  return (
    <dialog ref={ref} className="dialog" aria-labelledby="ex-h" onCancel={onClose}>
      <h2 id="ex-h" className="dialog-h">{tool ? NAMES[tool][0] : "Mais ferramentas"}</h2>
      {View ? <View {...props} sel={sel} text={text} back={back} /> : (
        <div className="dialog-b stack">
          <ul className="tool-list">
            {(Object.keys(NAMES) as Tool[]).map((t) => (
              <li key={t}>
                <button type="button" className="btn secondary" disabled={!can[t]} aria-describedby={`ex-${t}`} onClick={() => setTool(t)}>{NAMES[t][0]}</button>
                <span id={`ex-${t}`} className="small muted">{NAMES[t][1]}</span>
              </li>
            ))}
          </ul>
          <div className="dialog-f"><button type="button" className="btn secondary" onClick={onClose}>Fechar</button></div>
        </div>
      )}
    </dialog>
  );
}

export type ToolProps = Props & { sel: Shape[]; text?: Shape; back: () => void };

export function Frame({ p, r, action, children }: { p: ToolProps; r: Result | null; action: string; children: ReactNode }) {
  const b = r && r.lines.length ? boxOf(r.lines) : null;
  const out = !!b && (b.x < -1e-6 || b.y < -1e-6 || b.x + b.w > p.device.width_mm + 1e-6 || b.y + b.h > p.device.height_mm + 1e-6);
  const pad = b ? Math.max(b.w, b.h, 1) * 0.04 : 0;
  const bad = r?.problem ?? null, warn = r?.warn ?? (out ? "Parte do resultado fica fora da área do aparelho." : null);
  return (
    <div className="dialog-b stack">
      {children}
      <svg className="grid-mini" viewBox={b ? `${b.x - pad} ${b.y - pad} ${b.w + 2 * pad} ${b.h + 2 * pad}` : "0 0 1 1"} aria-hidden>
        {b && !bad && <path className="result" d={d(r!.lines)} />}
      </svg>
      <p className="muted small" role="status">{bad ? "" : r?.status}</p>
      <div className="dialog-f">
        {(bad || warn) && <p role="alert" className={bad ? "notice error" : "warning-text"}>{bad ?? warn}</p>}
        <button type="button" className="btn secondary" onClick={p.back}>Voltar</button>
        <button type="button" className="btn primary" disabled={!r || !!bad} onClick={() => { r!.run(); p.onClose(); }}>{action}</button>
      </div>
    </div>
  );
}

function CodeTool(p: ToolProps) {
  const [s, setS] = useState<CodeSpec>(defaultCode);
  const set = (x: Partial<CodeSpec>) => setS((o) => ({ ...o, ...x }));
  const r = useMemo<Result | null>(() => {
    if (!s.text) return null;
    try {
      const c = buildCode(s), x = (p.device.width_mm - c.width_mm) / 2, y = (p.device.height_mm - c.height_mm) / 2;
      const lines = c.polylines.map((l) => ({ ...l, points: l.points.map((q) => ({ x: q.x + x, y: q.y + y })) }));
      return {
        lines, status: `${br(c.width_mm)} × ${br(c.height_mm)} mm; o quadradinho menor tem ${c.module_mm.toLocaleString(locale(), { maximumFractionDigits: 2 })} mm.`,
        warn: c.module_mm < 0.3 ? "O código está muito pequeno para o ponto do laser: aumente ou escreva menos." : null,
        run: () => p.dispatch({ type: "add_filled", polylines: c.polylines, x, y, name: s.kind === "qr" ? "Código QR" : "Código de barras" }),
      };
    } catch (e) { return { lines: [], status: "", problem: String(e), run: () => {} }; }
  }, [s, p.device, p.dispatch]);
  return (
    <Frame p={p} r={r} action="Inserir">
      <label className="f"><span>Tipo</span>
        <select value={s.kind} onChange={(e) => set({ kind: e.target.value as CodeSpec["kind"], size_mm: e.target.value === "qr" ? 30 : 60 })}>
          <option value="qr">QR</option><option value="bar">Barras (Code 128)</option>
        </select>
      </label>
      <label className="f"><span>O que o código diz</span><input type="text" className="text" value={s.text} autoFocus onChange={(e) => set({ text: e.target.value })} /></label>
      <div className="row">
        <NumberField label={s.kind === "qr" ? "Lado" : "Largura"} unit="mm" value={s.size_mm} min={5} max={500} decimals={1} onCommit={(v) => set({ size_mm: v })} />
        {s.kind === "bar" ? <NumberField label="Altura" unit="mm" value={s.height_mm} min={2} max={200} decimals={1} onCommit={(v) => set({ height_mm: v })} /> : (
          <label className="f"><span>Aguenta riscos e sujeira</span>
            <select value={s.level} onChange={(e) => set({ level: e.target.value as CodeSpec["level"] })}>
              <option value="L">Pouco (código mais simples)</option><option value="M">Normal</option><option value="Q">Bastante</option><option value="H">Muito (código mais denso)</option>
            </select>
          </label>
        )}
      </div>
      <Toggle showLabel label="Material escuro que clareia: gravar o fundo" checked={s.negative} onChange={(negative) => set({ negative })} />
      <p className="hint">Entra numa camada de Preenchimento. Deixe uma margem lisa em volta e teste a leitura com o celular antes de gravar a peça.</p>
    </Frame>
  );
}

/** Escolha do caminho entre as formas selecionadas; começa na maior. */
function usePath(sel: Shape[], not?: Shape) {
  const options = useMemo(() => sel.filter((s) => s !== not && !s.text).concat(sel.filter((s) => s !== not && !!s.text)).map((s) => ({ s, path: pathOf(s) })).filter((o): o is { s: Shape; path: Polyline } => !!o.path)
    .sort((a, b) => { const x = boxOf([a.path]), y = boxOf([b.path]); return Math.hypot(y.w, y.h) - Math.hypot(x.w, x.h); }), [sel, not]);
  const [i, setI] = useState(0);
  const field = options.length > 1 && (
    <label className="f"><span>Caminho</span>
      <select value={i} onChange={(e) => setI(Number(e.target.value))}>
        {options.map((o, k) => { const b = boxOf([o.path]); return <option key={o.s.id} value={k}>{`${o.path.closed ? "Contorno" : "Linha"} de ${br(b.w)} × ${br(b.h)} mm`}</option>; })}
      </select>
    </label>
  );
  return { shape: options[i].s, path: options[i].path, field };
}

function CurveTool(p: ToolProps) {
  const text = p.text!;
  const { shape, path, field } = usePath(p.sel, text);
  const [outline, setOutline] = useState<TextOutline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [gap, setGap] = useState(1);
  const [under, setUnder] = useState(false);
  const [drop, setDrop] = useState(false);
  useEffect(() => { p.bridge.renderText(text.text!).then(setOutline, (e) => setError(String(e))); }, [p.bridge, text]);
  const where = at ?? startFraction(path);
  const r = useMemo<Result | null>(() => {
    if (error) return { lines: [], status: "", problem: error, run: () => {} };
    if (!outline) return null;
    // o texto pode ter sido aumentado na tela: vale o tamanho que se vê
    const k = Math.sqrt(Math.abs(text.transform[0] * text.transform[3] - text.transform[1] * text.transform[2]));
    const big = outline.polylines.map((l) => ({ ...l, points: l.points.map((q) => ({ x: q.x * k, y: q.y * k })) }));
    const lines = textOnPath(big, outline.baseline_mm * k, path, { at: where, gap_mm: gap, under });
    return {
      lines: [...lines, ...flat([shape])], status: "O texto vira desenho: depois não dá para editar as letras (Ctrl+Z desfaz).",
      run: () => p.dispatch({ type: "set_shapes", shapes: p.doc.shapes.filter((s) => !(drop && s.id === shape.id)).map((s) => {
        if (s.id !== text.id) return s;
        const { text: _, ...rest } = s;
        return { ...rest, transform: [1, 0, 0, 1, 0, 0], polylines: lines };
      }) }),
    };
  }, [outline, error, path, shape, where, gap, under, drop, text, p.doc, p.dispatch]);
  return (
    <Frame p={p} r={r} action="Curvar texto">
      {field}
      <SliderField label="Posição no caminho" unit="%" min={0} max={100} step={0.5} decimals={1} value={Math.round(where * 1000) / 10} onChange={(v) => setAt(v / 100)} />
      <NumberField label="Distância do caminho" unit="mm" value={gap} min={-50} max={100} decimals={1} onCommit={setGap} />
      <Toggle showLabel label="Do outro lado do caminho" checked={under} onChange={setUnder} />
      <Toggle showLabel label="Apagar a forma do caminho" checked={drop} onChange={setDrop} />
    </Frame>
  );
}

function AlongTool(p: ToolProps) {
  const { shape, path, field } = usePath(p.sel);
  const [count, setCount] = useState(8);
  const [turn, setTurn] = useState(true);
  const [drop, setDrop] = useState(false);
  const r = useMemo<Result>(() => {
    const pieces = p.sel.filter((s) => s.id !== shape.id && !(shape.group && s.group === shape.group));
    if (!pieces.length) return { lines: [], status: "", problem: "Falta a peça: o caminho escolhido faz parte dela.", run: () => {} };
    const b = selectionBounds(p.doc, pieces.map((s) => s.id))!, cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    const points = pieces.reduce((n, s) => n + s.polylines.reduce((k, l) => k + l.points.length, 0), 0);
    if (count * pieces.length > MAX_SHAPES || count * points > MAX_POINTS) return { lines: [], status: "", problem: "São cópias demais para esta peça. Use uma quantidade menor.", run: () => {} };
    const copies = copyPlaces(path, count, turn).map((at) => pieces.map((s): Shape => {
      const t = rotateAbout(s.transform, -at.deg, cx, cy);
      return { ...s, transform: [t[0], t[1], t[2], t[3], t[4] + at.x - cx, t[5] + at.y - cy] };
    }));
    return {
      lines: [...flat(copies.flat()), ...(drop ? [] : flat([shape]))], status: `${count} cópias. A peça original fica onde está.`,
      run: () => p.dispatch({ type: "set_shapes", shapes: p.doc.shapes.filter((s) => !(drop && s.id === shape.id)), added: copies }),
    };
  }, [p.sel, p.doc, p.dispatch, shape, path, count, turn, drop]);
  return (
    <Frame p={p} r={r} action="Criar cópias">
      {field}
      <NumberField label="Quantidade" unit="cópias" value={count} min={1} max={1000} decimals={0} onCommit={(v) => setCount(Math.round(v))} />
      <Toggle showLabel label="Girar as cópias com o caminho" checked={turn} onChange={setTurn} />
      <Toggle showLabel label="Apagar a forma do caminho" checked={drop} onChange={setDrop} />
    </Frame>
  );
}

function NestTool(p: ToolProps) {
  const [w, setW] = useState(p.device.width_mm);
  const [h, setH] = useState(p.device.height_mm);
  const [gap, setGap] = useState(2);
  const [rotate, setRotate] = useState(true);
  const r = useMemo<Result>(() => {
    const n = nest(p.doc, p.selection, { w, h }, gap, rotate);
    const shapes = applyNest(p.doc, n), done = new Set(n.moves.flatMap((m) => m.ids));
    return {
      lines: flat(shapes.filter((s) => done.has(s.id))), status: `${n.moves.length} peças em ${br(n.width)} × ${br(n.height)} mm.`,
      problem: n.moves.length ? null : "Nenhuma peça cabe nesse espaço.", warn: n.left ? `${n.left} peça(s) não coube(ram) e fica(m) onde está(ão).` : null,
      run: () => p.dispatch({ type: "set_shapes", shapes }),
    };
  }, [p.doc, p.selection, p.dispatch, w, h, gap, rotate]);
  return (
    <Frame p={p} r={r} action="Juntar">
      <p className="hint">Arruma as peças em fileiras a partir do canto de cima, à esquerda. Conta a caixa de cada peça; formas do mesmo grupo andam juntas.</p>
      <div className="row">
        <NumberField label="Largura do material" unit="mm" value={w} min={5} max={5000} decimals={1} onCommit={setW} />
        <NumberField label="Altura do material" unit="mm" value={h} min={5} max={5000} decimals={1} onCommit={setH} />
        <NumberField label="Espaço entre peças" unit="mm" value={gap} min={0} max={100} decimals={1} onCommit={setGap} />
      </div>
      <Toggle showLabel label="Pode girar as peças 90°" checked={rotate} onChange={setRotate} />
    </Frame>
  );
}

function BendTool(p: ToolProps) {
  const [o, setO] = useState<Bend>({ kind: "arc", amount: 40 });
  const r = useMemo<Result>(() => {
    const own = p.sel.filter((s) => !s.image), b = selectionBounds(p.doc, own.map((s) => s.id))!;
    if (o.kind === "arc" && o.amount && (b.maxY - b.minY) / 2 >= (b.maxX - b.minX) / (Math.PI * Math.abs(o.amount / 100)))
      return { lines: [], status: "", problem: "A arte é alta demais para um arco tão fechado. Diminua a força.", run: () => {} };
    const by = new Map(bend(own, b, o).map((s) => [s.id, s]));
    const lines = flat([...by.values()]), size = boxOf(lines);
    return { lines, status: `Fica com ${br(size.w)} × ${br(size.h)} mm.${own.some((s) => s.text) ? " O texto vira desenho." : ""}${own.length < p.sel.length ? " Imagens não são deformadas." : ""}`,
      run: () => p.dispatch({ type: "set_shapes", shapes: p.doc.shapes.map((s) => by.get(s.id) ?? s) }) };
  }, [p.sel, p.doc, p.dispatch, o]);
  return (
    <Frame p={p} r={r} action="Deformar">
      <label className="f"><span>Jeito</span>
        <select value={o.kind} onChange={(e) => setO({ ...o, kind: e.target.value as Bend["kind"] })}>
          <option value="arc">Arco</option><option value="trapezoid">Afinar uma ponta</option><option value="wave">Onda</option>
        </select>
      </label>
      <SliderField label="Força" unit="%" min={-100} max={100} step={1} value={o.amount} onChange={(amount) => setO({ ...o, amount })} />
    </Frame>
  );
}
