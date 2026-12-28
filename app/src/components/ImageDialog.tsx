// S14 Ajustar imagem: brilho, contraste, gama e negativo, com a foto ajustada e o pontilhado que o
// laser vai gravar lado a lado. A foto original fica guardada: só os ajustes mudam.

import { useEffect, useMemo, useRef, useState } from "react";
import type { Bridge } from "../bridge";
import type { Device, ImageAdjust, Layer, RasterPreview, Shape } from "../types";
import { NEUTRAL, adjustLut, drawGray, fromB64, isNeutral } from "../image";
import { SliderField } from "./controls";

type Props = { bridge: Bridge; device: Device; shape: Shape; layer: Layer; onDone: (a: ImageAdjust) => void; onCancel: () => void };
const INK = Uint8Array.from({ length: 256 }, (_, i) => 255 - i);

export function ImageDialog({ bridge, device, shape, layer, onDone, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const photo = useRef<HTMLCanvasElement>(null);
  const dots = useRef<HTMLCanvasElement>(null);
  const img = shape.image!;
  const px = useMemo(() => fromB64(img.gray), [img.gray]);
  const [a, setA] = useState<ImageAdjust>(img.adjust ?? NEUTRAL);
  const [state, setState] = useState<"busy" | "ok" | "error">("busy");
  const set = (p: Partial<ImageAdjust>) => setA((o) => ({ ...o, ...p }));

  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => { drawGray(photo.current!, px, img.width_px, img.height_px, adjustLut(a)); }, [px, img, a]);
  // o pontilhado vem do mesmo cálculo que gera o trabalho, só com esta imagem
  useEffect(() => {
    let live = true;
    setState("busy");
    const t = setTimeout(() => {
      const doc = { layers: [{ ...layer, mode: "image" as const, output: true }], shapes: [{ ...shape, hidden: false, image: { ...img, adjust: a } }] };
      bridge.plan(doc, device.id, { start_from: "absolute", anchor: "bottom_left", reference: null }).then((p) => {
        const r: RasterPreview | undefined = p.rasters[0];
        if (!live) return;
        if (r) drawGray(dots.current!, fromB64(r.levels), r.cols, r.rows, INK);
        setState(r ? "ok" : "error");
      }).catch(() => { if (live) setState("error"); });
    }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [bridge, device.id, shape, layer, img, a]);

  const slider = (label: string, k: "brightness" | "contrast" | "gamma", min: number, max: number, step: number, unit: string) => (
    <SliderField label={label} unit={unit} min={min} max={max} step={step} decimals={k === "gamma" ? 2 : 0} value={a[k]} onChange={(v) => set({ [k]: v })} />
  );

  return (
    <dialog ref={ref} className="dialog img-dialog" aria-labelledby="img-h" onCancel={onCancel}>
      <h2 id="img-h" className="dialog-h">Ajustar imagem</h2>
      <div className="dialog-b stack">
        <div className="img-pair">
          <figure><canvas ref={photo} role="img" aria-label="Foto ajustada" /><figcaption>Foto ajustada</figcaption></figure>
          <figure aria-busy={state === "busy"}>
            <canvas ref={dots} role="img" aria-label="Como o laser grava" />
            <figcaption>Como o laser grava{state === "busy" && " (calculando…)"}</figcaption>
          </figure>
        </div>
        {slider("Brilho", "brightness", -100, 100, 1, "%")}
        {slider("Contraste", "contrast", -100, 100, 1, "%")}
        {slider("Gama", "gamma", 0.1, 5, 0.05, "")}
        <label className="check"><input type="checkbox" checked={a.invert} onChange={(e) => set({ invert: e.target.checked })} /> Negativo (troca claro e escuro)</label>
        <p className="hint">
          {a.invert
            ? "Use em material que clareia onde o laser passa, como ardósia ou acrílico preto. O fundo branco da foto também é gravado."
            : "O laser grava as partes escuras. A gama clareia (acima de 1) ou escurece (abaixo de 1) os tons médios, sem mexer no preto e no branco."}
        </p>
        <div className="dialog-f">
          {state === "error" && <p role="alert" className="notice error">Não deu para calcular o pontilhado desta imagem.</p>}
          <button type="button" className="btn secondary" disabled={isNeutral(a)} onClick={() => setA(NEUTRAL)}>Zerar ajustes</button>
          <span className="grow" />
          <button type="button" className="btn secondary" onClick={onCancel}>Cancelar</button>
          <button type="button" className="btn primary" onClick={() => onDone(a)}>Aplicar</button>
        </div>
      </div>
    </dialog>
  );
}
