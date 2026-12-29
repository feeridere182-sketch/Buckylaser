//! Picote e pontes: divide os caminhos de corte em trechos acesos, deixando partes sem cortar.

use crate::geom::{Polyline, Pt};
use crate::model::{CutSetting, MAX_KERF_MM, MAX_TABS, MAX_TAB_MM, PERF_MM};

/// Limite de trechos por operação.
const MAX_PIECES: usize = 200_000;

/// Troca cada caminho pelos trechos que devem ser cortados. Sem picote nem pontes, devolve igual.
/// `bridges`: pontes postas à mão (centro e largura). Um caminho com alguma não ganha as automáticas.
/// None = trechos demais.
pub fn apply(paths: Vec<Polyline>, cut: &CutSetting, bridges: &[(Pt, f64)]) -> Option<Vec<Polyline>> {
    let perf = (PERF_MM.contains(&cut.perf_on_mm) && PERF_MM.contains(&cut.perf_off_mm)).then_some((cut.perf_on_mm, cut.perf_off_mm));
    let tabs = (cut.tab_count > 0 && cut.tab_mm > 0.0 && cut.tab_mm <= MAX_TAB_MM).then_some((cut.tab_count.min(MAX_TABS), cut.tab_mm));
    if perf.is_none() && tabs.is_none() && bridges.is_empty() {
        return Some(paths);
    }
    if let Some((on, off)) = perf {
        if paths.iter().map(|p| p.length()).sum::<f64>() / (on + off) > MAX_PIECES as f64 {
            return None;
        }
    }
    let by_path = assign(&paths, bridges, if (0.0..=MAX_KERF_MM).contains(&cut.kerf_mm) { cut.kerf_mm } else { 0.0 });
    let mut out = Vec::new();
    for (p, mine) in paths.into_iter().zip(by_path) {
        let len = p.length();
        let by_hand = (!mine.is_empty() && mine.iter().map(|b| b.1).sum::<f64>() <= len / 2.0).then(|| between(&mine, len, p.closed));
        // contorno pequeno demais para as pontes fica inteiro: elas passariam de um terço dele
        let t = tabs.filter(|&(n, w)| by_hand.is_none() && p.closed && n as f64 * w <= len / 3.0);
        if !(len > 0.0) || (perf.is_none() && t.is_none() && by_hand.is_none()) {
            out.push(p);
            continue;
        }
        let ring = p.closed && t.is_none() && by_hand.is_none();
        let mut spans: Vec<(f64, f64)> = match t {
            _ if by_hand.is_some() => by_hand.unwrap_or_default(),
            // começa logo depois da primeira ponte e dá a volta: nenhum trecho fica partido no ponto inicial
            Some((n, w)) => {
                let step = len / n as f64;
                (0..n).map(|k| (step * (k as f64 + 0.5) + w / 2.0, step * (k as f64 + 1.5) - w / 2.0)).collect()
            }
            None => vec![(0.0, len)],
        };
        if let Some((on, off)) = perf {
            spans = spans.into_iter().flat_map(|s| perforate(s, on, off, ring)).collect();
        }
        let track = Track::new(&p);
        out.extend(spans.into_iter().filter(|(a, b)| b - a > 1e-6).map(|(a, b)| track.slice(a, b)));
        if out.len() > MAX_PIECES {
            return None;
        }
    }
    Some(out)
}

/// Em que caminho cada ponte cai, e a que distância do começo dele. O caminho pode estar deslocado pela
/// largura do corte, então vale o mais perto; linhas repetidas no mesmo lugar ganham a ponte as duas.
fn assign(paths: &[Polyline], bridges: &[(Pt, f64)], kerf_mm: f64) -> Vec<Vec<(f64, f64)>> {
    let mut out = vec![Vec::new(); paths.len()];
    // meia largura do corte, com folga para os cantos
    let reach = 0.05 + kerf_mm;
    for &(c, w) in bridges {
        let near: Vec<(usize, f64, f64)> = paths
            .iter()
            .enumerate()
            .filter_map(|(k, p)| nearest(p, c).filter(|n| n.0 <= reach).map(|(d, s)| (k, d, s)))
            .collect();
        let best = near.iter().map(|n| n.1).fold(f64::INFINITY, f64::min);
        for (k, d, s) in near {
            if d <= best + 1e-3 {
                out[k].push((s, w));
            }
        }
    }
    out
}

