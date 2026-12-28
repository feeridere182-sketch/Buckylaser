//! Preenchimento (varredura): cobre o interior das formas fechadas com linhas paralelas.
//!
//! Regra par-ímpar: cada vez que a linha cruza uma borda, entra ou sai da área. Assim o miolo
//! de um "O" ou o furo de uma arruela fica vazio, sem precisar saber qual contorno é furo.
//! As linhas ficam numa grade fixa (múltiplos do intervalo, girada pelo ângulo), então formas
//! separadas da mesma camada são varridas juntas, linha por linha, de cima para baixo.

use crate::geom::{Polyline, Pt};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FillParams {
    /// Distância entre as linhas, em mm.
    pub interval_mm: f64,
    /// Ângulo das linhas, em graus (0 = horizontal, anti-horário como na tela).
    pub angle_deg: f64,
    /// Ir e voltar (true) ou sempre no mesmo sentido.
    pub bidirectional: bool,
}

/// Limite de linhas de varredura por camada: acima disso o intervalo está pequeno demais
/// para o tamanho da arte (o GCode passaria de milhões de linhas).
pub const MAX_SCANLINES: usize = 200_000;

#[derive(Debug, PartialEq)]
pub enum FillError {
    /// Nenhuma forma fechada: não há área para preencher.
    NoArea,
    /// Linhas demais para o tamanho e o intervalo pedidos.
    TooManyLines(usize),
}

/// Leva um ponto para o sistema em que as linhas de varredura são horizontais.
pub fn to_scan(q: Pt, angle_deg: f64) -> Pt {
    let (sin, cos) = angle_deg.to_radians().sin_cos();
    Pt::new(cos * q.x - sin * q.y, sin * q.x + cos * q.y)
}

/// Trechos acesos [x0, x1] de cada linha da grade (pelo número da linha), já no sistema da varredura.
type Rows = std::collections::BTreeMap<i64, Vec<(f64, f64)>>;

/// Segmentos de corte na ordem de execução: (início, fim) de cada trecho com o laser aceso.
pub fn hatch(polys: &[Polyline], p: &FillParams) -> Result<Vec<(Pt, Pt)>, FillError> {
    rows(polys, p).map(|r| emit(&r, p))
}

/// Varre várias ilhas juntas, linha por linha: a cabeça atravessa todas (as letras de um nome)
/// antes de descer. O par-ímpar vale dentro de cada ilha; onde duas se cobrem, grava uma vez só.
pub fn hatch_together(islands: &[Vec<Polyline>], p: &FillParams) -> Result<Vec<(Pt, Pt)>, FillError> {
    let mut all = Rows::new();
    let mut any = false;
    for island in islands {
        match rows(island, p) {
            Ok(r) => {
                any = true;
                for (k, spans) in r {
                    all.entry(k).or_default().extend(spans);
                }
            }
            Err(FillError::NoArea) => {}
            Err(e) => return Err(e),
        }
    }
    if !any {
        return Err(FillError::NoArea);
    }
    for spans in all.values_mut() {
        spans.sort_by(|a, b| a.0.total_cmp(&b.0));
        spans.dedup_by(|next, kept| {
            let over = next.0 <= kept.1;
            if over {
                kept.1 = kept.1.max(next.1);
            }
            over
        });
    }
    Ok(emit(&all, p))
}

fn emit(rows: &Rows, p: &FillParams) -> Vec<(Pt, Pt)> {
    let (sin, cos) = p.angle_deg.to_radians().sin_cos();
    let from_scan = |x: f64, y: f64| Pt::new(cos * x + sin * y, -sin * x + cos * y);
    let first = rows.keys().next().copied().unwrap_or(0);
    let mut out = Vec::new();
    for (k, spans) in rows {
        let y = (*k as f64 + 0.5) * p.interval_mm;
        if p.bidirectional && (k - first) % 2 == 1 {
            out.extend(spans.iter().rev().map(|&(a, b)| (from_scan(b, y), from_scan(a, y))));
        } else {
            out.extend(spans.iter().map(|&(a, b)| (from_scan(a, y), from_scan(b, y))));
        }
    }
    out
}

