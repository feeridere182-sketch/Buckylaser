// Organizar: ordem, coluna e o que fica à vista nos quadros da direita. Vale na hora.

import { useEffect, useRef } from "react";
import { cleanLayout, panelName, sectionName, shift, type Layout, type PanelId, type SectionId } from "../layout";
import { Icon } from "./Icon";
import { Toggle } from "./controls";

export function OrganizeDialog({ layout, onChange, onClose }: { layout: Layout; onChange: (l: Layout) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const show = (id: PanelId | SectionId, on: boolean) => onChange({ ...layout, hidden: on ? layout.hidden.filter((x) => x !== id) : [...layout.hidden, id] });

  const row = (id: PanelId | SectionId, name: string, i: number, n: number, move: (d: -1 | 1) => void, side?: { to: string; go: () => void }) => {
    const on = !layout.hidden.includes(id);
    return (
      <li key={id} className={on ? "" : "off"}>
        <button type="button" className="btn secondary" disabled={i === 0} aria-label={`Subir ${name}`} title="Subir" onClick={() => move(-1)}><Icon name="up" /></button>
        <button type="button" className="btn secondary" disabled={i === n - 1} aria-label={`Descer ${name}`} title="Descer" onClick={() => move(1)}><Icon name="down" /></button>
        <span className="grow">{name}</span>
        {side && <button type="button" className="btn ghost" aria-label={`Passar ${name} para a ${side.to}`} title={`Passar para a ${side.to}`} onClick={side.go}><Icon name={side.to === "direita" ? "right" : "left"} /></button>}
        <Toggle label={`Mostrar ${name}`} checked={on} onChange={(v) => show(id, v)} />
      </li>
    );
  };
  const column = (key: "left" | "right") => {
    const other = key === "left" ? "right" : "left";
    return layout[key].map((id, i, l) => row(id, panelName[id], i, l.length, (d) => onChange({ ...layout, [key]: shift(l, id, d) }),
      { to: key === "left" ? "direita" : "esquerda", go: () => onChange({ ...layout, [key]: l.filter((x) => x !== id), [other]: [...layout[other], id] }) }));
  };

  return (
    <dialog ref={ref} className="dialog organize" aria-labelledby="org-h" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h2 id="org-h" className="dialog-h">Organizar os quadros</h2>
      <div className="dialog-b stack">
        <p className="muted">Coloque na ordem que preferir e escolha o que fica à vista. Vale na hora e fica guardado neste computador. Também dá para arrastar os quadros pelo título e puxar as bordas para mudar o tamanho.</p>
        <div className="org-cols">
          <section aria-labelledby="org-l">
            <h3 id="org-l">Coluna da esquerda</h3>
            {layout.left.length ? <ul>{column("left")}</ul> : <p className="hint">Vazia. Passe um quadro da direita para cá.</p>}
          </section>
          <section aria-labelledby="org-r">
            <h3 id="org-r">Coluna da direita</h3>
            <ul>
              <li className="fixed"><Icon name="lock" /><span className="grow">Conectar, Enquadrar, Iniciar e Parar</span><span className="small muted">sempre à vista</span></li>
              {layout.laser.map((id, i, l) => row(id, sectionName[id], i, l.length, (d) => onChange({ ...layout, laser: shift(l, id, d) })))}
            </ul>
            {layout.right.length > 0 && <><h3>Abaixo do Laser</h3><ul>{column("right")}</ul></>}
          </section>
        </div>
        <div className="dialog-f">
          <button type="button" className="btn ghost" onClick={() => onChange(cleanLayout(null))}>Voltar ao padrão</button>
          <span className="grow" />
          <button type="button" className="btn primary" onClick={onClose}>Pronto</button>
        </div>
      </div>
    </dialog>
  );
}
