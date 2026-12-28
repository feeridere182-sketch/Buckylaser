// Código QR e código de barras (Code 128) como contornos para preencher.

import qrcode from "qrcode-generator";
import type { Polyline, Pt } from "./types";

export type CodeSpec = {
  kind: "qr" | "bar";
  text: string;
  /** Lado do QR, ou largura do código de barras, em mm (sem a margem). */
  size_mm: number;
  /** Só no código de barras. */
  height_mm: number;
  /** Tolerância a sujeira e riscos no QR. */
  level: "L" | "M" | "Q" | "H";
  /** Grava o fundo e deixa o código sem gravar: para materiais que clareiam com o laser. */
  negative: boolean;
};
export const defaultCode: CodeSpec = { kind: "qr", text: "", size_mm: 30, height_mm: 15, level: "M", negative: false };

/** Módulos escuros, linha por linha. */
type Grid = boolean[][];

function qrGrid(text: string, level: CodeSpec["level"]): Grid {
  const qr = qrcode(0, level);
  // o padrão da biblioteca corta cada letra em 8 bits: acentos vão em UTF-8
  qr.addData(Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join(""), "Byte");
  try { qr.make(); } catch { throw "O texto é longo demais para um QR. Encurte ou use uma tolerância menor."; }
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

// larguras barra/espaço de cada valor do Code 128 (ISO/IEC 15417)
const C128 = ("212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 " +
  "221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 " +
  "231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 " +
  "314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
  "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 " +
  "114131 311141 411131 211412 211214 211232 2331112").split(" ");
const START_B = 104, START_C = 105, CODE_B = 100, CODE_C = 99, STOP = 106;

function barGrid(text: string): Grid {
  if (!/^[\x20-\x7e]+$/.test(text)) throw "O código de barras só aceita letras sem acento, números e sinais comuns.";
  if (text.length > 48) throw "O texto é longo demais para um código de barras (máximo 48 caracteres). Use um QR.";
  const codes: number[] = [];
  let set: "B" | "C" | null = null;
  for (let i = 0; i < text.length;) {
    const digits = /^\d*/.exec(text.slice(i))![0].length;
    // pares de números ocupam metade do espaço no conjunto C
    const useC: boolean = digits >= 2 && (set === "C" || digits >= 4 || digits === text.length) && !(set !== "C" && digits % 2 === 1);
    const want: "B" | "C" = useC ? "C" : "B";
    if (set !== want) { codes.push(set === null ? (useC ? START_C : START_B) : useC ? CODE_C : CODE_B); set = want; }
    if (useC) { codes.push(Number(text.slice(i, i + 2))); i += 2; } else { codes.push(text.charCodeAt(i) - 32); i++; }
  }
  codes.push(codes.reduce((s, c, i) => s + c * Math.max(1, i), 0) % 103, STOP);
  const row = codes.flatMap((c) => [...C128[c]].flatMap((w, i) => Array<boolean>(Number(w)).fill(i % 2 === 0)));
  return [row];
}

/** Contornos das áreas escuras, sem emendas entre módulos vizinhos; furos saem como contornos próprios. */
export function gridOutlines(g: Grid): Polyline[] {
  const dark = (r: number, c: number) => !!g[r]?.[c];
  const next = new Map<string, Pt[]>();
  const edge = (x1: number, y1: number, x2: number, y2: number) => { const k = `${x1},${y1}`; next.set(k, [...(next.get(k) ?? []), { x: x2, y: y2 }]); };
  g.forEach((row, r) => row.forEach((d, c) => {
    if (!d) return;
    if (!dark(r - 1, c)) edge(c, r, c + 1, r);
    if (!dark(r, c + 1)) edge(c + 1, r, c + 1, r + 1);
    if (!dark(r + 1, c)) edge(c + 1, r + 1, c, r + 1);
    if (!dark(r, c - 1)) edge(c, r + 1, c, r);
  }));
  const out: Polyline[] = [];
  for (const [k, starts] of next) {
    while (starts.length) {
      const [x, y] = k.split(",").map(Number);
      const pts: Pt[] = [{ x, y }];
      let at = pts[0], to = starts.pop()!;
      while (to.x !== x || to.y !== y) {
        pts.push(to);
        const opts = next.get(`${to.x},${to.y}`)!;
        // onde dois módulos se tocam só pela quina, vira para dentro do mesmo módulo
        const dx = to.x - at.x, dy = to.y - at.y;
        const i = opts.length < 2 ? 0 : Math.max(0, opts.findIndex((o) => o.x - to.x === -dy && o.y - to.y === dx));
        at = to;
        to = opts.splice(i, 1)[0];
      }
      // tira os pontos no meio de um lado reto
      const n = pts.length;
      out.push({ closed: true, points: pts.filter((p, i) => { const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n]; return (p.x - a.x) * (b.y - p.y) !== (p.y - a.y) * (b.x - p.x); }) });
    }
  }
  return out;
}

export type Code = { polylines: Polyline[]; width_mm: number; height_mm: number; module_mm: number };

export function buildCode(s: CodeSpec): Code {
  if (!s.text) throw "Escreva o que o código vai dizer.";
  const g = s.kind === "qr" ? qrGrid(s.text, s.level) : barGrid(s.text);
  const cols = g[0].length, m = s.size_mm / cols;
  const my = s.kind === "qr" ? m : s.height_mm;
  // a margem que o leitor precisa: 4 módulos no QR, 10 dos lados no de barras
  const qx = s.negative ? (s.kind === "qr" ? 4 : 10) * m : 0, qy = s.negative ? (s.kind === "qr" ? 4 * m : 2) : 0;
  const width_mm = cols * m + 2 * qx, height_mm = g.length * my + 2 * qy;
  const polylines = gridOutlines(g).map((p) => ({ ...p, points: p.points.map((q) => ({ x: q.x * m + qx, y: q.y * my + qy })) }));
  if (s.negative) polylines.unshift({ closed: true, points: [{ x: 0, y: 0 }, { x: width_mm, y: 0 }, { x: width_mm, y: height_mm }, { x: 0, y: height_mm }] });
  return { polylines, width_mm, height_mm, module_mm: m };
}
