// S01 + S02 + S03 + S19: lista de aparelhos (usar, editar, apagar), criar um perfil à mão ou
// detectar o controlador numa porta, e as configurações do aparelho (GCode de início e fim,
// velocidade de deslocamento, porta, ar) mais a unidade em que as velocidades aparecem.

import { useEffect, useRef, useState } from "react";
import type { Device, OriginCorner, PortInfo, ProbeResult } from "../types";
import { SIM_PORT } from "../types";
import type { Bridge } from "../bridge";
import { LangField, NumberField, Toggle } from "./controls";
import { setSpeedUnit, useSpeedUnit } from "../units";
import { findLaser } from "../findLaser";
import { locale, t } from "../i18n";

const BAUDS = [9600, 19200, 38400, 57600, 115200, 230400, 250000, 500000, 921600, 1000000];

const corners: { v: OriginCorner; label: string }[] = [
  { v: "rear_left", label: "Atrás, à esquerda" },
  { v: "rear_right", label: "Atrás, à direita" },
  { v: "front_left", label: "Na frente, à esquerda" },
  { v: "front_right", label: "Na frente, à direita" },
];

type Props = { bridge: Bridge; first: boolean; devices: Device[]; activeId: string | null; onDone: (d: Device) => void; onCancel?: () => void };

