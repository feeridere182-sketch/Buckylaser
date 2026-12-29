// S23 Atalhos: o que cada tecla faz, com a escolha do usuário por cima do padrão.
// A escolha vale para o app todo e fica guardada neste computador, como a unidade de velocidade.

import { useSyncExternalStore } from "react";

export const COMMANDS = [
  { id: "new", group: "Arquivo", name: "Novo projeto", key: "Ctrl+N" },
  { id: "open", group: "Arquivo", name: "Abrir projeto", key: "Ctrl+O" },
  { id: "save", group: "Arquivo", name: "Salvar projeto", key: "Ctrl+S" },
  { id: "save_as", group: "Arquivo", name: "Salvar como", key: "Ctrl+Shift+S" },
  { id: "import", group: "Arquivo", name: "Importar", key: "Ctrl+I" },
  { id: "undo", group: "Edição", name: "Desfazer", key: "Ctrl+Z" },
  { id: "redo", group: "Edição", name: "Refazer", key: "Ctrl+Y" },
  { id: "copy", group: "Edição", name: "Copiar", key: "Ctrl+C" },
  { id: "cut", group: "Edição", name: "Recortar", key: "Ctrl+X" },
  { id: "paste", group: "Edição", name: "Colar", key: "Ctrl+V" },
  { id: "duplicate", group: "Edição", name: "Duplicar", key: "Ctrl+D" },
  { id: "select_all", group: "Edição", name: "Selecionar tudo", key: "Ctrl+A" },
  { id: "group", group: "Edição", name: "Agrupar", key: "Ctrl+G" },
  { id: "ungroup", group: "Edição", name: "Desagrupar", key: "Ctrl+Shift+G" },
  { id: "mirror_h", group: "Edição", name: "Espelhar na horizontal", key: "Ctrl+Shift+H" },
  { id: "mirror_v", group: "Edição", name: "Espelhar na vertical", key: "Ctrl+Shift+V" },
  { id: "copies", group: "Edição", name: "Cópias em grade ou círculo", key: "" },
  { id: "combine", group: "Edição", name: "Combinar formas", key: "" },
  { id: "cleanup", group: "Edição", name: "Limpar linhas", key: "" },
  { id: "extras", group: "Edição", name: "Mais ferramentas", key: "" },
  { id: "page_add", group: "Edição", name: "Nova página", key: "" },
  { id: "library", group: "Edição", name: "Minha biblioteca", key: "" },
  { id: "select", group: "Ferramentas", name: "Selecionar", key: "V" },
  { id: "rect", group: "Ferramentas", name: "Retângulo", key: "R" },
  { id: "ellipse", group: "Ferramentas", name: "Elipse", key: "E" },
  { id: "polygon", group: "Ferramentas", name: "Polígono", key: "P" },
  { id: "line", group: "Ferramentas", name: "Linha", key: "L" },
  { id: "text", group: "Ferramentas", name: "Texto", key: "T" },
  { id: "nodes", group: "Ferramentas", name: "Editar linhas", key: "N" },
  { id: "trim", group: "Ferramentas", name: "Tesoura", key: "X" },
  { id: "corner", group: "Ferramentas", name: "Cantos", key: "C" },
  { id: "join", group: "Ferramentas", name: "Emendar", key: "J" },
  { id: "bridge", group: "Ferramentas", name: "Pontes", key: "B" },
  { id: "measure", group: "Ferramentas", name: "Régua", key: "M" },
  { id: "preview", group: "Trabalho", name: "Preview do trabalho", key: "Alt+P" },
  { id: "material_test", group: "Trabalho", name: "Teste de material", key: "" },
] as const;
export type CommandId = (typeof COMMANDS)[number]["id"];
export type Keys = Record<CommandId, string>;

