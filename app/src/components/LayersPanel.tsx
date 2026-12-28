// S05 Camadas: uma linha por cor em uso, na ordem de execução, e a edição rápida
// da camada selecionada logo abaixo (velocidade, potência, passadas, modo de potência).

import { useEffect, useState } from "react";
import type { Device, DitherMode, Layer, MaterialPreset } from "../types";
import type { Action } from "../project";
import type { Bridge } from "../bridge";
import { equalCut, MaterialsDialog, title } from "./MaterialsDialog";
import { NumberField, Toggle } from "./controls";
import { Icon } from "./Icon";
import { useSpeedUnit } from "../units";
import { CutDialog, ditherLabel } from "./CutDialog";
import { comma } from "../i18n";

const nn = (i: number) => String(i).padStart(2, "0");
const modeLabel = { line: "Linha", fill: "Preench.", image: "Imagem" } as const;

/** Tracejado é a Linha com o picote ligado: aqui aparece como um modo à parte. */
const dashed = (l: Layer) => l.mode === "line" && l.cut.perf_on_mm > 0 && l.cut.perf_off_mm > 0;
const DASH = { perf_on_mm: 2, perf_off_mm: 1 }, NO_DASH = { perf_on_mm: 0, perf_off_mm: 0 };

/** Ajustes que o modo simples esconde: se algum está em uso, o botão da janela completa continua à mostra. */
const fineTuned = (l: Layer) => !!l.extra?.length || (["overscan_mm", "kerf_mm", "perf_on_mm", "tab_count"] as const).some((k) => (l.cut[k] ?? 0) > 0) || !!l.cut.fill_contours || (l.mode === "fill" && l.cut.fill_together === false) || l.cut.air;

