// Primitivos de formulário: NumberField e Toggle.

import { useEffect, useId, useState } from "react";
import { LANGS, comma, setLang, type Lang, useLang } from "../i18n";

type NumberFieldProps = {
  label: string;
  value: number;
  unit: string;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  onCommit: (v: number) => void;
  hideLabel?: boolean;
  disabled?: boolean;
};

/** Campo numérico com unidade. Enter/perder o foco aplica, Esc desfaz,
 *  ↑↓ = ±step, Shift = ×10, Alt = ×0,1. Aceita expressões simples (10+2,5). */
export function NumberField({ label, value, unit, min, max, step = 1, decimals = 1, onCommit, hideLabel, disabled }: NumberFieldProps) {
  const id = useId();
  const fmt = (v: number) => (Number.isFinite(v) ? String(Number(v.toFixed(decimals))).replace(".", comma()) : "");
  const [text, setText] = useState(fmt(value));
  const [error, setError] = useState<string | null>(null);
  const lang = useLang(); // a vírgula muda com a língua
  useEffect(() => { setText(fmt(value)); setError(null); }, [value, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  const parse = evalExpr;
  const commit = () => {
    const v = parse(text);
    if (v === null) { setError("Número inválido"); return; }
    if (min !== undefined && v < min) { setError(`Mínimo ${fmt(min)} ${unit}`); return; }
    if (max !== undefined && v > max) { setError(`Máximo ${fmt(max)} ${unit}`); return; }
    setError(null);
    if (v !== value) onCommit(v);
    setText(fmt(v));
  };
  return (
    <label className={`f${hideLabel ? " f-compact" : ""}`} htmlFor={id}>
      <span className={hideLabel ? "sr-only" : undefined}>{label}</span>
      <span className={`nf${error ? " invalid" : ""}${disabled ? " disabled" : ""}`}>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off" // senão o Tab aceita um valor antigo sugerido pela janela (BUG-013)
          value={text}
          disabled={disabled}
          aria-invalid={!!error}
          aria-describedby={`${id}-u${error ? ` ${id}-e` : ""}`}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); commit(); }
            else if (e.key === "Escape") { setText(fmt(value)); setError(null); }
            else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const k = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
              let v = (parse(text) ?? value) + (e.key === "ArrowUp" ? 1 : -1) * step * k;
              if (min !== undefined) v = Math.max(min, v);
              if (max !== undefined) v = Math.min(max, v);
              setText(fmt(v));
              onCommit(Number(v.toFixed(decimals)));
            }
          }}
        />
        <span className="u" id={`${id}-u`}>{unit}</span>
      </span>
      {error && <span className="err" id={`${id}-e`} role="alert">{error}</span>}
    </label>
  );
}

/** Controle deslizante com o campo numérico ao lado, para o mesmo valor. */
export function SliderField({ label, value, unit, min, max, step, decimals = 0, onChange }: { label: string; value: number; unit: string; min: number; max: number; step: number; decimals?: number; onChange: (v: number) => void }) {
  return (
    <div className="img-slider">
      <label className="f">
        <span>{label}</span>
        <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      </label>
      <NumberField label={label} hideLabel unit={unit} value={value} min={min} max={max} step={step} decimals={decimals} onCommit={onChange} />
    </div>
  );
}

/** Avalia "10+2,5", "3*4", "(1+2)/3" sem eval (a CSP do app proíbe eval). */
export function evalExpr(text: string): number | null {
  const s = text.replace(/,/g, ".").replace(/\s/g, "");
  if (!s) return null;
  let i = 0;
  const num = (): number | null => {
    if (s[i] === "(") { i++; const v = sum(); if (s[i] !== ")") return null; i++; return v; }
    if (s[i] === "-") { i++; const v = num(); return v === null ? null : -v; }
    if (s[i] === "+") { i++; return num(); }
    const m = /^\d*\.?\d+(e[-+]?\d+)?/i.exec(s.slice(i));
    if (!m) return null;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const prod = (): number | null => {
    let v = num();
    while (v !== null && (s[i] === "*" || s[i] === "/")) { const op = s[i++]; const r = num(); if (r === null) return null; v = op === "*" ? v * r : v / r; }
    return v;
  };
  const sum = (): number | null => {
    let v = prod();
    while (v !== null && (s[i] === "+" || s[i] === "-")) { const op = s[i++]; const r = prod(); if (r === null) return null; v = op === "+" ? v + r : v - r; }
    return v;
  };
  const v = sum();
  return v !== null && i === s.length && Number.isFinite(v) ? v : null;
}

/** `showLabel`: escreve o nome ao lado; sem ele, quem usa precisa de um título visível por perto. */
export function Toggle({ label, checked, onChange, disabled, showLabel }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; showLabel?: boolean }) {
  const sw = (
    <button
      type="button"
      className="sw"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
  return showLabel ? <label className="sw-row">{sw}<span>{label}</span></label> : sw;
}

/** Escolha da língua. O nome de cada uma fica na própria língua, para todo mundo achar a sua. */
export function LangField() {
  const lang = useLang();
  return (
    <label className="f">
      <span>Idioma (Language)</span>
      <select value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
        {LANGS.map((l) => <option key={l.id} value={l.id} lang={l.id} translate="no">{l.name}</option>)}
      </select>
    </label>
  );
}
