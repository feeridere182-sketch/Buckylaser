// S26 Páginas: vários trabalhos no mesmo projeto. Só a página aberta aparece, é enquadrada e é gravada.

import { type Dispatch, useState } from "react";
import type { Action, Doc } from "../project";
import { pagesOf } from "../project";
import { t } from "../i18n";

export function PagesBar({ doc, busy, dispatch }: { doc: Doc; busy: boolean; dispatch: Dispatch<Action> }) {
  const [name, setName] = useState<string | null>(null);
  const { list, at } = pagesOf(doc);
  if (list.length < 2) return null;
  const rename = () => { if (name?.trim()) dispatch({ type: "page_rename", name: name.trim() }); setName(null); };
  return (
    <nav className="pages" aria-label="Páginas do projeto">
      <div className="pages-list">
        {list.map((p, i) => i === at && name !== null ? (
          <input key={i} className="text" aria-label="Nome da página" value={name} maxLength={40} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} onBlur={rename}
            onKeyDown={(e) => { if (e.key === "Enter") rename(); if (e.key === "Escape") setName(null); }} />
        ) : (
          <button key={i} type="button" className="page-tab" aria-current={i === at ? "page" : undefined} disabled={busy && i !== at} title={busy && i !== at ? "Espere o trabalho terminar para trocar de página" : p.name}
            onClick={() => dispatch({ type: "page_go", index: i })} onDoubleClick={() => i === at && setName(t(p.name))}>{p.name}</button>
        ))}
      </div>
      <button type="button" className="btn ghost sm" onClick={() => setName(list[at].name)}>Renomear</button>
      <button type="button" className="btn ghost sm" disabled={busy} onClick={() => dispatch({ type: "page_add", copy: true })}>Duplicar</button>
      <button type="button" className="btn ghost sm" disabled={busy} title="Ctrl+Z traz a página de volta" onClick={() => dispatch({ type: "page_delete" })}>Apagar página</button>
    </nav>
  );
}
