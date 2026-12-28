// Os quadros da direita: arrastar pelo título muda de lugar, a borda lateral muda a largura da coluna e a de
// baixo, a altura do quadro. O Laser fica sempre no alto da coluna dele, inteiro: Iniciar e Parar não somem.

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { DEFAULT_LAYOUT, dockRoom, dockSize, isWide, MAX_COL, MIN_COL, MIN_PANEL, movePanel, panelName, type Layout, type PanelId } from "../layout";

type Rect = { left: number; top: number; width: number; height: number };
type Target = { col: "left" | "right"; before: PanelId | null; mark: Rect };
type Props = { layout: Layout; onChange: (l: Layout) => void; panels: Record<PanelId, ReactNode>; laser: ReactNode; vw: number };

const MAX_PANEL = 1400;
const idOf = (e: Element | undefined) => (e as HTMLElement | undefined)?.dataset.panel as PanelId | undefined;

/** Segue o ponteiro até soltar. Esc ou perder o ponteiro desfaz. */
function follow(onMove: (x: number, y: number) => void, onEnd: (ok: boolean) => void) {
  const move = (e: globalThis.PointerEvent) => onMove(e.clientX, e.clientY);
  const end = (ok: boolean) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    onEnd(ok);
  };
  const up = () => end(true), cancel = () => end(false);
  const key = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") end(false); }; // segue adiante: Esc também para o trabalho
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
}

