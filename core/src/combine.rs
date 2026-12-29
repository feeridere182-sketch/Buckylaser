//! Combinar formas: unir, recortar, parte em comum e contorno em volta. Só formas fechadas.

use crate::geom::{Polyline, Pt};
use crate::kerf::round_join;
use crate::model::Shape;
use i_overlay::core::fill_rule::FillRule;
use i_overlay::core::overlay_rule::OverlayRule;
use i_overlay::float::single::SingleFloatOverlay;
use i_overlay::mesh::float::outline::offset::OutlineOffset;
use i_overlay::mesh::float::style::{LineJoin, OutlineStyle};
use serde::{Deserialize, Serialize};

pub const MAX_DISTANCE_MM: f64 = 100.0;
/// Sobras menores que isso (mm²) são resto de conta, não peça.
const MIN_AREA_MM2: f64 = 1e-3;

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Combine {
    Union,
    /// A maior forma perde a parte coberta pelas outras.
    Subtract,
    Intersect,
    /// Contorno a `distance_mm` da arte: positivo por fora, negativo por dentro.
    Outline { distance_mm: f64, round: bool, fill_holes: bool },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Combined {
    /// Em mm do projeto.
    pub polylines: Vec<Polyline>,
    /// Quantas peças separadas ficaram (furo não conta).
    pub pieces: usize,
    /// Posição, na lista recebida, da maior forma: o resultado fica na camada dela.
    pub base: usize,
}

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum CombineError {
    #[error("só funciona com formas fechadas: tire da seleção as imagens e as linhas abertas")]
    NotClosed,
    #[error("escolha pelo menos duas formas")]
    NeedTwo,
    #[error("a distância precisa ficar entre 0 e {MAX_DISTANCE_MM} mm")]
    BadDistance,
    #[error("não sobra nada com essa escolha")]
    Empty,
}

type Contour = Vec<[f64; 2]>;
/// Peças; em cada uma, o contorno de fora vem primeiro e os furos depois.
type Region = Vec<Vec<Contour>>;
const NOTHING: &Vec<Contour> = &Vec::new();

pub fn combine(shapes: &[Shape], op: Combine) -> Result<Combined, CombineError> {
    if shapes.is_empty() || (shapes.len() < 2 && matches!(op, Combine::Subtract | Combine::Intersect)) {
        return Err(CombineError::NeedTwo);
    }
    let regions: Vec<Region> = shapes.iter().map(region).collect::<Result<_, _>>()?;
    let base = (0..regions.len()).max_by(|&a, &b| area(&regions[a]).total_cmp(&area(&regions[b])).then(b.cmp(&a))).unwrap_or(0);

    let mut out = match op {
        Combine::Union => join(regions),
        Combine::Subtract => {
            let mut rest = regions;
            let big = rest.swap_remove(base);
            big.overlay(&join(rest), OverlayRule::Difference, FillRule::NonZero)
        }
        Combine::Intersect => {
            let mut it = regions.into_iter();
            let first = it.next().unwrap_or_default();
            it.fold(first, |acc, r| acc.overlay(&r, OverlayRule::Intersect, FillRule::NonZero))
        }
        Combine::Outline { distance_mm: d, round, fill_holes } => {
            if !(d.is_finite() && d.abs() <= MAX_DISTANCE_MM && d != 0.0) {
                return Err(CombineError::BadDistance);
            }
            // canto vivo: a ponta vai até o encontro das linhas, menos em ângulos muito fechados
            let style = OutlineStyle::new(d).line_join(if round { round_join(d) } else { LineJoin::Miter(0.5) });
            let r = join(regions).outline(&style);
            if fill_holes {
                join(vec![r.into_iter().map(|p| p.into_iter().take(1).collect()).collect()])
            } else {
                r
            }
        }
    };
    out.retain(|piece| piece.first().is_some_and(|c| contour_area(c) > MIN_AREA_MM2));
    if out.is_empty() {
        return Err(CombineError::Empty);
    }
    Ok(Combined {
        pieces: out.len(),
        base,
        polylines: out
            .into_iter()
            .flatten()
            .filter(|c| contour_area(c) > MIN_AREA_MM2)
            .map(|c| Polyline { points: c.into_iter().map(|p| Pt::new(p[0], p[1])).collect(), closed: true })
            .collect(),
    })
}

/// A área que a forma cobre. Nas letras vale o sentido do contorno, para letras que se encostam
/// (fontes cursivas) não abrirem buraco; no resto, contorno dentro de contorno é furo.
fn region(s: &Shape) -> Result<Region, CombineError> {
    let lines = s.world_polylines();
    if s.image.is_some() || lines.is_empty() || lines.iter().any(|p| !p.closed) {
        return Err(CombineError::NotClosed);
    }
    let rule = if s.text.is_some() { FillRule::NonZero } else { FillRule::EvenOdd };
    let contours: Vec<Contour> = lines.iter().filter(|p| p.points.len() >= 3).map(|p| p.points.iter().map(|q| [q.x, q.y]).collect()).collect();
    Ok(contours.overlay(NOTHING, OverlayRule::Subject, rule))
}

/// Preenchimento por contornos: anéis para dentro da área (furos respeitados), o primeiro a meio
/// intervalo da borda e os outros a cada intervalo. None = anéis ou pontos demais.
pub(crate) fn inset_rings(paths: &[Polyline], interval_mm: f64) -> Option<Vec<Polyline>> {
    const MAX_RINGS: usize = 3000;
    const MAX_POINTS: usize = 2_000_000;
    let contours: Vec<Contour> = paths.iter().map(|p| p.points.iter().map(|q| [q.x, q.y]).collect()).collect();
    let base: Region = contours.overlay(NOTHING, OverlayRule::Subject, FillRule::EvenOdd);
    let (mut out, mut points) = (Vec::new(), 0);
    for k in 0.. {
        let d = -(k as f64 + 0.5) * interval_mm;
        let ring = base.outline(&OutlineStyle::new(d).line_join(round_join(d)));
        let before = out.len();
        out.extend(
            ring.into_iter()
                .flatten()
                .filter(|c| c.len() >= 3 && contour_area(c) > 1e-6)
                .map(|c| Polyline { points: c.into_iter().map(|p| Pt::new(p[0], p[1])).collect(), closed: true }),
        );
        if out.len() == before {
            break;
        }
        points += out[before..].iter().map(|p| p.points.len()).sum::<usize>();
        if out.len() > MAX_RINGS || points > MAX_POINTS {
            return None;
        }
    }
    Some(out)
}

fn join(regions: Vec<Region>) -> Region {
    let all: Vec<Contour> = regions.into_iter().flatten().flatten().collect();
    all.overlay(NOTHING, OverlayRule::Subject, FillRule::NonZero)
}

fn contour_area(c: &Contour) -> f64 {
    ((0..c.len()).map(|i| (c[i], c[(i + 1) % c.len()])).map(|(a, b)| a[0] * b[1] - b[0] * a[1]).sum::<f64>() / 2.0).abs()
}
fn area(r: &Region) -> f64 {
    r.iter().map(|p| p.iter().enumerate().map(|(i, c)| if i == 0 { contour_area(c) } else { -contour_area(c) }).sum::<f64>()).sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::Bounds;
    use crate::text::{font_db, font_families, render_text, TextAlign, TextSpec};

    fn sq(x: f64, y: f64, s: f64) -> Polyline {
        Polyline { points: vec![Pt::new(x, y), Pt::new(x + s, y), Pt::new(x + s, y + s), Pt::new(x, y + s)], closed: true }
    }
    fn shape(polylines: Vec<Polyline>) -> Shape {
        Shape { id: "a".into(), layer: 0, transform: [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], polylines, hidden: false, image: None, text: None, group: None, bridges: Vec::new(), measure: false }
    }
    fn net(c: &Combined) -> f64 {
        // os furos saem no sentido contrário ao de fora
        c.polylines.iter().map(|p| (0..p.points.len()).map(|i| (p.points[i], p.points[(i + 1) % p.points.len()])).map(|(a, b)| a.x * b.y - b.x * a.y).sum::<f64>() / 2.0).sum::<f64>().abs()
    }
    fn bounds(c: &Combined) -> Bounds {
        c.polylines.iter().filter_map(|p| p.bounds()).reduce(Bounds::union).unwrap()
    }
    fn near(a: f64, b: f64) {
        assert!((a - b).abs() < 0.01, "{a} e {b}");
    }

    #[test]
    fn union_subtract_and_intersect() {
        // a segunda chega espelhada e movida pela transformação
        let mut b = shape(vec![sq(0.0, 0.0, 10.0)]);
        b.transform = [-1.0, 0.0, 0.0, 1.0, 25.0, 5.0]; // cobre x 15..25, y 5..15
        let v = [b, shape(vec![sq(0.0, 0.0, 20.0)])];
        let u = combine(&v, Combine::Union).unwrap();
        assert_eq!((u.pieces, u.polylines.len(), u.base), (1, 1, 1));
        near(net(&u), 450.0);
        near(net(&combine(&v, Combine::Subtract).unwrap()), 350.0);
        near(net(&combine(&v, Combine::Intersect).unwrap()), 50.0);
        // separadas: continuam duas peças; sem parte em comum
        let far = [shape(vec![sq(0.0, 0.0, 5.0)]), shape(vec![sq(9.0, 0.0, 5.0)])];
        assert_eq!(combine(&far, Combine::Union).unwrap().pieces, 2);
        assert_eq!(combine(&far, Combine::Intersect), Err(CombineError::Empty));
    }

    #[test]
    fn holes_survive_and_subtract_makes_a_hole() {
        let ring = shape(vec![sq(0.0, 0.0, 20.0), sq(5.0, 5.0, 10.0)]); // furo no mesmo sentido
        near(net(&combine(&[ring.clone()], Combine::Union).unwrap()), 300.0);
        let cut = combine(&[shape(vec![sq(0.0, 0.0, 20.0)]), shape(vec![sq(5.0, 5.0, 10.0)])], Combine::Subtract).unwrap();
        assert_eq!((cut.pieces, cut.polylines.len()), (1, 2));
        near(net(&cut), 300.0);
    }

    #[test]
    fn outline_grows_joins_near_pieces_and_can_fill_holes() {
        let out = |d, round, fill_holes| Combine::Outline { distance_mm: d, round, fill_holes };
        let ring = [shape(vec![sq(0.0, 0.0, 20.0), sq(5.0, 5.0, 10.0)])];
        let sharp = combine(&ring, out(2.0, false, false)).unwrap();
        near(net(&sharp), 24.0 * 24.0 - 36.0);
        near(bounds(&sharp).width(), 24.0);
        let round = combine(&ring, out(2.0, true, true)).unwrap();
        assert_eq!(round.polylines.len(), 1);
        assert!((net(&round) - (400.0 + 160.0 + std::f64::consts::PI * 4.0)).abs() < 0.1);
        let inside = combine(&ring, out(-1.0, true, false)).unwrap();
        near(bounds(&inside).width(), 18.0);
        // o furo de 10 cresce para 12, com os cantos arredondados
        assert!((net(&inside) - (324.0 - (140.0 + std::f64::consts::PI))).abs() < 0.1, "{}", net(&inside));
        // peças a 4 mm: 1 mm não junta, 2,5 mm junta
        let far = [shape(vec![sq(0.0, 0.0, 5.0)]), shape(vec![sq(9.0, 0.0, 5.0)])];
        assert_eq!(combine(&far, out(1.0, true, true)).unwrap().pieces, 2);
        assert_eq!(combine(&far, out(2.5, true, true)).unwrap().pieces, 1);
        assert_eq!(combine(&far, out(-3.0, true, false)), Err(CombineError::Empty));
        assert_eq!(combine(&far, out(0.0, true, false)), Err(CombineError::BadDistance));
        assert_eq!(combine(&far, out(f64::NAN, true, false)), Err(CombineError::BadDistance));
    }

    #[test]
    fn overlapping_letters_join_without_holes() {
        let db = font_db();
        if !font_families(&db).iter().any(|f| f == "Arial") {
            return;
        }
        let spec = TextSpec { text: "HHH".into(), family: "Arial".into(), size_mm: 10.0, bold: false, italic: false, align: TextAlign::Left, letter_spacing_mm: -4.0, line_spacing: 1.0 };
        let mut s = shape(render_text(&spec, db).unwrap().polylines);
        s.text = Some(spec);
        let r = combine(&[s], Combine::Union).unwrap();
        // três letras encavaladas viram uma peça só, sem furo
        assert_eq!((r.pieces, r.polylines.len()), (1, 1));
    }

    #[test]
    fn refuses_open_lines_and_single_shapes() {
        let mut open = sq(0.0, 0.0, 5.0);
        open.closed = false;
        assert_eq!(combine(&[shape(vec![open])], Combine::Union), Err(CombineError::NotClosed));
        assert_eq!(combine(&[shape(vec![sq(0.0, 0.0, 5.0)])], Combine::Subtract), Err(CombineError::NeedTwo));
        assert_eq!(combine(&[], Combine::Union), Err(CombineError::NeedTwo));
    }
}
