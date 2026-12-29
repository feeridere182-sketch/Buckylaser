//! Modo Imagem: amostra a imagem (já girada, espelhada ou esticada pela transformação da
//! forma) numa grade alinhada com os eixos da máquina, com passo = intervalo da camada, e
//! transforma cada célula num nível de potência: pontilhado (aceso ou apagado) ou tons de cinza.
//!
//! A grade é a mesma nos dois eixos (o intervalo vale como tamanho do ponto), como é comum
//! em gravação de fotos com diodo.

use crate::geom::Pt;
use crate::model::{DitherMode, ImageData, Shape, Transform};
use serde::{Deserialize, Serialize};

/// Teto de células por imagem (≈ 630 × 630 mm a 0,1 mm). Acima disso o GCode ficaria enorme.
pub const MAX_CELLS: usize = 40_000_000;
/// O preview manda no máximo isto de células por lado; acima, junta células.
const PREVIEW_MAX_SIDE: usize = 1600;

#[derive(Debug, Clone, PartialEq)]
pub struct Raster {
    /// Canto de cima à esquerda da grade, em coordenadas do projeto.
    pub origin: Pt,
    pub step: f64,
    pub cols: usize,
    pub rows: usize,
    /// Uma célula por posição, linha por linha: 0 = apagado; 1 a 255 = fração da faixa de potência.
    pub levels: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum RasterError {
    #[error("{0}")]
    Invalid(String),
    #[error("a imagem daria {0} pontos")]
    TooBig(usize),
}

/// O que o preview precisa para desenhar o que vai ser gravado (níveis em base64).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RasterPreview {
    pub layer: u8,
    pub x: f64,
    pub y: f64,
    /// Tamanho de cada célula do preview, em mm (pode juntar várias células da gravação).
    pub cell_mm: f64,
    pub cols: usize,
    pub rows: usize,
    pub levels: String,
}

impl RasterPreview {
    /// Apaga as primeiras `n` linhas do preview (já gravadas).
    pub fn clear_rows(&mut self, n: usize) {
        use base64::Engine;
        let b64 = base64::engine::general_purpose::STANDARD;
        let Ok(mut px) = b64.decode(&self.levels) else { return };
        let end = (n * self.cols).min(px.len());
        px[..end].fill(0);
        self.levels = b64.encode(px);
    }
}

fn invert(t: &Transform) -> Option<Transform> {
    let [a, b, c, d, e, f] = *t;
    let det = a * d - b * c;
    if !(det.abs() > 1e-12) || !det.is_finite() {
        return None;
    }
    // x = (d·(X−e) − c·(Y−f)) / det ; y = (−b·(X−e) + a·(Y−f)) / det
    Some([d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det])
}

/// Amostra e pontilha a imagem de `shape` com passo `step` (mm).
pub fn rasterize(shape: &Shape, step: f64, mode: DitherMode) -> Result<Raster, RasterError> {
    let img = shape.image.as_ref().ok_or_else(|| RasterError::Invalid("a forma não é uma imagem".into()))?;
    let px = img.adjusted_pixels().map_err(RasterError::Invalid)?;
    if !(step.is_finite() && step > 0.0) {
        return Err(RasterError::Invalid("intervalo inválido".into()));
    }
    let inv = invert(&shape.transform).ok_or_else(|| RasterError::Invalid("a imagem foi achatada a largura ou altura zero".into()))?;
    let b = shape.world_bounds().ok_or_else(|| RasterError::Invalid("a imagem não tem tamanho".into()))?;
    // A grade começa num múltiplo do passo: duas imagens lado a lado caem na mesma grade.
    let x0 = (b.min.x / step).floor() * step;
    let y0 = (b.min.y / step).floor() * step;
    let cols = ((b.max.x - x0) / step).ceil().max(1.0);
    let rows = ((b.max.y - y0) / step).ceil().max(1.0);
    let cells = cols * rows;
    if cells > MAX_CELLS as f64 {
        return Err(RasterError::TooBig(cells.min(usize::MAX as f64) as usize));
    }
    let (cols, rows) = (cols as usize, rows as usize);

    // Escuridão de cada célula (0 = branco, 1 = preto); NaN = fora da imagem (não grava, não recebe erro).
    let sampler = Sampler::new(img, &px, &inv, step);
    let mut dark = vec![f32::NAN; cols * rows];
    for r in 0..rows {
        let y = y0 + (r as f64 + 0.5) * step;
        for c in 0..cols {
            let x = x0 + (c as f64 + 0.5) * step;
            if let Some(g) = sampler.darkness(x, y) {
                dark[r * cols + c] = g;
            }
        }
    }
    let levels = dither(&dark, cols, rows, mode);
    Ok(Raster { origin: Pt::new(x0, y0), step, cols, rows, levels })
}

