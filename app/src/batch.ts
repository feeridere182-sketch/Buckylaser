// Nomes e números: uma peça para cada linha de uma lista (ou para cada número), a partir da
// seleção. Os textos escolhidos trocam de conteúdo; o resto da peça é repetido igual.

import type { Bridge } from "./bridge";
import { type Doc, selectionBounds, shapeBounds } from "./project";
import type { Shape, TextAlign, TextOutline, TextSpec } from "./types";

export const MAX_PIECES = 500;
/** Igual ao núcleo (`text.rs`). */
const MIN_SIZE_MM = 0.5;
// acima disso a tela e o cálculo do trabalho ficam lentos demais (igual à Grade de cópias)
const MAX_SHAPES = 10_000, MAX_POINTS = 1_000_000;

/** O que entra no lugar de um texto: nada muda, uma coluna da lista (a partir de 0) ou o número. */
export type Source = "fixed" | "number" | number;
export type Slot = { id: string; source: Source; /** mm; 0 = sem limite */ maxWidth: number };
export type Numbering = { start: number; step: number; digits: number; before: string; after: string };
export type Batch = {
  pieces: Shape[][];
  /** Distância entre uma peça e a seguinte sem contar o espaço: a maior peça de todas. */
  width: number; height: number;
  /** Quantos textos foram diminuídos para caber na largura máxima. */
  shrunk: number;
};

/**
 * Lê a lista: uma peça por linha; colunas separadas por tabulação (colado de uma planilha) ou por
 * ponto e vírgula. Vírgula não separa, porque aparece em nomes. Linhas em branco são ignoradas.
 */
export function parseList(text: string): string[][] {
  const sep = text.includes("\t") ? "\t" : ";";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false, start = true;
  const endCell = () => { row.push(cell.trim()); cell = ""; start = true; };
  const endRow = () => { endCell(); if (row.some((c) => c)) rows.push(row); row = []; };
  // aspas só valem no começo da célula e se fecharem ("5"" de altura" escrito à mão fica como está)
  const closes = (from: number) => /^"(?:[^"]|"")*"[ ]*(?:[\t;\r\n]|$)/.test(text.slice(from, from + 5000));
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c === "\r" ? "" : c === "\n" ? " " : c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && start && closes(i)) { quoted = true; start = false; }
    else if (c === sep) endCell();
    else if (c === "\n") endRow();
    else if (c !== "\r") { cell += c; if (c !== " ") start = false; }
  }
  endRow();
  return rows;
}

/** Arquivo de texto ou CSV: UTF-8, ou o formato antigo do Windows que o Excel ainda usa. */
export function decodeList(bytes: ArrayBuffer): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}

export const numberText = (n: Numbering, i: number) => `${n.before}${String(n.start + i * n.step).padStart(n.digits, "0")}${n.after}`;

/** Os textos da seleção, na ordem de leitura (de cima para baixo, da esquerda para a direita). */
export function textsOf(doc: Doc, selection: string[]): Shape[] {
  const sel = new Set(selection);
  return doc.shapes.filter((s) => sel.has(s.id) && s.text).map((s) => ({ s, b: shapeBounds(s) }))
    .sort((p, q) => p.b.minY - q.b.minY || p.b.minX - q.b.minX).map((x) => x.s);
}

/** Largura que o texto pode ter sem sair da forma em volta dele (0 = não há forma em volta). */
export function roomFor(doc: Doc, selection: string[], text: Shape): number {
  const sel = new Set(selection), t = shapeBounds(text), cx = (t.minX + t.maxX) / 2;
  const around = doc.shapes.filter((s) => sel.has(s.id) && !s.text).map(shapeBounds)
    .filter((b) => b.minX <= t.minX && b.maxX >= t.maxX && b.minY <= t.minY && b.maxY >= t.maxY)
    .map((b) => 2 * Math.min(cx - b.minX, b.maxX - cx));
  if (!around.length) return 0;
  return Math.round(Math.max(Math.min(...around) * 0.9, t.maxX - t.minX) * 10) / 10;
}

