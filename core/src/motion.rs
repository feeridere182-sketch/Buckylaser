//! Tempo de um caminho com aceleração, do jeito que o planejador do GRBL trabalha:
//! cada trecho acelera e freia em trapézio; nas junções a velocidade cai só o que o
//! ângulo pede (desvio de junção, `$11`); o caminho começa e termina parado.
//!
//! É uma estimativa: o GRBL planeja com um buffer limitado e arredonda algumas contas,
//! mas a diferença para o real fica pequena perto da que existe quando se ignora a aceleração.

use crate::geom::Pt;

/// Desvio de junção padrão do GRBL (`$11`), em mm.
pub const JUNCTION_DEVIATION_MM: f64 = 0.01;

#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// Aceleração de cada eixo, mm/s² (X e Y iguais: o menor de $120 e $121).
    pub accel_mm_s2: f64,
    /// Velocidade máxima de cada eixo, mm/s ($110/$111): é a dos deslocamentos G0.
    pub max_rate_mm_s: f64,
    pub junction_deviation_mm: f64,
}

/// Um trecho reto, com a velocidade pedida (o F do GCode, em mm/s; `None` = deslocamento G0).
#[derive(Debug, Clone, Copy)]
pub struct Move {
    pub from: Pt,
    pub to: Pt,
    pub feed_mm_s: Option<f64>,
}

struct Seg {
    len: f64,
    ux: f64,
    uy: f64,
    v2_max: f64,
    accel: f64,
}

/// Segundos para percorrer os trechos em sequência, saindo e chegando parado.
pub fn path_seconds(moves: &[Move], lim: &Limits) -> f64 {
    path_times(moves, lim).iter().sum()
}

/// Segundos de cada trecho, na mesma ordem (0 para trecho sem comprimento).
pub fn path_times(moves: &[Move], lim: &Limits) -> Vec<f64> {
    let mut out = vec![0.0; moves.len()];
    let (at, segs): (Vec<usize>, Vec<Seg>) = moves
        .iter()
        .enumerate()
        .filter_map(|(k, m)| {
            let (dx, dy) = (m.to.x - m.from.x, m.to.y - m.from.y);
            let len = dx.hypot(dy);
            if !(len > 1e-9) {
                return None;
            }
            let (ux, uy) = (dx / len, dy / len);
            // como no GRBL: cada eixo tem o próprio limite, então na diagonal o vetor pode ir além
            let worst = ux.abs().max(uy.abs());
            let axis_rate = lim.max_rate_mm_s / worst;
            let v = m.feed_mm_s.map_or(axis_rate, |f| f.min(axis_rate));
            Some((k, Seg { len, ux, uy, v2_max: v * v, accel: lim.accel_mm_s2 / worst }))
        })
        .unzip();
    let n = segs.len();
    if n == 0 {
        return out;
    }
    // velocidade² permitida em cada nó (n + 1 nós; o primeiro e o último parados)
    let mut v2 = vec![0.0; n + 1];
    for i in 1..n {
        let (a, b) = (&segs[i - 1], &segs[i]);
        v2[i] = junction_v2(a, b, lim.junction_deviation_mm).min(a.v2_max).min(b.v2_max);
    }
    for i in (0..n).rev() {
        v2[i] = v2[i].min(v2[i + 1] + 2.0 * segs[i].accel * segs[i].len);
    }
    for i in 0..n {
        v2[i + 1] = v2[i + 1].min(v2[i] + 2.0 * segs[i].accel * segs[i].len);
    }
    for (i, s) in segs.iter().enumerate() {
        out[at[i]] = trapezoid(s.len, v2[i], v2[i + 1], s.v2_max, s.accel);
    }
    out
}

/// Velocidade² máxima na junção de dois trechos (fórmula do desvio de junção do GRBL).
fn junction_v2(a: &Seg, b: &Seg, deviation: f64) -> f64 {
    let cos = -(a.ux * b.ux + a.uy * b.uy);
    if cos > 0.999_999 {
        return 0.0; // volta para trás: para
    }
    if cos < -0.999_999 {
        return f64::INFINITY; // reto: não freia
    }
    let sin_half = (0.5 * (1.0 - cos)).sqrt();
    a.accel.min(b.accel) * deviation * sin_half / (1.0 - sin_half)
}

