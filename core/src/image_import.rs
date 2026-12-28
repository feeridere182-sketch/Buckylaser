//! Importação de imagens (PNG, JPG, BMP): vira uma forma com o bitmap em tons de cinza.
//!
//! - Transparência vira branco (não grava).
//! - Imagens muito grandes são reduzidas para no máximo `MAX_SIDE_PX` no lado maior: mais do que
//!   isso não aparece na gravação (a 0,1 mm, 1500 px já cobrem 150 mm) e pesaria no projeto.
//! - Tamanho inicial: 96 pontos por polegada, limitado a `MAX_START_MM` no lado maior. O usuário
//!   ajusta depois, como qualquer forma.

use crate::model::ImageData;
use crate::svg_import::{ImportResult, ImportedShape, MM_PER_PX};
use image::imageops::FilterType;

pub const MAX_SIDE_PX: u32 = 1500;
pub const MAX_START_MM: f64 = 100.0;

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum ImageImportError {
    #[error("Este arquivo não é uma imagem que o app abre (use PNG, JPG ou BMP), ou está corrompido.")]
    NotAnImage,
    #[error("A imagem é grande demais para abrir.")]
    TooBig,
}

pub fn import_image(bytes: &[u8]) -> Result<ImportResult, ImageImportError> {
    let img = image::load_from_memory(bytes).map_err(|e| match e {
        image::ImageError::Limits(_) => ImageImportError::TooBig,
        _ => ImageImportError::NotAnImage,
    })?;
    let (w0, h0) = (img.width(), img.height());
    if w0 == 0 || h0 == 0 {
        return Err(ImageImportError::NotAnImage);
    }
    let mut warnings = Vec::new();
    let img = if w0.max(h0) > MAX_SIDE_PX {
        warnings.push(format!(
            "A imagem tem {w0} × {h0} pixels e foi reduzida para no máximo {MAX_SIDE_PX} no lado maior (detalhe além disso não aparece na gravação)."
        ));
        img.resize(MAX_SIDE_PX, MAX_SIDE_PX, FilterType::Triangle)
    } else {
        img
    };
    let la = img.to_luma_alpha8();
    let (w, h) = la.dimensions();
    let mut transparent = false;
    let gray: Vec<u8> = la
        .pixels()
        .map(|p| {
            let [g, a] = p.0;
            if a < 255 {
                transparent = true;
            }
            // compõe sobre branco
            ((g as u32 * a as u32 + 255 * (255 - a as u32)) / 255) as u8
        })
        .collect();
    if transparent {
        warnings.push("As partes transparentes da imagem contam como branco (não gravam).".into());
    }

    let (mut wmm, mut hmm) = (w0 as f64 * MM_PER_PX, h0 as f64 * MM_PER_PX);
    let big = wmm.max(hmm);
    if big > MAX_START_MM {
        wmm *= MAX_START_MM / big;
        hmm *= MAX_START_MM / big;
    }
    let data = ImageData::new(w, h, wmm, hmm, &gray);
    Ok(ImportResult {
        shapes: vec![ImportedShape { color: [0, 0, 0], polylines: vec![data.outline()], image: Some(data) }],
        width_mm: wmm,
        height_mm: hmm,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgba, RgbaImage};
    use std::io::Cursor;

    fn png(img: &RgbaImage) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        img.write_to(&mut out, ImageFormat::Png).unwrap();
        out.into_inner()
    }

    #[test]
    fn png_becomes_a_gray_image_shape_at_96_dpi() {
        // 96 × 48 px: preto à esquerda, branco à direita, uma faixa transparente embaixo
        let img = RgbaImage::from_fn(96, 48, |x, y| if y >= 40 { Rgba([0, 0, 0, 0]) } else if x < 48 { Rgba([0, 0, 0, 255]) } else { Rgba([255, 255, 255, 255]) });
        let r = import_image(&png(&img)).unwrap();
        assert_eq!(r.shapes.len(), 1);
        let d = r.shapes[0].image.as_ref().unwrap();
        assert_eq!((d.width_px, d.height_px), (96, 48));
        assert!((d.width_mm - 25.4).abs() < 1e-9 && (d.height_mm - 12.7).abs() < 1e-9);
        let px = d.pixels().unwrap();
        assert_eq!((px[0], px[95], px[47 * 96]), (0, 255, 255));
        assert!(r.warnings.iter().any(|w| w.contains("transparentes")));
        assert_eq!(r.shapes[0].polylines[0].points[2], crate::geom::Pt::new(d.width_mm, d.height_mm));
    }

    #[test]
    fn big_photo_is_reduced_and_starts_at_most_100_mm() {
        let img = RgbaImage::from_pixel(3000, 1500, Rgba([128, 128, 128, 255]));
        let r = import_image(&png(&img)).unwrap();
        let d = r.shapes[0].image.as_ref().unwrap();
        assert_eq!((d.width_px, d.height_px), (1500, 750));
        assert!((d.width_mm - 100.0).abs() < 1e-9 && (d.height_mm - 50.0).abs() < 1e-9);
        assert!(r.warnings.iter().any(|w| w.contains("reduzida")));
    }

    #[test]
    fn other_files_are_refused_politely() {
        assert_eq!(import_image(b"<svg/>").unwrap_err(), ImageImportError::NotAnImage);
        assert_eq!(import_image(&[]).unwrap_err(), ImageImportError::NotAnImage);
    }
}
