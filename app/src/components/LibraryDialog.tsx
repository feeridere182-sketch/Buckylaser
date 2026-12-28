// S25 Minha biblioteca: desenhos do usuário guardados para usar em qualquer projeto, com as camadas deles.

import { useEffect, useRef, useState } from "react";
import type { Bridge } from "../bridge";
import { type Doc, selectionBounds } from "../project";
import type { ProjectSnapshot, Shape } from "../types";
import { comma } from "../i18n";

type Props = { bridge: Bridge; doc: Doc; selection: string[]; onInsert: (p: ProjectSnapshot) => void; onClose: () => void };
const d = (s: Shape) => { const t = s.transform; return s.polylines.map((p) => "M" + p.points.map((q) => `${(t[0] * q.x + t[2] * q.y + t[4]).toFixed(2)} ${(t[1] * q.x + t[3] * q.y + t[5]).toFixed(2)}`).join("L") + (p.closed ? "Z" : "")).join(""); };

export function LibraryDialog({ bridge, doc, selection, onInsert, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<string[] | null>(null);
  const [art, setArt] = useState<Record<string, ProjectSnapshot | string>>({});
  const [find, setFind] = useState("");
  const [name, setName] = useState("");
  const [erase, setErase] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    try {
      const list = await bridge.artList();
      setItems(list);
      // uma de cada vez: a lista já aparece e as miniaturas vão chegando
      for (const n of list) { const a = await bridge.artOpen(n).catch(String); setArt((o) => ({ ...o, [n]: a })); }
    } catch (e) { setError(String(e)); setItems([]); }
  };
  useEffect(() => { ref.current?.showModal(); void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    const sel = new Set(selection), shapes = doc.shapes.filter((s) => sel.has(s.id)), used = new Set(shapes.map((s) => s.layer));
    setError(null);
    try { await bridge.artSave(name.trim(), { layers: doc.layers.filter((l) => used.has(l.index)), shapes }); setName(""); await load(); } catch (e) { setError(String(e)); }
  };
  const remove = async (n: string) => { setErase(null); setError(null); try { await bridge.artDelete(n); await load(); } catch (e) { setError(String(e)); } };
  const shown = (items ?? []).filter((n) => n.toLowerCase().includes(find.trim().toLowerCase()));

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="lib-h" onCancel={onClose}>
      <h2 id="lib-h" className="dialog-h">Minha biblioteca</h2>
      <div className="dialog-b stack">
        <form className="row" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <label className="f grow"><span>Guardar a seleção com o nome</span><input className="text" value={name} maxLength={60} disabled={!selection.length} onChange={(e) => setName(e.target.value)} /></label>
          <button type="submit" className="btn secondary align-end" disabled={!selection.length || !name.trim()}>Guardar</button>
        </form>
        {!selection.length && <p className="hint">Para guardar um desenho, selecione as formas antes de abrir a biblioteca.</p>}
        {!!items?.length && <label className="f"><span>Procurar</span><input className="text" type="search" value={find} onChange={(e) => setFind(e.target.value)} /></label>}
        {items && !shown.length && <p className="muted" role="status">{items.length ? "Nada com esse nome." : "A biblioteca está vazia."}</p>}
        <ul className="art-list">
          {shown.map((n) => {
            const a = art[n], ok = a && typeof a !== "string", b = ok ? selectionBounds(a, a.shapes.map((s) => s.id)) : null;
            const w = b ? Math.max(b.maxX - b.minX, 0.1) : 1, h = b ? Math.max(b.maxY - b.minY, 0.1) : 1;
            return (
              <li key={n}>
                <svg className="grid-mini" viewBox={b ? `${b.minX - w * 0.03} ${b.minY - h * 0.03} ${w * 1.06} ${h * 1.06}` : "0 0 1 1"} aria-hidden>{ok && a.shapes.map((s) => <path key={s.id} className="piece" d={d(s)} />)}</svg>
                <span className="grow"><b translate="no">{n}</b><span className="small muted">{typeof a === "string" ? a : b ? `${w.toFixed(1).replace(".", comma())} × ${h.toFixed(1).replace(".", comma())} mm` : "Abrindo…"}</span></span>
                {erase === n ? (
                  <span className="row tight" role="group" aria-label={`Apagar ${n} de vez?`}>
                    <span className="small">Apagar de vez?</span>
                    <button type="button" className="btn secondary" autoFocus onClick={() => setErase(null)}>Não</button>
                    <button type="button" className="btn danger" onClick={() => remove(n)}>Apagar</button>
                  </span>
                ) : (
                  <span className="row tight">
                    <button type="button" className="btn secondary" aria-label={`Inserir ${n}`} disabled={!ok} onClick={() => ok && onInsert(a)}>Inserir</button>
                    <button type="button" className="btn ghost" aria-label={`Apagar ${n}`} onClick={() => setErase(n)}>Apagar</button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        <div className="dialog-f">
          {error && <p role="alert" className="notice error">{error}</p>}
          <button type="button" className="btn secondary" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </dialog>
  );
}
