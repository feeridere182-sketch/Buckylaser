// Janela do texto: escrever, escolher fonte, altura das maiúsculas, negrito/itálico, alinhamento
// e espaçamentos. Serve para criar (ferramenta Texto) e para editar um texto que já está na área.

import { useEffect, useRef, useState } from "react";
import type { Bridge } from "../bridge";
import type { TextAlign, TextOutline, TextSpec } from "../types";
import { NumberField } from "./controls";
import { locale } from "../i18n";

export const defaultTextSpec = (family: string): TextSpec => ({
  text: "", family, size_mm: 10, bold: false, italic: false, align: "left", letter_spacing_mm: 0, line_spacing: 1,
});

type Props = {
  bridge: Bridge;
  /** null = texto novo */
  initial: TextSpec | null;
  /** fonte usada da última vez, para o próximo texto novo */
  lastFamily: string | null;
  onDone: (spec: TextSpec, out: TextOutline) => void;
  onCancel: () => void;
};

const ALIGNS: { v: TextAlign; label: string }[] = [
  { v: "left", label: "Esquerda" },
  { v: "center", label: "Centro" },
  { v: "right", label: "Direita" },
];

export function TextDialog({ bridge, initial, lastFamily, onDone, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [fonts, setFonts] = useState<string[] | null>(null);
  const [spec, setSpec] = useState<TextSpec>(initial ?? defaultTextSpec(lastFamily ?? ""));
  const [size, setSize] = useState<TextOutline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<TextSpec>) => setSpec((s) => ({ ...s, ...p }));

  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => {
    bridge.listFonts().then((list) => {
      setFonts(list);
      // fonte padrão: a da última vez, ou Arial, ou a primeira da lista
      setSpec((s) => (s.family && list.includes(s.family) ? s : initial ? s : { ...s, family: list.find((f) => f === "Arial") ?? list[0] ?? "" }));
    }).catch((e) => setError(String(e)));
  }, [bridge]); // eslint-disable-line react-hooks/exhaustive-deps

  // medida do resultado enquanto se escreve
  useEffect(() => {
    if (!spec.text.trim() || !spec.family) { setSize(null); return; }
    let live = true;
    const t = setTimeout(() => bridge.renderText(spec).then((o) => { if (live) { setSize(o); setError(null); } }).catch((e) => { if (live) { setSize(null); setError(String(e)); } }), 200);
    return () => { live = false; clearTimeout(t); };
  }, [bridge, spec]);

  const missingFont = !!fonts && !!spec.family && !fonts.includes(spec.family);
  const submit = async () => {
    if (!spec.text.trim()) { setError("Escreva algum texto."); return; }
    setBusy(true);
    try { onDone(spec, await bridge.renderText(spec)); } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };
  const fmt = (v: number) => (Math.round(v * 10) / 10).toLocaleString(locale());

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="txt-h" onCancel={onCancel}>
      <h2 id="txt-h" className="dialog-h">{initial ? "Editar texto" : "Novo texto"}</h2>
      <form className="dialog-b stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <label className="f">
          <span>Texto</span>
          <textarea className="text-area" rows={3} value={spec.text} autoFocus
            onChange={(e) => set({ text: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); } }} />
        </label>
        <div className="row">
          <label className="f grow">
            <span>Fonte</span>
            <select value={spec.family} onChange={(e) => set({ family: e.target.value })} disabled={!fonts} aria-busy={!fonts}>
              {!fonts && <option value={spec.family}>Lendo as fontes…</option>}
              {missingFont && <option value={spec.family}>{spec.family} (não instalada)</option>}
              {fonts?.map((f) => <option key={f} value={f} translate="no">{f}</option>)}
            </select>
          </label>
          <NumberField label="Altura das maiúsculas" value={spec.size_mm} unit="mm" min={0.5} max={1000} decimals={2} onCommit={(v) => set({ size_mm: v })} />
        </div>
        <div className="row">
          <label className="check"><input type="checkbox" checked={spec.bold} onChange={(e) => set({ bold: e.target.checked })} /> Negrito</label>
          <label className="check"><input type="checkbox" checked={spec.italic} onChange={(e) => set({ italic: e.target.checked })} /> Itálico</label>
          <span className="grow" />
          <div className="seg" role="radiogroup" aria-label="Alinhamento das linhas">
            {ALIGNS.map((a) => (
              <button key={a.v} type="button" role="radio" aria-checked={spec.align === a.v} className="seg-b" onClick={() => set({ align: a.v })}>{a.label}</button>
            ))}
          </div>
        </div>
        <div className="row">
          <NumberField label="Espaço entre letras" value={spec.letter_spacing_mm} unit="mm" min={-spec.size_mm} max={spec.size_mm * 5} decimals={2} step={0.1} onCommit={(v) => set({ letter_spacing_mm: v })} />
          <NumberField label="Espaço entre linhas" value={spec.line_spacing} unit="×" min={0.3} max={5} decimals={2} step={0.1} onCommit={(v) => set({ line_spacing: v })} />
        </div>
        <p className="muted small" aria-live="polite">
          {error ? <span className="warning-text">{error}</span>
            : missingFont ? `A fonte "${spec.family}" não está instalada: escolha outra para mudar o texto.`
            : size ? `Fica com ${fmt(size.width_mm)} × ${fmt(size.height_mm)} mm. Ctrl+Enter insere.`
            : "A altura é a das letras maiúsculas; acentos e letras como g e p passam um pouco dela."}
        </p>
        <div className="dialog-f">
          <button type="button" className="btn secondary" onClick={onCancel}>Cancelar</button>
          <button type="submit" className="btn primary" disabled={busy || !spec.text.trim() || !fonts || missingFont} aria-busy={busy}>{initial ? "Aplicar" : "Inserir"}</button>
        </div>
      </form>
    </dialog>
  );
}
