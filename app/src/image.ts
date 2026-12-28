// Imagens em tons de cinza na tela: decodificar, aplicar os ajustes e desenhar num canvas.

import type { ImageAdjust, ImageData as Bitmap } from "./types";

export const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const NEUTRAL: ImageAdjust = { brightness: 0, contrast: 0, gamma: 1, invert: false };
export const isNeutral = (a: ImageAdjust) => a.brightness === 0 && a.contrast === 0 && a.gamma === 1 && !a.invert;

/** Tom de saída para cada tom de entrada. A mesma conta de `ImageAdjust::lut` em `core/src/model.rs`. */
export function adjustLut(a: ImageAdjust): Uint8Array {
  const slope = (100 + a.contrast) / Math.max(1, 100 - a.contrast);
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return Uint8Array.from({ length: 256 }, (_, i) => {
    const v = clamp((i / 255 + a.brightness / 100 - 0.5) * slope + 0.5) ** (1 / a.gamma);
    return Math.round((a.invert ? 1 - v : v) * 255);
  });
}

export function drawGray(c: HTMLCanvasElement, px: Uint8Array, w: number, h: number, lut?: Uint8Array) {
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  const out = g.createImageData(w, h);
  for (let i = 0; i < px.length; i++) {
    out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = lut ? lut[px[i]] : px[i];
    out.data[i * 4 + 3] = 255;
  }
  g.putImageData(out, 0, 0);
}

// Bitmaps prontos para desenhar, um por imagem (a mesma imagem não é decodificada a cada quadro).
const bitmaps = new WeakMap<Bitmap, HTMLCanvasElement>();
export function bitmapOf(img: Bitmap) {
  let c = bitmaps.get(img);
  if (!c) {
    c = document.createElement("canvas");
    drawGray(c, fromB64(img.gray), img.width_px, img.height_px, img.adjust && adjustLut(img.adjust));
    bitmaps.set(img, c);
  }
  return c;
}
