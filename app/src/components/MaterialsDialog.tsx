// S12 Materiais: ajustes que deram certo, guardados por material, espessura e uso, para aplicar
// numa camada com um clique. Aplicar copia os valores (e entra no Desfazer); mudar a camada depois
// não muda o que está guardado.

import { useEffect, useRef, useState } from "react";
import type { Bridge } from "../bridge";
import type { CutSetting, Device, Layer, MaterialPreset } from "../types";
import type { Action } from "../project";
import { useSpeedUnit } from "../units";
import { comma, t } from "../i18n";

const nn = (i: number) => String(i).padStart(2, "0");
const br = (v: number, d = 2) => String(Number(v.toFixed(d))).replace(".", comma());
const modeName = { line: "Linha", fill: "Preenchimento", image: "Imagem" } as const;
const same = (a: string, b: string) => a.trim().toLocaleLowerCase("pt-BR") === b.trim().toLocaleLowerCase("pt-BR");
export const title = (p: Pick<MaterialPreset, "material" | "thickness_mm">) => (p.thickness_mm === null ? p.material : `${p.material}, ${br(p.thickness_mm)} mm`);
export const equalCut = (a: CutSetting, b: CutSetting) => (Object.keys(a) as (keyof CutSetting)[]).every((k) => a[k] === b[k]);

const order = (a: MaterialPreset, b: MaterialPreset) =>
  a.material.localeCompare(b.material, "pt-BR", { sensitivity: "base" }) || (a.thickness_mm ?? 0) - (b.thickness_mm ?? 0) || a.description.localeCompare(b.description, "pt-BR");

type Props = { layer: Layer; device: Device; bridge: Bridge; dispatch: (a: Action) => void; onClose: () => void };

