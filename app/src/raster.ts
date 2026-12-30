// O preview de uma imagem: pontos na cor do corte, com a força do nível.

import { fromB64 } from "./image";
import type { RasterPreview } from "./types";

const cache = new WeakMap<RasterPreview, { color: string; canvas: HTMLCanvasElement }>();
export function rasterCanvas(r: RasterPreview, color: string) {
  const old = cache.get(r);
  if (old?.color === color) return old.canvas;
  const c = document.createElement("canvas");
  c.width = r.cols;
  c.height = r.rows;
  const g = c.getContext("2d")!;
  const out = g.createImageData(r.cols, r.rows);
  const probe = document.createElement("canvas").getContext("2d")!;
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [cr, cg, cb] = probe.getImageData(0, 0, 1, 1).data;
  fromB64(r.levels).forEach((v, i) => { out.data[i * 4] = cr; out.data[i * 4 + 1] = cg; out.data[i * 4 + 2] = cb; out.data[i * 4 + 3] = v; });
  g.putImageData(out, 0, 0);
  cache.set(r, { color, canvas: c });
  return c;
}