fn rows(polys: &[Polyline], p: &FillParams) -> Result<Rows, FillError> {
    let iv = p.interval_mm;
    assert!(iv > 0.0 && iv.is_finite(), "intervalo inválido");
    // Gira tudo para que as linhas fiquem horizontais (`emit` gira de volta): giro anti-horário
    // na tela (Y para baixo) por +ângulo; o inverso leva as linhas para horizontal.
    // Bordas (y0 < y1) das formas fechadas, já giradas.
    let mut edges: Vec<(Pt, Pt)> = Vec::new();
    for pl in polys.iter().filter(|pl| pl.closed && pl.points.len() >= 3) {
        let pts: Vec<Pt> = pl.points.iter().map(|q| to_scan(*q, p.angle_deg)).collect();
        for i in 0..pts.len() {
            let (a, b) = (pts[i], pts[(i + 1) % pts.len()]);
            if a.y == b.y {
                continue; // borda paralela às linhas não cruza nenhuma
            }
            edges.push(if a.y < b.y { (a, b) } else { (b, a) });
        }
    }
    if edges.is_empty() {
        return Err(FillError::NoArea);
    }
    let ymin = edges.iter().map(|e| e.0.y).fold(f64::INFINITY, f64::min);
    let ymax = edges.iter().map(|e| e.1.y).fold(f64::NEG_INFINITY, f64::max);
    // Linhas em y = (k + 0,5) · intervalo: nunca caem exatamente sobre um vértice de grade.
    let k0 = (ymin / iv - 0.5).ceil() as i64;
    let k1 = (ymax / iv - 0.5).floor() as i64;
    if k1 < k0 {
        return Ok(Rows::new()); // forma mais fina que o intervalo
    }
    let count = (k1 - k0 + 1) as usize;
    if count > MAX_SCANLINES {
        return Err(FillError::TooManyLines(count));
    }

    // Tabela de bordas ativas: entram pela ordem de y0, saem quando y passa de y1.
    edges.sort_by(|a, b| a.0.y.total_cmp(&b.0.y));
    let mut next = 0;
    let mut active: Vec<usize> = Vec::new();
    let mut xs: Vec<f64> = Vec::new();
    let mut out = Rows::new();
    for k in k0..=k1 {
        let y = (k as f64 + 0.5) * iv;
        while next < edges.len() && edges[next].0.y <= y {
            active.push(next);
            next += 1;
        }
        // meio-aberto [y0, y1): um vértice compartilhado por duas bordas conta uma vez só
        active.retain(|&i| edges[i].1.y > y);
        xs.clear();
        for &i in &active {
            let (a, b) = edges[i];
            if a.y <= y {
                xs.push(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y));
            }
        }
        xs.sort_by(f64::total_cmp);
        out.insert(k, xs.chunks_exact(2).filter(|c| c[1] - c[0] > 1e-9).map(|c| (c[0], c[1])).collect());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: f64, y: f64, w: f64, h: f64) -> Polyline {
        Polyline { points: vec![Pt::new(x, y), Pt::new(x + w, y), Pt::new(x + w, y + h), Pt::new(x, y + h)], closed: true }
    }
    const P: FillParams = FillParams { interval_mm: 1.0, angle_deg: 0.0, bidirectional: true };
    fn len(s: &[(Pt, Pt)]) -> f64 {
        s.iter().map(|(a, b)| a.dist(*b)).sum()
    }

    #[test]
    fn square_is_covered_line_by_line_going_back_and_forth() {
        let s = hatch(&[rect(0.0, 0.0, 10.0, 10.0)], &P).unwrap();
        assert_eq!(s.len(), 10);
        assert_eq!(s[0], (Pt::new(0.0, 0.5), Pt::new(10.0, 0.5)));
        assert_eq!(s[1], (Pt::new(10.0, 1.5), Pt::new(0.0, 1.5)), "segunda linha volta");
        assert!((len(&s) - 100.0).abs() < 1e-9);
        let one_way = hatch(&[rect(0.0, 0.0, 10.0, 10.0)], &FillParams { bidirectional: false, ..P }).unwrap();
        assert!(one_way.iter().all(|(a, b)| b.x > a.x));
    }

    #[test]
    fn together_sweeps_every_shape_on_each_line_and_burns_overlaps_once() {
        let s = hatch_together(&[vec![rect(0.0, 0.0, 4.0, 3.0)], vec![rect(6.0, 0.0, 4.0, 3.0)]], &P).unwrap();
        let xs: Vec<(f64, f64, f64)> = s.iter().map(|(a, b)| (a.y, a.x, b.x)).collect();
        assert_eq!(xs, [(0.5, 0.0, 4.0), (0.5, 6.0, 10.0), (1.5, 10.0, 6.0), (1.5, 4.0, 0.0), (2.5, 0.0, 4.0), (2.5, 6.0, 10.0)]);
        // letras que se cobrem: nem buraco (par-ímpar) nem duas passadas no mesmo lugar
        let s = hatch_together(&[vec![rect(0.0, 0.0, 6.0, 1.0)], vec![rect(4.0, 0.0, 6.0, 1.0)]], &P).unwrap();
        assert_eq!(s, [(Pt::new(0.0, 0.5), Pt::new(10.0, 0.5))]);
    }

    #[test]
    fn hole_stays_empty_whatever_the_winding() {
        // furo desenhado no mesmo sentido do contorno: par-ímpar ainda o deixa vazio
        let s = hatch(&[rect(0.0, 0.0, 10.0, 10.0), rect(3.0, 3.0, 4.0, 4.0)], &P).unwrap();
        assert!((len(&s) - (100.0 - 16.0)).abs() < 1e-9, "área coberta {}", len(&s));
        for (a, b) in &s {
            let mid = Pt::new((a.x + b.x) / 2.0, a.y);
            assert!(!(mid.x > 3.0 && mid.x < 7.0 && mid.y > 3.0 && mid.y < 7.0), "laser dentro do furo em {mid:?}");
        }
    }

    #[test]
    fn separate_shapes_share_the_scanlines() {
        let s = hatch(&[rect(0.0, 0.0, 10.0, 4.0), rect(20.0, 0.0, 10.0, 4.0)], &P).unwrap();
        assert_eq!(s.len(), 8);
        // na mesma linha, os dois trechos saem um depois do outro, no sentido da varredura
        assert_eq!(s[0].0, Pt::new(0.0, 0.5));
        assert_eq!(s[1].0, Pt::new(20.0, 0.5));
        assert_eq!(s[2].0, Pt::new(30.0, 1.5));
    }

    #[test]
    fn angle_rotates_the_lines_but_covers_the_same_area() {
        let r = [rect(0.0, 0.0, 20.0, 20.0)];
        let a = hatch(&r, &FillParams { interval_mm: 0.1, ..P }).unwrap();
        let b = hatch(&r, &FillParams { interval_mm: 0.1, angle_deg: 45.0, ..P }).unwrap();
        // área ≈ comprimento × intervalo
        assert!((len(&a) * 0.1 - 400.0).abs() < 1.0);
        assert!((len(&b) * 0.1 - 400.0).abs() < 4.0, "45°: {}", len(&b) * 0.1);
        let (p0, p1) = b[0];
        let ang = (-(p1.y - p0.y)).atan2(p1.x - p0.x).to_degrees();
        assert!((ang.abs() - 45.0).abs() < 1e-6 || (ang.abs() - 135.0).abs() < 1e-6, "ângulo {ang}");
        for (p, q) in &b {
            for v in [p, q] {
                assert!(v.x > -1e-6 && v.x < 20.0 + 1e-6 && v.y > -1e-6 && v.y < 20.0 + 1e-6, "fora do quadrado: {v:?}");
            }
        }
    }

    #[test]
    fn open_lines_have_no_area_and_tiny_interval_is_refused() {
        let open = Polyline { points: vec![Pt::new(0.0, 0.0), Pt::new(10.0, 10.0)], closed: false };
        assert_eq!(hatch(&[open], &P), Err(FillError::NoArea));
        let big = [rect(0.0, 0.0, 10.0, 400.0)];
        assert!(matches!(hatch(&big, &FillParams { interval_mm: 0.001, ..P }), Err(FillError::TooManyLines(_))));
    }

    #[test]
    fn vertex_on_a_scanline_does_not_leak() {
        // losango com vértices exatamente em y = 0,5 + k: o meio-aberto evita trecho fantasma
        let d = Polyline { points: vec![Pt::new(5.0, 0.5), Pt::new(9.0, 4.5), Pt::new(5.0, 8.5), Pt::new(1.0, 4.5)], closed: true };
        let s = hatch(&[d], &P).unwrap();
        for (a, b) in &s {
            assert!(a.x >= 1.0 - 1e-9 && b.x <= 9.0 + 1e-9 && b.x >= 1.0 - 1e-9 && a.x <= 9.0 + 1e-9);
        }
        assert!((len(&s) - 32.0).abs() < 1e-9, "{}", len(&s)); // área do losango = 32
    }
}