/// (distância até o caminho, posição no caminho) do ponto dele mais perto de `c`.
fn nearest(p: &Polyline, c: Pt) -> Option<(f64, f64)> {
    let n = p.points.len();
    let mut best: Option<(f64, f64)> = None;
    let mut at = 0.0;
    for i in 0..if p.closed && n > 2 { n } else { n.saturating_sub(1) } {
        let (a, b) = (p.points[i], p.points[(i + 1) % n]);
        let len = a.dist(b);
        if len > 0.0 {
            let t = (((c.x - a.x) * (b.x - a.x) + (c.y - a.y) * (b.y - a.y)) / (len * len)).clamp(0.0, 1.0);
            let d = c.dist(Pt::new(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
            if best.is_none_or(|x| d < x.0) {
                best = Some((d, at + t * len));
            }
        }
        at += len;
    }
    best
}

/// O que sobra para cortar entre as pontes. Num laço, o último trecho dá a volta pelo ponto inicial.
fn between(bridges: &[(f64, f64)], len: f64, closed: bool) -> Vec<(f64, f64)> {
    let mut gaps: Vec<(f64, f64)> = bridges.iter().map(|&(s, w)| (s - w / 2.0, s + w / 2.0)).collect();
    gaps.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut spans = Vec::new();
    let mut end = 0.0_f64;
    if closed {
        // começa no fim da primeira ponte; a primeira aparece de novo no fim da volta
        end = gaps[0].1;
        let first = gaps.remove(0);
        // pontes que passam do ponto inicial, depois da volta
        gaps.push((first.0 + len, first.1 + len));
        gaps.sort_by(|a, b| a.0.total_cmp(&b.0));
    }
    for (a, b) in gaps {
        if a > end {
            spans.push((end.max(0.0), a));
        }
        end = end.max(b);
    }
    if !closed && end < len {
        spans.push((end, len));
    }
    spans
}

/// Trechos acesos dentro de um intervalo, esticando ou encolhendo um pouco o picote para caber um número inteiro.
/// Num laço (`ring`) o fim encontra o começo, então termina com vão; numa linha, começa e termina aceso.
fn perforate((a, b): (f64, f64), on: f64, off: f64, ring: bool) -> Vec<(f64, f64)> {
    let len = b - a;
    let total = if ring { len } else { len + off };
    let n = (total / (on + off)).round().max(1.0);
    if n == 1.0 && len <= on + off {
        return vec![(a, b)];
    }
    let k = if ring { len / (n * (on + off)) } else { len / (n * (on + off) - off) };
    (0..n as usize).map(|i| (a + i as f64 * (on + off) * k, a + (i as f64 * (on + off) + on) * k)).collect()
}

/// Um caminho com a distância acumulada de cada ponto; um laço vale por duas voltas.
pub(crate) struct Track {
    points: Vec<Pt>,
    at: Vec<f64>,
}

impl Track {
    pub(crate) fn new(p: &Polyline) -> Track {
        let mut points = p.points.clone();
        if p.closed {
            points.extend_from_slice(&p.points);
            points.push(p.points[0]);
        }
        let mut at = Vec::with_capacity(points.len());
        let mut s = 0.0;
        for (i, q) in points.iter().enumerate() {
            if i > 0 {
                s += points[i - 1].dist(*q);
            }
            at.push(s);
        }
        Track { points, at }
    }
    fn point(&self, s: f64) -> Pt {
        let i = self.at.partition_point(|&v| v < s).clamp(1, self.at.len() - 1);
        let (s0, s1) = (self.at[i - 1], self.at[i]);
        let t = if s1 > s0 { ((s - s0) / (s1 - s0)).clamp(0.0, 1.0) } else { 0.0 };
        let (a, b) = (self.points[i - 1], self.points[i]);
        Pt::new(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
    }
    pub(crate) fn slice(&self, a: f64, b: f64) -> Polyline {
        let mut points = vec![self.point(a)];
        let from = self.at.partition_point(|&v| v <= a + 1e-9);
        let to = self.at.partition_point(|&v| v < b - 1e-9);
        points.extend_from_slice(&self.points[from..to.max(from)]);
        points.push(self.point(b));
        Polyline { points, closed: false }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn square(s: f64) -> Polyline {
        Polyline { points: vec![Pt::new(0.0, 0.0), Pt::new(s, 0.0), Pt::new(s, s), Pt::new(0.0, s)], closed: true }
    }
    fn total(p: &[Polyline]) -> f64 {
        p.iter().map(|p| p.length()).sum()
    }

    #[test]
    fn tabs_leave_exact_gaps_and_small_contours_whole() {
        let cut = CutSetting { tab_count: 4, tab_mm: 1.0, ..Default::default() };
        let out = apply(vec![square(20.0), square(2.0)], &cut, &[]).unwrap();
        // 4 trechos com um canto cada, e o quadradinho de 8 mm inteiro
        assert_eq!(out.len(), 5);
        assert!((total(&out[..4]) - 76.0).abs() < 1e-9);
        assert!(out[..4].iter().all(|p| p.points.len() == 3 && !p.closed), "{out:?}");
        assert!(out[4].closed);
        // o vão entre o fim de um e o começo do outro é a ponte
        for k in 0..4 {
            assert!((out[k].points[2].dist(out[(k + 1) % 4].points[0]) - 1.0).abs() < 1e-9);
        }
    }

    #[test]
    fn hand_bridges_cut_where_they_were_put() {
        let auto = CutSetting { tab_count: 4, tab_mm: 1.0, ..Default::default() };
        let at = |x, y, w| (Pt::new(x, y), w);
        // duas no mesmo quadrado: as automáticas ficam só para o outro
        let far = Polyline { points: square(20.0).points.iter().map(|p| Pt::new(p.x + 50.0, p.y)).collect(), closed: true };
        let out = apply(vec![square(20.0), far], &auto, &[at(5.0, 0.0, 2.0), at(10.0, 20.0, 1.0)]).unwrap();
        assert_eq!(out.len(), 2 + 4);
        assert!((total(&out[..2]) - 77.0).abs() < 1e-9);
        assert_eq!((out[0].points[0], out[0].end().unwrap()), (Pt::new(6.0, 0.0), Pt::new(10.5, 20.0)));
        assert_eq!((out[1].points[0], out[1].end().unwrap()), (Pt::new(9.5, 20.0), Pt::new(4.0, 0.0)));
        // em cima do ponto inicial, e uma dentro da outra
        let plain = CutSetting::default();
        let one = apply(vec![square(20.0)], &plain, &[at(0.0, 0.0, 4.0), at(1.0, 0.0, 1.0)]).unwrap();
        assert_eq!(one.len(), 1);
        assert!((total(&one) - 76.0).abs() < 1e-9, "{one:?}");
        // linha aberta: no meio e na ponta
        let line = Polyline { points: vec![Pt::new(0.0, 0.0), Pt::new(20.0, 0.0)], closed: false };
        let l = apply(vec![line.clone()], &plain, &[at(10.0, 0.0, 2.0), at(0.0, 0.0, 2.0)]).unwrap();
        assert_eq!(l.iter().map(|p| (p.points[0].x, p.points[1].x)).collect::<Vec<_>>(), [(1.0, 9.0), (11.0, 20.0)]);
        // longe de tudo (a linha foi mudada depois) ou grande demais: não faz nada
        assert_eq!(apply(vec![line.clone()], &plain, &[at(10.0, 1.0, 2.0)]).unwrap(), vec![line]);
        assert!(apply(vec![square(2.0)], &plain, &[at(1.0, 0.0, 5.0)]).unwrap()[0].closed);
        // com a linha deslocada pela largura do corte, a ponte vai junto
        let grown = Polyline { points: vec![Pt::new(-0.1, -0.1), Pt::new(20.1, -0.1), Pt::new(20.1, 20.1), Pt::new(-0.1, 20.1)], closed: true };
        let k = apply(vec![grown], &CutSetting { kerf_mm: 0.2, ..Default::default() }, &[at(10.0, 0.0, 2.0)]).unwrap();
        assert!((k[0].points[0].x - 11.0).abs() < 1e-9 && !k[0].closed);
    }

    #[test]
    fn perforation_fits_a_whole_number_of_dashes() {
        let cut = CutSetting { perf_on_mm: 2.0, perf_off_mm: 1.0, ..Default::default() };
        let line = Polyline { points: vec![Pt::new(0.0, 0.0), Pt::new(20.0, 0.0)], closed: false };
        let out = apply(vec![line], &cut, &[]).unwrap();
        assert_eq!(out.len(), 7);
        assert_eq!((out[0].points[0].x, out[6].points[1].x), (0.0, 20.0));
        let ring = apply(vec![square(30.0)], &cut, &[]).unwrap();
        assert_eq!(ring.len(), 40);
        assert!((total(&ring) - 80.0).abs() < 1e-9);
        // só uma das medidas: sem picote
        assert_eq!(apply(vec![square(30.0)], &CutSetting { perf_on_mm: 2.0, ..Default::default() }, &[]).unwrap().len(), 1);
        // trechos demais
        let huge = vec![square(10_000.0); 2];
        assert!(apply(huge, &CutSetting { perf_on_mm: 0.1, perf_off_mm: 0.1, ..Default::default() }, &[]).is_none());
    }

    #[test]
    fn tabs_and_perforation_together_keep_the_tabs() {
        let cut = CutSetting { perf_on_mm: 1.0, perf_off_mm: 0.5, tab_count: 2, tab_mm: 3.0, ..Default::default() };
        let out = apply(vec![square(20.0)], &cut, &[]).unwrap();
        // pontes centradas em 20 e 60 mm do contorno: os cantos (20, 0) e (0, 20)
        for c in [Pt::new(20.0, 0.0), Pt::new(0.0, 20.0)] {
            assert!(out.iter().flat_map(|p| &p.points).all(|q| q.dist(c) > 1.0), "corte em cima da ponte");
        }
    }
}
