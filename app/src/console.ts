// Console: o que cada comando digitado pode fazer e como explicar um relatório do controlador.

import { stateLabel } from "./machine";

/** Texto da pergunta antes de mandar um comando que mexe na máquina; null = só consulta, pode ir direto. */
export function commandRisk(line: string): string | null {
  const l = line.replace(/\([^)]*\)|;.*$/g, "").replace(/\s+/g, "").toUpperCase();
  if (l === "" || l === "?" || l === "!" || /^\$[$#GIN]?$/.test(l) || /^M0*5(S0*)?$/.test(l)) return null; // M5 apaga o laser
  const ask = `Mandar "${line.trim()}" para a máquina?`;
  if (l.startsWith("$")) {
    if (/^\$(J=|H)/.test(l)) return `${ask}\n\nEste comando move a cabeça. Confira se o caminho está livre.`;
    if (l === "$X") return `${ask}\n\nIsto destrava a máquina. Só destrave depois de ver por que ela travou.`;
    if (l === "$C" || l === "$SLP") return `${ask}\n\nIsto muda o modo da máquina. Para voltar ao normal, clique em Parar.`;
    return `${ask}\n\nIsto muda a configuração guardada dentro da placa e continua valendo depois de desligar. Anote o valor atual antes (botão "Ajustes da placa").`;
  }
  // só coordenadas: vale o último modo, que pode ser corte com o laser aceso
  const bare = /[XYZ]/.test(l) && !/G0+(?!\d)/.test(l);
  if (bare || /M0*[34](?!\d)|S|G0*[123](?!\d)/.test(l)) return `${ask}\n\nEste comando PODE ACENDER O LASER. Só continue com óculos de proteção, ao lado da máquina e com o caminho livre.`;
  return `${ask}\n\nEste comando pode mover a cabeça ou mudar o modo da máquina. Confira se o caminho está livre.`;
}

/** Um relatório `<Hold:0|...|Ov:100,100,180>` em palavras; vazio para as outras linhas. */
export function explain(text: string): string {
  const m = /^<([A-Za-z]+)/.exec(text);
  if (!m) return "";
  const parts = [stateLabel[m[1].toLowerCase()] ?? m[1]];
  const ov = /\|Ov:(\d+),(\d+),(\d+)/.exec(text);
  if (ov && ov.slice(1).some((v) => v !== "100")) parts.push(`avanço ${ov[1]} %, rápido ${ov[2]} %, potência ${ov[3]} %`);
  return parts.join(" · ");
}