export function Dock({ layout, onChange, panels, laser, vw }: Props) {
  const ref = useRef<HTMLElement>(null);
  const [drag, setDrag] = useState<{ id: PanelId; x: number; y: number; target: Target | null } | null>(null);
  const [sizing, setSizing] = useState(false);
  useEffect(() => {
    document.body.classList.toggle("dragging-panel", !!drag);
    return () => document.body.classList.remove("dragging-panel");
  }, [drag]);

  const wide = isWide(vw);
  const visible = (col: "left" | "right") => layout[col].filter((id) => !layout.hidden.includes(id) && panels[id]);
  const left = visible("left"), right = visible("right");
  const size = dockSize(layout, vw, left.length > 0);

  // ---------- mudar de lugar ----------
  const targetAt = (id: PanelId, x: number, y: number): Target | null => {
    const dock = ref.current!.getBoundingClientRect();
    if (x < dock.left - (wide && !left.length ? 220 : 40)) return null; // solto longe dos quadros: fica onde estava
    const cols = [...ref.current!.querySelectorAll(".dock-col")];
    const line = (r: DOMRect, top: number): Rect => ({ left: r.left, top: top - 2, width: r.width, height: 4 });
    const mid = (e: Element) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; };
    if (wide) {
      if (!left.length && x < dock.left) return { col: "left", before: null, mark: { left: dock.left - 190, top: dock.top + 8, width: 180, height: dock.height - 16 } };
      const toLeft = left.length > 0 && x < cols[1].getBoundingClientRect().left - 4;
      const box = cols[toLeft ? 0 : 1], r = box.getBoundingClientRect();
      if (y < r.top + 32) box.scrollBy(0, -14); else if (y > r.bottom - 32) box.scrollBy(0, 14);
      const slots = [...box.querySelectorAll(".slot")].filter((s) => idOf(s) !== id);
      const next = slots.find((s) => idOf(s) && mid(s) > y), last = slots[slots.length - 1];
      return { col: toLeft ? "left" : "right", before: idOf(next) ?? null, mark: line(r, next ? next.getBoundingClientRect().top - 4 : last ? last.getBoundingClientRect().bottom + 4 : r.top + 4) };
    }
    // uma coluna só: o primeiro quadro, o Laser e depois o resto
    if (y < dock.top + 32) ref.current!.scrollBy(0, -14); else if (y > dock.bottom - 32) ref.current!.scrollBy(0, 14);
    const slots = [...ref.current!.querySelectorAll(".slot")].filter((s) => idOf(s) !== id).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    const k = slots.findIndex((s) => mid(s) > y), next = slots[k], nextId = idOf(next);
    const colOf = (p: PanelId) => (layout.left.includes(p) ? "left" as const : "right" as const);
    const others = left.filter((p) => p !== id);
    if (!next) {
      const last = slots[slots.length - 1], lastId = idOf(last);
      return { col: lastId ? colOf(lastId) : "right", before: null, mark: line(last.getBoundingClientRect(), last.getBoundingClientRect().bottom + 4) };
    }
    if (nextId) return { col: colOf(nextId), before: nextId, mark: line(next.getBoundingClientRect(), next.getBoundingClientRect().top - 4) };
    // junto do Laser: só cabe um quadro acima dele
    const r = next.getBoundingClientRect();
    return k === 0 ? { col: "left", before: others[0] ?? null, mark: line(r, r.top - 4) } : { col: "left", before: others[1] ?? null, mark: line(r, r.bottom + 4) };
  };
  const grab = (id: PanelId) => (e: PointerEvent<HTMLDivElement>) => {
    const el = e.target as Element;
    if (e.button !== 0 || !el.closest(".panel-h") || el.closest(".btn, input, select, a")) return;
    const from = { x: e.clientX, y: e.clientY };
    let target: Target | null = null, moved = false;
    follow((x, y) => {
      if (!moved && Math.hypot(x - from.x, y - from.y) < 6) return;
      moved = true;
      target = targetAt(id, x, y);
      setDrag({ id, x, y, target });
    }, (ok) => {
      setDrag(null);
      if (!moved) return;
      // o título de Console e Macros também abre e fecha: arrastar não pode valer como clique
      const swallow = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      if (ok && target) onChange(movePanel(layout, id, target.col, target.before));
    });
  };

  // ---------- largura das colunas ----------
  const setWidth = (col: "left" | "right", w: number) => {
    const other = !wide ? 0 : col === "left" ? size.right : left.length ? size.left : 0;
    onChange({ ...layout, width: { ...(wide && left.length ? { left: size.left, right: size.right } : layout.width), [col]: Math.round(Math.max(MIN_COL, Math.min(MAX_COL, dockRoom(vw) - other, w))) } });
  };
  const colHandle = (col: "left" | "right", name: string, at: number, inner: number) => {
    const w = col === "left" ? size.left : size.right;
    return (
      <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label={name} aria-valuemin={MIN_COL} aria-valuemax={MAX_COL} aria-valuenow={w} className="grip-x" style={{ right: at - 4 }}
        title="Arraste para mudar a largura. Dois cliques voltam ao tamanho padrão"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          const edge = ref.current!.getBoundingClientRect().right - inner, off = edge - e.clientX - w, before = layout;
          setSizing(true);
          follow((x) => setWidth(col, edge - x - off), (ok) => { setSizing(false); if (!ok) onChange(before); });
        }}
        onDoubleClick={() => setWidth(col, DEFAULT_LAYOUT.width[col])}
        onKeyDown={(e) => arrows(e, "ArrowLeft", "ArrowRight", (d) => setWidth(col, w + d))} />
    );
  };

  // ---------- altura de cada quadro ----------
  const setHeight = (id: PanelId, h: number, panel: Element) => {
    // o Console aproveita o espaço a mais; nos outros, passar do conteúdo volta à altura automática
    const height = { ...layout.height };
    if (id !== "console" && h >= panel.scrollHeight) delete height[id];
    else height[id] = Math.round(Math.max(MIN_PANEL, Math.min(MAX_PANEL, h)));
    onChange({ ...layout, height });
  };
  const slot = (id: PanelId, order: number) => {
    const h = layout.height[id];
    const panelOf = (e: Element) => e.closest(".slot")!.querySelector(".panel")!;
    return (
      <div key={id} data-panel={id} className={`slot${h ? " sized" : ""}${drag?.id === id ? " lifted" : ""}`} style={{ order, "--h": h && `${h}px` } as CSSProperties} onPointerDown={grab(id)}>
        {panels[id]}
        <div role="separator" tabIndex={0} aria-orientation="horizontal" aria-label={`Altura de ${panelName[id]}`} aria-valuemin={0} aria-valuemax={MAX_PANEL} aria-valuenow={h ?? 0} aria-valuetext={h ? `${h} pixels` : "automática"} className="grip-y"
          title="Arraste para mudar a altura. Dois cliques voltam à altura automática"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            const panel = panelOf(e.currentTarget), box = panel.getBoundingClientRect(), off = box.bottom - e.clientY, before = layout;
            setSizing(true);
            follow((_, y) => setHeight(id, y + off - panel.getBoundingClientRect().top, panel), (ok) => { setSizing(false); if (!ok) onChange(before); });
          }}
          onDoubleClick={() => { const height = { ...layout.height }; delete height[id]; onChange({ ...layout, height }); }}
          onKeyDown={(e) => { const p = panelOf(e.currentTarget); arrows(e, "ArrowDown", "ArrowUp", (d) => setHeight(id, p.getBoundingClientRect().height + d, p)); }} />
      </div>
    );
  };

  // `order` só vale na janela estreita, com uma coluna: o primeiro quadro, o Laser e depois o resto
  return (<>
    <aside className={`dock${sizing ? " sizing" : ""}`} aria-label="Painéis" ref={ref}>
      <div className="dock-col">{left.map((id, i) => slot(id, i ? i + 1 : 0))}</div>
      <div className="dock-col">
        {laser && <div className="slot" style={{ order: 1 }}>{laser}</div>}
        {right.map((id, i) => slot(id, i + 20))}
      </div>
    </aside>
    {(!wide || left.length > 0) && colHandle("left", wide ? "Largura da coluna da esquerda" : "Largura dos quadros", size.total, wide ? size.right : 0)}
    {wide && colHandle("right", "Largura da coluna da direita", size.right, 0)}
    {drag && <>
      {drag.target && <div className="drop-mark" style={drag.target.mark} aria-hidden>{drag.target.mark.height > 4 && "Nova coluna"}</div>}
      <div className="drag-tag" style={{ left: drag.x + 12, top: drag.y + 12 }} aria-hidden>{panelName[drag.id]}</div>
    </>}
  </>);
}

/** Setas mudam 16 px; `more` aumenta e `less` diminui. */
function arrows(e: KeyboardEvent, more: string, less: string, change: (d: number) => void) {
  if (e.key !== more && e.key !== less) return;
  e.preventDefault();
  e.stopPropagation(); // a seta não pode mover também a arte selecionada
  change(e.key === more ? 16 : -16);
}
