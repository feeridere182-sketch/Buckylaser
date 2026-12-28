//! Compensação do corte (kerf): o laser come uma faixa de material, metade para cada lado da linha.
//! Aqui o contorno de fora de cada peça cresce essa metade e os furos diminuem, para a peça
//! cortada sair com a medida do desenho.

use crate::geom::{Bounds, Polyline, Pt};
use i_overlay::mesh::float::outline::offset::OutlineOffset;
use i_overlay::mesh::float::style::{LineJoin, OutlineStyle};

/// Um contorno a compensar: a camada dele, a largura do corte (mm) e o caminho.
pub struct Item {
    pub layer: u8,
    pub kerf_mm: f64,
    pub path: Polyline,
}

pub struct Compensated {
    pub layer: u8,
    /// Vazio = o contorno é menor que a largura do corte e sumiu.
    pub paths: Vec<Polyline>,
}

/// Desloca os contornos fechados. Os abertos voltam como estavam.
///
/// É furo o contorno que está dentro de um número ímpar de outros (de qualquer camada da lista):
/// contorno da peça, furo, peça dentro do furo, e assim por diante. Cada contorno é deslocado
/// sozinho: peças vizinhas nunca se juntam numa só.
pub fn compensate(items: &[Item]) -> Vec<Compensated> {
    let info: Vec<Option<(Bounds, f64)>> = items
        .iter()
        .map(|i| {
            let area = signed_area(&i.path.points).abs();
            (i.path.closed && area > 1e-9).then(|| i.path.bounds().map(|b| (b, area))).flatten()
        })
        .collect();
    items
        .iter()
        .enumerate()
        .map(|(i, it)| {
            let Some((b, area)) = info[i] else { return Compensated { layer: it.layer, paths: vec![it.path.clone()] } };
            let depth = (0..items.len())
                .filter(|&o| o != i && info[o].is_some_and(|(ob, oa)| oa > area * (1.0 + 1e-9) && ob.contains(&b)) && encloses(&items[o].path.points, &it.path.points))
                .count();
            let half = it.kerf_mm / 2.0;
            Compensated { layer: it.layer, paths: offset(&it.path.points, if depth % 2 == 1 { -half } else { half }) }
        })
        .collect()
}

/// Desloca um contorno `d` mm: positivo para fora, negativo para dentro. Pode dar vários (ou nenhum).
fn offset(points: &[Pt], d: f64) -> Vec<Polyline> {
    let mut ring: Vec<[f64; 2]> = points.iter().map(|p| [p.x, p.y]).collect();
    if signed_area(points) < 0.0 {
        ring.reverse(); // a biblioteca trata o sentido contrário como furo
    }
    ring.outline(&OutlineStyle::new(d).line_join(round_join(d)))
        .into_iter()
        .flatten()
        .filter(|c| c.len() >= 3)
        .map(|c| Polyline { points: c.into_iter().map(|p| Pt::new(p[0], p[1])).collect(), closed: true })
        .collect()
}

/// Cantos em arco, com no máximo 0,005 mm de erro num deslocamento de `d` mm.
pub(crate) fn round_join(d: f64) -> LineJoin<f64> {
    LineJoin::Round(2.0 * (1.0 - (0.005 / d.abs()).min(1.0)).acos())
}

fn signed_area(p: &[Pt]) -> f64 {
    (0..p.len()).map(|i| (p[i], p[(i + 1) % p.len()])).map(|(a, b)| a.x * b.y - b.x * a.y).sum::<f64>() / 2.0
}

/// `inner` está dentro de `outer`? Confere três pontos dele.
fn encloses(outer: &[Pt], inner: &[Pt]) -> bool {
    let n = inner.len();
    [0, n / 3, 2 * n / 3].iter().all(|&k| contains(outer, inner[k]))
}