const KEY = "laser.atalhos";
export const DEFAULTS = Object.fromEntries(COMMANDS.map((c) => [c.id, c.key])) as Keys;
/** Teclas com função fixa no app. */
const FIXED = ["Escape", "Enter", "Tab", " ", "Delete", "Backspace", "Home", "End", "PageUp", "PageDown"];

/** "Ctrl+Shift+G" para o que foi apertado; null se for só Ctrl, Shift ou Alt. */
export function comboOf(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): string | null {
  if (["Control", "Shift", "Alt", "Meta", "AltGraph", "Dead", "CapsLock"].includes(e.key)) return null;
  return [(e.ctrlKey || e.metaKey) && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.key.length === 1 ? e.key.toUpperCase() : e.key].filter(Boolean).join("+");
}

/** Por que esta combinação não pode ser usada; null se pode. */
export function refuse(combo: string, e: { key: string; ctrlKey: boolean; altKey: boolean }): string | null {
  if (FIXED.includes(e.key) || e.key.startsWith("Arrow") || combo === "Ctrl+0") return "Essa tecla já tem uma função fixa no app.";
  if (/^(Alt\+F4|F5|Ctrl\+R|F12)$/.test(combo)) return "Essa combinação é do Windows ou do próprio app.";
  if (e.ctrlKey && e.altKey) return "Ctrl+Alt digita símbolos em muitos teclados. Escolha outra combinação.";
  return null;
}

const listeners = new Set<() => void>();
let cache: { raw: string | null; keys: Keys } | null = null;
export function getKeys(): Keys {
  const raw = localStorage.getItem(KEY);
  if (cache?.raw === raw) return cache.keys;
  let own: Partial<Record<string, unknown>> = {};
  try { own = JSON.parse(raw ?? "{}") ?? {}; } catch { /* guardado estragado: vale o padrão */ }
  const keys = { ...DEFAULTS };
  for (const c of COMMANDS) if (typeof own[c.id] === "string") keys[c.id] = own[c.id] as string;
  cache = { raw, keys };
  return keys;
}
export function setKeys(next: Keys) {
  // só o que difere do padrão: um padrão novo do app continua chegando
  const own = Object.fromEntries(COMMANDS.filter((c) => next[c.id] !== c.key).map((c) => [c.id, next[c.id]]));
  if (Object.keys(own).length) localStorage.setItem(KEY, JSON.stringify(own)); else localStorage.removeItem(KEY);
  listeners.forEach((l) => l());
}
export const useKeys = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, getKeys);

export function commandFor(keys: Keys, combo: string | null): CommandId | null {
  if (!combo) return null;
  const c = COMMANDS.find((x) => keys[x.id] === combo);
  // segundo jeito comum de refazer, enquanto ninguém usar a combinação
  return c?.id ?? (combo === "Ctrl+Shift+Z" ? "redo" : null);
}

// ---------- modo simples ----------
const SIMPLE = "laser.modoSimples";
export const getSimple = () => localStorage.getItem(SIMPLE) === "1";
export function setSimple(on: boolean) {
  localStorage.setItem(SIMPLE, on ? "1" : "0");
  listeners.forEach((l) => l());
}
export const useSettleSeconds = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, getSettleSeconds);
export const useSimple = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, getSimple);

// ---------- espera ao conectar ----------
const SETTLE = "laser.espera";
export const SETTLE_DEFAULT = 30, SETTLE_MIN = 5, SETTLE_MAX = 120;
/** Segundos que a placa precisa ficar quieta depois de conectar; 0 = não esperar. */
export function getSettleSeconds(): number {
  const raw = localStorage.getItem(SETTLE), v = Number(raw);
  if (raw === null || !Number.isFinite(v)) return SETTLE_DEFAULT;
  return v <= 0 ? 0 : Math.max(SETTLE_MIN, Math.min(SETTLE_MAX, Math.round(v)));
}
export function setSettleSeconds(v: number) {
  localStorage.setItem(SETTLE, String(v));
  listeners.forEach((l) => l());
}