type Render = (spec: TextSpec) => Promise<TextOutline>;
/** Desenha cada texto diferente uma vez só, mesmo entre uma prévia e outra. */
export function cachedRender(bridge: Bridge): Render {
  const done = new Map<string, Promise<TextOutline>>();
  return (spec) => {
    const k = JSON.stringify(spec);
    let r = done.get(k);
    if (!r) { r = bridge.renderText(spec); done.set(k, r); }
    return r;
  };
}

export async function buildBatch(doc: Doc, selection: string[], slots: Slot[], rows: string[][], count: number, numbering: Numbering, anchor: TextAlign, render: Render): Promise<Batch> {
  const sel = new Set(selection);
  const base = doc.shapes.filter((s) => sel.has(s.id));
  const slotOf = new Map(slots.filter((s) => s.source !== "fixed").map((s) => [s.id, s]));
  if (base.length * count > MAX_SHAPES) throw "São peças demais para esta arte. Faça a lista em partes.";
  // o texto de agora diz onde a linha de base e o alinhamento ficam
  const now = new Map(await Promise.all(base.filter((s) => slotOf.has(s.id)).map(async (s) => [s.id, await render(s.text!)] as const)));

  let shrunk = 0;
  const pieces = await Promise.all(Array.from({ length: count }, async (_, i) => {
    const piece = await Promise.all(base.map(async (s): Promise<Shape | null> => {
      const slot = slotOf.get(s.id);
      if (!slot) return s;
      const text = slot.source === "number" ? numberText(numbering, i) : rows[i]?.[slot.source as number] ?? "";
      if (!text.trim()) return null; // célula vazia: a peça sai sem esse texto
      const spec: TextSpec = { ...s.text!, text };
      let out: TextOutline;
      try { out = await render(spec); } catch (e) { throw `Peça ${i + 1} ("${text}"): ${e}`; }
      const t = s.transform;
      const limit = slot.maxWidth / Math.hypot(t[0], t[1]);
      const k = slot.maxWidth > 0 && out.width_mm > limit ? limit / out.width_mm : 1;
      // abaixo disso o núcleo recusa o texto, e o projeto salvo não abriria
      if (k < 1 && spec.size_mm * k < MIN_SIZE_MM) throw `Peça ${i + 1} ("${text}"): o texto ficaria pequeno demais. Aumente a largura máxima.`;
      if (k < 1) shrunk++;
      const old = now.get(s.id)!;
      const free = old.width_mm - out.width_mm * k;
      const x = anchor === "left" ? 0 : anchor === "center" ? free / 2 : free;
      // mesma linha de base; o texto diminuído sobe para continuar no meio da altura das maiúsculas
      const y = old.baseline_mm - out.baseline_mm * k - (spec.size_mm * (1 - k)) / 2;
      return {
        ...s,
        text: { ...spec, size_mm: spec.size_mm * k, letter_spacing_mm: spec.letter_spacing_mm * k },
        polylines: k === 1 ? out.polylines : out.polylines.map((p) => ({ ...p, points: p.points.map((q) => ({ x: q.x * k, y: q.y * k })) })),
        transform: [t[0], t[1], t[2], t[3], t[4] + t[0] * x + t[2] * y, t[5] + t[1] * x + t[3] * y],
      };
    }));
    return piece.filter((s) => s !== null);
  }));
  if (pieces.reduce((n, p) => n + p.reduce((k, s) => k + s.polylines.reduce((j, l) => j + l.points.length, 0), 0), 0) > MAX_POINTS)
    throw "São peças demais para esta arte. Faça a lista em partes.";
  const all = pieces.map((p) => selectionBounds({ layers: [], shapes: p }, p.map((s) => s.id))).filter((b) => b !== null);
  if (!all.length) throw "Nenhuma peça tem conteúdo.";
  return {
    pieces, shrunk,
    width: Math.max(...all.map((b) => b.maxX)) - Math.min(...all.map((b) => b.minX)),
    height: Math.max(...all.map((b) => b.maxY)) - Math.min(...all.map((b) => b.minY)),
  };
}
