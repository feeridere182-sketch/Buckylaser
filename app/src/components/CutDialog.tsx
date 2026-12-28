// S06 Editor de corte: todos os ajustes de uma camada numa janela. Cada mudança vale na hora
// (e entra no Desfazer), como no painel de camadas; a janela só junta o que o painel não cabe:
// nome, ar, potência mínima, overscan e a volta ao padrão.

import { useEffect, useRef, useState } from "react";
import type { CutSetting, Device, DitherMode, Layer } from "../types";
import { type Action, defaultCut, MAX_EXTRA_OPS } from "../project";
import { NumberField, Toggle } from "./controls";
import { useSpeedUnit } from "../units";
import { comma } from "../i18n";

const nn = (i: number) => String(i).padStart(2, "0");
export const MAX_OVERSCAN_MM = 50;
const MAX_KERF_MM = 2;
const MAX_NAME = 40;

export const ditherLabel: Record<DitherMode, string> = {
  jarvis: "Jarvis (fotos)",
  stucki: "Stucki (fotos, mais nítido)",
  floyd: "Floyd–Steinberg",
  atkinson: "Atkinson (mais contraste)",
  ordered: "Padrão regular",
  threshold: "Preto e branco (logos)",
  grayscale: "Tons de cinza (potência variável)",
};

/** Distância para ir de parado até a velocidade do corte (v² / 2a), arredondada para cima em 0,5 mm. */
export function suggestedOverscan(speed_mm_s: number, accel_mm_s2: number): number {
  if (!(speed_mm_s > 0 && accel_mm_s2 > 0)) return 0;
  const d = (speed_mm_s * speed_mm_s) / (2 * accel_mm_s2);
  return Math.min(MAX_OVERSCAN_MM, Math.ceil(d * 2) / 2);
}

const opName = { line: "Linha", fill: "Preenchimento", image: "Imagem" } as const;
const num = (v: number, d = 1) => String(Number(v.toFixed(d))).replace(".", comma());

type Props = { layer: Layer; device: Device | null; dispatch: (a: Action) => void; onClose: () => void };

