// O JSX do app passa por aqui (jsxImportSource no tsconfig e no vite.config): traduz os textos dos
// elementos da página antes de o React criar cada um. Em português não faz nada.
// `translate="no"` num elemento deixa o conteúdo dele como está: nomes dados pela pessoa e o Console.

import { Fragment, type ReactNode } from "react";
import * as base from "react/jsx-runtime";
import { getLang, t } from "./index";

export type { JSX } from "react";
export { Fragment };

type Props = Record<string, unknown> & { children?: ReactNode };
const ATTRS = ["title", "aria-label", "placeholder", "alt", "aria-valuetext"];
const isText = (c: unknown): c is string | number => typeof c === "string" || typeof c === "number";

/** Junta "texto {valor} texto" numa frase só para traduzir, sem mudar a posição dos outros filhos. */
function children(kids: readonly ReactNode[]): ReactNode[] {
  const out = [...kids];
  let run: number[] = [];
  const flush = () => {
    if (run.some((i) => typeof kids[i] === "string")) {
      const text = t(run.map((i) => String(kids[i])).join(""));
      run.forEach((i, k) => { out[i] = k ? null : text; });
    }
    run = [];
  };
  kids.forEach((c, i) => {
    if (isText(c)) run.push(i);
    else if (c !== null && c !== undefined && typeof c !== "boolean") flush();
  });
  flush();
  return out;
}

export function translate(type: unknown, props: Props): Props {
  if (getLang() === "pt" || (typeof type !== "string" && type !== Fragment) || props.translate === "no") return props;
  const out: Props = { ...props };
  for (const a of ATTRS) if (typeof out[a] === "string") out[a] = t(out[a] as string);
  if (typeof out.children === "string") out.children = t(out.children);
  else if (Array.isArray(out.children)) out.children = children(out.children);
  return out;
}

export const jsx: typeof base.jsx = (type, props, key) => base.jsx(type, translate(type, props as Props), key);
export const jsxs: typeof base.jsxs = (type, props, key) => base.jsxs(type, translate(type, props as Props), key);
