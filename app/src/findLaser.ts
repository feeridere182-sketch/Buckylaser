// S02 Procurar o laser: testa as portas uma a uma e para na primeira que responde como GRBL.
// Uma por vez, de propósito: abrir uma porta reinicia a placa ligada nela, e assim o laser
// quase sempre é achado sem mexer nas outras (`listPorts` já traz os chips comuns primeiro).

import type { PortInfo, ProbeResult } from "./types";

/** Uma porta que não responde leva uns 4 s; bem mais que isso é o Windows preso ao abrir (Bluetooth). */
const PORT_TIMEOUT_MS = 15_000;

export type FindResult = {
  found: { port: string; baud: number; probe: ProbeResult } | null;
  /** O que houve em cada porta testada sem sucesso. */
  misses: { port: string; why: string }[];
};

export async function findLaser(
  ports: PortInfo[],
  baud: number,
  probe: (port: string, baud: number) => Promise<ProbeResult>,
  onTry: (port: string, i: number, total: number) => void,
  signal: AbortSignal,
): Promise<FindResult> {
  const misses: FindResult["misses"] = [];
  // a velocidade do perfil e, se for outra, a padrão do GRBL
  const bauds = [...new Set([baud, 115200])];
  const cancelled = new Promise<never>((_, no) => signal.addEventListener("abort", () => no(new Error("cancelado")), { once: true }));
  cancelled.catch(() => {});
  for (const [i, { path }] of ports.entries()) {
    let why = "";
    onTry(path, i + 1, ports.length);
    for (const b of bauds) {
      if (signal.aborted) return { found: null, misses };
      let timer = 0;
      const late = new Promise<never>((_, no) => { timer = window.setTimeout(() => no("a porta não abriu a tempo"), PORT_TIMEOUT_MS); });
      try {
        return { found: { port: path, baud: b, probe: await Promise.race([probe(path, b), late, cancelled]) }, misses };
      } catch (e) {
        if (signal.aborted) return { found: null, misses };
        const silent = String(e).includes("Nenhum controlador GRBL");
        why = silent ? "não respondeu como laser" : String(e);
        // porta ocupada ou presa: outra velocidade não muda nada
        if (!silent) break;
      } finally { window.clearTimeout(timer); }
    }
    misses.push({ port: path, why });
  }
  return { found: null, misses };
}
