// S11 Teste de material: escolher as faixas de velocidade e potência e criar a grade.

import { useEffect, useRef, useState } from "react";
import type { Bridge } from "../bridge";
import type { Device } from "../types";
import type { Doc } from "../project";
import { MAX_SIDE, type TestSpec, buildTest, defaultTest, testProblem } from "../materialTest";
import { MAX_INTERVALS, buildFocus, buildInterval, defaultFocus, defaultInterval, focusProblem, intervalProblem } from "../calibration";
import { NumberField } from "./controls";
import { useSpeedUnit } from "../units";

type Props = { bridge: Bridge; device: Device; hasArt: boolean; onDone: (doc: Doc) => void; onCancel: () => void };

export function MaterialTestDialog({ bridge, device, hasArt, onDone, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const sp = useSpeedUnit();
  const [t, setT] = useState<TestSpec>(() => defaultTest("fill"));
  const [kind, setKind] = useState<"material" | "interval" | "focus">("material");
  const [iv, setIv] = useState(defaultInterval);
  const [fo, setFo] = useState(defaultFocus);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { ref.current?.showModal(); }, []);
  const set = (p: Partial<TestSpec>) => { setError(null); setT((o) => ({ ...o, ...p })); };
  const max = device.max_speed_mm_s;
  const problem = kind === "interval" ? intervalProblem(iv, sp, max) : kind === "focus" ? focusProblem(fo, sp, max) : testProblem(t, sp, max);

  const create = async () => {
    setBusy(true); setError(null);
    try { onDone(await (kind === "interval" ? buildInterval(iv, device, bridge) : kind === "focus" ? buildFocus(fo, device, bridge) : buildTest(t, sp, device, bridge))); } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };
  const speed = (label: string, k: "speedMin" | "speedMax" | "labelSpeed") => (
    <NumberField label={label} unit={sp.label} value={sp.show(t[k])} min={sp.show(1 / 60)} max={sp.show(1000)} step={sp.step} decimals={sp.decimals} onCommit={(v) => set({ [k]: sp.read(v) })} />
  );
  const power = (label: string, k: "powerMin" | "powerMax" | "labelPower") => (
    <NumberField label={label} unit="%" value={t[k]} min={1} max={100} step={5} decimals={1} onCommit={(v) => set({ [k]: v })} />
  );
  const count = (label: string, k: "rows" | "cols") => (
    <NumberField label={label} unit="" value={t[k]} min={1} max={MAX_SIDE} decimals={0} onCommit={(v) => set({ [k]: Math.round(v) })} />
  );

  // os outros dois testes têm uma velocidade e uma potência só
  type One = { speed: number; power: number; labelSpeed: number; labelPower: number };
  const one = <T extends One>(v: T, setV: (f: (o: T) => T) => void) => {
    const put = (p: Partial<One>) => { setError(null); setV((o) => ({ ...o, ...p })); };
    const sf = (label: string, k: "speed" | "labelSpeed") => <NumberField label={label} unit={sp.label} value={sp.show(v[k])} min={sp.show(1 / 60)} max={sp.show(1000)} step={sp.step} decimals={sp.decimals} onCommit={(x) => put({ [k]: sp.read(x) })} />;
    const pf = (label: string, k: "power" | "labelPower") => <NumberField label={label} unit="%" value={v[k]} min={1} max={100} step={5} decimals={1} onCommit={(x) => put({ [k]: x })} />;
    return (
      <>
        <fieldset className="box"><legend>Gravação</legend><div className="row">{sf("Velocidade", "speed")}{pf("Potência", "power")}</div></fieldset>
        <fieldset className="box"><legend>Legendas</legend><div className="row">{sf("Velocidade da legenda", "labelSpeed")}{pf("Potência da legenda", "labelPower")}</div></fieldset>
      </>
    );
  };
  const mm = <T,>(label: string, value: number, lo: number, hi: number, decimals: number, setV: (f: (o: T) => T) => void, k: keyof T, step?: number) => (
    <NumberField label={label} unit="mm" value={value} min={lo} max={hi} step={step} decimals={decimals} onCommit={(x) => { setError(null); setV((o) => ({ ...o, [k]: x })); }} />
  );

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="mt-h" onCancel={onCancel}>
      <h2 id="mt-h" className="dialog-h">Teste de material</h2>
      <div className="dialog-b stack">
        <label className="f">
          <span>O que testar</span>
          <select value={kind === "material" ? t.mode : kind} onChange={(e) => {
            const v = e.target.value;
            setError(null);
            if (v === "interval" || v === "focus") setKind(v);
            else { setKind("material"); setT(defaultTest(v as TestSpec["mode"])); }
          }}>
            <option value="fill">Gravar (quadrados preenchidos)</option>
            <option value="line">Cortar (contorno dos quadrados)</option>
            <option value="interval">Intervalo entre linhas</option>
            <option value="focus">Foco (peça inclinada)</option>
          </select>
        </label>
        {kind === "material" && <>
        <p className="hint">Cria quadrados com velocidades e potências diferentes para gravar numa sobra e ver o que fica melhor.</p>
        <fieldset className="box">
          <legend>Velocidade (uma por linha)</legend>
          <div className="row">{speed("Velocidade inicial", "speedMin")}{speed("Velocidade final", "speedMax")}{count("Linhas", "rows")}</div>
        </fieldset>
        <fieldset className="box">
          <legend>Potência (uma por coluna)</legend>
          <div className="row">{power("Potência inicial", "powerMin")}{power("Potência final", "powerMax")}{count("Colunas", "cols")}</div>
        </fieldset>
        <fieldset className="box">
          <legend>Quadrados</legend>
          <div className="row">
            <NumberField label="Lado" unit="mm" value={t.cell_mm} min={4} max={50} decimals={1} onCommit={(v) => set({ cell_mm: v })} />
            <NumberField label="Espaço" unit="mm" value={t.gap_mm} min={1} max={50} decimals={1} onCommit={(v) => set({ gap_mm: v })} />
            <NumberField label="Passadas" unit="×" value={t.passes} min={1} max={50} decimals={0} onCommit={(v) => set({ passes: Math.round(v) })} />
            {t.mode === "fill" && <NumberField label="Intervalo" unit="mm" value={t.interval_mm} min={0.01} max={5} step={0.01} decimals={3} onCommit={(v) => set({ interval_mm: v })} />}
          </div>
        </fieldset>
        <fieldset className="box">
          <legend>Legendas</legend>
          <div className="row">{speed("Velocidade da legenda", "labelSpeed")}{power("Potência da legenda", "labelPower")}</div>
          <p className="hint">Precisa marcar o material para dar para ler. Se sair apagada, use mais potência.</p>
        </fieldset>
        </>}
        {kind === "interval" && <>
          <p className="hint">Cria uma fileira de quadrados iguais, cada um com uma distância entre as linhas. O melhor é o de maior intervalo em que você não enxerga as linhas.</p>
          <fieldset className="box">
            <legend>Intervalo</legend>
            <div className="row">
              {mm("Intervalo inicial", iv.from, 0.01, 5, 3, setIv, "from", 0.01)}{mm("Intervalo final", iv.to, 0.01, 5, 3, setIv, "to", 0.01)}
              <NumberField label="Quadrados" unit="" value={iv.count} min={2} max={MAX_INTERVALS} decimals={0} onCommit={(v) => { setError(null); setIv((o) => ({ ...o, count: Math.round(v) })); }} />
            </div>
            <div className="row">{mm("Lado", iv.cell_mm, 4, 50, 1, setIv, "cell_mm")}{mm("Espaço", iv.gap_mm, 1, 50, 1, setIv, "gap_mm")}</div>
          </fieldset>
          {one(iv, setIv)}
        </>}
        {kind === "focus" && <>
          <p className="hint">Para laser com foco à mão. Grave a linha numa peça reta e inclinada, com a ponta direita mais alta: onde a linha sair mais fina está o foco.</p>
          <fieldset className="box">
            <legend>Rampa</legend>
            <div className="row">
              {mm("Comprimento", fo.length_mm, 20, 400, 1, setFo, "length_mm")}{mm("Diferença de altura", fo.rise_mm, 1, 50, 1, setFo, "rise_mm")}
              <NumberField label="Marcas" unit="" value={fo.marks} min={3} max={21} decimals={0} onCommit={(v) => { setError(null); setFo((o) => ({ ...o, marks: Math.round(v) })); }} />
            </div>
          </fieldset>
          {one(fo, setFo)}
          <p className="hint">Acerte o foco de hoje no meio da peça e confira, com o laser apagado, se a cabeça não bate na ponta alta. Se a linha mais fina ficar em +2, desça a cabeça 2 mm; em −2, suba 2 mm.</p>
        </>}
        <p className="hint">
          {kind !== "material" ? "Fique junto da máquina enquanto grava." : `A gravação vai do quadrado mais fraco para o mais forte: fique junto da máquina e pare se começar a pegar fogo.
          Depois, clique no quadrado que ficou melhor e em Materiais… para guardar.`}
          {hasArt && " O desenho atual sai da tela; Ctrl+Z traz de volta."}
        </p>
        <div className="dialog-f">
          {(error ?? problem) && <p role="alert" className="notice error">{error ?? problem}</p>}
          <button type="button" className="btn secondary" onClick={onCancel}>Cancelar</button>
          <button type="button" className="btn primary" disabled={busy || !!problem} aria-busy={busy} onClick={create}>{kind === "material" ? "Criar grade" : "Criar teste"}</button>
        </div>
      </div>
    </dialog>
  );
}