fn contains(ring: &[Pt], p: Pt) -> bool {
    let mut inside = false;
    for i in 0..ring.len() {
        let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
        if (a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x {
            inside = !inside;
        }
    }
    inside
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ring(pts: &[(f64, f64)]) -> Polyline {
        Polyline { points: pts.iter().map(|&(x, y)| Pt::new(x, y)).collect(), closed: true }
    }
    fn square(x: f64, y: f64, s: f64) -> Polyline {
        ring(&[(x, y), (x + s, y), (x + s, y + s), (x, y + s)])
    }
    fn item(layer: u8, path: Polyline) -> Item {
        Item { layer, kerf_mm: 0.2, path }
    }
    fn size(c: &Compensated) -> (f64, f64) {
        let b = c.paths[0].bounds().unwrap();
        (b.width(), b.height())
    }
    fn close(a: (f64, f64), b: f64) -> bool {
        (a.0 - b).abs() < 1e-3 && (a.1 - b).abs() < 1e-3
    }

    #[test]
    fn outside_grows_holes_shrink_and_islands_grow_again() {
        // furo noutra camada, e um sentido de desenho diferente em cada um
        let mut hole = square(10.0, 10.0, 20.0);
        hole.points.reverse();
        let r = compensate(&[item(1, hole), item(0, square(0.0, 0.0, 40.0)), item(0, square(15.0, 15.0, 5.0))]);
        assert_eq!(r.iter().map(|c| c.layer).collect::<Vec<_>>(), [1, 0, 0]);
        assert!(close(size(&r[0]), 19.8), "{:?}", size(&r[0]));
        assert!(close(size(&r[1]), 40.2), "{:?}", size(&r[1]));
        assert!(close(size(&r[2]), 5.2), "{:?}", size(&r[2]));
    }

    #[test]
    fn neighbours_never_merge_and_round_shapes_keep_their_shape() {
        // duas peças a 0,1 mm: os deslocamentos se cruzam, mas continuam dois cortes
        let r = compensate(&[item(0, square(0.0, 0.0, 10.0)), item(0, square(10.1, 0.0, 10.0))]);
        assert!(r.iter().all(|c| c.paths.len() == 1 && close(size(c), 10.2)));
        let circle = Polyline { points: (0..360).map(|i| (i as f64).to_radians()).map(|a| Pt::new(20.0 * a.cos(), 20.0 * a.sin())).collect(), closed: true };
        let r = compensate(&[item(0, circle)]);
        assert_eq!(r[0].paths.len(), 1);
        for p in &r[0].paths[0].points {
            assert!((p.x.hypot(p.y) - 20.1).abs() < 0.01);
        }
    }

    #[test]
    fn every_point_stays_half_a_kerf_away_from_the_drawing() {
        // peça em L, com canto para dentro
        let l = ring(&[(0.0, 0.0), (30.0, 0.0), (30.0, 10.0), (10.0, 10.0), (10.0, 30.0), (0.0, 30.0)]);
        let r = compensate(&[item(0, l.clone())]);
        assert_eq!(r[0].paths.len(), 1);
        let dist = |p: Pt| {
            (0..l.points.len())
                .map(|i| {
                    let (a, b) = (l.points[i], l.points[(i + 1) % l.points.len()]);
                    let t = (((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / a.dist(b).powi(2)).clamp(0.0, 1.0);
                    p.dist(Pt::new(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y)))
                })
                .fold(f64::MAX, f64::min)
        };
        for p in &r[0].paths[0].points {
            assert!((dist(*p) - 0.1).abs() < 1e-3 && !contains(&l.points, *p), "{p:?} a {}", dist(*p));
        }
    }

    #[test]
    fn tiny_holes_vanish_and_open_lines_are_untouched() {
        let mut open = square(50.0, 50.0, 10.0);
        open.closed = false;
        let r = compensate(&[item(0, square(0.0, 0.0, 10.0)), item(0, square(4.0, 4.0, 0.15)), item(0, open.clone())]);
        assert!(r[1].paths.is_empty());
        assert_eq!(r[2].paths, vec![open]);
    }
}