export function DeviceDialog({ bridge, first, devices, activeId, onDone, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<"list" | "edit">(devices.length ? "list" : "edit");
  const [draft, setDraft] = useState<Device | null>(null);
  const probePort = draft?.port ?? SIM_PORT;
  const [ports, setPorts] = useState<PortInfo[]>([]);
  // a porta do perfil fica na lista mesmo sem o cabo, e a opção dela nunca é trocada por outra:
  // tirar a opção escolhida faz a janela mostrar "Simulador"
  const shownPorts = draft?.port && !ports.some((x) => x.path === draft.port)
    ? [...ports, { path: draft.port, description: "não está ligada agora" }] : ports;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [list, setList] = useState(devices);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  /** Procurando em todas as portas: o que está sendo testado agora. */
  const [scan, setScan] = useState<string | null>(null);
  const scanStop = useRef<AbortController | null>(null);
  const sp = useSpeedUnit();
  const editing = !!draft && list.some((d) => d.id === draft.id);

  useEffect(() => { ref.current?.showModal(); return () => scanStop.current?.abort(); }, []);
  useEffect(() => {
    if (mode === "edit" && !draft) bridge.newDevice(t("Meu laser"), 400, 400).then(setDraft);
    if (mode === "edit") bridge.listPorts().then(setPorts).catch(() => setPorts([]));
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<Device>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  /** Passa para o formulário o que o controlador contou. */
  const applyProbe = (port: string, baud: number, r: ProbeResult) => {
    set({
      port: port === SIM_PORT ? null : port,
      baud_rate: baud,
      ...(r.width_mm ? { width_mm: r.width_mm } : {}),
      ...(r.height_mm ? { height_mm: r.height_mm } : {}),
      ...(r.s_max ? { s_max: r.s_max } : {}),
      ...(r.has_homing !== null ? { has_homing: r.has_homing } : {}),
      ...(r.accel_mm_s2 ? { accel_mm_s2: Math.min(50000, r.accel_mm_s2) } : {}),
      ...(r.max_rate_mm_s ? { max_speed_mm_s: Math.min(2000, r.max_rate_mm_s) } : {}),
    });
    const parts = [`Encontrado${port === SIM_PORT ? "" : ` em ${port}`}: ${r.welcome}`];
    if (r.width_mm && r.height_mm) parts.push(`área de ${r.width_mm} × ${r.height_mm} mm`);
    if (r.accel_mm_s2) parts.push(`aceleração de ${Math.round(r.accel_mm_s2)} mm/s²`);
    if (r.laser_mode === false) parts.push("ATENÇÃO: o modo laser ($32) está desligado; ligue com $32=1 antes de gravar");
    setMsg({ kind: r.laser_mode === false ? "error" : "success", text: parts.join(" · ") });
  };

  const detect = async () => {
    setBusy(true); setMsg(null);
    try {
      const baud = draft?.baud_rate ?? 115200;
      applyProbe(probePort, baud, await bridge.probe(probePort, baud));
    } catch (e) {
      setMsg({ kind: "error", text: String(e) });
    } finally { setBusy(false); }
  };

  const findAll = async () => {
    const stop = new AbortController();
    scanStop.current = stop;
    setBusy(true); setMsg(null); setScan("Lendo a lista de portas…");
    try {
      const all = await bridge.listPorts();
      setPorts(all);
      if (!all.length) {
        setMsg({ kind: "error", text: "O computador não mostra nenhuma porta USB. Confira o cabo e se a máquina está ligada; se estiver tudo certo, falta o driver do chip USB." });
        return;
      }
      const { found, misses } = await findLaser(all, draft?.baud_rate ?? 115200, bridge.probe,
        (port, i, n) => setScan(`Testando ${port} (${i} de ${n})…`), stop.signal);
      if (found) {
        applyProbe(found.port, found.baud, found.probe);
      } else if (stop.signal.aborted) setMsg(null);
      else setMsg({ kind: "error", text: `Nenhum laser encontrado. ${misses.map((m) => `${m.port}: ${m.why.replace(/\.$/, "")}`).join("; ")}. Confira o cabo e se a máquina está ligada.` });
    } catch (e) {
      setMsg({ kind: "error", text: String(e) });
    } finally { setBusy(false); setScan(null); scanStop.current = null; }
  };

  const remove = async (id: string) => {
    setBusy(true); setMsg(null);
    try {
      await bridge.deleteDevice(id);
      setList((l) => l.filter((d) => d.id !== id));
      setConfirmDel(null);
    } catch (e) {
      setMsg({ kind: "error", text: String(e) });
    } finally { setBusy(false); }
  };

  const exportAll = async () => {
    setBusy(true); setMsg(null);
    try {
      const path = await bridge.exportDevices(list.map((d) => d.id), list.length === 1 ? list[0].name : "perfis de laser");
      if (path) setMsg({ kind: "success", text: `${list.length === 1 ? "1 perfil exportado" : `${list.length} perfis exportados`} para ${path}. A porta USB não vai junto.` });
    } catch (e) {
      setMsg({ kind: "error", text: String(e) });
    } finally { setBusy(false); }
  };

  const importFile = async () => {
    setBusy(true); setMsg(null);
    try {
      const got = await bridge.importDevices();
      if (!got) return;
      setList((l) => [...l, ...got]);
      setDraft(null);
      setMode("list");
      setMsg({ kind: "success", text: `Importado${got.length === 1 ? "" : "s"}: ${got.map((d) => d.name).join(", ")}. Clique num aparelho para usá-lo e escolha a porta ao conectar.` });
    } catch (e) {
      setMsg({ kind: "error", text: String(e) });
    } finally { setBusy(false); }
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true); setMsg(null);
    try {
      const d = await bridge.saveDevice(draft);
      await bridge.setActiveDevice(d.id);
      onDone(d);
    } catch (e) {
      setMsg({ kind: "error", text: String(e) });
    } finally { setBusy(false); }
  };

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="dev-h" onCancel={(e) => { if (first && !devices.length) e.preventDefault(); else onCancel?.(); }}>
      <h2 id="dev-h" className="dialog-h">{mode === "list" ? "Aparelhos" : first ? "Configure o seu laser" : editing ? `Configurações: ${draft!.name}` : "Novo aparelho"}</h2>
      {mode === "list" ? (
        <div className="dialog-b">
          <ul className="device-list" aria-label="Aparelhos salvos">
            {list.map((d) => (
              <li key={d.id} className="device-row">
                <button className={`device-item${d.id === activeId ? " active" : ""}`} onClick={async () => { await bridge.setActiveDevice(d.id); onDone(d); }}>
                  <span><span className="sr-only">Usar </span>{d.name}{d.id === activeId && <span className="muted small"> · em uso</span>}</span>
                  <span className="muted mono small">{d.width_mm} × {d.height_mm} mm{d.port ? ` · ${d.port}` : ""}</span>
                </button>
                {confirmDel === d.id ? (
                  <span className="device-confirm" role="group" aria-label={`Apagar ${d.name}?`}>
                    <span className="small">Apagar? Não dá para desfazer.</span>
                    <button className="btn danger sm" disabled={busy} onClick={() => remove(d.id)}>Apagar</button>
                    <button className="btn secondary sm" onClick={() => setConfirmDel(null)}>Manter</button>
                  </span>
                ) : (
                  <>
                    <button className="btn secondary sm" onClick={() => { setDraft({ ...d }); setMsg(null); setMode("edit"); }} aria-label={`Editar ${d.name}`}>Editar</button>
                    <button className="btn secondary sm" disabled={d.id === activeId} onClick={() => setConfirmDel(d.id)} aria-label={`Apagar ${d.name}`}
                      title={d.id === activeId ? "Este é o aparelho em uso: troque para outro antes de apagar" : undefined}>Apagar</button>
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="dialog-f">
            {msg && <p className={msg.kind === "error" ? "err" : "ok-text"} role="alert">{msg.text}</p>}
            <button className="btn ghost" disabled={busy} onClick={importFile} title="Adiciona os perfis de um arquivo .lzdev; nenhum aparelho daqui é substituído">Importar…</button>
            <button className="btn ghost" disabled={busy || !list.length} onClick={exportAll} title="Salva todos os perfis num arquivo .lzdev para levar a outro computador">{list.length === 1 ? "Exportar…" : "Exportar todos…"}</button>
            <span className="grow" />
            {onCancel && <button className="btn secondary" onClick={onCancel}>Fechar</button>}
            <button className="btn primary" onClick={() => { setDraft(null); setMsg(null); setMode("edit"); }}>Novo aparelho</button>
          </div>
        </div>
      ) : !draft ? (
        <div className="dialog-b muted">Carregando…</div>
      ) : (
        <form className="dialog-b stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
          {first && <LangField />}
          {first && <p className="muted">Antes de começar, diga ao app qual é a sua máquina. Dá para mudar depois.</p>}
          <fieldset className="box">
            <legend>{editing ? "Porta USB" : "Detectar pela porta USB (opcional)"}</legend>
            <div className="row">
              <label className="f grow">
                <span>Porta</span>
                <select value={probePort} onChange={(e) => set({ port: e.target.value === SIM_PORT ? null : e.target.value })}>
                  <option value={SIM_PORT}>Simulador (sem laser)</option>
                  {shownPorts.map((x) => <option key={x.path} value={x.path}>{x.path} — {x.description}</option>)}
                </select>
              </label>
              <button type="button" className="btn secondary align-end" onClick={detect} disabled={busy} aria-busy={busy && !scan}>{busy && !scan ? "Lendo…" : "Detectar"}</button>
            </div>
            <div className="row between">
              {scan
                ? <button type="button" className="btn secondary" onClick={() => scanStop.current?.abort()}>Cancelar busca</button>
                : <button type="button" className="btn secondary" onClick={findAll} disabled={busy}>Procurar em todas as portas</button>}
              <span role="status">{scan}</span>
            </div>
            <p className="hint"><strong>Atenção:</strong> testar uma porta reinicia o que está ligado nela. Não use com uma impressora 3D ou outra máquina trabalhando neste computador.</p>
            <p className="hint">Ligue a máquina e conecte o cabo. Se não aparecer nenhuma porta, instale o driver do chip USB (CH340 ou CP210x) do fabricante da sua máquina.</p>
          </fieldset>
          <label className="f">
            <span>Nome</span>
            <input className="text" value={draft.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} required />
          </label>
          <div className="row">
            <NumberField label="Largura da área" unit="mm" value={draft.width_mm} min={1} max={5000} decimals={1} onCommit={(v) => set({ width_mm: v })} />
            <NumberField label="Altura da área" unit="mm" value={draft.height_mm} min={1} max={5000} decimals={1} onCommit={(v) => set({ height_mm: v })} />
            <NumberField label="S máximo ($30)" unit="" value={draft.s_max} min={1} max={100000} decimals={0} onCommit={(v) => set({ s_max: Math.round(v) })} />
          </div>
          <fieldset className="box">
            <legend>Onde fica a origem (0,0) da máquina?</legend>
            <div className="corner-grid" role="radiogroup" aria-label="Canto de origem">
              {corners.map((c) => (
                <label key={c.v} className={`corner${draft.origin_corner === c.v ? " on" : ""}`}>
                  <input type="radio" name="corner" value={c.v} checked={draft.origin_corner === c.v} onChange={() => set({ origin_corner: c.v })} />
                  {c.label}
                </label>
              ))}
            </div>
            <p className="hint">Na maioria dos lasers de diodo é na frente, à esquerda.</p>
          </fieldset>
          <fieldset className="box">
            <legend>Movimento e enquadramento</legend>
            <Toggle showLabel label="Tem chaves de fim de curso (Home)" checked={draft.has_homing} onChange={(v) => set({ has_homing: v })} />
            <div className="row between">
              <Toggle showLabel label="Enquadrar com o laser aceso" checked={draft.laser_on_when_framing} onChange={(v) => set({ laser_on_when_framing: v })} />
              <NumberField label="Potência do enquadramento" unit="%" value={draft.framing_power_pct} min={0} max={5} step={0.5} decimals={1}
                disabled={!draft.laser_on_when_framing} onCommit={(v) => set({ framing_power_pct: v })} />
            </div>
            <p className="hint">Aceso, o ponto do laser desenha o contorno no material. O limite é 5 %: use óculos de proteção mesmo assim.</p>
          </fieldset>
          <label className="f">
            <span>Firmware</span>
            <select value={draft.firmware} onChange={(e) => set({ firmware: e.target.value as Device["firmware"] })}>
              <option value="grbl">GRBL 1.1 ou mais novo (recomendado)</option>
              <option value="grbl_m3">GRBL antigo, só potência constante (M3)</option>
              <option value="grblhal">grblHAL</option>
              <option value="fluidnc">FluidNC</option>
            </select>
          </label>
          <fieldset className="box">
            <legend>Velocidades e porta</legend>
            <div className="row">
              <label className="f">
                <span>Mostrar velocidades em</span>
                <select value={sp.unit} onChange={(e) => setSpeedUnit(e.target.value as "mm_min" | "mm_s")}>
                  <option value="mm_min">mm/min (como o GRBL)</option>
                  <option value="mm_s">mm/s</option>
                </select>
              </label>
              <NumberField label="Máxima da máquina ($110)" unit={sp.label} value={sp.show(draft.max_speed_mm_s)} min={sp.show(1)} max={sp.show(2000)} step={sp.step} decimals={sp.decimals}
                onCommit={(v) => set({ max_speed_mm_s: sp.read(v) })} />
              <NumberField label="Aceleração ($120)" unit="mm/s²" value={draft.accel_mm_s2} min={1} max={50000} step={100} decimals={0}
                onCommit={(v) => set({ accel_mm_s2: Math.round(v) })} />
              <label className="f">
                <span>Baud</span>
                <select value={draft.baud_rate} onChange={(e) => set({ baud_rate: Number(e.target.value) })}>
                  {(BAUDS.includes(draft.baud_rate) ? BAUDS : [...BAUDS, draft.baud_rate].sort((a, b) => a - b)).map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </label>
            </div>
            <p className="hint">A unidade vale para o app todo. A máxima ($110) e a aceleração ($120) são os da máquina; o Detectar lê os dois, e os dois entram na estimativa de tempo. Quase todo GRBL usa 115200 baud.</p>
            <div className="row between">
              <Toggle showLabel label="Limitar a velocidade ao andar sem gravar" checked={draft.travel_speed_mm_s != null}
                onChange={(v) => set({ travel_speed_mm_s: v ? 100 : null })} />
              <NumberField label="Velocidade sem gravar" unit={sp.label} value={sp.show(draft.travel_speed_mm_s ?? draft.max_speed_mm_s)} min={sp.show(1)} max={sp.show(2000)} step={sp.step} decimals={sp.decimals}
                disabled={draft.travel_speed_mm_s == null} onCommit={(v) => set({ travel_speed_mm_s: sp.read(v) })} />
            </div>
            {draft.travel_speed_mm_s != null && (
              <p className={draft.travel_speed_mm_s < 20 ? "err" : "hint"} role="status">
                {`Limite: ${Math.round(draft.travel_speed_mm_s * 60)} mm/min = ${draft.travel_speed_mm_s.toLocaleString(locale(), { maximumFractionDigits: 1 })} mm/s.`}
                {draft.travel_speed_mm_s < 20 && " É muito devagar: confira a unidade. Para 100 mm/s, digite 6000 em mm/min."}
              </p>
            )}
            <p className="hint">Desligado, a cabeça anda entre as partes do trabalho na máxima da máquina. Se ela travar ou perder a posição nesses trechos, ligue e tente 100 mm/s. A velocidade de gravação não muda.</p>
            <Toggle showLabel label="Tem assistência de ar (liga com M8, desliga com M9)" checked={draft.air_assist_supported} onChange={(v) => set({ air_assist_supported: v })} />
          </fieldset>
          <details className="box" open={!!(draft.start_gcode || draft.end_gcode) || undefined}>
            <summary>GCode de início e de fim</summary>
            <label className="f">
              <span>Antes de cada trabalho</span>
              <textarea className="text-area mono" rows={3} value={draft.start_gcode} spellCheck={false} placeholder="Ex.: $H para ir para Home"
                onChange={(e) => set({ start_gcode: e.target.value })} />
            </label>
            <label className="f">
              <span>Depois de cada trabalho</span>
              <textarea className="text-area mono" rows={3} value={draft.end_gcode} spellCheck={false} placeholder="Ex.: G0 X0 Y0 para voltar à origem"
                onChange={(e) => set({ end_gcode: e.target.value })} />
            </label>
            <p className="hint">Uma linha por comando, até 50 linhas. O app já manda G21, G90 e M5 antes. Não use ?, ! ou ~ (o GRBL pausa ou retoma na hora) nem M3/M4 com potência: quem acende o laser são as camadas.</p>
          </details>
          <div className="dialog-f">
            {msg && <p className={msg.kind === "error" ? "err" : "ok-text"} role="alert">{msg.text}</p>}
            {list.length === 0 && <button type="button" className="btn ghost" disabled={busy} onClick={importFile}>Importar de um arquivo…</button>}
            {list.length === 0 && <span className="grow" />}
            {list.length > 0 && <button type="button" className="btn secondary" onClick={() => { setMode("list"); setDraft(null); setMsg(null); }}>Voltar</button>}
            <button type="submit" className="btn primary" disabled={busy}>{editing ? "Salvar e usar" : "Salvar aparelho"}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
