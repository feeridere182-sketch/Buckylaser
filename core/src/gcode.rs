//! Geração de GCode para GRBL 1.1 (e compatíveis) a partir de um plano.
//!
//! Regras de segurança desta etapa:
//! - o laser só fica ligado dentro de um bloco de corte (M3/M4 ... M5);
//! - todo deslocamento G0 acontece com S0 e o modo laser do GRBL ($32=1);
//! - com limite de velocidade no aparelho, o deslocamento vai em G1 com S0 e F (o G0 não aceita F);
//! - o arquivo sempre termina com M5 S0, mesmo que o GCode final do aparelho esteja vazio.

use crate::geom::Pt;
use crate::model::{Device, OriginCorner, Placement, PowerMode, StartFrom, FRAMING_POWER_CAP_PCT};
use crate::plan::Plan;

/// Converte coordenadas do projeto (origem em cima à esquerda, Y para baixo)
/// para as coordenadas da máquina, conforme o canto de origem do aparelho.
pub fn to_machine(p: Pt, dev: &Device) -> Pt {
    match dev.origin_corner {
        OriginCorner::FrontLeft => Pt::new(p.x, dev.height_mm - p.y),
        OriginCorner::FrontRight => Pt::new(dev.width_mm - p.x, dev.height_mm - p.y),
        OriginCorner::RearLeft => Pt::new(p.x, p.y),
        OriginCorner::RearRight => Pt::new(dev.width_mm - p.x, p.y),
    }
}

/// Onde fica o zero da máquina, em coordenadas do projeto (de onde a cabeça parte).
pub fn machine_origin_in_project(dev: &Device) -> Pt {
    to_machine(Pt::new(0.0, 0.0), dev) // a conversão é a própria inversa
}

/// Aviso que o plano dá quando a arte sai da área (procurado pela UI e por `job_start`).
pub const OUT_OF_AREA: &str = "sai da área";

/// Desloca o trabalho conforme o Start From. Devolve o deslocamento em coordenadas da máquina
/// e acerta os avisos do plano: fora da área passa a ser medido onde o trabalho vai rodar de verdade.
pub fn place(plan: &mut Plan, dev: &Device, placement: &Placement) -> Result<Pt, String> {
    let Some(b) = plan.bounds else { return Ok(Pt::new(0.0, 0.0)) };
    let offset = match placement.start_from {
        StartFrom::Absolute if dev.active_rotary().is_some() => {
            return Err("Com o rotativo ligado, o trabalho parte da cabeça: em Começar de, escolha a posição atual ou a origem marcada.".into());
        }
        StartFrom::Absolute => Pt::new(0.0, 0.0),
        other => {
            let Some([rx, ry]) = placement.reference else {
                return Err(match other {
                    StartFrom::CurrentPosition => "A posição atual da cabeça ainda não é conhecida. Conecte a máquina e espere o status.".into(),
                    _ => "Ainda não há origem do usuário. Mova a cabeça até o ponto e clique em Marcar origem.".into(),
                });
            };
            let (fx, fy) = placement.anchor.fractions();
            let a = to_machine(Pt::new(b.min.x + fx * (b.max.x - b.min.x), b.min.y + fy * (b.max.y - b.min.y)), dev);
            Pt::new(rx - a.x, ry - a.y)
        }
    };
    if placement.start_from != StartFrom::Absolute {
        plan.warnings.retain(|w| !w.contains(OUT_OF_AREA));
        let (lo, hi) = machine_box(b, dev, offset);
        if let Some(r) = dev.active_rotary() {
            // o Y dá voltas: só a largura tem limite
            let (w, h) = (hi.x - lo.x, hi.y - lo.y);
            if w > dev.width_mm + 1e-6 {
                plan.warnings.push(format!("A arte {OUT_OF_AREA} da máquina: ela tem {w:.0} mm de largura e a máquina, {:.0} mm.", dev.width_mm));
            }
            if h > r.circumference_mm() + 1e-6 {
                plan.warnings.push(format!("A arte tem {h:.1} mm de altura e a volta da peça, {:.1} mm: o fim vai cair por cima do começo.", r.circumference_mm()));
            }
        } else if !dev.has_homing {
            // Sem fim de curso, o zero é onde a cabeça estava ao ligar: posição negativa é normal
            // e ninguém sabe onde ficam as bordas. Só dá para conferir o tamanho.
            let over = plan.blocks.iter().filter(|b| b.fill).map(|b| b.overscan_mm).fold(0.0, f64::max);
            let (w, h) = (hi.x - lo.x, hi.y - lo.y);
            plan.warnings.push(if w > dev.width_mm + 1e-6 || h > dev.height_mm + 1e-6 {
                format!("A arte {OUT_OF_AREA} da máquina: ela tem {w:.0} × {h:.0} mm e a máquina, {:.0} × {:.0} mm.", dev.width_mm, dev.height_mm)
            } else {
                let extra = if over > 0.0 { format!(", mais {} mm de overscan em volta", num(over)) } else { String::new() };
                format!("Esta máquina não tem fim de curso: o app não sabe onde ficam as bordas. Confira na máquina se há {:.0} × {:.0} mm livres a partir da cabeça{extra}.", (w - 0.01).ceil(), (h - 0.01).ceil())
            });
        } else if lo.x < -1e-6 || lo.y < -1e-6 || hi.x > dev.width_mm + 1e-6 || hi.y > dev.height_mm + 1e-6 {
            plan.warnings.push(format!(
                "A arte {OUT_OF_AREA} da máquina a partir desse ponto ({:.0} × {:.0} mm). Mova a cabeça ou troque o ponto de ancoragem.",
                dev.width_mm, dev.height_mm
            ));
        }
    }
    Ok(offset)
}