export function MaterialsDialog({ layer, device, bridge, dispatch, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const sp = useSpeedUnit();
  const [list, setList] = useState<MaterialPreset[] | null>(null);
  const [msg, setMsg] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [material, setMaterial] = useState("");
  const [thickness, setThickness] = useState("");
  const [use, setUse] = useState("");
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown) => setMsg({ kind: "error", text: String(e) });
  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => {
    bridge.listMaterials(device.id).then((l) => setList(l.sort(order)), (e) => { setList([]); fail(e); });
  }, [bridge, device.id]);

  const summary = (p: Pick<MaterialPreset, "mode" | "cut">) =>
    `${modeName[p.mode]} · ${br(sp.show(p.cut.speed_mm_s), sp.decimals)} ${sp.label} · ${br(p.cut.power_max, 1)} % · ${p.cut.passes}×${p.mode === "line" ? (p.cut.kerf_mm > 0 ? ` · corte de ${br(p.cut.kerf_mm, 3)} mm` : "") : ` · ${br(p.cut.interval_mm, 3)} mm`}`;

  const apply = (p: MaterialPreset) => {
    dispatch({ type: "update_layer", index: layer.index, patch: { mode: p.mode, material: p.id }, cut: p.cut });
    setMsg({ kind: "success", text: `${title(p)} (${p.description}) aplicado na camada ${nn(layer.index)}.` });
  };

  const save = async () => {
    setMsg(null);
    const mm = thickness.trim() === "" ? null : Number(thickness.trim().replace(",", "."));
    if (!material.trim()) return fail("Escreva o nome do material.");
    if (mm !== null && !(mm > 0 && mm <= 500)) return fail("A espessura precisa ficar entre 0 e 500 mm. Deixe vazio se não importa.");
    if (!use.trim()) return fail("Escreva para que serve, como Cortar ou Gravar.");
    const old = list?.find((p) => same(p.material, material) && p.thickness_mm === mm && same(p.description, use));
    const preset: MaterialPreset = { id: old?.id ?? "", material: material.trim(), thickness_mm: mm, description: use.trim(), mode: layer.mode, cut: layer.cut };
    setBusy(true);
    try {
      if (old && !(await bridge.confirm(`Já existe ${title(old)} (${old.description}): ${summary(old)}. Trocar por ${summary(preset)}?`, "Trocar o ajuste guardado?"))) return;
      const saved = await bridge.saveMaterial(device.id, preset);
      setList((l) => [...(l ?? []).filter((p) => p.id !== saved.id), saved].sort(order));
      if (layer.material !== saved.id) dispatch({ type: "update_layer", index: layer.index, patch: { material: saved.id } });
      setMsg({ kind: "success", text: `${title(saved)} (${saved.description}) guardado.` });
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const remove = async (p: MaterialPreset) => {
    setMsg(null);
    try {
      if (!(await bridge.confirm(`Apagar ${title(p)} (${p.description}) da lista? As camadas que já usam esses valores não mudam.`, "Apagar o ajuste guardado?"))) return;
      await bridge.deleteMaterial(p.id);
      setList((l) => (l ?? []).filter((x) => x.id !== p.id));
    } catch (e) { fail(e); }
  };

  const exportAll = async () => {
    setMsg(null);
    try {
      const path = await bridge.exportMaterials(device.id, t(`Materiais ${device.name}`));
      if (path) setMsg({ kind: "success", text: `Materiais salvos em ${path}` });
    } catch (e) { fail(e); }
  };
  const importAll = async () => {
    setMsg(null);
    try {
      const r = await bridge.importMaterials(device.id);
      if (!r) return;
      setList((await bridge.listMaterials(device.id)).sort(order));
      const extra = [r.same && `${r.same} já existiam iguais`, r.renamed && `${r.renamed} com o mesmo nome e outros valores ganharam um número no uso`].filter(Boolean).join("; ");
      setMsg({ kind: "success", text: `${r.added === 1 ? "1 ajuste importado" : `${r.added} ajustes importados`}${extra ? ` (${extra})` : ""}. Se vieram de outro laser, teste antes numa sobra.` });
    } catch (e) { fail(e); }
  };

  const groups = [...new Set((list ?? []).map(title))];
  const names = [...new Set((list ?? []).map((p) => p.material))];

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="mat-h" onCancel={onClose}>
      <h2 id="mat-h" className="dialog-h">
        <i className="chip-dot" style={{ background: `var(--layer-${nn(layer.index)})` }} aria-hidden="true" /> Materiais: camada {nn(layer.index)}
      </h2>
      <div className="dialog-b stack">
        <p className="hint">Ajustes guardados para {device.name}. Mesmo com um ajuste pronto, teste antes numa sobra: cada chapa é diferente.</p>
        {list === null ? <p className="hint">Carregando…</p>
          : list.length === 0 ? <p>Nenhum ajuste guardado ainda. Quando uma camada der certo, guarde os valores dela aqui embaixo.</p>
          : groups.map((g) => (
            <section key={g} className="mat-group" aria-label={g}>
              <h3>{g}</h3>
              <ul>
                {list.filter((p) => title(p) === g).map((p) => {
                  const inUse = p.mode === layer.mode && equalCut(p.cut, layer.cut);
                  // imagem e desenho não se misturam: a camada ficaria sem nada para gravar
                  const wrong = (p.mode === "image") !== (layer.mode === "image");
                  return (
                    <li key={p.id}>
                      <span className="grow"><b>{p.description}</b><span className="small muted mono">{summary(p)}</span></span>
                      <button type="button" className="btn secondary sm" disabled={inUse || wrong} aria-label={`${inUse ? "Em uso" : "Aplicar"}: ${g}, ${p.description}`}
                        title={wrong ? (p.mode === "image" ? "Este ajuste é para camada de imagem" : "Este ajuste não serve para camada de imagem") : undefined}
                        onClick={() => apply(p)}>{inUse ? "Em uso" : "Aplicar"}</button>
                      <button type="button" className="btn ghost sm" aria-label={`Apagar: ${g}, ${p.description}`} onClick={() => remove(p)}>Apagar</button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

        <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <fieldset className="box">
            <legend>Guardar os ajustes desta camada</legend>
            <p className="small mono">{summary(layer)}</p>
            <div className="mat-form">
              <label className="f"><span>Material</span>
                <input className="text" value={material} maxLength={80} list="mat-names" placeholder="Compensado" onChange={(e) => setMaterial(e.target.value)} /></label>
              <label className="f"><span>Espessura (mm)</span>
                <input className="text" value={thickness} maxLength={8} autoComplete="off" inputMode="decimal" placeholder="opcional" onChange={(e) => setThickness(e.target.value)} /></label>
              <label className="f"><span>Uso</span>
                <input className="text" value={use} maxLength={60} list="mat-uses" placeholder="Cortar" onChange={(e) => setUse(e.target.value)} /></label>
              <button type="submit" className="btn secondary" disabled={busy || list === null}>Guardar</button>
            </div>
            <datalist id="mat-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
            <datalist id="mat-uses"><option value={t("Cortar")} /><option value={t("Gravar")} /><option value={t("Marcar")} /><option value={t("Foto")} /></datalist>
          </fieldset>
        </form>

        <div className="dialog-f">
          {msg && <p role={msg.kind === "error" ? "alert" : "status"} className={`notice ${msg.kind} mat-msg`}>{msg.text}</p>}
          <button type="button" className="btn secondary" disabled={list === null} onClick={importAll}>Importar…</button>
          <button type="button" className="btn secondary" disabled={!list?.length} onClick={exportAll}>Exportar…</button>
          <button type="button" className="btn primary" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </dialog>
  );
}