export function LayersPanel({ simple, layers, active, device, bridge, dispatch }: { simple: boolean; layers: Layer[]; active: number; device: Device | null; bridge: Bridge; dispatch: (a: Action) => void }) {
  const cur = layers.find((l) => l.index === active) ?? layers[0];
  const sp = useSpeedUnit();
  const [editing, setEditing] = useState<number | null>(null);
  const [materials, setMaterials] = useState(false);
  // o ajuste guardado de onde vieram os valores da camada, para avisar quando já não são os mesmos
  const [presets, setPresets] = useState<MaterialPreset[]>([]);
  const deviceId = device?.id, linkedId = cur?.material;
  useEffect(() => {
    if (!deviceId || !linkedId || materials) return;
    let live = true;
    bridge.listMaterials(deviceId).then((l) => { if (live) setPresets(l); }, () => {});
    return () => { live = false; };
  }, [bridge, deviceId, linkedId, materials]);
  const linked = linkedId ? presets.find((p) => p.id === linkedId) : undefined;
  const changed = !!linked && !!cur && !(linked.mode === cur.mode && equalCut(linked.cut, cur.cut));
  const edited = layers.find((l) => l.index === editing);
  return (
    <section className="panel layers-panel" aria-labelledby="layers-h">
      <h2 className="panel-h" id="layers-h"><Icon name="layers" />Camadas</h2>
      {layers.length === 0 ? (
        <div className="panel-empty"><Icon name="import" size={32} /><b>Nenhum desenho ainda</b><span>Clique em Importar, na barra de cima, ou use as ferramentas de desenho.</span></div>
      ) : (
        <>
          <table className="layers" aria-describedby="layers-hint">
            <thead>
              <tr><th scope="col">Camada</th><th scope="col">Modo</th><th scope="col">Vel / Pot</th><th scope="col">Saída</th><th scope="col">Ver</th></tr>
            </thead>
            <tbody>
              {layers.map((l) => (
                <tr key={l.index} className={`${l.index === cur?.index ? "sel" : ""}${l.output ? "" : " off"}`} aria-selected={l.index === cur?.index}
                  onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest("select, [role=switch]")) setEditing(l.index); }}>
                  <td>
                    <button className="chip-btn" onClick={() => dispatch({ type: "set_active_layer", layer: l.index })} aria-label={`Editar camada ${nn(l.index)}${l.output ? "" : " (saída desligada)"}`}>
                      <i className="chip-dot" style={{ background: `var(--layer-${nn(l.index)})` }} />
                      <span className="mono">{nn(l.index)}</span>
                    </button>
                  </td>
                  <td>
                    <select aria-label={`Modo da camada ${nn(l.index)}`} value={dashed(l) ? "dash" : l.mode} onChange={(e) => {
                      const v = e.target.value;
                      dispatch({ type: "update_layer", index: l.index, patch: { mode: v === "dash" ? "line" : v as Layer["mode"] }, cut: v === "dash" ? DASH : NO_DASH });
                    }}>
                      <option value="line">{modeLabel.line}</option>
                      <option value="dash">Tracejado</option>
                      <option value="fill">{modeLabel.fill}</option>
                      <option value="image">{modeLabel.image}</option>
                    </select>
                    {!!l.extra?.length && <span className="small muted mono" title={`Mais ${l.extra.map((o) => modeLabel[o.mode]).join(", ")}: veja em Mais ajustes`}> +{l.extra.length}</span>}
                  </td>
                  <td className="mono">{String(Number(sp.show(l.cut.speed_mm_s).toFixed(sp.decimals))).replace(".", comma())} / {Math.round(l.cut.power_max)}%</td>
                  <td><Toggle label={`Saída da camada ${nn(l.index)}`} checked={l.output} onChange={(v) => dispatch({ type: "update_layer", index: l.index, patch: { output: v } })} /></td>
                  <td><Toggle label={`Mostrar camada ${nn(l.index)}`} checked={l.show} onChange={(v) => dispatch({ type: "update_layer", index: l.index, patch: { show: v } })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p id="layers-hint" className="hint" title="Dois cliques numa camada abrem todos os ajustes">Executa de cima para baixo. Cortes por último.</p>
          {cur && (
            <div className="layer-edit" aria-label={`Ajustes da camada ${nn(cur.index)}`}>
              <NumberField label="Velocidade" unit={sp.label} value={sp.show(cur.cut.speed_mm_s)} min={sp.show(1 / 60)} max={sp.show(1000)} step={sp.step} decimals={sp.decimals}
                onCommit={(v) => dispatch({ type: "update_layer", index: cur.index, patch: {}, cut: { speed_mm_s: sp.read(v) } })} />
              <NumberField label="Potência máx." unit="%" value={cur.cut.power_max} min={0} max={100} step={1} decimals={1}
                onCommit={(v) => dispatch({ type: "update_layer", index: cur.index, patch: {}, cut: { power_max: v } })} />
              <NumberField label="Passadas" unit="×" value={cur.cut.passes} min={1} max={50} step={1} decimals={0}
                onCommit={(v) => dispatch({ type: "update_layer", index: cur.index, patch: {}, cut: { passes: Math.round(v) } })} />
              {dashed(cur) && (
                <fieldset className="fill-set">
                  <legend>Tracejado</legend>
                  <NumberField label="Traço" unit="mm" value={cur.cut.perf_on_mm} min={0.1} max={100} step={0.1} decimals={2}
                    onCommit={(v) => dispatch({ type: "update_layer", index: cur.index, patch: {}, cut: { perf_on_mm: v } })} />
                  <NumberField label="Espaço" unit="mm" value={cur.cut.perf_off_mm} min={0.1} max={100} step={0.1} decimals={2}
                    onCommit={(v) => dispatch({ type: "update_layer", index: cur.index, patch: {}, cut: { perf_off_mm: v } })} />
                  <p className="hint">Corta o traço e deixa o espaço preso, para destacar com a mão. Espaço maior segura mais.</p>
                </fieldset>
              )}
              {cur.mode === "fill" && (
                <fieldset className="fill-set">
                  <legend>Preenchimento</legend>
                  <NumberField label="Intervalo" unit="mm" value={cur.cut.interval_mm} min={0.01} max={5} step={0.01} decimals={3}
                    onCommit={(v) => dispatch({ type: "update_layer", index: cur.index, patch: {}, cut: { interval_mm: v } })} />
                  <NumberField label="Ângulo da varredura" unit="°" value={cur.cut.scan_angle_deg} min={-180} max={180} step={15} decimals={1}
                    onCommit={(v) => dispatch({ type: "update_layer", index: cur.index, patch: {}, cut: { scan_angle_deg: v } })} />
                  <div className="f">
                    <span id={`bidi-${cur.index}`}>Ida e volta</span>
                    <Toggle label="Ida e volta" checked={cur.cut.bidirectional}
                      onChange={(v) => dispatch({ type: "update_layer", index: cur.index, patch: {}, cut: { bidirectional: v } })} />
                  </div>
                  <p className="hint">Intervalo menor = gravação mais escura e mais demorada. Para diodo, 0,08 a 0,15 mm costuma ir bem.</p>
                </fieldset>
              )}
              {cur.mode === "image" && (
                <fieldset className="fill-set">
                  <legend>Imagem</legend>
                  <label className="f">
                    <span>Pontilhado</span>
                    <select value={cur.cut.dither} onChange={(e) => dispatch({ type: "update_layer", index: cur.index, patch: {}, cut: { dither: e.target.value as DitherMode } })}>
                      {(Object.keys(ditherLabel) as DitherMode[]).map((k) => <option key={k} value={k}>{ditherLabel[k]}</option>)}
                    </select>
                  </label>
                  <NumberField label="Intervalo" unit="mm" value={cur.cut.interval_mm} min={0.01} max={5} step={0.01} decimals={3}
                    onCommit={(v) => dispatch({ type: "update_layer", index: cur.index, patch: {}, cut: { interval_mm: v } })} />
                  {cur.cut.dither === "grayscale" && (
                    <NumberField label="Potência mín." unit="%" value={cur.cut.power_min} min={0} max={100} step={1} decimals={1}
                      onCommit={(v) => dispatch({ type: "update_layer", index: cur.index, patch: {}, cut: { power_min: v } })} />
                  )}
                  <div className="f">
                    <span>Ida e volta</span>
                    <Toggle label="Ida e volta" checked={cur.cut.bidirectional}
                      onChange={(v) => dispatch({ type: "update_layer", index: cur.index, patch: {}, cut: { bidirectional: v } })} />
                  </div>
                  <p className="hint">O intervalo é o tamanho do ponto. Para foto em diodo, comece com 0,1 mm, Jarvis e {sp.unit === "mm_min" ? "3000 a 6000 mm/min" : "50 a 100 mm/s"}.</p>
                </fieldset>
              )}
              <div className="f">
                <span>Ordem</span>
                <span className="row tight">
                  <button className="btn secondary" disabled={layers[0].index === cur.index} onClick={() => dispatch({ type: "move_layer", index: cur.index, dir: -1 })} aria-label={`Executar a camada ${nn(cur.index)} antes`}>↑ Antes</button>
                  <button className="btn secondary" disabled={layers[layers.length - 1].index === cur.index} onClick={() => dispatch({ type: "move_layer", index: cur.index, dir: 1 })} aria-label={`Executar a camada ${nn(cur.index)} depois`}>↓ Depois</button>
                </span>
              </div>
              {!(simple && cur.cut.power_mode === "m4") && <label className="f">
                <span>Potência</span>
                <select value={cur.cut.power_mode} onChange={(e) => dispatch({ type: "update_layer", index: cur.index, patch: {}, cut: { power_mode: e.target.value as "m3" | "m4" } })}>
                  <option value="m4">Variável (M4)</option>
                  <option value="m3">Constante (M3)</option>
                </select>
              </label>}
              {(!simple || fineTuned(cur)) && <button type="button" className="btn secondary" onClick={() => setEditing(cur.index)}><Icon name="settings" />Mais ajustes…</button>}
              <button type="button" className="btn secondary materials" disabled={!device} onClick={() => setMaterials(true)}><Icon name="layers" />Materiais…</button>
              {linked && (
                <div className="mat-link" role="group" aria-label="Material da camada">
                  <span className="small"><b>{title(linked)}</b> ({linked.description}){changed && ": os valores da camada estão diferentes dos guardados."}</span>
                  {changed && <button type="button" className="btn secondary sm" onClick={() => dispatch({ type: "update_layer", index: cur.index, patch: { mode: linked.mode }, cut: linked.cut })}>Usar os guardados</button>}
                  <button type="button" className="btn ghost sm" onClick={() => dispatch({ type: "update_layer", index: cur.index, patch: { material: undefined } })}>Desligar</button>
                </div>
              )}
            </div>
          )}
          {materials && cur && device && <MaterialsDialog layer={cur} device={device} bridge={bridge} dispatch={dispatch} onClose={() => setMaterials(false)} />}
          {edited && <CutDialog layer={edited} device={device} dispatch={dispatch} onClose={() => setEditing(null)} />}
        </>
      )}
    </section>
  );
}

export function Palette({ active, used, dispatch, hasSelection }: { active: number; used: Set<number>; dispatch: (a: Action) => void; hasSelection: boolean }) {
  return (
    <section className="palette" aria-label="Paleta de camadas">
    <div className="palette-row" role="toolbar" aria-label={hasSelection ? "Mover a seleção para a camada" : "Camada para novas formas"}>
      {Array.from({ length: 30 }, (_, i) => (
        <button
          key={i}
          className={`swatch${i === active ? " selected" : ""}${used.has(i) ? " used" : ""}`}
          style={{ background: `var(--layer-${nn(i)})` }}
          aria-pressed={i === active}
          aria-label={`Camada ${nn(i)}${used.has(i) ? ", em uso" : ""}`}
          title={`Camada ${nn(i)}`}
          onClick={() => dispatch({ type: "assign_layer", layer: i })}
        >
          {nn(i)}
        </button>
      ))}
    </div>
    </section>
  );
}