/// Tempo de um trecho que entra com v0², sai com v1², não passa de vmax² e acelera/freia com `a`.
fn trapezoid(len: f64, v0_2: f64, v1_2: f64, vmax_2: f64, a: f64) -> f64 {
    let (v0, v1, vmax) = (v0_2.sqrt(), v1_2.sqrt(), vmax_2.sqrt());
    let d_up = (vmax_2 - v0_2).max(0.0) / (2.0 * a);
    let d_down = (vmax_2 - v1_2).max(0.0) / (2.0 * a);
    if d_up + d_down <= len {
        (vmax - v0) / a + (vmax - v1) / a + (len - d_up - d_down) / vmax
    } else {
        // não chega na velocidade pedida: sobe até o pico e já desce
        let peak = ((2.0 * a * len + v0_2 + v1_2) / 2.0).sqrt();
        (peak - v0).max(0.0) / a + (peak - v1).max(0.0) / a
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIM: Limits = Limits { accel_mm_s2: 1000.0, max_rate_mm_s: 100.0, junction_deviation_mm: JUNCTION_DEVIATION_MM };
    fn cut(a: (f64, f64), b: (f64, f64), f: f64) -> Move {
        Move { from: Pt::new(a.0, a.1), to: Pt::new(b.0, b.1), feed_mm_s: Some(f) }
    }

    #[test]
    fn a_long_line_pays_only_the_ramps() {
        // 50 mm/s, 1000 mm/s²: 1,25 mm para subir e para descer, 97,5 mm em cruzeiro
        let t = path_seconds(&[cut((0.0, 0.0), (100.0, 0.0), 50.0)], &LIM);
        assert!((t - (0.05 + 0.05 + 97.5 / 50.0)).abs() < 1e-9, "{t}");
    }

    #[test]
    fn a_short_line_never_reaches_the_speed() {
        let t = path_seconds(&[cut((0.0, 0.0), (1.0, 0.0), 50.0)], &LIM);
        let peak = (1000.0f64 * 1.0).sqrt();
        assert!((t - 2.0 * peak / 1000.0).abs() < 1e-9, "{t}");
    }

    #[test]
    fn splitting_a_straight_line_changes_nothing() {
        let one = path_seconds(&[cut((0.0, 0.0), (100.0, 0.0), 50.0)], &LIM);
        let parts: Vec<Move> = (0..10).map(|i| cut((i as f64 * 10.0, 0.0), ((i + 1) as f64 * 10.0, 0.0), 50.0)).collect();
        assert!((path_seconds(&parts, &LIM) - one).abs() < 1e-9);
    }

    #[test]
    fn corners_slow_down_but_do_not_stop() {
        let sq = [
            cut((0.0, 0.0), (20.0, 0.0), 50.0),
            cut((20.0, 0.0), (20.0, 20.0), 50.0),
            cut((20.0, 20.0), (0.0, 20.0), 50.0),
            cut((0.0, 20.0), (0.0, 0.0), 50.0),
        ];
        let t = path_seconds(&sq, &LIM);
        let stop_each: f64 = sq.iter().map(|m| path_seconds(&[*m], &LIM)).sum();
        let no_accel = 80.0 / 50.0;
        assert!(t > no_accel && t < stop_each, "{no_accel} < {t} < {stop_each}");
        // um círculo bem dividido quase não freia
        let pts: Vec<Pt> = (0..=360).map(|k| { let a = (k as f64).to_radians(); Pt::new(30.0 * a.cos(), 30.0 * a.sin()) }).collect();
        let circle: Vec<Move> = pts.windows(2).map(|w| Move { from: w[0], to: w[1], feed_mm_s: Some(20.0) }).collect();
        let len: f64 = circle.iter().map(|m| m.from.dist(m.to)).sum();
        let t = path_seconds(&circle, &LIM);
        assert!(t < len / 20.0 * 1.02, "{t} vs {}", len / 20.0);
    }

    #[test]
    fn a_raster_turns_around_at_every_line() {
        // 100 linhas de 10 mm, ida e volta, passo de 0,1 mm, 100 mm/s: as viradas pesam muito
        let mut mv = Vec::new();
        let mut x = 0.0;
        for i in 0..100 {
            let y = i as f64 * 0.1;
            let nx = if x == 0.0 { 10.0 } else { 0.0 };
            mv.push(cut((x, y), (nx, y), 100.0));
            mv.push(cut((nx, y), (nx, y + 0.1), 100.0));
            x = nx;
        }
        mv.pop();
        let t = path_seconds(&mv, &LIM);
        let naive = (100.0 * 10.0 + 99.0 * 0.1) / 100.0;
        assert!(t > naive * 1.4, "{t} vs {naive}");
    }

    #[test]
    fn rapids_use_each_axis_limit() {
        let lim = Limits { accel_mm_s2: 1e9, ..LIM };
        let straight = path_seconds(&[Move { from: Pt::new(0.0, 0.0), to: Pt::new(100.0, 0.0), feed_mm_s: None }], &lim);
        let diag = path_seconds(&[Move { from: Pt::new(0.0, 0.0), to: Pt::new(100.0, 100.0), feed_mm_s: None }], &lim);
        assert!((straight - 1.0).abs() < 1e-3);
        // 141 mm na diagonal, mas cada eixo anda 100 mm no próprio limite: 1 s também
        assert!((diag - 1.0).abs() < 1e-3, "{diag}");
        assert_eq!(path_seconds(&[], &LIM), 0.0);
    }
}