struct Sampler<'a> {
    img: &'a ImageData,
    px: &'a [u8],
    inv: Transform,
    /// Amostras por lado dentro de cada célula (1 = só o centro): evita serrilhado quando a
    /// imagem tem mais pixels do que a grade.
    sub: usize,
    step: f64,
}

impl<'a> Sampler<'a> {
    fn new(img: &'a ImageData, px: &'a [u8], inv: &Transform, step: f64) -> Self {
        // quantos pixels da imagem cabem numa célula (no eixo que mais encolhe)
        let sx = img.width_px as f64 / img.width_mm * step * inv[0].hypot(inv[1]);
        let sy = img.height_px as f64 / img.height_mm * step * inv[2].hypot(inv[3]);
        let sub = sx.max(sy).ceil().clamp(1.0, 4.0) as usize;
        Sampler { img, px, inv: *inv, sub, step }
    }

    /// Escuridão média na célula centrada em (x, y), ou None se o centro cai fora da imagem.
    fn darkness(&self, x: f64, y: f64) -> Option<f32> {
        let inside = |x: f64, y: f64| {
            let t = &self.inv;
            let lx = t[0] * x + t[2] * y + t[4];
            let ly = t[1] * x + t[3] * y + t[5];
            (lx >= 0.0 && ly >= 0.0 && lx <= self.img.width_mm && ly <= self.img.height_mm).then_some((lx, ly))
        };
        inside(x, y)?;
        let n = self.sub;
        let mut sum = 0.0f32;
        let mut cnt = 0u32;
        for i in 0..n {
            for j in 0..n {
                let ox = ((i as f64 + 0.5) / n as f64 - 0.5) * self.step;
                let oy = ((j as f64 + 0.5) / n as f64 - 0.5) * self.step;
                if let Some((lx, ly)) = inside(x + ox, y + oy) {
                    sum += self.bilinear(lx, ly);
                    cnt += 1;
                }
            }
        }
        Some(if cnt == 0 { 0.0 } else { 1.0 - sum / cnt as f32 / 255.0 })
    }

    fn bilinear(&self, lx: f64, ly: f64) -> f32 {
        let (w, h) = (self.img.width_px as usize, self.img.height_px as usize);
        let u = (lx / self.img.width_mm * w as f64 - 0.5).clamp(0.0, (w - 1) as f64);
        let v = (ly / self.img.height_mm * h as f64 - 0.5).clamp(0.0, (h - 1) as f64);
        let (u0, v0) = (u.floor() as usize, v.floor() as usize);
        let (u1, v1) = ((u0 + 1).min(w - 1), (v0 + 1).min(h - 1));
        let (fu, fv) = ((u - u0 as f64) as f32, (v - v0 as f64) as f32);
        let p = |x: usize, y: usize| self.px[y * w + x] as f32;
        let top = p(u0, v0) * (1.0 - fu) + p(u1, v0) * fu;
        let bot = p(u0, v1) * (1.0 - fu) + p(u1, v1) * fu;
        top * (1.0 - fv) + bot * fv
    }
}