/// Caixa do trabalho em coordenadas da máquina, já deslocada (canto mínimo, canto máximo).
fn machine_box(b: crate::geom::Bounds, dev: &Device, off: Pt) -> (Pt, Pt) {
    let a = to_machine(b.min, dev);
    let c = to_machine(b.max, dev);
    (
        Pt::new(a.x.min(c.x) + off.x, a.y.min(c.y) + off.y),
        Pt::new(a.x.max(c.x) + off.x, a.y.max(c.y) + off.y),
    )
}

/// Teto da velocidade do enquadramento (6000 mm/min).
const FRAMING_SPEED_CAP_MM_S: f64 = 100.0;

/// GCode do enquadramento: percorre a caixa do trabalho em G1, na velocidade pedida (o G0 iria na
/// máxima da máquina, brusca demais para acompanhar com os olhos). Aceso, usa M3 na potência do
/// perfil, limitada a 5 %. `back`: onde a cabeça termina, para um próximo trabalho "a partir da
/// cabeça" cair no mesmo lugar.
pub fn frame(plan: &Plan, dev: &Device, offset: Pt, laser_on: bool, speed_mm_s: f64, back: Option<Pt>) -> Result<Vec<String>, String> {
    frame_shape(plan, dev, offset, laser_on, speed_mm_s, back, false)
}

/// Como `frame`; com `hull`, segue o contorno esticado em volta da arte (como um elástico) em vez da caixa.
pub fn frame_shape(plan: &Plan, dev: &Device, offset: Pt, laser_on: bool, speed_mm_s: f64, back: Option<Pt>, hull: bool) -> Result<Vec<String>, String> {
    let b = plan.bounds.ok_or("Não há nada para enquadrar.")?;
    if plan.warnings.iter().any(|w| w.contains(OUT_OF_AREA)) {
        return Err("A caixa do trabalho sai da área da máquina: não dá para enquadrar.".into());
    }
    if !speed_mm_s.is_finite() || speed_mm_s <= 0.0 {
        return Err("A velocidade do enquadramento precisa ser maior que 0.".into());
    }
    let feed = (speed_mm_s.min(dev.max_speed_mm_s).min(FRAMING_SPEED_CAP_MM_S) * 60.0).round().max(1.0) as u32;
    let (lo, hi) = machine_box(b, dev, offset);
    let go = |p: Pt| format!("G1 X{} Y{}", num(p.x), num(p.y));
    let mut out = vec!["G21".to_string(), "G90".to_string(), "M5 S0".to_string()];
    let corners = if hull {
        let pts = plan.blocks.iter().flat_map(|b| &b.path.points).map(|p| {
            let q = to_machine(*p, dev);
            Pt::new(q.x + offset.x, q.y + offset.y)
        });
        convex_hull(pts.collect())
    } else {
        vec![lo, Pt::new(hi.x, lo.y), hi, Pt::new(lo.x, hi.y)]
    };
    let first = corners[0];
    out.push(format!("{} F{feed}", go(first)));
    if laser_on {
        out.push(format!("M3 S{}", s_value(dev.framing_power_pct.clamp(0.0, FRAMING_POWER_CAP_PCT), dev)));
    }
    out.extend(corners[1..].iter().copied().chain([first]).map(go));
    out.push("M5 S0".to_string());
    if let Some(p) = back.filter(|p| p.dist(first) > 1e-3) {
        out.push(go(p));
    }
    // a placa só responde a esta espera com a cabeça parada: sem ela, o contorno "terminava" andando e outro entrava na fila
    out.push("G4 P0.01".to_string());
    Ok(out)
}

