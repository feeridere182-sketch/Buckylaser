//! Começar no meio: tira do plano o que já foi cortado, para retomar um trabalho interrompido.
//! O ponto é dado em fração do comprimento cortado (0 = começo, 1 = fim).

use crate::geom::Pt;
use crate::model::Device;
use crate::plan::{stats, CutBlock, Plan};

/// Linhas que o GRBL confirma antes de executar: o planejador guarda umas 15 e a porta mais algumas.
const AHEAD: usize = 20;

/// Deixa só o que vem depois de `from` (0 a 1). `bounds` e os avisos continuam os do trabalho
/// inteiro: é por eles que a posição na máquina é calculada, e ela não pode mudar.
pub fn skip(plan: &mut Plan, dev: &Device, from: f64) {
    if !(from > 0.0) || plan.blocks.is_empty() {
        return;
    }
    let mut left = plan.cut_mm * from.min(1.0);
    let mut out: Vec<CutBlock> = Vec::new();
    for b in std::mem::take(&mut plan.blocks) {
        let len = b.lengths().0;
        if left <= 1e-9 {
            out.push(b);
        } else if left < len - 1e-9 {
            out.push(tail(b, left));
            left = 0.0;
        } else {
            left -= len;
        }
    }
    // no preview, a imagem que já passou some; a que está no meio perde as linhas feitas
    plan.rasters.retain_mut(|r| {
        let mut rows = out.iter().filter(|b| b.raster && b.layer == r.layer).filter_map(|b| b.path.start()).filter(|p| {
            let (w, h) = (r.cols as f64 * r.cell_mm, r.rows as f64 * r.cell_mm);
            p.x >= r.x - 1e-6 && p.x <= r.x + w + 1e-6 && p.y >= r.y - 1e-6 && p.y <= r.y + h + 1e-6
        });
        // se ainda há outra passada inteira pela frente, a imagem toda vai aparecer
        match rows.by_ref().map(|p| p.y).reduce(f64::min) {
            Some(y) => {
                r.clear_rows(((y - r.y) / r.cell_mm).floor().max(0.0) as usize);
                true
            }
            None => false,
        }
    });
    plan.blocks = out;
    (plan.cut_mm, plan.rapid_mm, plan.est_seconds) = stats(&plan.blocks, dev);
}

/// O bloco sem os primeiros `mm` cortados.
fn tail(mut b: CutBlock, mm: f64) -> CutBlock {
    if !b.fill {
        let len = b.path.length();
        b.path = crate::dash::Track::new(&b.path).slice(mm, len);
        return b;
    }
    let mut left = mm;
    let mut k = 0;
    let pairs: Vec<(Pt, Pt)> = b.path.points.chunks_exact(2).map(|c| (c[0], c[1])).collect();
    while k < pairs.len() && left >= pairs[k].0.dist(pairs[k].1) - 1e-9 {
        left -= pairs[k].0.dist(pairs[k].1);
        k += 1;
    }
    // recomeça a linha do preenchimento desde o começo dela: emendar no meio deixaria uma marca
    b.path.points.drain(..k * 2);
    if !b.pair_power.is_empty() {
        b.pair_power.drain(..k);
    }
    b
}

