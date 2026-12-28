//! Geometria básica: pontos e polilinhas em milímetros.
//!
//! Convenção do projeto: origem no canto superior esquerdo da área de trabalho,
//! X para a direita, Y para baixo (igual ao SVG e à tela). A conversão para as
//! coordenadas da máquina acontece só na geração de GCode (`gcode.rs`).

use serde::{Deserialize, Serialize};

/// Tolerância de achatamento de curvas, em mm.
pub const FLATTEN_TOLERANCE_MM: f64 = 0.01;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
}

impl Pt {
    pub const fn new(x: f64, y: f64) -> Self {
        Self { x, y }
    }
    pub fn dist(self, o: Pt) -> f64 {
        (self.x - o.x).hypot(self.y - o.y)
    }
    fn lerp(self, o: Pt, t: f64) -> Pt {
        Pt::new(self.x + (o.x - self.x) * t, self.y + (o.y - self.y) * t)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Polyline {
    pub points: Vec<Pt>,
    pub closed: bool,
}

impl Polyline {
    pub fn length(&self) -> f64 {
        let mut len: f64 = self.points.windows(2).map(|w| w[0].dist(w[1])).sum();
        if self.closed && self.points.len() > 2 {
            len += self.points[self.points.len() - 1].dist(self.points[0]);
        }
        len
    }
    pub fn start(&self) -> Option<Pt> {
        self.points.first().copied()
    }
    /// Ponto onde a ferramenta termina depois de percorrer a polilinha.
    pub fn end(&self) -> Option<Pt> {
        if self.closed { self.points.first().copied() } else { self.points.last().copied() }
    }
    pub fn reversed(&self) -> Polyline {
        let mut p = self.points.clone();
        p.reverse();
        Polyline { points: p, closed: self.closed }
    }
    pub fn bounds(&self) -> Option<Bounds> {
        Bounds::of(self.points.iter().copied())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Bounds {
    pub min: Pt,
    pub max: Pt,
}

impl Bounds {
    pub fn of(pts: impl IntoIterator<Item = Pt>) -> Option<Bounds> {
        let mut it = pts.into_iter();
        let first = it.next()?;
        let mut b = Bounds { min: first, max: first };
        for p in it {
            b.min.x = b.min.x.min(p.x);
            b.min.y = b.min.y.min(p.y);
            b.max.x = b.max.x.max(p.x);
            b.max.y = b.max.y.max(p.y);
        }
        Some(b)
    }
    pub fn union(self, o: Bounds) -> Bounds {
        Bounds {
            min: Pt::new(self.min.x.min(o.min.x), self.min.y.min(o.min.y)),
            max: Pt::new(self.max.x.max(o.max.x), self.max.y.max(o.max.y)),
        }
    }
    pub fn width(&self) -> f64 {
        self.max.x - self.min.x
    }
    pub fn height(&self) -> f64 {
        self.max.y - self.min.y
    }
    pub fn area(&self) -> f64 {
        self.width() * self.height()
    }
    pub fn contains(&self, o: &Bounds) -> bool {
        o.min.x >= self.min.x && o.min.y >= self.min.y && o.max.x <= self.max.x && o.max.y <= self.max.y
    }
}

/// Achata uma bézier quadrática em pontos (sem incluir o ponto inicial).
pub fn flatten_quad(p0: Pt, p1: Pt, p2: Pt, tol: f64, out: &mut Vec<Pt>) {
    // Desvio máximo da quadrática em relação à corda: |p0 - 2p1 + p2| / 4
    let dd = Pt::new(p0.x - 2.0 * p1.x + p2.x, p0.y - 2.0 * p1.y + p2.y);
    let dev = dd.x.hypot(dd.y) / 4.0;
    let n = ((dev / tol).sqrt().ceil() as usize).clamp(1, 1000);
    for i in 1..=n {
        let t = i as f64 / n as f64;
        let a = p0.lerp(p1, t);
        let b = p1.lerp(p2, t);
        out.push(a.lerp(b, t));
    }
}

/// Achata uma bézier cúbica em pontos (sem incluir o ponto inicial).
pub fn flatten_cubic(p0: Pt, p1: Pt, p2: Pt, p3: Pt, tol: f64, out: &mut Vec<Pt>) {
    // Limite superior do desvio: 3/4 * max(|p0-2p1+p2|, |p1-2p2+p3|)
    let d1 = Pt::new(p0.x - 2.0 * p1.x + p2.x, p0.y - 2.0 * p1.y + p2.y);
    let d2 = Pt::new(p1.x - 2.0 * p2.x + p3.x, p1.y - 2.0 * p2.y + p3.y);
    let dev = 0.75 * d1.x.hypot(d1.y).max(d2.x.hypot(d2.y));
    let n = ((dev / tol).sqrt().ceil() as usize).clamp(1, 1000);
    for i in 1..=n {
        let t = i as f64 / n as f64;
        let a = p0.lerp(p1, t);
        let b = p1.lerp(p2, t);
        let c = p2.lerp(p3, t);
        let ab = a.lerp(b, t);
        let bc = b.lerp(c, t);
        out.push(ab.lerp(bc, t));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cubic_quarter_circle_stays_within_tolerance() {
        // Quarto de círculo de raio 50 mm aproximado por bézier
        let k = 0.552_284_749_8 * 50.0;
        let mut out = vec![];
        flatten_cubic(Pt::new(50.0, 0.0), Pt::new(50.0, k), Pt::new(k, 50.0), Pt::new(0.0, 50.0), 0.01, &mut out);
        assert!(out.len() > 10);
        for p in &out {
            let r = p.x.hypot(p.y);
            assert!((r - 50.0).abs() < 0.05, "raio {r}");
        }
        assert_eq!(*out.last().unwrap(), Pt::new(0.0, 50.0));
    }

    #[test]
    fn closed_polyline_length_includes_closing_edge() {
        let sq = Polyline {
            points: vec![Pt::new(0.0, 0.0), Pt::new(10.0, 0.0), Pt::new(10.0, 10.0), Pt::new(0.0, 10.0)],
            closed: true,
        };
        assert!((sq.length() - 40.0).abs() < 1e-9);
        assert_eq!(sq.end(), Some(Pt::new(0.0, 0.0)));
    }
}