/// (dx, dy, peso) e o divisor de cada difusão de erro.
fn kernel(mode: DitherMode) -> (&'static [(i32, i32, f32)], f32) {
    match mode {
        DitherMode::Floyd => (&[(1, 0, 7.0), (-1, 1, 3.0), (0, 1, 5.0), (1, 1, 1.0)], 16.0),
        DitherMode::Jarvis => (
            &[
                (1, 0, 7.0), (2, 0, 5.0),
                (-2, 1, 3.0), (-1, 1, 5.0), (0, 1, 7.0), (1, 1, 5.0), (2, 1, 3.0),
                (-2, 2, 1.0), (-1, 2, 3.0), (0, 2, 5.0), (1, 2, 3.0), (2, 2, 1.0),
            ],
            48.0,
        ),
        DitherMode::Stucki => (
            &[
                (1, 0, 8.0), (2, 0, 4.0),
                (-2, 1, 2.0), (-1, 1, 4.0), (0, 1, 8.0), (1, 1, 4.0), (2, 1, 2.0),
                (-2, 2, 1.0), (-1, 2, 2.0), (0, 2, 4.0), (1, 2, 2.0), (2, 2, 1.0),
            ],
            42.0,
        ),
        // espalha só 6/8 do erro: é isso que dá o contraste maior
        DitherMode::Atkinson => (&[(1, 0, 1.0), (2, 0, 1.0), (-1, 1, 1.0), (0, 1, 1.0), (1, 1, 1.0), (0, 2, 1.0)], 8.0),
        _ => (&[], 1.0),
    }
}

/// Matriz de Bayer 8×8 com valores 0 a 63.
fn bayer8(x: usize, y: usize) -> u32 {
    // cada nível é o padrão 0 2 / 3 1; o bit mais fino da posição pesa mais
    let (x, y) = (x as u32, y as u32);
    (0..3).fold(0, |v, bit| {
        let (xb, yb) = ((x >> bit) & 1, (y >> bit) & 1);
        v | (((xb ^ yb) << 1) | yb) << (2 * (2 - bit))
    })
}

fn dither(dark: &[f32], cols: usize, rows: usize, mode: DitherMode) -> Vec<u8> {
    let mut out = vec![0u8; dark.len()];
    match mode {
        DitherMode::Grayscale => {
            for (o, d) in out.iter_mut().zip(dark) {
                if !d.is_nan() {
                    *o = (d.clamp(0.0, 1.0) * 255.0).round() as u8;
                }
            }
        }
        DitherMode::Threshold => {
            for (o, d) in out.iter_mut().zip(dark) {
                if *d >= 0.5 {
                    *o = 255;
                }
            }
        }
        DitherMode::Ordered => {
            for r in 0..rows {
                for c in 0..cols {
                    let d = dark[r * cols + c];
                    if d > (bayer8(c % 8, r % 8) as f32 + 0.5) / 64.0 {
                        out[r * cols + c] = 255;
                    }
                }
            }
        }
        _ => {
            let (k, div) = kernel(mode);
            let mut v: Vec<f32> = dark.to_vec();
            for r in 0..rows {
                // vai e volta (serpentina): sem isso o erro escorre sempre para o mesmo lado
                let rev = r % 2 == 1;
                for i in 0..cols {
                    let c = if rev { cols - 1 - i } else { i };
                    let at = r * cols + c;
                    let val = v[at];
                    if val.is_nan() {
                        continue;
                    }
                    let on = val >= 0.5;
                    if on {
                        out[at] = 255;
                    }
                    let err = val - if on { 1.0 } else { 0.0 };
                    for &(dx, dy, w) in k {
                        let dx = if rev { -dx } else { dx };
                        let (nc, nr) = (c as i64 + dx as i64, r as i64 + dy as i64);
                        if nc < 0 || nc >= cols as i64 || nr >= rows as i64 {
                            continue;
                        }
                        let n = nr as usize * cols + nc as usize;
                        if !v[n].is_nan() {
                            v[n] += err * w / div;
                        }
                    }
                }
            }
        }
    }
    out
}