/// Contorno convexo (cadeia monótona), a partir do ponto mais à esquerda. `pts` não pode ser vazio.
fn convex_hull(mut pts: Vec<Pt>) -> Vec<Pt> {
    pts.sort_by(|a, b| a.x.total_cmp(&b.x).then(a.y.total_cmp(&b.y)));
    pts.dedup();
    if pts.len() < 3 {
        return pts;
    }
    // um milésimo de mm² de folga: pontos quase em linha não viram vértice
    let turns = |o: Pt, a: Pt, b: Pt| (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x) > 1e-3;
    let half = |it: &mut dyn Iterator<Item = &Pt>| {
        let mut h: Vec<Pt> = Vec::new();
        for &p in it {
            while h.len() >= 2 && !turns(h[h.len() - 2], h[h.len() - 1], p) {
                h.pop();
            }
            h.push(p);
        }
        h.pop();
        h
    };
    let mut out = half(&mut pts.iter());
    out.extend(half(&mut pts.iter().rev()));
    out
}

pub(crate) fn num(v: f64) -> String {
    let v = if v.abs() < 0.0005 { 0.0 } else { v };
    let s = format!("{v:.3}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" { "0".to_string() } else { s.to_string() }
}

fn s_value(power_pct: f64, dev: &Device) -> u32 {
    ((power_pct.clamp(0.0, 100.0) / 100.0) * dev.s_max as f64).round() as u32
}

/// Área da máquina em coordenadas do projeto, para um trabalho deslocado de `off` (da máquina).
/// Sem fim de curso, um trabalho deslocado não tem bordas conhecidas: sem limite (o aviso de `place` diz o espaço).
fn area_in_project(dev: &Device, off: Pt) -> (Pt, Pt) {
    if dev.active_rotary().is_some() || !dev.has_homing && (off.x != 0.0 || off.y != 0.0) {
        return (Pt::new(-1e6, -1e6), Pt::new(1e6, 1e6));
    }
    let (o, i) = (to_machine(Pt::new(0.0, 0.0), dev), to_machine(Pt::new(1.0, 1.0), dev));
    let lo = Pt::new(-off.x * (i.x - o.x), -off.y * (i.y - o.y));
    (lo, Pt::new(lo.x + dev.width_mm, lo.y + dev.height_mm))
}

/// ` F…` quando a velocidade muda em relação à última enviada; vazio quando é a mesma.
fn feed_tag(feed: u32, last_feed: &mut Option<u32>) -> String {
    if last_feed.replace(feed) == Some(feed) { String::new() } else { format!(" F{feed}") }
}

/// O deslocamento apagado com teto de velocidade, em G1 com S0. None = sem teto (vai em G0).
fn slow_travel(p: Pt, dev: &Device, last_feed: &mut Option<u32>) -> Option<String> {
    let feed = (dev.travel_limit_mm_s()? * 60.0).round() as u32;
    Some(format!("G1 X{} Y{} S0{}", num(p.x), num(p.y), feed_tag(feed, last_feed)))
}

/// Preenchimento: o laser liga uma vez (com S0) e cada linha vai em G1 com a potência.
/// Entre as linhas, G0 com S0 na mesma linha de comando: o feixe fica apagado mesmo se o
/// modo laser do GRBL ($32) estiver desligado. A cabeça já está no início do primeiro par.
fn fill_block(block: &crate::plan::CutBlock, dev: &Device, area: (Pt, Pt), tm: &dyn Fn(Pt) -> Pt, out: &mut Vec<String>, last_feed: &mut Option<u32>) {
    let m = match (block.power_mode, dev.firmware) {
        (_, crate::model::Firmware::GrblM3) | (PowerMode::M3, _) => "M3",
        (PowerMode::M4, _) => "M4",
    };
    let s_all = s_value(block.power_pct, dev);
    let feed = (block.speed_mm_s * 60.0).round() as u32;
    out.push(format!("{m} S0"));
    let leads = block.leads(area);
    let mut last_y = None;
    for (i, (pair, &(lin, lout))) in block.path.points.chunks_exact(2).zip(&leads).enumerate() {
        let (a, b) = (tm(pair[0]), tm(pair[1]));
        let (ta, tb) = (tm(lin), tm(lout));
        let s = block.pair_power.get(i).map_or(s_all, |&p| s_value(p, dev));
        // Numa imagem as linhas são horizontais: o Y só vai quando muda (a porta serial é o
        // gargalo de imagens com muitos pontos, cada letra conta).
        let y_of = |p: Pt, last: &mut Option<String>| {
            if !block.raster {
                return format!(" Y{}", num(p.y));
            }
            let y = num(p.y);
            let tag = if last.as_deref() != Some(y.as_str()) { format!(" Y{y}") } else { String::new() };
            *last = Some(y);
            tag
        };
        if i > 0 {
            if block.raster {
                // imagem: o vão vai em G1 apagado, na mesma velocidade
                let y = y_of(ta, &mut last_y);
                out.push(format!("G1 X{}{y} S0{}", num(ta.x), feed_tag(feed, last_feed)));
            } else {
                out.push(slow_travel(ta, dev, last_feed).unwrap_or_else(|| format!("G0 X{} Y{} S0", num(ta.x), num(ta.y))));
            }
        } else {
            last_y = Some(num(ta.y));
        }
        if lin != pair[0] {
            // overscan de entrada: apagado, já na velocidade do corte
            let y = y_of(a, &mut last_y);
            let f = feed_tag(feed, last_feed);
            out.push(format!("G1 X{}{y} S0{f}", num(a.x)));
        }
        let y = y_of(b, &mut last_y);
        let f = feed_tag(feed, last_feed);
        out.push(format!("G1 X{}{y} S{s}{f}", num(b.x)));
        if lout != pair[1] {
            let y = y_of(tb, &mut last_y);
            out.push(format!("G1 X{}{y} S0", num(tb.x)));
        }
    }
    out.push("M5 S0".to_string());
}

/// Linhas de um bloco, do M3/M4 ao M5 (sem o ar e o G0 que vêm antes).
pub(crate) fn block_lines(b: &crate::plan::CutBlock, dev: &Device) -> usize {
    let pts = b.path.points.len();
    if !b.fill {
        return 1 + (pts - 1) + usize::from(b.path.closed) + 1;
    }
    // M3/M4, um G1 por par e um vão entre pares, M5, mais as entradas e saídas do overscan
    let extra: usize = if b.overscan_mm > 0.0 {
        b.leads(area_in_project(dev, Pt::new(0.0, 0.0))).iter().zip(b.path.points.chunks_exact(2)).map(|(l, p)| usize::from(l.0 != p[0]) + usize::from(l.1 != p[1])).sum()
    } else {
        0
    };
    pts / 2 * 2 + 1 + extra
}

/// Quantas linhas `generate` daria, sem montar o texto (uma imagem dá centenas de milhares,
/// e o preview pede essa conta a cada mudança).
pub fn line_count(plan: &Plan, dev: &Device) -> usize {
    let empty = Plan { blocks: Vec::new(), bounds: None, cut_mm: 0.0, rapid_mm: 0.0, est_seconds: 0.0, warnings: Vec::new(), rasters: Vec::new() };
    let mut n = generate(&empty, dev).len();
    let mut air_on = false;
    for b in &plan.blocks {
        let pts = b.path.points.len();
        if pts < 2 {
            continue;
        }
        if b.air != air_on {
            n += 1;
            air_on = b.air;
        }
        n += 1; // G0 até o começo
        n += block_lines(b, dev);
    }
    n + usize::from(air_on)
}

pub fn generate(plan: &Plan, dev: &Device) -> Vec<String> {
    generate_placed(plan, dev, Pt::new(0.0, 0.0))
}

/// As linhas antes do primeiro bloco: comentários, unidades e o GCode inicial do aparelho.
pub(crate) fn header(plan: &Plan, dev: &Device) -> Vec<String> {
    let mut out = Vec::new();
    out.push("; Gerado pelo app de laser (fatia vertical)".to_string());
    out.push(format!("; Aparelho: {} ({} x {} mm)", dev.name, num(dev.width_mm), num(dev.height_mm)));
    out.push(format!("; Tempo estimado: {:.0} s", plan.est_seconds));
    out.push("G21".to_string()); // milímetros
    out.push("G90".to_string()); // absoluto
    out.push("M5 S0".to_string());
    for line in dev.start_gcode.lines().map(str::trim).filter(|l| !l.is_empty()) {
        out.push(line.to_string());
    }
    out
}

/// As linhas que vão para a máquina: `generate_placed` e, com o rotativo ligado, o Y convertido em
/// volta do ponto de partida. O GCode inicial e final do aparelho fica como o usuário escreveu.
pub fn generate_job(plan: &Plan, dev: &Device, offset: Pt, placement: &Placement) -> Vec<String> {
    let mut out = generate_placed(plan, dev, offset);
    if let (Some(r), Some([_, y0])) = (dev.active_rotary(), placement.reference) {
        let head = header(plan, dev).len();
        let tail = out.len() - 1 - dev.end_gcode.lines().filter(|l| !l.trim().is_empty()).count();
        crate::rotary::apply(&mut out[head..tail], r, y0);
    }
    out
}

/// Como `generate`, com todo o trabalho deslocado por `offset` (coordenadas da máquina).
pub fn generate_placed(plan: &Plan, dev: &Device, offset: Pt) -> Vec<String> {
    let tm = |p: Pt| {
        let q = to_machine(p, dev);
        Pt::new(q.x + offset.x, q.y + offset.y)
    };
    let mut out = header(plan, dev);

    let mut air_on = false;
    let mut last_feed: Option<u32> = None;
    let area = area_in_project(dev, offset);
    for block in &plan.blocks {
        let pts = &block.path.points;
        if pts.len() < 2 {
            continue;
        }
        if block.air != air_on {
            out.push(if block.air { "M8".into() } else { "M9".into() });
            air_on = block.air;
        }
        let start = tm(block.entry(area).unwrap_or(pts[0]));
        out.push(slow_travel(start, dev, &mut last_feed).unwrap_or_else(|| format!("G0 X{} Y{}", num(start.x), num(start.y))));
        if block.fill {
            fill_block(block, dev, area, &tm, &mut out, &mut last_feed);
            continue;
        }
        let m = match (block.power_mode, dev.firmware) {
            (_, crate::model::Firmware::GrblM3) | (PowerMode::M3, _) => "M3",
            (PowerMode::M4, _) => "M4",
        };
        let s = s_value(block.power_pct, dev);
        out.push(format!("{m} S{s}"));
        let feed = (block.speed_mm_s * 60.0).round() as u32;
        let mut first = true;
        let mut emit = |p: Pt, out: &mut Vec<String>| {
            let q = tm(p);
            if first || last_feed != Some(feed) {
                out.push(format!("G1 X{} Y{} F{}", num(q.x), num(q.y), feed));
                last_feed = Some(feed);
                first = false;
            } else {
                out.push(format!("G1 X{} Y{}", num(q.x), num(q.y)));
            }
        };
        for p in &pts[1..] {
            emit(*p, &mut out);
        }
        if block.path.closed {
            emit(pts[0], &mut out);
        }
        out.push("M5 S0".to_string());
    }
    if air_on {
        out.push("M9".to_string());
    }
    for line in dev.end_gcode.lines().map(str::trim).filter(|l| !l.is_empty()) {
        out.push(line.to_string());
    }
    out.push("M5 S0".to_string());
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::Polyline;
    use crate::model::{Layer, ProjectSnapshot, Shape, IDENTITY};
    use crate::plan::plan;

    fn one_square_plan(dev: &Device) -> Plan {
        let sq = Polyline {
            points: vec![Pt::new(10.0, 10.0), Pt::new(20.0, 10.0), Pt::new(20.0, 20.0), Pt::new(10.0, 20.0)],
            closed: true,
        };
        let mut layer = Layer::new(0);
        layer.cut.speed_mm_s = 20.0;
        layer.cut.power_max = 50.0;
        let proj = ProjectSnapshot {
            layers: vec![layer],
            shapes: vec![Shape { id: "s".into(), layer: 0, transform: IDENTITY, polylines: vec![sq], hidden: false, image: None, text: None, group: None, bridges: Vec::new(), measure: false }],
        };
        plan(&proj, dev)
    }

    #[test]
    fn square_produces_safe_gcode_with_flipped_y() {
        let dev = Device::new_default("t", 100.0, 100.0);
        let g = generate(&one_square_plan(&dev), &dev);
        let body: Vec<&str> = g.iter().map(String::as_str).filter(|l| !l.starts_with(';')).collect();
        assert_eq!(
            body,
            vec![
                "G21", "G90", "M5 S0",
                "G0 X10 Y90", "M4 S500",
                "G1 X20 Y90 F1200", "G1 X20 Y80", "G1 X10 Y80", "G1 X10 Y90",
                "M5 S0",
                "M5 S0",
            ]
        );
    }

    #[test]
    fn travel_limit_goes_in_g1_unlit_and_the_cut_gets_its_own_speed_back() {
        let mut dev = Device::new_default("t", 100.0, 100.0);
        dev.max_speed_mm_s = 500.0;
        let free = (generate(&one_square_plan(&dev), &dev), generate(&fill_plan(&dev, 1.0), &dev));
        let quick = one_square_plan(&dev).est_seconds;
        dev.travel_speed_mm_s = Some(100.0);
        let p = one_square_plan(&dev);
        assert!(p.est_seconds > quick);
        let g = generate(&p, &dev);
        let at = g.iter().position(|l| l.starts_with("G1")).unwrap();
        assert_eq!(&g[at..at + 3], &["G1 X10 Y90 S0 F6000", "M4 S500", "G1 X20 Y90 F1200"]);
        let fp = fill_plan(&dev, 1.0);
        let f = generate(&fp, &dev);
        let at = f.iter().position(|l| l.starts_with("M4")).unwrap();
        assert_eq!(&f[at - 1..at + 4], &["G1 X10 Y80.5 S0 F6000", "M4 S0", "G1 X20 Y80.5 S400 F3000", "G1 X20 Y81.5 S0 F6000", "G1 X10 Y81.5 S400 F3000"]);
        assert!(!g.iter().chain(&f).any(|l| l.starts_with("G0")));
        assert_eq!((g.len(), f.len()), (free.0.len(), free.1.len()));
        assert_eq!(line_count(&fp, &dev), f.len());
        // teto igual à máxima do perfil também vale: a placa pode andar bem mais rápido no G0
        dev.max_speed_mm_s = 100.0;
        assert_eq!(generate(&one_square_plan(&dev), &dev), g);
        dev.travel_speed_mm_s = Some(0.0);
        assert!(dev.validate().is_err());
    }

    #[test]
    fn rear_left_origin_keeps_y_and_m3_firmware_forces_m3() {
        let mut dev = Device::new_default("t", 100.0, 100.0);
        dev.origin_corner = OriginCorner::RearLeft;
        dev.firmware = crate::model::Firmware::GrblM3;
        let g = generate(&one_square_plan(&dev), &dev);
        assert!(g.contains(&"G0 X10 Y10".to_string()));
        assert!(g.contains(&"M3 S500".to_string()));
    }

    fn fill_plan(dev: &Device, interval: f64) -> Plan {
        let ring = |x: f64, y: f64, w: f64| Polyline {
            points: vec![Pt::new(x, y), Pt::new(x + w, y), Pt::new(x + w, y + w), Pt::new(x, y + w)],
            closed: true,
        };
        let mut layer = Layer::new(0);
        layer.mode = crate::model::LayerMode::Fill;
        layer.cut.speed_mm_s = 50.0;
        layer.cut.power_max = 40.0;
        layer.cut.interval_mm = interval;
        let proj = ProjectSnapshot {
            layers: vec![layer],
            // quadrado de 10 mm com furo de 4 mm no meio
            shapes: vec![Shape { id: "s".into(), layer: 0, transform: IDENTITY, polylines: vec![ring(10.0, 10.0, 10.0), ring(13.0, 13.0, 4.0)], hidden: false, image: None, text: None, group: None, bridges: Vec::new(), measure: false }],
        };
        plan(&proj, dev)
    }

    #[test]
    fn fill_lights_once_and_never_moves_fast_with_power() {
        let dev = Device::new_default("t", 100.0, 100.0);
        let p = fill_plan(&dev, 1.0);
        assert!(p.warnings.is_empty(), "{:?}", p.warnings);
        assert_eq!(p.blocks.len(), 1);
        assert!(p.blocks[0].fill);
        assert!((p.cut_mm - 84.0).abs() < 1e-9, "corte {}", p.cut_mm); // 100 - 16 mm² com linhas de 1 mm
        let g = generate(&p, &dev);
        let body: Vec<&str> = g.iter().map(String::as_str).filter(|l| !l.starts_with(';')).collect();
        // começa pela linha mais perto da cabeça (origem na frente à esquerda = embaixo)
        assert_eq!(&body[..6], &["G21", "G90", "M5 S0", "G0 X10 Y80.5", "M4 S0", "G1 X20 Y80.5 S400 F3000"]);
        // a linha seguinte volta, da direita para a esquerda, com o deslocamento apagado
        assert_eq!(&body[6..8], &["G0 X20 Y81.5 S0", "G1 X10 Y81.5 S400"]);
        // toda linha G0 depois de ligar o laser leva S0; o arquivo termina apagado
        let on = body.iter().position(|l| l.starts_with("M4")).unwrap();
        for l in &body[on..] {
            if l.starts_with("G0") {
                assert!(l.ends_with(" S0"), "G0 com potência: {l}");
            }
        }
        assert_eq!(body.last(), Some(&"M5 S0"));
        // linhas que cruzam o furo viram dois trechos
        assert!(body.iter().filter(|l| l.starts_with("G1")).count() > 10);
    }

    #[test]
    fn fill_too_fine_or_without_area_warns_instead_of_running() {
        let dev = Device::new_default("t", 100.0, 100.0);
        let p = fill_plan(&dev, 0.00001);
        assert!(p.blocks.is_empty());
        assert!(p.warnings.iter().any(|w| w.contains("aumente o intervalo")), "{:?}", p.warnings);
    }

    #[test]
    fn image_rows_keep_moving_at_cut_speed_and_say_little() {
        use crate::model::{ImageData, LayerMode, Shape};
        // 3 × 2 px a 1 mm: linha de cima "preto branco preto", de baixo toda preta
        let img = ImageData::new(3, 2, 3.0, 2.0, &[0, 255, 0, 0, 0, 0]);
        let mut layer = Layer::new(0);
        layer.mode = LayerMode::Image;
        layer.cut.interval_mm = 1.0;
        layer.cut.speed_mm_s = 50.0;
        layer.cut.power_max = 40.0;
        layer.cut.dither = crate::model::DitherMode::Threshold;
        let proj = ProjectSnapshot {
            layers: vec![layer],
            shapes: vec![Shape { id: "i".into(), layer: 0, transform: [1.0, 0.0, 0.0, 1.0, 10.0, 10.0], polylines: vec![img.outline()], hidden: false, image: Some(img), text: None, group: None, bridges: Vec::new(), measure: false }],
        };
        let mut dev = Device::new_default("t", 100.0, 100.0);
        dev.origin_corner = crate::model::OriginCorner::RearLeft; // Y igual ao do projeto
        let g = generate(&plan(&proj, &dev), &dev);
        let body: Vec<&str> = g.iter().map(String::as_str).skip_while(|l| !l.starts_with("G0 X10")).collect();
        assert_eq!(
            body[..8],
            ["G0 X10 Y10.5", "M4 S0", "G1 X11 S400 F3000", "G1 X12 S0", "G1 X13 S400", "G1 X13 Y11.5 S0", "G1 X10 S400", "M5 S0"],
            "{body:?}"
        );
        // nenhum G0 com o laser podendo acender dentro da imagem
        assert_eq!(body.iter().filter(|l| l.starts_with("G0")).count(), 1);
    }

    #[test]
    fn overscan_runs_past_each_row_with_the_laser_off() {
        use crate::model::{ImageData, LayerMode, Shape};
        // mesma imagem do teste acima: linha de cima "preto branco preto", de baixo toda preta
        let img = ImageData::new(3, 2, 3.0, 2.0, &[0, 255, 0, 0, 0, 0]);
        let mut layer = Layer::new(0);
        layer.mode = LayerMode::Image;
        layer.cut.interval_mm = 1.0;
        layer.cut.speed_mm_s = 50.0;
        layer.cut.power_max = 40.0;
        layer.cut.dither = crate::model::DitherMode::Threshold;
        layer.cut.overscan_mm = 2.0;
        let at = |l: &Layer, x: f64| ProjectSnapshot {
            layers: vec![l.clone()],
            shapes: vec![Shape { id: "i".into(), layer: 0, transform: [1.0, 0.0, 0.0, 1.0, x, 10.0], polylines: vec![img.outline()], hidden: false, image: Some(img.clone()), text: None, group: None, bridges: Vec::new(), measure: false }],
        };
        let mut dev = Device::new_default("t", 100.0, 100.0);
        dev.has_homing = true; // bordas conhecidas
        dev.origin_corner = crate::model::OriginCorner::RearLeft;
        let p = plan(&at(&layer, 10.0), &dev);
        let g = generate(&p, &dev);
        let body: Vec<&str> = g.iter().map(String::as_str).skip_while(|l| !l.starts_with("G0 X8")).collect();
        assert_eq!(
            body[..12],
            [
                "G0 X8 Y10.5",     // 2 mm antes da linha
                "M4 S0",
                "G1 X10 S0 F3000", // entra apagado, já na velocidade
                "G1 X11 S400",
                "G1 X12 S0",       // o vão no meio da linha não ganha overscan
                "G1 X13 S400",
                "G1 X15 S0",       // passa 2 mm do fim
                "G1 X15 Y11.5 S0", // desce
                "G1 X13 S0",       // volta, entrando 2 mm antes
                "G1 X10 S400",
                "G1 X8 S0",
                "M5 S0",
            ],
            "{body:?}"
        );
        assert_eq!(line_count(&p, &dev), g.len());
        // o tempo conta o overscan, o corte não
        let mut sem = layer.clone();
        sem.cut.overscan_mm = 0.0;
        let p0 = plan(&at(&sem, 10.0), &dev);
        assert!((p.cut_mm - p0.cut_mm).abs() < 1e-9);
        assert!(p.est_seconds > p0.est_seconds);
        // encostada na borda, a entrada para no zero em vez de sair da área
        let g = generate(&plan(&at(&layer, 1.0), &dev), &dev);
        assert!(g.iter().any(|l| l == "G0 X0 Y10.5"), "{g:?}");
        assert!(!g.iter().any(|l| l.contains("X-")), "{g:?}");
        // deslocado (Começar de = posição atual): vale a borda da máquina, não a do projeto,
        // nos quatro cantos de origem
        use crate::model::OriginCorner::*;
        for c in [RearLeft, RearRight, FrontLeft, FrontRight] {
            dev.origin_corner = c;
            let p = plan(&at(&layer, 50.0), &dev);
            let (lo, hi) = machine_box(p.bounds.unwrap(), &dev, Pt::new(0.0, 0.0));
            for (off, edge) in [(1.0 - lo.x, 0.0), (99.0 - hi.x, 100.0)] {
                let xs: Vec<f64> = generate_placed(&p, &dev, Pt::new(off, 0.0)).iter()
                    .filter_map(|l| l.split(' ').find_map(|w| w.strip_prefix('X')?.parse().ok())).collect();
                assert!(xs.iter().all(|x| (0.0..=100.0).contains(x)), "{c:?} {xs:?}");
                assert!(xs.contains(&edge), "{c:?} {xs:?}");
            }
        }
    }

    #[test]
    fn line_count_matches_the_generated_file() {
        let mut dev = Device::new_default("t", 300.0, 300.0);
        dev.air_assist_supported = true;
        dev.end_gcode = "M2".into();
        let mut plans = vec![one_square_plan(&dev), fill_plan(&dev, 1.0)];
        let mut p = one_square_plan(&dev);
        p.blocks[0].air = true;
        plans.push(p);
        let img = crate::model::ImageData::new(4, 3, 4.0, 3.0, &[0, 255, 0, 0, 255, 255, 0, 0, 0, 128, 0, 255]);
        let mut l = Layer::new(0);
        l.mode = crate::model::LayerMode::Image;
        l.cut.interval_mm = 0.5;
        l.cut.passes = 2;
        let proj = ProjectSnapshot { layers: vec![l], shapes: vec![Shape { id: "i".into(), layer: 0, transform: IDENTITY, polylines: vec![img.outline()], hidden: false, image: Some(img), text: None, group: None, bridges: Vec::new(), measure: false }] };
        plans.push(plan(&proj, &dev));
        let mut p = fill_plan(&dev, 1.0);
        p.blocks[0].overscan_mm = 3.0;
        plans.push(p);
        for p in &plans {
            assert_eq!(line_count(p, &dev), generate(p, &dev).len());
        }
    }

    #[test]
    fn numbers_are_trimmed() {
        assert_eq!(num(10.0), "10");
        assert_eq!(num(10.1234), "10.123");
        assert_eq!(num(-0.0001), "0");
        assert_eq!(num(0.5), "0.5");
    }
}
