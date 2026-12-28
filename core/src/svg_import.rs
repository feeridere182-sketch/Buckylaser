//! Importação de SVG: cada caminho vira uma forma com polilinhas em mm e a cor
//! do traço (ou do preenchimento, se não tiver traço). A cor decide a camada.

use crate::geom::{flatten_cubic, flatten_quad, Polyline, Pt, FLATTEN_TOLERANCE_MM};
use serde::{Deserialize, Serialize};
use usvg::tiny_skia_path::PathSegment;

/// 1 px de SVG (CSS) = 1/96 de polegada.
pub const MM_PER_PX: f64 = 25.4 / 96.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportedShape {
    /// Cor original em RGB, usada para escolher a camada.
    pub color: [u8; 3],
    pub polylines: Vec<Polyline>,
    /// Só numa imagem importada (as polilinhas são o retângulo dela).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<crate::model::ImageData>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportResult {
    pub shapes: Vec<ImportedShape>,
    pub width_mm: f64,
    pub height_mm: f64,
    /// Avisos para mostrar ao usuário (texto ignorado, imagens ignoradas...).
    pub warnings: Vec<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum ImportError {
    #[error("o arquivo não é um SVG válido: {0}")]
    Parse(String),
    #[error("o SVG não tem nenhum caminho que dê para usar")]
    Empty,
}

pub fn import_svg(text: &str) -> Result<ImportResult, ImportError> {
    let opt = usvg::Options::default();
    let tree = usvg::Tree::from_str(text, &opt, &usvg::Resolvers::default()).map_err(|e| ImportError::Parse(e.to_string()))?;
    let mut shapes = Vec::new();
    let mut warnings = Vec::new();
    // Tolerância em px para dar FLATTEN_TOLERANCE_MM depois da conversão.
    let tol_px = FLATTEN_TOLERANCE_MM / MM_PER_PX;
    walk(tree.root(), tol_px, &mut shapes, &mut warnings);
    if shapes.is_empty() {
        return Err(ImportError::Empty);
    }
    let size = tree.size();
    Ok(ImportResult {
        shapes,
        width_mm: size.width() as f64 * MM_PER_PX,
        height_mm: size.height() as f64 * MM_PER_PX,
        warnings,
    })
}

pub(crate) fn walk(group: &usvg::Group, tol_px: f64, shapes: &mut Vec<ImportedShape>, warnings: &mut Vec<String>) {
    for node in group.children() {
        match node {
            usvg::Node::Group(g) => walk(g, tol_px, shapes, warnings),
            usvg::Node::Path(p) => {
                if !p.is_visible() {
                    continue;
                }
                let color = path_color(p);
                let polylines = path_to_polylines(p, tol_px);
                if !polylines.is_empty() {
                    shapes.push(ImportedShape { color, polylines, image: None });
                }
            }
            usvg::Node::Image(_) => {
                push_once(warnings, "Imagens dentro do SVG foram ignoradas. Importe a imagem separadamente.");
            }
            usvg::Node::Text(t) => {
                // Sem fontes carregadas o usvg não converte texto em contorno.
                if t.flattened().children().is_empty() {
                    push_once(warnings, "Textos do SVG foram ignorados. Converta o texto em curvas no programa de origem.");
                } else {
                    walk(t.flattened(), tol_px, shapes, warnings);
                }
            }
        }
    }
}

fn push_once(warnings: &mut Vec<String>, msg: &str) {
    if !warnings.iter().any(|w| w == msg) {
        warnings.push(msg.to_string());
    }
}

fn path_color(p: &usvg::Path) -> [u8; 3] {
    let paint = p.stroke().map(|s| s.paint()).or_else(|| p.fill().map(|f| f.paint()));
    match paint {
        Some(usvg::Paint::Color(c)) => [c.red, c.green, c.blue],
        _ => [0, 0, 0],
    }
}

fn path_to_polylines(p: &usvg::Path, tol_px: f64) -> Vec<Polyline> {
    let ts = p.abs_transform();
    // A tolerância precisa considerar a escala do transform.
    let scale = ((ts.sx * ts.sx + ts.ky * ts.ky).sqrt()).max((ts.kx * ts.kx + ts.sy * ts.sy).sqrt()) as f64;
    let tol = if scale > 0.0 { tol_px / scale } else { tol_px };
    let map = |pt: usvg::tiny_skia_path::Point| -> Pt {
        let x = ts.sx * pt.x + ts.kx * pt.y + ts.tx;
        let y = ts.ky * pt.x + ts.sy * pt.y + ts.ty;
        Pt::new(x as f64 * MM_PER_PX, y as f64 * MM_PER_PX)
    };
    let local = |pt: usvg::tiny_skia_path::Point| Pt::new(pt.x as f64, pt.y as f64);

    let mut out = Vec::new();
    let mut cur: Vec<Pt> = Vec::new(); // em coordenadas locais
    let mut last = Pt::new(0.0, 0.0);
    let mut start = Pt::new(0.0, 0.0);
    let finish = |pts: &mut Vec<Pt>, closed: bool, out: &mut Vec<Polyline>| {
        if pts.len() >= 2 {
            let mut mapped: Vec<Pt> = pts
                .iter()
                .map(|q| map(usvg::tiny_skia_path::Point::from_xy(q.x as f32, q.y as f32)))
                .collect();
            if closed && mapped.len() > 2 && mapped[0].dist(mapped[mapped.len() - 1]) < 1e-6 {
                mapped.pop();
            }
            out.push(Polyline { points: mapped, closed });
        }
        pts.clear();
    };
    for seg in p.data().segments() {
        match seg {
            PathSegment::MoveTo(pt) => {
                finish(&mut cur, false, &mut out);
                last = local(pt);
                start = last;
                cur.push(last);
            }
            PathSegment::LineTo(pt) => {
                last = local(pt);
                cur.push(last);
            }
            PathSegment::QuadTo(c, pt) => {
                let end = local(pt);
                flatten_quad(last, local(c), end, tol, &mut cur);
                last = end;
            }
            PathSegment::CubicTo(c1, c2, pt) => {
                let end = local(pt);
                flatten_cubic(last, local(c1), local(c2), end, tol, &mut cur);
                last = end;
            }
            PathSegment::Close => {
                finish(&mut cur, true, &mut out);
                last = start;
            }
        }
    }
    finish(&mut cur, false, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rect_in_mm_units_comes_out_in_mm() {
        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50">
            <rect x="10" y="10" width="30" height="20" fill="none" stroke="#ff0000"/>
        </svg>"##;
        let r = import_svg(svg).unwrap();
        assert!((r.width_mm - 100.0).abs() < 0.01, "{}", r.width_mm);
        assert_eq!(r.shapes.len(), 1);
        assert_eq!(r.shapes[0].color, [255, 0, 0]);
        let pl = &r.shapes[0].polylines[0];
        assert!(pl.closed);
        let b = pl.bounds().unwrap();
        assert!((b.min.x - 10.0).abs() < 0.01 && (b.max.x - 40.0).abs() < 0.01, "{b:?}");
        assert!((b.min.y - 10.0).abs() < 0.01 && (b.max.y - 30.0).abs() < 0.01, "{b:?}");
    }

    #[test]
    fn circle_is_flattened_and_closed() {
        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100">
            <circle cx="50" cy="50" r="40" fill="none" stroke="#0000ff"/>
        </svg>"##;
        let r = import_svg(svg).unwrap();
        let pl = &r.shapes[0].polylines[0];
        assert!(pl.closed);
        assert!(pl.points.len() > 40);
        let len = pl.length();
        let expected = 2.0 * std::f64::consts::PI * 40.0;
        assert!((len - expected).abs() < 0.5, "{len} vs {expected}");
    }

    #[test]
    fn empty_svg_is_an_error() {
        let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>"#;
        assert!(matches!(import_svg(svg), Err(ImportError::Empty)));
    }
}
