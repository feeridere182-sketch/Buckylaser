// Línguas do app. O código, o núcleo e os testes são em português; a tradução acontece só na hora
// de mostrar: o jsx-runtime ao lado passa por `t` todo texto que vai para a tela, inclusive os
// avisos que vêm do núcleo já prontos, com números dentro. As chaves dos JSON são os textos em
// português, com {0}, {1}… no lugar do que muda. `npm run idiomas` mostra o que falta traduzir.

import { useSyncExternalStore } from "react";
import en from "./en.json" with { type: "json" };
import es from "./es.json" with { type: "json" };

export type Lang = "pt" | "en" | "es";
export const LANGS: { id: Lang; name: string }[] = [{ id: "pt", name: "Português" }, { id: "en", name: "English" }, { id: "es", name: "Español" }];
const KEY = "laser.idioma";
const TAG = { pt: "pt-BR", en: "en-US", es: "es-ES" } as const;
let lang: Lang = "pt";
const listeners = new Set<() => void>();

const isLang = (v: unknown): v is Lang => LANGS.some((l) => l.id === v);
function use(l: Lang) {
  lang = l;
  document.documentElement.lang = TAG[l];
}
/** Na primeira abertura segue a língua do computador; quem já usava o app em português continua nele. */
export function initLang() {
  const saved = localStorage.getItem(KEY);
  const old = Object.keys(localStorage).some((k) => k.startsWith("laser."));
  const system = navigator.language.slice(0, 2);
  use(isLang(saved) ? saved : old ? "pt" : isLang(system) ? system : "en");
  localStorage.setItem(KEY, lang);
}
export const getLang = () => lang;
export function setLang(l: Lang) {
  localStorage.setItem(KEY, l);
  use(l);
  listeners.forEach((f) => f());
}
export const useLang = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, getLang);

/** Para `toLocaleString`. */
export const locale = () => TAG[lang];
/** Separador decimal da língua. */
export const comma = () => (lang === "en" ? "." : ",");

type Rule = { re: RegExp; probe: string; quoted: boolean[]; to: string; weight: number };
type Dict = { exact: Map<string, string>; rules: Rule[]; cache: Map<string, string> };
const built: Partial<Record<Lang, Dict>> = {};

function dict(l: "en" | "es"): Dict {
  return built[l] ??= (() => {
    const exact = new Map(Object.entries((l === "en" ? en : es) as Record<string, string>)), rules: Rule[] = [];
    for (const [key, to] of exact) {
      const lits = key.split(/\{\d+\}/);
      const weight = lits.join("").replace(/[^A-Za-zÀ-ú]/g, "").length;
      if (lits.length < 2 || !weight) continue;
      rules.push({
        re: new RegExp(`^${lits.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]*?)")}$`),
        probe: lits.reduce((a, b) => (b.length > a.length ? b : a)),
        quoted: lits.slice(1).map((s, i) => s.startsWith('"') && lits[i].endsWith('"')),
        to, weight,
      });
    }
    // a regra mais específica primeiro
    rules.sort((a, b) => b.weight - a.weight);
    return { exact, rules, cache: new Map() };
  })();
}

const recase = (s: string, up: boolean) => (up ? s.charAt(0).toUpperCase() : s.charAt(0).toLowerCase()) + s.slice(1);

/** O texto exato, ou ele sem o ponto final e com a inicial trocada (o app monta frases assim). */
function known(d: Dict, s: string): string | undefined {
  const hit = d.exact.get(s);
  if (hit !== undefined) return hit;
  const dot = s.endsWith("."), body = dot ? s.slice(0, -1) : s, up = /^[A-ZÀ-Ú]/.test(body), other = recase(body, !up);
  const plain = d.exact.get(body) ?? d.exact.get(`${body}.`);
  const swapped = plain ?? d.exact.get(other) ?? d.exact.get(`${other}.`);
  if (swapped === undefined) return undefined;
  return recase(swapped, plain === undefined ? up : /^[A-ZÀ-Ú]/.test(swapped)).replace(/\.$/, "") + (dot ? "." : "");
}

function piece(d: Dict, text: string): string {
  const [, before, core, after] = /^((?:[\s•]|\$\d+ )*)([\s\S]*?)(\s*)$/.exec(text)!;
  if (!/[A-Za-zÀ-ú]/.test(core)) return text;
  const wrap = (s: string) => before + s + after;
  const exact = known(d, core);
  if (exact !== undefined) return wrap(exact);
  // "Retângulo (R): arraste…", "Agrupar (Ctrl+G)", "3 linhas", "Linha · 20 %"
  let m = /^([^:.]{1,40}): ([\s\S]+)$/.exec(core);
  const rest = m && known(d, m[2]);
  if (m && rest && piece(d, m[1]) !== m[1]) return wrap(`${piece(d, m[1])}: ${rest}`);
  m = /^([\s\S]+) (\((?:(?:Ctrl|Alt|Shift)\+)*[A-Z0-9][A-Za-z0-9]*\)\.?)$/.exec(core);
  const head = m && known(d, m[1]);
  if (m && head && !d.exact.has(m[2])) return wrap(`${head} ${m[2]}`);
  m = /^(\d[\d.,]*) (\D+)$/.exec(core);
  const noun = m && known(d, m[2]);
  if (m && noun) return wrap(`${m[1]} ${noun}`);
  const dots = split(d, core, /( · )/);
  if (dots) return wrap(dots);
  for (const r of d.rules) {
    if (!core.includes(r.probe)) continue;
    const hit = r.re.exec(core);
    // o que está entre aspas é nome dado pela pessoa: fica como está, a não ser que a tradução peça com {0!}
    if (hit) return wrap(r.to.replace(/\{(\d+)(!?)\}/g, (_, n, force) => (r.quoted[n] && !force ? hit[+n + 1] : piece(d, hit[+n + 1]))));
  }
  // vários avisos colados num texto só, ou uma lista
  return wrap(split(d, core, SENTENCE) ?? split(d, core, CLAUSE) ?? core);
}
const SENTENCE = /(?<=[.!?…])(\s+)(?=[A-ZÀ-Ú"$\d])/, CLAUSE = /( — | \(|^\(|\)|: |; |, )/;
function split(d: Dict, s: string, by: RegExp): string | null {
  const parts = s.split(by);
  return parts.length > 1 ? parts.map((p, i) => (i % 2 ? p : piece(d, p))).join("") : null;
}

/** Traduz um texto do app para a língua escolhida. Sem tradução, devolve o próprio texto. */
export function t(text: string): string {
  if (lang === "pt" || !text) return text;
  const d = dict(lang);
  let out = d.cache.get(text);
  if (out === undefined) {
    out = text.replace(/[ \t]*\n[ \t]+/g, " ").split("\n\n").map((p) => piece(d, p)).join("\n\n");
    if (d.cache.size > 5000) d.cache.clear();
    d.cache.set(text, out);
  }
  return out;
}
/** Para a palavra que em português serve a dois sentidos: a chave no JSON é "palavra (sentido)". */
export const tIn = (text: string, sense: string) => (lang === "pt" ? text : dict(lang).exact.get(`${text} (${sense})`) ?? t(text));
