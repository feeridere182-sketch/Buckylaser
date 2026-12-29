//! Traçar imagem: as partes escuras (ou claras) de um bitmap viram contornos fechados.
//!
//! Conta própria, sem o Potrace (GPL): a linha passa entre os pixels no ponto exato em que o tom
//! cruza o limite, depois é alisada entre os cantos, e os cantos continuam vivos.

use crate::geom::{Polyline, Pt};
use crate::model::Shape;
use serde::{Deserialize, Serialize};
use std::f64::consts::PI;

pub const MAX_SMOOTH: f64 = 10.0;
pub const MAX_SPECK_MM: f64 = 50.0;
/// Acima disso o desenho não serve para cortar e pesaria na tela.
pub const MAX_POINTS: usize = 200_000;
/// Desvio aceito ao tirar pontos que sobram.
const SIMPLIFY_MM: f64 = 0.02;
/// Distância entre pontos ao alisar, em pixels.
const STEP_PX: f64 = 0.5;
/// Viradas maiores que isso são canto.
const CORNER_RAD: f64 = 40.0 * PI / 180.0;

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct TraceOptions {
    /// Tom limite em % (0 = preto, 100 = branco): o que for mais escuro entra. `None` = achar sozinho.
    pub threshold_pct: Option<f64>,
    /// Traça as partes claras em vez das escuras.
    pub light: bool,
    /// 0 (segue os pixels) a `MAX_SMOOTH`.
    pub smooth: f64,
    /// Manchas e furos menores que um quadrado deste lado são ignorados.
    pub speck_mm: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Traced {
    /// Em mm do projeto.
    pub polylines: Vec<Polyline>,
    /// Quantas manchas separadas ficaram (furo não conta).
    pub pieces: usize,
    /// O limite usado (o pedido ou o que foi achado sozinho).
    pub threshold_pct: f64,
}

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum TraceError {
    #[error("escolha uma imagem")]
    NotAnImage,
    #[error("os ajustes do traçado têm valores inválidos")]
    BadOptions,
    #[error("nenhuma linha com esses ajustes: mude o tom ou diminua o tamanho das manchas ignoradas")]
    Empty,
    #[error("o desenho ficou detalhado demais para cortar: aumente o tamanho das manchas ignoradas ou a suavidade")]
    TooDetailed,
    #[error("{0}")]
    Image(String),
}

pub fn trace(shape: &Shape, o: TraceOptions) -> Result<Traced, TraceError> {
    let img = shape.image.as_ref().ok_or(TraceError::NotAnImage)?;
    if !(0.0..=MAX_SMOOTH).contains(&o.smooth) || !(0.0..=MAX_SPECK_MM).contains(&o.speck_mm) || o.threshold_pct.is_some_and(|t| !(0.0..=100.0).contains(&t)) {
        return Err(TraceError::BadOptions);
    }
    let px = img.adjusted_pixels().map_err(TraceError::Image)?;
    let pct = o.threshold_pct.unwrap_or_else(|| auto_threshold(&px));
    let (w, h) = (img.width_px as usize, img.height_px as usize);
    let raw = contours(&px, w, h, pct * 2.55, o.light);

    let [a, b, c, d, e, f] = shape.transform;
    let (kx, ky) = (img.width_mm / w as f64, img.height_mm / h as f64);
    let px_area = (a * d - b * c).abs() * kx * ky;
    // tolerância em pixels: 0,02 mm no material, sem passar de um quarto de pixel
    let tol = (SIMPLIFY_MM / px_area.sqrt().max(1e-9)).clamp(0.02, 0.25);
    let min_area = o.speck_mm * o.speck_mm;

    let (mut pieces, mut points, mut polylines) = (0, 0, Vec::new());
    for ring in raw {
        let area = signed_area(&ring);
        if area.abs() * px_area < min_area.max(1e-6) {
            continue;
        }
        let line = simplify(&smooth(ring, o.smooth * 0.4), tol);
        if line.len() < 3 {
            continue;
        }
        points += line.len();
        if points > MAX_POINTS {
            return Err(TraceError::TooDetailed);
        }
        pieces += (area > 0.0) as usize;
        let points = line.into_iter().map(|p| (p.x * kx, p.y * ky)).map(|(x, y)| Pt::new(a * x + c * y + e, b * x + d * y + f)).collect();
        polylines.push(Polyline { points, closed: true });
    }
    if polylines.is_empty() {
        return Err(TraceError::Empty);
    }
    Ok(Traced { polylines, pieces, threshold_pct: pct })
}

/// Método de Otsu: separa a imagem em dois grupos de tom e fica no meio entre as médias deles. Em %, arredondado.
fn auto_threshold(px: &[u8]) -> f64 {
    let mut hist = [0f64; 256];
    px.iter().for_each(|&p| hist[p as usize] += 1.0);
    let total = px.len() as f64;
    let sum: f64 = hist.iter().enumerate().map(|(i, n)| i as f64 * n).sum();
    let (mut n0, mut s0, mut best, mut middle) = (0.0, 0.0, 0.0, 127.5);
    for t in 0..255 {
        n0 += hist[t];
        s0 += t as f64 * hist[t];
        if n0 == 0.0 || n0 == total {
            continue;
        }
        let (dark, light) = (s0 / n0, (sum - s0) / (total - n0));
        let v = n0 * (total - n0) * (light - dark).powi(2);
        if v > best {
            (best, middle) = (v, (dark + light) / 2.0);
        }
    }
    (middle / 2.55).round().clamp(1.0, 99.0)
}

/// Linhas onde o tom cruza `limit`, em pixels. Mancha tem área positiva; furo, negativa.
fn contours(px: &[u8], w: usize, h: usize, limit: f64, light: bool) -> Vec<Vec<Pt>> {
    // uma moldura de um pixel "de fora" faz todo contorno fechar
    let (gw, gh) = (w + 2, h + 2);
    let blank = if light { 0.0 } else { 255.0 };
    // positivo = dentro
    let val = |x: usize, y: usize| {
        let v = if x == 0 || y == 0 || x > w || y > h { blank } else { px[(y - 1) * w + x - 1] as f64 };
        let d = if light { v - limit } else { limit - v };
        if x == 0 || y == 0 || x > w || y > h { d.min(-1e-6) } else { d }
    };
    // Cada lado entre dois pixels vizinhos é cruzado por no máximo uma linha.
    // Lado 2i: do ponto i ao da direita; 2i + 1: do ponto i ao de baixo.
    const NONE: u32 = u32::MAX;
    let mut next = vec![NONE; 2 * gw * gh];
    for y in 0..gh - 1 {
        for x in 0..gw - 1 {
            let v = [val(x, y), val(x + 1, y), val(x + 1, y + 1), val(x, y + 1)];
            let inside = v.map(|q| q > 0.0);
            if inside == [true; 4] || inside == [false; 4] {
                continue;
            }
            let i = y * gw + x;
            let sides = [2 * i, 2 * (i + 1) + 1, 2 * (i + gw), 2 * i + 1];
            // com dois cantos opostos dentro, a média diz se eles se ligam
            let joined = v.iter().sum::<f64>() > 0.0;
            for s in 0..4 {
                if !(inside[s] && !inside[(s + 1) % 4]) {
                    continue; // só os lados por onde se sai da mancha
                }
                let enters = |q: usize| !inside[q] && inside[(q + 1) % 4];
                let to = if joined { (1..4).map(|k| (s + k) % 4).find(|&q| enters(q)) } else { (1..4).map(|k| (s + 4 - k) % 4).find(|&q| enters(q)) };
                next[sides[s]] = sides[to.expect("quem sai da mancha volta a entrar")] as u32;
            }
        }
    }
    let point = |side: usize| {
        let (x, y) = ((side / 2) % gw, side / 2 / gw);
        let (dx, dy) = if side.is_multiple_of(2) { (1, 0) } else { (0, 1) };
        let (p, q) = (val(x, y), val(x + dx, y + dy));
        let t = (p / (p - q)).clamp(0.0, 1.0);
        // o ponto (1, 1) da grade é o centro do primeiro pixel
        Pt::new((x as f64 - 0.5 + dx as f64 * t).clamp(0.0, w as f64), (y as f64 - 0.5 + dy as f64 * t).clamp(0.0, h as f64))
    };
    let mut out = Vec::new();
    for start in 0..next.len() {
        if next[start] == NONE {
            continue;
        }
        let (mut ring, mut at) = (Vec::new(), start);
        while next[at] != NONE {
            ring.push(point(at));
            at = std::mem::replace(&mut next[at], NONE) as usize;
        }
        ring.dedup_by(|a, b| a.dist(*b) < 1e-6);
        if ring.len() >= 3 {
            out.push(ring);
        }
    }
    out
}

fn signed_area(r: &[Pt]) -> f64 {
    (0..r.len()).map(|i| (r[i], r[(i + 1) % r.len()])).map(|(a, b)| a.x * b.y - b.x * a.y).sum::<f64>() / 2.0
}

/// Alisa o contorno (média gaussiana de `sigma` pixels) sem arredondar os cantos.
fn smooth(ring: Vec<Pt>, sigma: f64) -> Vec<Pt> {
    let r = resample(&ring);
    let n = r.len();
    let len = n as f64 * STEP_PX;
    // em contornos pequenos alisa menos, para não encolher
    let sigma = sigma.min(len / 20.0) / STEP_PX;
    if sigma < 0.2 || n < 12 {
        return ring;
    }
    let half = (3.0 * sigma).ceil() as isize;
    let kernel: Vec<f64> = (-half..=half).map(|k| (-(k * k) as f64 / (2.0 * sigma * sigma)).exp()).collect();
    let total: f64 = kernel.iter().sum();
    let blur = |get: &dyn Fn(isize) -> Pt, i: isize| {
        let (mut x, mut y) = (0.0, 0.0);
        for (g, k) in kernel.iter().zip(-half..) {
            let p = get(i + k);
            x += p.x * g;
            y += p.y * g;
        }
        Pt::new(x / total, y / total)
    };
    let corners = corners(&r);
    if corners.is_empty() {
        let get = |i: isize| r[i.rem_euclid(n as isize) as usize];
        return (0..n as isize).map(|i| blur(&get, i)).collect();
    }
    let mut out = Vec::with_capacity(n);
    for (c, &(i, from)) in corners.iter().enumerate() {
        let (j, to) = corners[(c + 1) % corners.len()];
        let gap = if j > i { j - i } else { j + n - i };
        // o pedaço entre dois cantos, sem o chanfro que os pixels deixam ao lado deles
        let cut = ((1.0 / STEP_PX) as usize).min(gap.saturating_sub(1) / 2);
        let mut s = vec![from];
        s.extend((i + cut..=i + gap - cut).map(|k| r[k % n]));
        s.push(to);
        let last = s.len() as isize - 1;
        // depois das pontas a linha continua espelhada: a ponta não sai do lugar
        let get = |k: isize| {
            if k < 0 {
                let q = s[(-k).min(last) as usize];
                Pt::new(2.0 * from.x - q.x, 2.0 * from.y - q.y)
            } else if k > last {
                let q = s[(2 * last - k).max(0) as usize];
                Pt::new(2.0 * to.x - q.x, 2.0 * to.y - q.y)
            } else {
                s[k as usize]
            }
        };
        out.push(from);
        out.extend((1..last).map(|k| blur(&get, k)));
    }
    out
}

fn resample(ring: &[Pt]) -> Vec<Pt> {
    let n = ring.len();
    let len: f64 = (0..n).map(|i| ring[i].dist(ring[(i + 1) % n])).sum();
    let count = (len / STEP_PX).round().max(3.0) as usize;
    let step = len / count as f64;
    let (mut out, mut walked) = (Vec::with_capacity(count), 0.0);
    for i in 0..n {
        let (a, b) = (ring[i], ring[(i + 1) % n]);
        let d = a.dist(b);
        while out.len() < count && out.len() as f64 * step <= walked + d {
            let t = if d > 0.0 { (out.len() as f64 * step - walked) / d } else { 0.0 };
            out.push(Pt::new(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
        }
        walked += d;
    }
    out
}

/// Índice de cada canto e onde ele fica: no encontro das duas linhas que chegam nele.
fn corners(r: &[Pt]) -> Vec<(usize, Pt)> {
    let n = r.len();
    // braço de 4 pixels para olhar a virada; menor em contornos pequenos, senão uma bolinha viraria polígono
    let k = ((4.0 / STEP_PX) as usize).min(n / 12);
    if k < 3 {
        return Vec::new();
    }
    let at = |i: usize, d: isize| r[(i as isize + d).rem_euclid(n as isize) as usize];
    let turn: Vec<f64> = (0..n)
        .map(|i| {
            let (a, b, c) = (at(i, -(k as isize)), r[i], at(i, k as isize));
            let (u, v) = ((b.x - a.x, b.y - a.y), (c.x - b.x, c.y - b.y));
            (u.0 * v.1 - u.1 * v.0).atan2(u.0 * v.0 + u.1 * v.1).abs()
        })
        .collect();
    let is_corner = |i: usize| {
        turn[i] > CORNER_RAD
            && (1..=k).all(|d| turn[i] > turn[(i + n - d) % n] || (turn[i] == turn[(i + n - d) % n]) && i > (i + n - d) % n)
            && (1..=k).all(|d| turn[i] > turn[(i + d) % n] || (turn[i] == turn[(i + d) % n]) && i > (i + d) % n)
    };
    (0..n)
        .filter(|&i| is_corner(i))
        .map(|i| {
            let (far, near) = (k as isize, (k as isize / 3).max(1));
            let (a0, a1, b0, b1) = (at(i, -far), at(i, -near), at(i, far), at(i, near));
            let (u, v) = ((a1.x - a0.x, a1.y - a0.y), (b1.x - b0.x, b1.y - b0.y));
            let det = u.0 * v.1 - u.1 * v.0;
            let t = ((b0.x - a0.x) * v.1 - (b0.y - a0.y) * v.0) / det;
            let p = Pt::new(a0.x + u.0 * t, a0.y + u.1 * t);
            // longe demais não é o chanfro dos pixels: o canto é redondo mesmo
            (i, if t.is_finite() && p.dist(r[i]) <= 1.0 { p } else { r[i] })
        })
        .collect()
}

/// Douglas-Peucker num contorno fechado.
fn simplify(r: &[Pt], tol: f64) -> Vec<Pt> {
    let n = r.len();
    let far = (0..n).max_by(|&a, &b| r[a].dist(r[0]).total_cmp(&r[b].dist(r[0]))).unwrap_or(0);
    let mut keep = vec![false; n + 1];
    keep[0] = true;
    keep[far] = true;
    let mut todo = vec![(0, far), (far, n)];
    while let Some((i, j)) = todo.pop() {
        let (a, b) = (r[i], r[j % n]);
        let (dx, dy) = (b.x - a.x, b.y - a.y);
        let len2 = dx * dx + dy * dy;
        let off = |p: Pt| {
            let t = if len2 > 0.0 { (((p.x - a.x) * dx + (p.y - a.y) * dy) / len2).clamp(0.0, 1.0) } else { 0.0 };
            p.dist(Pt::new(a.x + dx * t, a.y + dy * t))
        };
        let Some((k, d)) = (i + 1..j).map(|k| (k, off(r[k]))).max_by(|a, b| a.1.total_cmp(&b.1)) else { continue };
        if d > tol {
            keep[k] = true;
            todo.extend([(i, k), (k, j)]);
        }
    }
    (0..n).filter(|&i| keep[i]).map(|i| r[i]).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::Bounds;
    use crate::model::{ImageAdjust, ImageData};

    /// 1 pixel = 0,1 mm. `f` diz quanto de tinta (0 a 1) há em cada ponto; cada pixel tira a média de 8 × 8 pontos.
    fn image(w: u32, h: u32, ink: (u8, u8), f: impl Fn(f64, f64) -> bool) -> Shape {
        let mut px = Vec::new();
        for y in 0..h {
            for x in 0..w {
                let n = (0..64).filter(|k| f(x as f64 + ((k % 8) as f64 + 0.5) / 8.0, y as f64 + ((k / 8) as f64 + 0.5) / 8.0)).count() as f64 / 64.0;
                px.push((ink.1 as f64 + (ink.0 as f64 - ink.1 as f64) * n).round() as u8);
            }
        }
        let d = ImageData::new(w, h, w as f64 / 10.0, h as f64 / 10.0, &px);
        Shape { id: "i".into(), layer: 0, transform: [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], polylines: vec![d.outline()], hidden: false, image: Some(d), text: None, group: None, bridges: Vec::new(), measure: false }
    }
    const OPT: TraceOptions = TraceOptions { threshold_pct: None, light: false, smooth: 3.0, speck_mm: 0.3 };
    const BLACK: (u8, u8) = (0, 255);
    fn disc(x: f64, y: f64, cx: f64, cy: f64, r: f64) -> bool {
        (x - cx).hypot(y - cy) < r
    }
    fn bounds(t: &Traced) -> Bounds {
        t.polylines.iter().filter_map(|p| p.bounds()).reduce(Bounds::union).unwrap()
    }

    #[test]
    fn circle_comes_out_round_and_the_right_size() {
        for r in [4.0, 20.0, 80.0] {
            let t = trace(&image(200, 200, BLACK, |x, y| disc(x, y, 100.0, 100.0, r)), OPT).unwrap();
            assert_eq!((t.pieces, t.polylines.len()), (1, 1));
            // numa bolinha os pixels da borda pesam no tom achado; o que importa é o tamanho sair certo
            assert!((t.threshold_pct - 50.0).abs() <= if r < 10.0 { 5.0 } else { 1.0 }, "{}", t.threshold_pct);
            for p in &t.polylines[0].points {
                let got = p.dist(Pt::new(10.0, 10.0)) * 10.0;
                assert!((got - r).abs() < 0.3, "raio {r}: {got}");
            }
        }
    }

    #[test]
    fn square_keeps_sharp_corners_and_few_points() {
        for angle in [0.0f64, 0.3] {
            let (s, c) = angle.sin_cos();
            let img = image(200, 200, BLACK, |x, y| {
                let (u, v) = (x - 100.0, y - 100.0);
                (u * c + v * s).abs() < 50.0 && (v * c - u * s).abs() < 50.0
            });
            let t = trace(&img, OPT).unwrap();
            let pts = &t.polylines[0].points;
            assert!(pts.len() <= 16, "{} pontos", pts.len());
            for (u, v) in [(-50.0, -50.0), (50.0, -50.0), (50.0, 50.0), (-50.0, 50.0)] {
                let want = Pt::new((100.0 + u * c - v * s) / 10.0, (100.0 + u * s + v * c) / 10.0);
                let near = pts.iter().map(|p| p.dist(want)).fold(f64::MAX, f64::min);
                assert!(near < 0.04, "canto a {near} mm (ângulo {angle})");
            }
        }
    }

    #[test]
    fn ring_has_a_hole_and_specks_are_ignored() {
        let img = image(200, 100, BLACK, |x, y| (disc(x, y, 50.0, 50.0, 40.0) && !disc(x, y, 50.0, 50.0, 20.0)) || disc(x, y, 150.0, 50.0, 1.4));
        let t = trace(&img, OPT).unwrap();
        assert_eq!((t.pieces, t.polylines.len()), (1, 2));
        let a: Vec<f64> = t.polylines.iter().map(|p| signed_area(&p.points)).collect();
        assert!(a[0] * a[1] < 0.0, "o furo gira ao contrário: {a:?}");
        let all = trace(&img, TraceOptions { speck_mm: 0.0, ..OPT }).unwrap();
        assert_eq!((all.pieces, all.polylines.len()), (2, 3));
    }

    #[test]
    fn faint_logo_is_found_alone_and_light_parts_can_be_traced() {
        // amarelo claro no branco: metade da escala não acharia nada
        let faint = image(100, 100, (200, 255), |x, y| disc(x, y, 50.0, 50.0, 30.0));
        let t = trace(&faint, OPT).unwrap();
        assert!((80.0..=99.0).contains(&t.threshold_pct), "{}", t.threshold_pct);
        assert!((bounds(&t).width() - 6.0).abs() < 0.05);
        assert_eq!(trace(&faint, TraceOptions { threshold_pct: Some(50.0), ..OPT }), Err(TraceError::Empty));
        // branco no preto: as partes claras são o disco; as escuras, a folha com um furo
        let inv = image(100, 100, (255, 0), |x, y| disc(x, y, 50.0, 50.0, 30.0));
        let l = trace(&inv, TraceOptions { light: true, ..OPT }).unwrap();
        assert!(l.polylines.len() == 1 && (bounds(&l).width() - 6.0).abs() < 0.05);
        let sheet = trace(&inv, OPT).unwrap();
        assert!(sheet.polylines.len() == 2 && (bounds(&sheet).width() - 10.0).abs() < 0.05);
    }

    #[test]
    fn follows_the_shape_transform_and_the_image_adjustments() {
        let mut s = image(100, 50, BLACK, |x, y| x > 20.0 && x < 60.0 && y > 10.0 && y < 30.0);
        s.transform = [0.0, 2.0, -2.0, 0.0, 100.0, 40.0]; // 90° e o dobro do tamanho
        let b = bounds(&trace(&s, OPT).unwrap());
        for (got, want) in [(b.min.x, 94.0), (b.max.x, 98.0), (b.min.y, 44.0), (b.max.y, 52.0)] {
            assert!((got - want).abs() < 0.03, "{got} e {want}");
        }
        s.image.as_mut().unwrap().adjust = Some(ImageAdjust { brightness: 0.0, contrast: 0.0, gamma: 1.0, invert: true });
        assert_eq!(trace(&s, OPT).unwrap().polylines.len(), 2); // no negativo, a folha com um furo
    }

    #[test]
    fn hard_pixels_diagonals_and_edges() {
        // xadrez de 2 × 2 blocos: os dois pretos se tocam só na quina, e tudo fecha na borda da imagem
        let img = image(40, 40, BLACK, |x, y| (x < 20.0) == (y < 20.0));
        let t = trace(&img, OPT).unwrap();
        let area: f64 = t.polylines.iter().map(|p| signed_area(&p.points)).sum();
        assert!((area - 8.0).abs() < 0.1, "{area}");
        let b = bounds(&t);
        assert!(b.min.x >= 0.0 && b.max.x <= 4.0 && b.width() > 3.95);
        // sem suavidade segue os pixels
        assert!(trace(&img, TraceOptions { smooth: 0.0, ..OPT }).is_ok());
    }

    #[test]
    fn refuses_what_it_cannot_trace() {
        let blank = image(20, 20, BLACK, |_, _| false);
        assert_eq!(trace(&blank, OPT), Err(TraceError::Empty));
        assert_eq!(trace(&blank, TraceOptions { smooth: f64::NAN, ..OPT }), Err(TraceError::BadOptions));
        let mut line = blank;
        line.image = None;
        assert_eq!(trace(&line, OPT), Err(TraceError::NotAnImage));
        // chuvisco: um contorno por pixel
        let noise = image(400, 400, BLACK, |x, y| (x as u32 + y as u32).is_multiple_of(2));
        assert_eq!(trace(&noise, TraceOptions { speck_mm: 0.0, threshold_pct: Some(45.0), ..OPT }), Err(TraceError::TooDetailed));
    }
}