impl Raster {
    /// Trechos acesos, aos pares [início, fim, …], e o nível de cada par. Uma célula acesa vira
    /// um trecho que cobre a célula inteira; células vizinhas com o mesmo nível viram um trecho só.
    /// Linhas vazias são puladas; com `bidirectional`, as linhas com algo alternam de sentido.
    pub fn pairs(&self, bidirectional: bool) -> (Vec<Pt>, Vec<u8>) {
        let mut pts = Vec::new();
        let mut lv = Vec::new();
        let mut emitted = 0usize;
        let mut row: Vec<(usize, usize, u8)> = Vec::new();
        for r in 0..self.rows {
            row.clear();
            let cells = &self.levels[r * self.cols..(r + 1) * self.cols];
            let mut c = 0;
            while c < self.cols {
                let l = cells[c];
                if l == 0 {
                    c += 1;
                    continue;
                }
                let start = c;
                while c < self.cols && cells[c] == l {
                    c += 1;
                }
                row.push((start, c, l));
            }
            if row.is_empty() {
                continue;
            }
            let y = self.origin.y + (r as f64 + 0.5) * self.step;
            let x = |c: usize| self.origin.x + c as f64 * self.step;
            if bidirectional && emitted % 2 == 1 {
                for &(a, b, l) in row.iter().rev() {
                    pts.push(Pt::new(x(b), y));
                    pts.push(Pt::new(x(a), y));
                    lv.push(l);
                }
            } else {
                for &(a, b, l) in &row {
                    pts.push(Pt::new(x(a), y));
                    pts.push(Pt::new(x(b), y));
                    lv.push(l);
                }
            }
            emitted += 1;
        }
        (pts, lv)
    }