/// Que fração do corte já tinha saído quando `line` linhas do GCode foram confirmadas. Fica um
/// pouco antes do ponto real, porque a máquina confirma linhas que ainda não executou.
pub fn fraction_at_line(plan: &Plan, dev: &Device, line: usize) -> f64 {
    if !(plan.cut_mm > 0.0) {
        return 0.0;
    }
    // comentários não são enviados, então não contam
    let header = crate::gcode::header(plan, dev).iter().filter(|l| crate::grbl::machine::clean_line(l).is_some()).count();
    let mut n = line.saturating_sub(AHEAD).saturating_sub(header);
    let (mut done, mut air) = (0.0, false);
    for b in plan.blocks.iter().filter(|b| b.path.points.len() >= 2) {
        let before = 1 + usize::from(b.air != air);
        air = b.air;
        let lines = crate::gcode::block_lines(b, dev);
        if n >= before + lines {
            n -= before + lines;
            done += b.lengths().0;
            continue;
        }
        let inside = n.saturating_sub(before + 1);
        let p = &b.path.points;
        done += if b.fill {
            // linhas por trecho variam pouco: a proporção basta, e o corte recomeça num início de linha
            b.lengths().0 * inside as f64 / lines as f64
        } else {
            (0..inside.min(p.len())).map(|i| p[i].dist(p[(i + 1) % p.len()])).sum()
        };
        break;
    }
    (done / plan.cut_mm).clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::Polyline;
    use crate::model::{Layer, LayerMode, ProjectSnapshot, Shape, IDENTITY};
    use crate::plan::plan;

    fn project(mode: LayerMode) -> ProjectSnapshot {
        let sq = |x: f64| Polyline { points: vec![Pt::new(x, 0.0), Pt::new(x + 10.0, 0.0), Pt::new(x + 10.0, 10.0), Pt::new(x, 10.0)], closed: true };
        let mut l = Layer::new(0);
        l.mode = mode;
        l.cut.interval_mm = 1.0;
        ProjectSnapshot {
            layers: vec![l],
            shapes: vec![Shape { id: "a".into(), layer: 0, transform: IDENTITY, polylines: vec![sq(0.0), sq(50.0)], hidden: false, image: None, text: None, group: None, bridges: Vec::new(), measure: false }],
        }
    }

    #[test]
    fn skipping_cuts_the_path_exactly_and_keeps_the_bounds() {
        let dev = Device::new_default("t", 300.0, 300.0);
        let full = plan(&project(LayerMode::Line), &dev);
        let mut p = full.clone();
        skip(&mut p, &dev, 0.0);
        assert_eq!(p, full);
        // 80 mm no total; 1/8 = 10 mm = o primeiro lado do primeiro quadrado
        skip(&mut p, &dev, 0.125);
        assert_eq!(p.blocks.len(), 2);
        assert!((p.cut_mm - 70.0).abs() < 1e-9);
        assert_eq!(p.blocks[0].path.points[0], full.blocks[0].path.points[1]);
        assert_eq!(p.blocks[0].path.points.last(), full.blocks[0].path.points.first());
        assert_eq!(p.bounds, full.bounds);
        assert!(p.est_seconds < full.est_seconds);
        let mut end = full.clone();
        skip(&mut end, &dev, 1.0);
        assert!(end.blocks.is_empty());
    }

    #[test]
    fn fills_resume_at_the_start_of_a_line() {
        let dev = Device::new_default("t", 300.0, 300.0);
        let full = plan(&project(LayerMode::Fill), &dev);
        let mut p = full.clone();
        skip(&mut p, &dev, 0.225); // 45 de 200 mm: no meio da 5ª linha
        assert!((p.cut_mm - 160.0).abs() < 1e-9, "{}", p.cut_mm);
        assert_eq!(p.blocks[0].path.points[0], full.blocks[0].path.points[8]);
    }

    #[test]
    fn an_interrupted_line_maps_to_a_point_already_cut() {
        for mode in [LayerMode::Line, LayerMode::Fill] {
            let mut proj = project(mode);
            proj.layers[0].cut.passes = 5;
            let dev = Device { start_gcode: "G4 P1\nG4 P1".into(), ..Device::new_default("t", 300.0, 300.0) };
            let p = plan(&proj, &dev);
            let g: Vec<String> = crate::gcode::generate(&p, &dev).iter().filter_map(|l| crate::grbl::machine::clean_line(l)).collect();
            assert_eq!(fraction_at_line(&p, &dev, 0), 0.0);
            let mut last = 0.0;
            for line in 0..=g.len() {
                let f = fraction_at_line(&p, &dev, line);
                assert!(f >= last, "andou para trás na linha {line}");
                last = f;
                // o que as linhas confirmadas cortam de verdade: soma dos G1 acesos
                let (mut at, mut cut) = (Pt::new(0.0, 0.0), 0.0);
                for l in &g[..line] {
                    let val = |k: char| l.split(' ').find_map(|w| w.strip_prefix(k)?.parse::<f64>().ok());
                    if let (Some(x), Some(y)) = (val('X'), val('Y')) {
                        let q = Pt::new(x, y);
                        if l.starts_with("G1") {
                            cut += at.dist(q);
                        }
                        at = q;
                    }
                }
                assert!(f * p.cut_mm <= cut + 1e-6, "linha {line}: {} de {cut}", f * p.cut_mm);
            }
            assert!(last > 0.5);
        }
    }
}