export function CutDialog({ layer, device, dispatch, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const sp = useSpeedUnit();
  const [name, setName] = useState(layer.name);
  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => { setName(layer.name); }, [layer.name]);

  // 0 = a operação principal; as extras vêm depois dela
  const [picked, setPicked] = useState(0);
  const extra = layer.extra ?? [];
  const op = Math.min(picked, extra.length);
  const mode = op ? extra[op - 1].mode : layer.mode;
  const c = op ? extra[op - 1].cut : layer.cut;
  const cut = (patch: Partial<CutSetting>) => dispatch(op ? { type: "update_op", index: layer.index, op: op - 1, cut: patch } : { type: "update_layer", index: layer.index, patch: {}, cut: patch });
  const setMode = (m: Layer["mode"]) => dispatch(op ? { type: "update_op", index: layer.index, op: op - 1, mode: m } : { type: "update_layer", index: layer.index, patch: { mode: m } });
  const commitName = () => {
    const n = name.trim().slice(0, MAX_NAME);
    if (!n) { setName(layer.name); return; }
    if (n !== layer.name) dispatch({ type: "update_layer", index: layer.index, patch: { name: n } });
  };
  const scan = mode !== "line";
  const rings = mode === "fill" && !!c.fill_contours;
  const air = !!device?.air_assist_supported;
  const accel = device?.accel_mm_s2 ?? 1000;
  const suggested = suggestedOverscan(c.speed_mm_s, accel);
  const usesMin = mode === "image" && c.dither === "grayscale";
  const def: CutSetting = { ...defaultCut(), ...(mode === "image" ? { speed_mm_s: 50 } : {}) };
  const isDefault = (Object.keys(def) as (keyof CutSetting)[]).every((k) => (c[k] ?? def[k]) === def[k]);

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="cut-h" onCancel={onClose}>
      <h2 id="cut-h" className="dialog-h">
        <i className="chip-dot" style={{ background: `var(--layer-${nn(layer.index)})` }} aria-hidden="true" /> Ajustes de corte: camada {nn(layer.index)}
      </h2>
      <div className="dialog-b stack">
        <div className="row between">
          <div className="seg" role="radiogroup" aria-label="Operação da camada">
            {[layer.mode, ...extra.map((o) => o.mode)].map((m, i) => (
              <button key={i} type="button" role="radio" aria-checked={op === i} className="seg-b" onClick={() => setPicked(i)}>{i + 1}. {opName[m]}</button>
            ))}
          </div>
          <span className="row tight">
            {op > 0 && <button type="button" className="btn ghost sm" onClick={() => { dispatch({ type: "remove_op", index: layer.index, op: op - 1 }); setPicked(op - 1); }}>Tirar esta operação</button>}
            <button type="button" className="btn secondary sm" disabled={extra.length >= MAX_EXTRA_OPS} title="Grava as mesmas formas de novo, com outro modo e outros valores (por exemplo, preencher e depois contornar)"
              onClick={() => { dispatch({ type: "add_op", index: layer.index }); setPicked(extra.length + 1); }}>+ Operação</button>
          </span>
        </div>
        {extra.length > 0 && <p className="hint">As operações são feitas nesta ordem, uma inteira depois da outra. Nome e saída valem para a camada toda.</p>}
        <div className="row">
          <label className="f grow">
            <span>Nome</span>
            <input className="text" value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} onBlur={commitName}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitName(); } }} />
          </label>
          <label className="f">
            <span>Modo</span>
            <select value={mode} onChange={(e) => setMode(e.target.value as Layer["mode"])}>
              <option value="line">Linha (corte ou contorno)</option>
              <option value="fill">Preenchimento</option>
              <option value="image">Imagem</option>
            </select>
          </label>
          <div className="f">
            <span>Saída</span>
            <Toggle label="Enviar esta camada para o laser" checked={layer.output} onChange={(v) => dispatch({ type: "update_layer", index: layer.index, patch: { output: v } })} />
          </div>
        </div>

        <fieldset className="box">
          <legend>Velocidade e potência</legend>
          <div className="row">
            <NumberField label="Velocidade" unit={sp.label} value={sp.show(c.speed_mm_s)} min={sp.show(1 / 60)} max={sp.show(1000)} step={sp.step} decimals={sp.decimals}
              onCommit={(v) => cut({ speed_mm_s: sp.read(v) })} />
            <NumberField label="Potência máx." unit="%" value={c.power_max} min={0} max={100} step={1} decimals={1}
              onCommit={(v) => cut({ power_max: v, ...(c.power_min > v ? { power_min: v } : {}) })} />
            <NumberField label="Potência mín." unit="%" value={c.power_min} min={0} max={100} step={1} decimals={1} disabled={!usesMin}
              onCommit={(v) => cut({ power_min: Math.min(v, c.power_max) })} />
            <NumberField label="Passadas" unit="×" value={c.passes} min={1} max={50} step={1} decimals={0}
              onCommit={(v) => cut({ passes: Math.round(v) })} />
            <label className="f">
              <span>Modo de potência</span>
              <select value={c.power_mode} onChange={(e) => cut({ power_mode: e.target.value as CutSetting["power_mode"] })}>
                <option value="m4">Variável (M4)</option>
                <option value="m3">Constante (M3)</option>
              </select>
            </label>
          </div>
          <p className="hint">
            {usesMin
              ? "Em tons de cinza, o branco grava com a potência mínima e o preto com a máxima."
              : "A potência mínima só vale para imagem em tons de cinza: no modo variável (M4), o próprio GRBL baixa a potência nas curvas e nas paradas."}
          </p>
        </fieldset>

        <fieldset className="box">
          <legend>Assistência de ar</legend>
          <div className="row between">
            <span id="cut-air">{air ? "Ligar o ar (M8) enquanto esta camada grava" : "Este aparelho não tem assistência de ar."}</span>
            <Toggle label="Assistência de ar nesta camada" checked={air && c.air} disabled={!air} onChange={(v) => cut({ air: v })} />
          </div>
          {!air && <p className="hint">Se o seu laser tem bomba de ar ligada no controlador, ative em Aparelho… → Editar.</p>}
          {air && <p className="hint">Para corte, o ar deixa a borda mais limpa e evita chama. Para gravação, costuma ficar desligado.</p>}
        </fieldset>

        {mode === "line" && (
          <fieldset className="box">
            <legend>Pontes e picote</legend>
            <div className="row">
              <NumberField label="Pontes por contorno" unit="×" value={c.tab_count ?? 0} min={0} max={50} step={1} decimals={0} onCommit={(v) => cut({ tab_count: Math.round(v) })} />
              <NumberField label="Largura da ponte" unit="mm" value={c.tab_mm ?? 1} min={0.1} max={20} step={0.1} decimals={2} disabled={!c.tab_count} onCommit={(v) => cut({ tab_mm: v })} />
              <div className="f">
                <span>Picote</span>
                <Toggle label="Cortar picotado" checked={c.perf_on_mm > 0 && c.perf_off_mm > 0} onChange={(v) => cut(v ? { perf_on_mm: 2, perf_off_mm: 1 } : { perf_on_mm: 0, perf_off_mm: 0 })} />
              </div>
              {c.perf_on_mm > 0 && c.perf_off_mm > 0 && (
                <>
                  <NumberField label="Corta" unit="mm" value={c.perf_on_mm} min={0.1} max={100} step={0.1} decimals={2} onCommit={(v) => cut({ perf_on_mm: v })} />
                  <NumberField label="Deixa" unit="mm" value={c.perf_off_mm} min={0.1} max={100} step={0.1} decimals={2} onCommit={(v) => cut({ perf_off_mm: v })} />
                </>
              )}
            </div>
            <p className="hint">As pontes são pedacinhos sem cortar que seguram a peça na chapa; contornos pequenos demais ficam sem elas. O picote serve para dobrar ou destacar, e se ajusta um pouco para fechar certo na ponta.</p>
          </fieldset>
        )}

        {mode === "line" && (
          <fieldset className="box">
            <legend>Compensação do corte</legend>
            <div className="row">
              <NumberField label="Largura do corte" unit="mm" value={c.kerf_mm ?? 0} min={0} max={MAX_KERF_MM} step={0.05} decimals={3} onCommit={(v) => cut({ kerf_mm: v })} />
            </div>
            <p className="hint">
              O laser come um pouco do material. Com a largura aqui, o contorno de fora cresce metade dela e os furos diminuem metade, e a peça sai na medida do desenho. 0 desliga.
              Para descobrir a sua, corte um quadrado de 20 mm com 0 e meça: se saiu com 19,8 mm, use 0,2.
            </p>
            {(c.kerf_mm ?? 0) > 0 && <p className="hint">Só vale para formas fechadas. Se os furos estão noutra camada, coloque a largura nas duas.</p>}
          </fieldset>
        )}

        {scan && (
          <fieldset className="box">
            <legend>{mode === "fill" ? "Preenchimento" : "Imagem"}</legend>
            <div className="row">
              {mode === "fill" && (
                <label className="f">
                  <span>Desenho</span>
                  <select value={rings ? "rings" : "lines"} onChange={(e) => cut({ fill_contours: e.target.value === "rings" })}>
                    <option value="lines">Linhas paralelas</option>
                    <option value="rings">Contornos para dentro</option>
                  </select>
                </label>
              )}
              {mode === "image" && (
                <label className="f">
                  <span>Pontilhado</span>
                  <select value={c.dither} onChange={(e) => cut({ dither: e.target.value as DitherMode })}>
                    {(Object.keys(ditherLabel) as DitherMode[]).map((k) => <option key={k} value={k}>{ditherLabel[k]}</option>)}
                  </select>
                </label>
              )}
              <NumberField label="Intervalo" unit="mm" value={c.interval_mm} min={0.01} max={5} step={0.01} decimals={3}
                onCommit={(v) => cut({ interval_mm: v })} />
              {mode === "fill" && !rings && (
                <NumberField label="Ângulo da varredura" unit="°" value={c.scan_angle_deg} min={-180} max={180} step={15} decimals={1}
                  onCommit={(v) => cut({ scan_angle_deg: v })} />
              )}
              {!rings && (
                <div className="f">
                  <span>Ida e volta</span>
                  <Toggle label="Ida e volta" checked={c.bidirectional} onChange={(v) => cut({ bidirectional: v })} />
                </div>
              )}
              {mode === "fill" && !rings && (
                <div className="f">
                  <span>Varrer tudo junto</span>
                  <Toggle label="Varrer tudo junto" checked={c.fill_together !== false} onChange={(v) => cut({ fill_together: v })} />
                </div>
              )}
            </div>
            <p className="hint">{num(1 / c.interval_mm, 1)} {1 / c.interval_mm < 1.95 ? "linha" : "linhas"} por mm ({Math.round(25.4 / c.interval_mm)} DPI).</p>
            {mode === "fill" && !rings && (
              <p className="hint">{c.fill_together !== false
                ? "Cada linha atravessa o nome inteiro antes de descer para a próxima. Desenhos afastados são feitos um de cada vez."
                : "Termina uma letra ou desenho antes de começar o próximo."}</p>
            )}
            {rings ? <p className="hint">O laser segue o contorno da peça, cada volta um intervalo mais para dentro. Bom para formas grandes e arredondadas; em letras finas, as linhas paralelas saem melhor.</p> : (<>
            <div className="row">
              <NumberField label="Overscan" unit="mm" value={c.overscan_mm ?? 0} min={0} max={MAX_OVERSCAN_MM} step={0.5} decimals={1}
                onCommit={(v) => cut({ overscan_mm: v })} />
              <div className="f">
                <span>&nbsp;</span>
                <button type="button" className="btn secondary sm" disabled={suggested === (c.overscan_mm ?? 0)} onClick={() => cut({ overscan_mm: suggested })}>
                  Usar {num(suggested)} mm
                </button>
              </div>
            </div>
            <p className="hint">
              A cabeça passa um pouco de cada linha, apagada, para já estar na velocidade quando o laser acende; sem isso as bordas saem mais escuras.
              Com {num(accel, 0)} mm/s² de aceleração, chegar a {sp.unit === "mm_min" ? `${num(c.speed_mm_s * 60, 0)} mm/min` : `${num(c.speed_mm_s, 0)} mm/s`} leva {num(suggested)} mm.
            </p>
            </>)}
          </fieldset>
        )}

        <div className="dialog-f">
          <button type="button" className="btn secondary" disabled={isDefault}
            onClick={() => cut(def)}>
            Voltar ao padrão
          </button>
          <span className="grow" />
          <button type="button" className="btn primary" autoFocus onClick={onClose}>Fechar</button>
        </div>
      </div>
    </dialog>
  );
}