    /// Versão reduzida para o preview (junta células pegando a mais escura de cada bloco,
    /// para pontos isolados não sumirem).
    pub fn preview(&self, layer: u8) -> RasterPreview {
        use base64::Engine;
        let k = self.cols.max(self.rows).div_ceil(PREVIEW_MAX_SIDE).max(1);
        let (pc, pr) = (self.cols.div_ceil(k), self.rows.div_ceil(k));
        let mut out = vec![0u8; pc * pr];
        if k == 1 {
            out.copy_from_slice(&self.levels);
        } else {
            for r in 0..self.rows {
                for c in 0..self.cols {
                    let o = &mut out[(r / k) * pc + c / k];
                    *o = (*o).max(self.levels[r * self.cols + c]);
                }
            }
        }
        RasterPreview {
            layer,
            x: self.origin.x,
            y: self.origin.y,
            cell_mm: self.step * k as f64,
            cols: pc,
            rows: pr,
            levels: base64::engine::general_purpose::STANDARD.encode(out),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::IDENTITY;

    /// Imagem de `w × h` px com 1 mm por pixel, cor dada por `f(x, y)`.
    fn image(w: u32, h: u32, f: impl Fn(u32, u32) -> u8) -> Shape {
        let px: Vec<u8> = (0..h).flat_map(|y| (0..w).map(move |x| (x, y))).map(|(x, y)| f(x, y)).collect();
        let img = ImageData::new(w, h, w as f64, h as f64, &px);
        Shape { id: "i".into(), layer: 0, transform: IDENTITY, polylines: vec![img.outline()], hidden: false, image: Some(img), text: None, group: None, bridges: Vec::new(), measure: false }
    }

    fn on_fraction(r: &Raster) -> f64 {
        r.levels.iter().filter(|&&l| l > 0).count() as f64 / r.levels.len() as f64
    }

    #[test]
    fn black_and_white_become_on_and_off() {
        // metade esquerda preta, direita branca, 10 × 4 mm, passo 1 mm
        let s = image(10, 4, |x, _| if x < 5 { 0 } else { 255 });
        for mode in [DitherMode::Threshold, DitherMode::Ordered, DitherMode::Floyd, DitherMode::Jarvis, DitherMode::Stucki, DitherMode::Atkinson] {
            let r = rasterize(&s, 1.0, mode).unwrap();
            assert_eq!((r.cols, r.rows), (10, 4));
            for row in 0..4 {
                let cells = &r.levels[row * 10..row * 10 + 10];
                assert!(cells[..5].iter().all(|&l| l == 255), "{mode:?} linha {row}: {cells:?}");
                assert!(cells[5..].iter().all(|&l| l == 0), "{mode:?} linha {row}: {cells:?}");
            }
        }
    }

    #[test]
    fn adjustments_change_what_is_burned_but_not_the_photo() {
        use crate::model::ImageAdjust;
        let base = ImageAdjust { brightness: 0.0, contrast: 0.0, gamma: 1.0, invert: false };
        assert!(base.lut().iter().enumerate().all(|(i, &v)| i == v as usize));
        let burned = |a: ImageAdjust| {
            let mut s = image(60, 60, |_, _| 128);
            let img = s.image.as_mut().unwrap();
            let gray = img.gray.clone();
            img.adjust = Some(a);
            let f = on_fraction(&rasterize(&s, 1.0, DitherMode::Jarvis).unwrap());
            assert_eq!(s.image.unwrap().gray, gray);
            f
        };
        assert!((burned(ImageAdjust { brightness: 25.0, ..base }) - 0.25).abs() < 0.04);
        assert!((burned(ImageAdjust { brightness: 25.0, invert: true, ..base }) - 0.75).abs() < 0.04);
        // gama 2: 0,5^(1/2) = 0,71 de claro
        assert!((burned(ImageAdjust { gamma: 2.0, ..base }) - 0.29).abs() < 0.04);
        // contraste no máximo vira preto e branco, e no mínimo tudo fica no cinza médio
        let hard = ImageAdjust { contrast: 100.0, ..base }.lut();
        assert_eq!((hard[120], hard[135]), (0, 255));
        assert!(ImageAdjust { contrast: -100.0, ..base }.lut().iter().all(|&v| v == 128));
        // branco e preto não mudam com a gama; o negativo troca os dois
        let g = ImageAdjust { gamma: 0.5, invert: true, ..base }.lut();
        assert_eq!((g[0], g[255]), (255, 0));
    }

    #[test]
    fn mid_gray_dithers_to_about_half_and_keeps_tone() {
        // cinza 25 %, 50 % e 75 % de escuridão em 60 × 60 mm
        for (gray, want) in [(191u8, 0.25), (128, 0.5), (64, 0.75)] {
            let s = image(60, 60, |_, _| gray);
            for mode in [DitherMode::Ordered, DitherMode::Floyd, DitherMode::Jarvis, DitherMode::Stucki] {
                let f = on_fraction(&rasterize(&s, 1.0, mode).unwrap());
                assert!((f - want).abs() < 0.04, "{mode:?} cinza {gray}: {f:.3} aceso, queria {want}");
            }
            // Atkinson perde parte do erro: tons médios ficam mais claros ou escuros, mas não somem
            let f = on_fraction(&rasterize(&s, 1.0, DitherMode::Atkinson).unwrap());
            assert!(f > 0.05 && f < 0.95, "Atkinson cinza {gray}: {f}");
            // corte seco: tudo ou nada
            let t = on_fraction(&rasterize(&s, 1.0, DitherMode::Threshold).unwrap());
            assert!(t == 0.0 || t == 1.0);
        }
    }

    #[test]
    fn grayscale_keeps_the_tone_as_level() {
        let s = image(4, 1, |x, _| [255, 170, 85, 0][x as usize]);
        let r = rasterize(&s, 1.0, DitherMode::Grayscale).unwrap();
        assert_eq!(r.levels, vec![0, 85, 170, 255]);
        let (pts, lv) = r.pairs(true);
        // branco não grava; três níveis diferentes = três trechos
        assert_eq!(lv, vec![85, 170, 255]);
        assert_eq!(pts.len(), 6);
        assert_eq!((pts[0], pts[5]), (Pt::new(1.0, 0.5), Pt::new(4.0, 0.5)));
    }

    #[test]
    fn rows_alternate_direction_and_empty_rows_are_skipped() {
        // linhas 0, 2 e 3 pretas; linha 1 branca
        let s = image(5, 4, |_, y| if y == 1 { 255 } else { 0 });
        let r = rasterize(&s, 1.0, DitherMode::Threshold).unwrap();
        let (pts, _) = r.pairs(true);
        assert_eq!(pts.len(), 6);
        assert_eq!((pts[0], pts[1]), (Pt::new(0.0, 0.5), Pt::new(5.0, 0.5)));
        assert_eq!((pts[2], pts[3]), (Pt::new(5.0, 2.5), Pt::new(0.0, 2.5)));
        assert_eq!((pts[4], pts[5]), (Pt::new(0.0, 3.5), Pt::new(5.0, 3.5)));
        let (one_way, _) = r.pairs(false);
        assert!(one_way.chunks(2).all(|p| p[0].x < p[1].x));
    }

    #[test]
    fn rotated_and_scaled_image_follows_the_transform() {
        // 10 × 2 px, só o primeiro pixel (x = 0) preto; girada 90° e com o dobro do tamanho,
        // em (50, 20): o pixel preto vai parar em cima, perto de y = 20.
        let mut s = image(10, 2, |x, _| if x == 0 { 0 } else { 255 });
        // x' = -2·y + 50 ; y' = 2·x + 20
        s.transform = [0.0, 2.0, -2.0, 0.0, 50.0, 20.0];
        let r = rasterize(&s, 0.5, DitherMode::Threshold).unwrap();
        assert!((r.origin.x - 46.0).abs() < 1e-9 && (r.origin.y - 20.0).abs() < 1e-9, "{:?}", r.origin);
        assert_eq!((r.cols, r.rows), (8, 40));
        let on: Vec<usize> = (0..r.rows).filter(|&row| r.levels[row * r.cols..(row + 1) * r.cols].iter().any(|&l| l > 0)).collect();
        assert_eq!(on, vec![0, 1, 2, 3], "linhas acesas {on:?}");
    }

    #[test]
    fn huge_or_broken_images_are_refused() {
        let mut s = image(2, 2, |_, _| 0);
        s.transform = [10_000.0, 0.0, 0.0, 10_000.0, 0.0, 0.0];
        assert!(matches!(rasterize(&s, 0.1, DitherMode::Jarvis), Err(RasterError::TooBig(_))));
        let mut s = image(2, 2, |_, _| 0);
        s.image.as_mut().unwrap().width_px = 3;
        assert!(matches!(rasterize(&s, 0.1, DitherMode::Jarvis), Err(RasterError::Invalid(_))));
        let mut s = image(2, 2, |_, _| 0);
        s.transform = [1.0, 0.0, 1.0, 0.0, 0.0, 0.0];
        assert!(matches!(rasterize(&s, 0.1, DitherMode::Jarvis), Err(RasterError::Invalid(_))));
    }

    #[test]
    fn bayer_matrix_uses_every_threshold_once() {
        let mut seen: Vec<u32> = (0..64).map(|i| bayer8(i % 8, i / 8)).collect();
        seen.sort();
        assert_eq!(seen, (0..64).collect::<Vec<_>>());
        assert_eq!(bayer8(0, 0), 0);
    }

    #[test]
    fn preview_shrinks_big_grids_without_losing_dots() {
        let r = Raster { origin: Pt::new(0.0, 0.0), step: 0.1, cols: 3200, rows: 10, levels: { let mut v = vec![0u8; 32000]; v[5] = 255; v } };
        let p = r.preview(3);
        assert_eq!((p.cols, p.rows), (1600, 5));
        assert!((p.cell_mm - 0.2).abs() < 1e-12);
        use base64::Engine;
        let px = base64::engine::general_purpose::STANDARD.decode(p.levels).unwrap();
        assert_eq!(px[2], 255);
    }
}
