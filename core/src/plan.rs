//! Planejamento: transforma o projeto numa sequência de movimentos ordenada,
//! com estatísticas para o preview. Não sabe nada de GCode.

use crate::geom::{Bounds, Polyline, Pt};
use crate::fill::{hatch_together, to_scan, FillError, FillParams};
use crate::model::{CutSetting, Device, DitherMode, LayerMode, PowerMode, ProjectSnapshot};
use crate::motion::{path_seconds, path_times, Limits, Move, JUNCTION_DEVIATION_MM};
use crate::raster::{rasterize, RasterError, RasterPreview};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CutBlock {
    pub layer: u8,
    pub speed_mm_s: f64,
    pub power_pct: f64,
    pub power_mode: PowerMode,
    pub air: bool,
    /// Caminho de corte. Num bloco de preenchimento (`fill`), os pontos vêm aos pares
    /// [início, fim, início, fim, …]: laser aceso dentro de cada par, apagado entre um e outro.
    pub path: Polyline,
    #[serde(default)]
    pub fill: bool,
    /// Imagem (dentro de `fill`): os trechos apagados entre os pares vão na velocidade do corte,
    /// não em deslocamento rápido, para a cabeça não dar arrancos a cada ponto.
    #[serde(default)]
    pub raster: bool,
    /// Potência de cada par, em % (tons de cinza). Vazio = todos em `power_pct`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pair_power: Vec<f64>,
    /// Preenchimento e imagem: quanto passar de cada linha, apagado, em mm.
    #[serde(default)]
    pub overscan_mm: f64,
}

impl CutBlock {
    /// (comprimento com o laser aceso, deslocamento apagado dentro do bloco), em mm.
    pub fn lengths(&self) -> (f64, f64) {
        if !self.fill {
            return (self.path.length(), 0.0);
        }
        let p = &self.path.points;
        let cut = p.chunks_exact(2).map(|c| c[0].dist(c[1])).sum();
        let gap = p.windows(2).skip(1).step_by(2).map(|w| w[0].dist(w[1])).sum();
        (cut, gap)
    }

    /// Onde a cabeça entra e sai de cada par de um bloco de preenchimento, com o overscan:
    /// recua antes do começo e passa do fim, sempre na direção da linha e sem sair da
    /// área `area` (cantos mínimo e máximo, em coordenadas do projeto). Pares seguidos na mesma reta (uma linha com furos) só ganham overscan
    /// no começo da reta e no fim dela, para a cabeça não ir e voltar no meio.
    pub fn leads(&self, area: (Pt, Pt)) -> Vec<(Pt, Pt)> {
        let pairs: Vec<(Pt, Pt)> = self.path.points.chunks_exact(2).map(|c| (c[0], c[1])).collect();
        let o = self.overscan_mm;
        if !(self.fill && o > 0.0) {
            return pairs;
        }
        let dir = |(a, b): (Pt, Pt)| {
            let d = a.dist(b);
            (d > 1e-9).then(|| Pt::new((b.x - a.x) / d, (b.y - a.y) / d))
        };
        // o par `q` continua a reta do par `p`, no mesmo sentido
        let follows = |p: (Pt, Pt), q: (Pt, Pt)| match (dir(p), dir(q)) {
            (Some(u), Some(v)) => {
                let (dx, dy) = (q.0.x - p.1.x, q.0.y - p.1.y);
                u.x * v.x + u.y * v.y > 0.9999 && (dx * u.y - dy * u.x).abs() < 1e-6 && dx * u.x + dy * u.y > -1e-9
            }
            _ => false,
        };
        pairs
            .iter()
            .enumerate()
            .map(|(i, &(a, b))| {
                let Some(u) = dir((a, b)) else { return (a, b) };
                let lead_in = if i > 0 && follows(pairs[i - 1], (a, b)) { a } else { reach(a, Pt::new(-u.x, -u.y), o, area) };
                let lead_out = if i + 1 < pairs.len() && follows((a, b), pairs[i + 1]) { b } else { reach(b, u, o, area) };
                (lead_in, lead_out)
            })
            .collect()
    }

    /// Ponto onde a cabeça começa o bloco (com o overscan da primeira linha).
    pub fn entry(&self, area: (Pt, Pt)) -> Option<Pt> {
        if self.fill && self.overscan_mm > 0.0 {
            return self.leads(area).first().map(|l| l.0);
        }
        self.path.start()
    }
}

/// Anda `d` mm a partir de `p` na direção `u` (unitária), parando na borda da área.
fn reach(p: Pt, u: Pt, d: f64, (lo, hi): (Pt, Pt)) -> Pt {
    let mut t = d;
    for (pos, du, min, max) in [(p.x, u.x, lo.x, hi.x), (p.y, u.y, lo.y, hi.y)] {
        if du > 1e-12 {
            t = t.min((max - pos) / du);
        } else if du < -1e-12 {
            t = t.min((pos - min) / -du);
        }
    }
    let t = t.max(0.0);
    Pt::new(p.x + u.x * t, p.y + u.y * t)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Plan {
    pub blocks: Vec<CutBlock>,
    pub bounds: Option<Bounds>,
    pub cut_mm: f64,
    pub rapid_mm: f64,
    /// Estimativa com aceleração e junções, como o planejador do GRBL (ver `motion`).
    pub est_seconds: f64,
    pub warnings: Vec<String>,
    /// O que cada imagem vai gravar, para o preview (uma vez por imagem, sem repetir passadas).
    #[serde(default)]
    pub rasters: Vec<RasterPreview>,
}

pub fn plan(project: &ProjectSnapshot, device: &Device) -> Plan {
    let mut blocks = Vec::new();
    let mut warnings = Vec::new();
    let mut rasters = Vec::new();
    let mut pos = crate::gcode::machine_origin_in_project(device);

    let vectors = |layer: u8| -> Vec<Polyline> {
        project
            .shapes
            .iter()
            .filter(|s| s.layer == layer && !s.hidden && s.image.is_none())
            .flat_map(|s| s.world_polylines())
            .filter(|p| p.points.len() >= 2)
            .collect()
    };
    // Compensação do corte: todas as camadas juntas, porque o furo pode estar numa e o contorno noutra.
    let ops = operations(project);
    let to_offset: Vec<crate::kerf::Item> = ops
        .iter()
        .filter(|o| o.main_kerf)
        .flat_map(|l| vectors(l.index).into_iter().map(|path| crate::kerf::Item { layer: l.index, kerf_mm: l.cut.kerf_mm, path }))
        .collect();
    let mut offset = crate::kerf::compensate(&to_offset);

    for layer in &ops {
        let mut paths = vectors(layer.index);
        let images: Vec<&crate::model::Shape> =
            project.shapes.iter().filter(|s| s.layer == layer.index && !s.hidden && s.image.is_some()).collect();
        let cut = layer.cut;
        if layer.mode == LayerMode::Image {
            if layer.first && !layer.has_vector_op && !paths.is_empty() {
                warnings.push(format!(
                    "A camada {:02} está no modo Imagem: as formas vetoriais dela não são gravadas. Passe-as para outra camada.",
                    layer.index
                ));
            }
            paths.clear();
        } else if layer.first && !layer.has_image_op && !images.is_empty() {
            warnings.push(format!(
                "A camada {:02} tem imagem, mas não está no modo Imagem: a imagem não é gravada.",
                layer.index
            ));
        }
        let images = if layer.mode == LayerMode::Image { images } else { Vec::new() };
        if paths.is_empty() && images.is_empty() {
            continue;
        }
        if !(cut.speed_mm_s > 0.0) {
            warnings.push(format!("A camada {:02} tem velocidade 0 e foi ignorada.", layer.index));
            continue;
        }
        let power = cut.power_max.clamp(0.0, 100.0);
        let overscan = if cut.overscan_mm.is_finite() { cut.overscan_mm.clamp(0.0, crate::model::MAX_OVERSCAN_MM) } else { 0.0 };
        if layer.mode == LayerMode::Image {
            if !(cut.interval_mm > 0.0 && cut.interval_mm.is_finite()) {
                warnings.push(format!("A camada {:02} tem intervalo inválido e foi ignorada.", layer.index));
                continue;
            }
            let lo = cut.power_min.clamp(0.0, power);
            for img in images {
                let r = match rasterize(img, cut.interval_mm, cut.dither) {
                    Ok(r) => r,
                    Err(RasterError::TooBig(n)) => {
                        warnings.push(format!(
                            "Uma imagem da camada {:02} daria {n} pontos: reduza a imagem ou aumente o intervalo ({} mm).",
                            layer.index, cut.interval_mm
                        ));
                        continue;
                    }
                    Err(RasterError::Invalid(m)) => {
                        warnings.push(format!("Uma imagem da camada {:02} não pôde ser gravada: {m}.", layer.index));
                        continue;
                    }
                };
                rasters.push(r.preview(layer.index));
                let (pts, levels) = r.pairs(cut.bidirectional);
                if pts.is_empty() {
                    continue;
                }
                let pair_power = if cut.dither == DitherMode::Grayscale {
                    levels.iter().map(|&l| lo + (power - lo) * l as f64 / 255.0).collect()
                } else {
                    Vec::new()
                };
                let path = Polyline { points: pts, closed: false };
                for _ in 0..cut.passes.max(1) {
                    pos = path.end().unwrap_or(pos);
                    blocks.push(CutBlock {
                        layer: layer.index,
                        speed_mm_s: cut.speed_mm_s,
                        power_pct: power,
                        power_mode: cut.power_mode,
                        air: cut.air && device.air_assist_supported,
                        path: path.clone(),
                        fill: true,
                        raster: true,
                        pair_power: pair_power.clone(),
                        overscan_mm: overscan,
                    });
                }
            }
            continue;
        }
        if layer.mode == LayerMode::Fill {
            if !(cut.interval_mm > 0.0 && cut.interval_mm.is_finite()) {
                warnings.push(format!("A camada {:02} tem intervalo de preenchimento inválido e foi ignorada.", layer.index));
                continue;
            }
            let contours = cut.fill_contours;
            let params = FillParams { interval_mm: cut.interval_mm, angle_deg: cut.scan_angle_deg, bidirectional: cut.bidirectional };
            let closed: Vec<Polyline> = paths.iter().filter(|p| p.closed && p.points.len() >= 3).cloned().collect();
            if closed.is_empty() {
                warnings.push(format!(
                    "A camada {:02} está em Preenchimento, mas só tem linhas abertas: não há área para preencher.",
                    layer.index
                ));
                continue;
            }
            if closed.len() < paths.len() {
                warnings.push(format!("A camada {:02} tem linhas abertas, que o Preenchimento ignora.", layer.index));
            }
            // Ilha = forma + furos. Ilhas vizinhas (as letras de um nome) são varridas juntas, linha
            // por linha; as afastadas, uma de cada vez: juntas, a cabeça cruzaria o vão em toda linha.
            let mut fills: Vec<Polyline> = Vec::new();
            let mut too_many = None;
            let mut too_many_rings = false;
            let islands = islands(closed);
            if contours {
                for island in &islands {
                    match crate::combine::inset_rings(island, cut.interval_mm) {
                        Some(rings) => fills.extend(rings),
                        None => too_many_rings = true,
                    }
                }
            }
            let groups = match (contours, cut.fill_together) {
                (true, _) => Vec::new(),
                (false, true) => neighbours(islands, cut.scan_angle_deg),
                (false, false) => islands.into_iter().map(|i| vec![i]).collect(),
            };
            for group in groups {
                match hatch_together(&group, &params) {
                    Ok(segs) if !segs.is_empty() => {
                        fills.push(Polyline { points: segs.iter().flat_map(|(a, b)| [*a, *b]).collect(), closed: false })
                    }
                    Ok(_) | Err(FillError::NoArea) => {}
                    Err(FillError::TooManyLines(n)) => too_many = Some(n),
                }
            }
            if too_many_rings || (contours && fills.len() > 20_000) {
                warnings.push(format!(
                    "A camada {:02} daria contornos demais: aumente o intervalo ({} mm) ou use o preenchimento em linhas.",
                    layer.index, cut.interval_mm
                ));
                continue;
            }
            if let Some(n) = too_many {
                warnings.push(format!(
                    "A camada {:02} daria {n} linhas de preenchimento: aumente o intervalo ({} mm é pouco para esse tamanho).",
                    layer.index, cut.interval_mm
                ));
                continue;
            }
            for _ in 0..cut.passes.max(1) {
                for path in order_nearest(fills.clone(), pos) {
                    pos = path.end().unwrap_or(pos);
                    blocks.push(CutBlock {
                        layer: layer.index,
                        speed_mm_s: cut.speed_mm_s,
                        power_pct: power,
                        power_mode: cut.power_mode,
                        air: cut.air && device.air_assist_supported,
                        path,
                        fill: !contours,
                        raster: false,
                        pair_power: Vec::new(),
                        overscan_mm: overscan,
                    });
                }
            }
            continue;
        }
        if uses_kerf(layer.mode, cut) {
            let open = paths.iter().filter(|p| !p.closed).count();
            if open > 0 {
                warnings.push(format!(
                    "A camada {:02} compensa o corte, mas tem {open} linha(s) aberta(s): essas são cortadas em cima do desenho, sem compensar.",
                    layer.index
                ));
            }
            let mine: Vec<_> = if layer.main_kerf {
                offset.extract_if(.., |c| c.layer == layer.index).collect()
            } else {
                // outra operação da mesma camada, com outra largura: refaz a conta trocando só a dela
                let items: Vec<crate::kerf::Item> = to_offset
                    .iter()
                    .map(|i| crate::kerf::Item { layer: i.layer, kerf_mm: if i.layer == layer.index { cut.kerf_mm } else { i.kerf_mm }, path: i.path.clone() })
                    .collect();
                crate::kerf::compensate(&items).into_iter().filter(|c| c.layer == layer.index).collect()
            };
            let gone = mine.iter().filter(|c| c.paths.is_empty()).count();
            if gone > 0 {
                warnings.push(format!(
                    "A camada {:02} tem {gone} furo(s) menor(es) que a largura do corte ({} mm): não serão cortados.",
                    layer.index, cut.kerf_mm
                ));
            }
            paths = mine.into_iter().flat_map(|c| c.paths).collect();
        }
        let ordered = match crate::dash::apply(order_paths(std::mem::take(&mut paths), pos), cut, &bridges(project, layer.index)) {
            Some(p) => p,
            None => {
                warnings.push(format!("O picote da camada {:02} daria trechos demais e ela foi ignorada: aumente as medidas dele.", layer.index));
                continue;
            }
        };
        for _ in 0..cut.passes.max(1) {
            for path in &ordered {
                pos = path.end().unwrap_or(pos);
                blocks.push(CutBlock {
                    layer: layer.index,
                    speed_mm_s: cut.speed_mm_s,
                    power_pct: power,
                    power_mode: cut.power_mode,
                    air: cut.air && device.air_assist_supported,
                    path: path.clone(),
                    fill: false,
                    raster: false,
                    pair_power: Vec::new(),
                    overscan_mm: 0.0,
                });
            }
        }
    }

    let bounds = blocks.iter().filter_map(|b| b.path.bounds()).reduce(Bounds::union);
    if let Some(b) = bounds {
        if b.min.x < -1e-6 || b.min.y < -1e-6 || b.max.x > device.width_mm + 1e-6 || b.max.y > device.height_mm + 1e-6 {
            warnings.push(format!(
                "A arte sai da área da máquina ({:.0} × {:.0} mm). Mova ou reduza antes de enviar.",
                device.width_mm, device.height_mm
            ));
        }
    }

    let (cut_mm, rapid_mm, est_seconds) = stats(&blocks, device);
    Plan { blocks, bounds, cut_mm, rapid_mm, est_seconds, warnings, rasters }
}

/// As pontes postas à mão nas formas da camada: centro em mm do projeto e largura.
fn bridges(project: &ProjectSnapshot, layer: u8) -> Vec<(Pt, f64)> {
    project
        .shapes
        .iter()
        .filter(|s| s.layer == layer && !s.hidden && s.image.is_none())
        .flat_map(|s| {
            let [a, b, c, d, e, f] = s.transform;
            s.bridges.iter().filter(|g| g.w > 0.0 && g.w <= crate::model::MAX_TAB_MM).map(move |g| (Pt::new(a * g.x + c * g.y + e, b * g.x + d * g.y + f), g.w))
        })
        .collect()
}

#[derive(Clone, Copy, PartialEq)]
enum Step {
    /// Até o começo de um bloco, apagado.
    Enter,
    /// Dentro de um preenchimento ou imagem, apagado.
    Gap,
    Cut,
    /// Ponto de uma imagem.
    Dot,
}

/// Tudo o que a cabeça anda, na ordem.
fn walk(blocks: &[CutBlock], device: &Device) -> (Vec<Move>, Vec<Step>) {
    let mut at = crate::gcode::machine_origin_in_project(device);
    let (mut moves, mut steps): (Vec<Move>, Vec<Step>) = (Vec::new(), Vec::new());
    let travel = device.travel_limit_mm_s(); // None = G0, na máxima da máquina
    let area = (Pt::new(0.0, 0.0), Pt::new(device.width_mm, device.height_mm));
    for b in blocks {
        let Some(start) = b.entry(area) else { continue };
        moves.push(Move { from: at, to: start, feed_mm_s: travel });
        steps.push(Step::Enter);
        let pts = &b.path.points;
        let feed = Some(b.speed_mm_s);
        if b.fill {
            // pares acesos na velocidade do corte, com o overscan antes e depois (apagado, mesma
            // velocidade); os vãos como deslocamento, ou na mesma velocidade numa imagem
            let gap_feed = if b.raster { feed } else { travel };
            let leads = b.leads(area);
            let mut here = start;
            for (pair, &(lin, lout)) in pts.chunks_exact(2).zip(&leads) {
                let (a, z) = (pair[0], pair[1]);
                for (to, f, cut) in [(lin, gap_feed, false), (a, feed, false), (z, feed, true), (lout, feed, false)] {
                    if here.dist(to) > 0.0 {
                        moves.push(Move { from: here, to, feed_mm_s: f });
                        steps.push(match (cut, b.raster) { (false, _) => Step::Gap, (true, false) => Step::Cut, (true, true) => Step::Dot });
                    }
                    here = to;
                }
            }
            at = here;
            continue;
        }
        moves.extend(pts.windows(2).map(|w| Move { from: w[0], to: w[1], feed_mm_s: feed }));
        if b.path.closed && pts.len() > 2 {
            moves.push(Move { from: pts[pts.len() - 1], to: pts[0], feed_mm_s: feed });
        }
        steps.resize(moves.len(), Step::Cut);
        at = b.path.end().unwrap_or(at);
    }
    (moves, steps)
}

fn limits(device: &Device) -> Limits {
    Limits { accel_mm_s2: device.accel_mm_s2, max_rate_mm_s: device.max_speed_mm_s, junction_deviation_mm: JUNCTION_DEVIATION_MM }
}

/// (corte em mm, deslocamento em mm, tempo em segundos) de uma sequência de blocos.
pub(crate) fn stats(blocks: &[CutBlock], device: &Device) -> (f64, f64, f64) {
    let (moves, steps) = walk(blocks, device);
    let (mut cut_mm, mut rapid_mm) = (0.0, 0.0);
    for (m, s) in moves.iter().zip(&steps) {
        *if matches!(s, Step::Cut | Step::Dot) { &mut cut_mm } else { &mut rapid_mm } += m.from.dist(m.to);
    }
    (cut_mm, rapid_mm, path_seconds(&moves, &limits(device)))
}

/// Números por trecho em `timeline`.
pub const TIMELINE_STRIDE: usize = 7;

/// O trabalho no tempo, para a tela mostrar a cabeça andando: `[x1, y1, x2, y2, tipo, começo, fim]`
/// por trecho, tempos em segundos. Tipo 0 = corte, 1 = deslocamento até um bloco, 2 = linha inteira
/// de uma imagem (os pontos vêm de `rasters`). Os saltos curtos dentro de um preenchimento não
/// aparecem: são o vão entre o fim de um trecho e o começo do seguinte.
pub fn timeline(blocks: &[CutBlock], device: &Device) -> Vec<f32> {
    let (moves, steps) = walk(blocks, device);
    let times = path_times(&moves, &limits(device));
    let ms = |t: f64| ((t * 1000.0).round() / 1000.0) as f32;
    let mut out: Vec<f32> = Vec::new();
    let mut t = 0.0;
    let mut row: Option<f64> = None; // y da linha de imagem aberta
    for ((m, s), dt) in moves.iter().zip(&steps).zip(&times) {
        let from = t;
        t += dt;
        let kind = match s {
            Step::Gap => continue,
            Step::Dot if row.is_some_and(|y| (y - m.to.y).abs() < 1e-9) => {
                let n = out.len();
                out[n - 5] = m.to.x as f32;
                out[n - 1] = ms(t);
                continue;
            }
            Step::Dot => 2.0,
            Step::Cut => 0.0,
            Step::Enter => 1.0,
        };
        row = (*s == Step::Dot).then_some(m.to.y);
        out.extend_from_slice(&[m.from.x as f32, m.from.y as f32, m.to.x as f32, m.to.y as f32, kind, ms(from), ms(t)]);
    }
    out
}

/// Uma operação de uma camada: a principal ou uma das extras.
struct Op<'a> {
    index: u8,
    mode: LayerMode,
    cut: &'a CutSetting,
    /// A primeira da camada: só ela dá os avisos sobre formas que nenhuma operação grava.
    first: bool,
    has_image_op: bool,
    has_vector_op: bool,
    /// A primeira operação da camada que compensa o corte.
    main_kerf: bool,
}

fn uses_kerf(mode: LayerMode, cut: &CutSetting) -> bool {
    mode == LayerMode::Line && cut.kerf_mm > 0.0 && cut.kerf_mm <= crate::model::MAX_KERF_MM
}

fn operations(project: &ProjectSnapshot) -> Vec<Op<'_>> {
    let mut out = Vec::new();
    for l in project.layers.iter().filter(|l| l.output) {
        let ops: Vec<(LayerMode, &CutSetting)> =
            std::iter::once((l.mode, &l.cut)).chain(l.extra.iter().take(crate::model::MAX_EXTRA_OPS).map(|o| (o.mode, &o.cut))).collect();
        let main_kerf = ops.iter().position(|(m, c)| uses_kerf(*m, c));
        for (k, &(mode, cut)) in ops.iter().enumerate() {
            out.push(Op {
                index: l.index,
                mode,
                cut,
                first: k == 0,
                has_image_op: ops.iter().any(|o| o.0 == LayerMode::Image),
                has_vector_op: ops.iter().any(|o| o.0 != LayerMode::Image),
                main_kerf: main_kerf == Some(k),
            });
        }
    }
    out
}

/// Agrupa contornos fechados cujas caixas se tocam: uma ilha = um contorno com os furos
/// e o que mais estiver por cima dele. Varredura por x ordenado, com união de conjuntos.
fn islands(polys: Vec<Polyline>) -> Vec<Vec<Polyline>> {
    let bounds: Vec<Bounds> = polys.iter().map(|p| p.bounds().expect("contorno fechado tem pontos")).collect();
    touching(polys, &bounds)
}

/// Junta ilhas vizinhas para varrer de uma vez. Vizinhas: o vão entre elas não passa da altura
/// média das duas (cobre o espaço entre palavras e o pingo do "i") nem de 2 × `MAX_REACH_MM`.
/// Tudo medido na direção das linhas, para valer também com a varredura inclinada.
fn neighbours(islands: Vec<Vec<Polyline>>, angle_deg: f64) -> Vec<Vec<Vec<Polyline>>> {
    const MAX_REACH_MM: f64 = 10.0;
    let bounds: Vec<Bounds> = islands
        .iter()
        .map(|isl| {
            let points = isl.iter().flat_map(|p| &p.points).map(|q| to_scan(*q, angle_deg)).collect();
            let b = Polyline { points, closed: true }.bounds().expect("contorno fechado tem pontos");
            let r = ((b.max.y - b.min.y) / 2.0).min(MAX_REACH_MM);
            Bounds { min: Pt::new(b.min.x - r, b.min.y - r), max: Pt::new(b.max.x + r, b.max.y + r) }
        })
        .collect();
    touching(islands, &bounds)
}

/// Agrupa os itens cujas caixas se tocam, direto ou por meio de outras.
fn touching<T>(items: Vec<T>, bounds: &[Bounds]) -> Vec<Vec<T>> {
    let n = items.len();
    let mut parent: Vec<usize> = (0..n).collect();
    fn root(parent: &mut [usize], mut i: usize) -> usize {
        while parent[i] != i {
            parent[i] = parent[parent[i]];
            i = parent[i];
        }
        i
    }
    let mut by_x: Vec<usize> = (0..n).collect();
    by_x.sort_by(|&a, &b| bounds[a].min.x.total_cmp(&bounds[b].min.x));
    let mut open: Vec<usize> = Vec::new();
    for &i in &by_x {
        open.retain(|&j| bounds[j].max.x >= bounds[i].min.x);
        for &j in &open {
            if bounds[j].min.y <= bounds[i].max.y && bounds[i].min.y <= bounds[j].max.y {
                let (a, b) = (root(&mut parent, i), root(&mut parent, j));
                parent[a] = b;
            }
        }
        open.push(i);
    }
    let mut groups: std::collections::BTreeMap<usize, Vec<T>> = std::collections::BTreeMap::new();
    for (i, p) in items.into_iter().enumerate() {
        let r = root(&mut parent, i);
        groups.entry(r).or_default().push(p);
    }
    groups.into_values().collect()
}

/// Do mais próximo para o mais próximo, podendo percorrer cada um de trás para a frente
/// (num preenchimento, inverter os pontos inverte a ordem e o sentido das linhas).
fn order_nearest(mut paths: Vec<Polyline>, from: Pt) -> Vec<Polyline> {
    let mut out = Vec::with_capacity(paths.len());
    let mut pos = from;
    while !paths.is_empty() {
        let (i, rev) = paths
            .iter()
            .enumerate()
            .flat_map(|(i, p)| [(i, false, p.points[0]), (i, true, *p.points.last().unwrap())])
            .min_by(|a, b| pos.dist(a.2).total_cmp(&pos.dist(b.2)))
            .map(|(i, rev, _)| (i, rev))
            .unwrap();
        let p = paths.swap_remove(i);
        let p = if rev { p.reversed() } else { p };
        pos = p.end().unwrap_or(pos);
        out.push(p);
    }
    out
}

/// Ordena caminhos: um caminho que contém outro (pela caixa) só sai depois do
/// de dentro, para a peça não se soltar antes do detalhe interno. Entre os
/// liberados, vai para o mais próximo. Caminhos abertos podem ser invertidos.
fn order_paths(paths: Vec<Polyline>, from: Pt) -> Vec<Polyline> {
    let n = paths.len();
    let bounds: Vec<Option<Bounds>> = paths.iter().map(|p| p.bounds()).collect();
    let inside = |outer: usize, inner: usize| -> bool {
        match (bounds[outer], bounds[inner]) {
            (Some(o), Some(i)) => outer != inner && paths[outer].closed && o.contains(&i) && o.area() > i.area(),
            _ => false,
        }
    };
    // Calculado uma vez só (n²): quantos caminhos ainda não feitos estão dentro de cada um,
    // e quem contém cada um. Antes isso era refeito a cada escolha (n³): 10 s com 716 formas.
    let mut blockers = vec![0usize; n];
    let mut containers: Vec<Vec<usize>> = vec![Vec::new(); n];
    for o in 0..n {
        if !paths[o].closed {
            continue;
        }
        for i in 0..n {
            if inside(o, i) {
                blockers[o] += 1;
                containers[i].push(o);
            }
        }
    }
    let mut done = vec![false; n];
    let mut out = Vec::with_capacity(n);
    let mut pos = from;
    for _ in 0..n {
        let mut best: Option<(usize, bool, f64)> = None;
        for i in 0..n {
            if done[i] || blockers[i] > 0 {
                continue;
            }
            let p = &paths[i];
            let d_fwd = p.start().map(|s| pos.dist(s)).unwrap_or(f64::MAX);
            let d_rev = if p.closed { f64::MAX } else { p.points.last().map(|e| pos.dist(*e)).unwrap_or(f64::MAX) };
            let (rev, d) = if d_rev < d_fwd { (true, d_rev) } else { (false, d_fwd) };
            if best.is_none_or(|(_, _, bd)| d < bd) {
                best = Some((i, rev, d));
            }
        }
        // Sempre existe um liberado (a relação de "dentro" não tem ciclo pela área).
        let (i, rev, _) = best.expect("ordem de caminhos sem candidato");
        done[i] = true;
        for &o in &containers[i] {
            blockers[o] -= 1;
        }
        let p = if rev { paths[i].reversed() } else { paths[i].clone() };
        pos = p.end().unwrap_or(pos);
        out.push(p);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Layer, Shape, IDENTITY};

    fn square(x: f64, y: f64, s: f64) -> Polyline {
        Polyline {
            points: vec![Pt::new(x, y), Pt::new(x + s, y), Pt::new(x + s, y + s), Pt::new(x, y + s)],
            closed: true,
        }
    }

    fn project(polys: Vec<Polyline>) -> ProjectSnapshot {
        ProjectSnapshot {
            layers: vec![Layer::new(0)],
            shapes: vec![Shape { id: "a".into(), layer: 0, transform: IDENTITY, polylines: polys, hidden: false, image: None, text: None, group: None, bridges: Vec::new(), measure: false }],
        }
    }

    #[test]
    fn hand_bridges_follow_the_shape_and_the_kerf_in_every_pass() {
        let mut p = project(vec![square(0.0, 0.0, 10.0)]);
        let dev = Device::new_default("t", 300.0, 300.0);
        p.shapes[0].transform = [2.0, 0.0, 0.0, 2.0, 30.0, 30.0];
        p.shapes[0].bridges = vec![crate::model::Bridge { x: 5.0, y: 0.0, w: 2.0 }];
        p.layers[0].cut.passes = 2;
        for kerf_mm in [0.0, 0.2] {
            p.layers[0].cut.kerf_mm = kerf_mm;
            let out = plan(&p, &dev);
            assert_eq!(out.blocks.len(), 2);
            for b in &out.blocks {
                assert!(!b.path.closed);
                assert!((b.path.length() - (80.0 - 2.0 + 4.0 * kerf_mm)).abs() < 0.2, "{}", b.path.length());
                assert!(b.path.points.iter().all(|q| q.dist(Pt::new(40.0, 30.0)) > 0.99));
            }
        }
        // medida deixada no desenho nunca entra no trabalho
        p.shapes[0].measure = true;
        p.shapes[0].hidden = true;
        assert!(plan(&p, &dev).blocks.is_empty());
    }

    #[test]
    fn kerf_offsets_across_layers_warns_and_only_in_line_mode() {
        let mut open = square(50.0, 50.0, 10.0);
        open.closed = false;
        let mut p = project(vec![square(10.0, 10.0, 30.0), square(12.0, 12.0, 0.1), open]);
        let mut hole = p.shapes[0].clone();
        (hole.id, hole.layer, hole.polylines) = ("b".into(), 1, vec![square(20.0, 20.0, 10.0)]);
        p.shapes.push(hole);
        p.layers.push(Layer::new(1));
        let dev = Device::new_default("t", 300.0, 300.0);
        let widths = |p: &ProjectSnapshot| {
            let pl = plan(p, &dev);
            let w: Vec<(u8, f64)> = pl.blocks.iter().filter(|b| b.path.closed).map(|b| (b.layer, (b.path.bounds().unwrap().width() * 1000.0).round() / 1000.0)).collect();
            (w, pl.warnings)
        };
        assert_eq!(widths(&p).0, [(0, 0.1), (0, 30.0), (1, 10.0)]);
        p.layers.iter_mut().for_each(|l| l.cut.kerf_mm = 0.2);
        let (w, warn) = widths(&p);
        assert_eq!(w, [(0, 30.2), (1, 9.8)]);
        assert!(warn.iter().any(|m| m.contains("1 linha(s) aberta(s)")) && warn.iter().any(|m| m.contains("1 furo(s) menor(es)")), "{warn:?}");
        // a camada do contorno sem compensação não conta: o quadrado de dentro vira peça
        p.layers[0].cut.kerf_mm = 0.0;
        assert!(widths(&p).0.contains(&(1, 10.2)));
        p.layers[1].mode = LayerMode::Fill;
        let filled = plan(&p, &dev);
        let b = filled.blocks.iter().filter(|b| b.fill).filter_map(|b| b.path.bounds()).reduce(Bounds::union).unwrap();
        assert!(b.width() <= 10.0 + 1e-6);
    }

    #[test]
    fn contour_fill_follows_the_outline_and_spares_the_hole() {
        let mut p = project(vec![square(0.0, 0.0, 20.0), square(8.0, 8.0, 4.0)]);
        p.layers[0].mode = LayerMode::Fill;
        p.layers[0].cut.fill_contours = true;
        p.layers[0].cut.interval_mm = 1.0;
        let dev = Device::new_default("t", 300.0, 300.0);
        let pl = plan(&p, &dev);
        assert!(pl.warnings.is_empty(), "{:?}", pl.warnings);
        assert!(pl.blocks.iter().all(|b| !b.fill && b.path.closed));
        let b = pl.bounds.unwrap();
        assert!((b.min.x - 0.5).abs() < 1e-3 && (b.max.x - 19.5).abs() < 1e-3);
        // área ÷ intervalo ≈ comprimento gravado; nada dentro do furo
        assert!((pl.cut_mm - 384.0).abs() < 25.0, "{}", pl.cut_mm);
        assert!(pl.blocks.iter().flat_map(|b| &b.path.points).all(|q| !(q.x > 8.1 && q.x < 11.9 && q.y > 8.1 && q.y < 11.9)));
        p.layers[0].cut.interval_mm = 0.001;
        assert!(plan(&p, &dev).warnings[0].contains("contornos demais"));
    }

    #[test]
    fn neighbouring_shapes_are_swept_together_and_distant_ones_apart() {
        // três "letras" vizinhas e uma forma longe
        let mut p = project(vec![square(10.0, 10.0, 8.0), square(20.0, 10.0, 8.0), square(30.0, 10.0, 8.0), square(150.0, 10.0, 8.0)]);
        p.layers[0].mode = LayerMode::Fill;
        p.layers[0].cut.interval_mm = 1.0;
        let dev = Device::new_default("t", 300.0, 300.0);
        for angle in [0.0, 90.0, 30.0] {
            p.layers[0].cut.scan_angle_deg = angle;
            p.layers[0].cut.fill_together = true;
            let together = plan(&p, &dev);
            assert_eq!(together.blocks.len(), 2, "ângulo {angle}");
            if angle == 0.0 {
                // a primeira linha passa pelas três antes de descer
                let ys: Vec<f64> = together.blocks[0].path.points.iter().map(|q| q.y).collect();
                assert!(ys[..6].iter().all(|y| (y - ys[0]).abs() < 1e-9) && (ys[6] - ys[0]).abs() > 0.9, "{ys:?}");
            }
            p.layers[0].cut.fill_together = false;
            let apart = plan(&p, &dev);
            assert_eq!(apart.blocks.len(), 4);
            assert!((together.cut_mm - apart.cut_mm).abs() < 1e-6, "grava a mesma área");
        }
        // projeto antigo, sem o campo: ligado
        let mut v = serde_json::to_value(CutSetting::default()).unwrap();
        v.as_object_mut().unwrap().remove("fill_together");
        assert!(serde_json::from_value::<CutSetting>(v).unwrap().fill_together);
    }

    #[test]
    fn extra_operations_run_after_the_main_one_with_their_own_settings() {
        let mut p = project(vec![square(10.0, 10.0, 20.0), square(15.0, 15.0, 4.0)]);
        p.layers[0].mode = LayerMode::Fill;
        let cut = |kerf_mm, speed_mm_s| CutSetting { kerf_mm, speed_mm_s, ..Default::default() };
        p.layers[0].extra = vec![
            crate::model::LayerOp { mode: LayerMode::Line, cut: cut(0.2, 5.0) },
            crate::model::LayerOp { mode: LayerMode::Line, cut: cut(0.4, 3.0) },
        ];
        let pl = plan(&p, &Device::new_default("t", 300.0, 300.0));
        assert!(pl.warnings.is_empty(), "{:?}", pl.warnings);
        let seen: Vec<(bool, f64, f64)> = pl.blocks.iter().map(|b| (b.fill, b.speed_mm_s, (b.path.bounds().unwrap().width() * 100.0).round() / 100.0)).collect();
        assert!(seen[0].0);
        // furo encolhe e contorno cresce, cada operação com a sua largura
        assert_eq!(seen[seen.len() - 4..], [(false, 5.0, 3.8), (false, 5.0, 20.2), (false, 3.0, 3.6), (false, 3.0, 20.4)]);
        // imagem com uma operação de linha: as formas saem, sem aviso
        p.layers[0].mode = LayerMode::Image;
        let pl = plan(&p, &Device::new_default("t", 300.0, 300.0));
        assert!(pl.warnings.is_empty() && pl.blocks.len() == 4, "{:?}", pl.warnings);
    }

    #[test]
    fn many_shapes_plan_fast_and_keep_inner_first() {
        // 30 × 30 = 900 quadrados, cada um com um furo dentro: 1800 caminhos.
        let mut polys = Vec::new();
        for r in 0..30 {
            for c in 0..30 {
                let (x, y) = (c as f64 * 10.0, r as f64 * 10.0);
                polys.push(square(x, y, 8.0));
                polys.push(square(x + 3.0, y + 3.0, 2.0));
            }
        }
        let dev = Device::new_default("t", 400.0, 400.0);
        let t0 = std::time::Instant::now();
        let p = plan(&project(polys), &dev);
        let took = t0.elapsed();
        assert_eq!(p.blocks.len(), 1800);
        // Mesmo sem otimização (cargo test em debug) tem que caber folgado num arraste.
        assert!(took < std::time::Duration::from_millis(1500), "planejar 1800 caminhos levou {took:?}");
        // Cada furo sai antes do quadrado que o contém.
        for (k, b) in p.blocks.iter().enumerate() {
            let bb = b.path.bounds().unwrap();
            if bb.width() > 5.0 {
                let hole = Pt::new(bb.min.x + 3.0, bb.min.y + 3.0);
                let at = p.blocks.iter().position(|x| x.path.start() == Some(hole)).unwrap();
                assert!(at < k, "o furo de {:?} saiu depois do contorno", bb.min);
            }
        }
    }

    #[test]
    fn big_detailed_fill_plans_and_generates_fast() {
        // 200 estrelas de 12 pontas com 50 pontos de borda cada (10 mil pontos), numa área de 200 mm,
        // preenchidas a 0,1 mm: 2000 linhas de varredura cruzando muitas bordas.
        let mut polys = Vec::new();
        for k in 0..200 {
            let (cx, cy) = (10.0 + (k % 20) as f64 * 10.0, 10.0 + (k / 20) as f64 * 20.0);
            let pts = (0..50)
                .map(|i| {
                    let a = i as f64 / 50.0 * std::f64::consts::TAU;
                    let r = if i % 4 < 2 { 4.5 } else { 2.5 };
                    Pt::new(cx + r * a.cos(), cy + r * a.sin())
                })
                .collect();
            polys.push(Polyline { points: pts, closed: true });
        }
        let mut proj = project(polys);
        proj.layers[0].mode = crate::model::LayerMode::Fill;
        let dev = Device::new_default("t", 400.0, 400.0);
        let t0 = std::time::Instant::now();
        let p = plan(&proj, &dev);
        let g = crate::gcode::generate(&p, &dev);
        let took = t0.elapsed();
        assert!(p.warnings.is_empty(), "{:?}", p.warnings);
        assert!(g.len() > 10_000, "{} linhas", g.len());
        assert!(took < std::time::Duration::from_millis(1500), "preencher levou {took:?} ({} linhas de GCode)", g.len());
    }

    #[test]
    fn far_apart_shapes_are_filled_one_at_a_time() {
        let mut proj = project(vec![square(0.0, 0.0, 10.0), square(3.0, 3.0, 4.0), square(100.0, 0.0, 10.0)]);
        proj.layers[0].mode = crate::model::LayerMode::Fill;
        proj.layers[0].cut.interval_mm = 1.0;
        let dev = Device::new_default("t", 300.0, 300.0);
        let p = plan(&proj, &dev);
        // duas ilhas: o quadrado com furo e o quadrado afastado
        assert_eq!(p.blocks.len(), 2);
        assert!(p.blocks.iter().all(|b| b.fill));
        // nenhuma ilha atravessa o vão de 90 mm entre elas
        for b in &p.blocks {
            let bb = b.path.bounds().unwrap();
            assert!(bb.width() <= 10.0 + 1e-9, "bloco atravessa o vão: {bb:?}");
        }
        let (cut, _) = (p.blocks[0].lengths().0 + p.blocks[1].lengths().0, ());
        assert!((cut - (84.0 + 100.0)).abs() < 1e-9, "{cut}");
        // deslocamento total bem menor do que cruzar o vão nas 10 linhas (~1800 mm)
        assert!(p.rapid_mm < 600.0, "rapid {}", p.rapid_mm);
    }

    /// Imagem de `w × h` px, 1 px = `mm` mm, cor por pixel.
    fn photo(w: u32, h: u32, mm: f64, f: impl Fn(u32, u32) -> u8) -> Shape {
        let px: Vec<u8> = (0..h).flat_map(|y| (0..w).map(move |x| (x, y))).map(|(x, y)| f(x, y)).collect();
        let img = crate::model::ImageData::new(w, h, w as f64 * mm, h as f64 * mm, &px);
        Shape { id: "img".into(), layer: 0, transform: [1.0, 0.0, 0.0, 1.0, 10.0, 10.0], polylines: vec![img.outline()], hidden: false, image: Some(img), text: None, group: None, bridges: Vec::new(), measure: false }
    }

    fn image_project(shape: Shape) -> ProjectSnapshot {
        let mut l = Layer::new(0);
        l.mode = LayerMode::Image;
        l.cut.interval_mm = 1.0;
        l.cut.speed_mm_s = 50.0;
        ProjectSnapshot { layers: vec![l], shapes: vec![shape] }
    }

    #[test]
    fn image_layer_engraves_only_the_dark_part() {
        // 20 × 10 mm, metade esquerda preta
        let proj = image_project(photo(20, 10, 1.0, |x, _| if x < 10 { 0 } else { 255 }));
        let dev = Device::new_default("t", 300.0, 300.0);
        let p = plan(&proj, &dev);
        assert!(p.warnings.is_empty(), "{:?}", p.warnings);
        assert_eq!(p.blocks.len(), 1);
        let b = &p.blocks[0];
        assert!(b.fill && b.raster && b.pair_power.is_empty());
        // 10 linhas de 10 mm acesas; o retângulo da imagem nunca é cortado
        assert!((p.cut_mm - 100.0).abs() < 1e-9, "{}", p.cut_mm);
        assert_eq!(p.rasters.len(), 1);
        assert_eq!((p.rasters[0].cols, p.rasters[0].rows), (20, 10));
        let bb = p.bounds.unwrap();
        assert!((bb.min.x - 10.0).abs() < 1e-9 && (bb.max.x - 20.0).abs() < 1e-9, "{bb:?}");
    }

    #[test]
    fn grayscale_sets_power_per_stretch_between_min_and_max() {
        let mut proj = image_project(photo(3, 1, 1.0, |x, _| [255, 0, 128][x as usize]));
        proj.layers[0].cut.dither = DitherMode::Grayscale;
        proj.layers[0].cut.power_min = 10.0;
        proj.layers[0].cut.power_max = 60.0;
        let p = plan(&proj, &Device::new_default("t", 300.0, 300.0));
        let b = &p.blocks[0];
        assert_eq!(b.pair_power.len(), 2);
        assert!((b.pair_power[0] - 60.0).abs() < 1e-9);
        assert!((b.pair_power[1] - (10.0 + 50.0 * 127.0 / 255.0)).abs() < 1e-9, "{:?}", b.pair_power);
    }

    #[test]
    fn image_and_vectors_in_the_wrong_mode_are_reported_not_cut() {
        let dev = Device::new_default("t", 300.0, 300.0);
        // imagem numa camada de linha: nada é cortado (nem o retângulo dela)
        let mut proj = image_project(photo(4, 4, 1.0, |_, _| 0));
        proj.layers[0].mode = LayerMode::Line;
        let p = plan(&proj, &dev);
        assert!(p.blocks.is_empty());
        assert!(p.warnings.iter().any(|w| w.contains("não está no modo Imagem")), "{:?}", p.warnings);
        // vetor numa camada de imagem: avisado e ignorado
        let mut proj = image_project(photo(4, 4, 1.0, |_, _| 0));
        proj.shapes.push(Shape { id: "v".into(), layer: 0, transform: IDENTITY, polylines: vec![square(0.0, 0.0, 5.0)], hidden: false, image: None, text: None, group: None, bridges: Vec::new(), measure: false });
        let p = plan(&proj, &dev);
        assert_eq!(p.blocks.len(), 1);
        assert!(p.warnings.iter().any(|w| w.contains("formas vetoriais")), "{:?}", p.warnings);
        // imagem toda branca: nada a gravar, sem erro
        let p = plan(&image_project(photo(4, 4, 1.0, |_, _| 255)), &dev);
        assert!(p.blocks.is_empty() && p.warnings.is_empty());
    }

    #[test]
    fn photo_of_100_mm_at_a_tenth_plans_and_generates_in_time() {
        // 1000 × 1000 px de ruído (o pior caso: pontos alternados), 100 × 100 mm a 0,1 mm
        let mut proj = image_project(photo(1000, 1000, 0.1, |x, y| {
            let h = (x.wrapping_mul(73856093) ^ y.wrapping_mul(19349663)).wrapping_mul(2654435761);
            (h >> 24) as u8
        }));
        proj.layers[0].cut.interval_mm = 0.1;
        let dev = Device::new_default("t", 400.0, 400.0);
        let t0 = std::time::Instant::now();
        let p = plan(&proj, &dev);
        let g = crate::gcode::generate(&p, &dev);
        let took = t0.elapsed();
        assert!(p.warnings.is_empty(), "{:?}", p.warnings);
        assert!(g.len() > 100_000, "{} linhas", g.len());
        // em debug; no app (release) fica bem abaixo
        assert!(took < std::time::Duration::from_secs(8), "imagem levou {took:?} ({} linhas)", g.len());
    }

    #[test]
    fn inner_shape_is_cut_before_outer() {
        let dev = Device::new_default("t", 300.0, 300.0);
        let p = plan(&project(vec![square(10.0, 10.0, 100.0), square(40.0, 40.0, 10.0)]), &dev);
        assert_eq!(p.blocks.len(), 2);
        assert_eq!(p.blocks[0].path.start(), Some(Pt::new(40.0, 40.0)));
    }

    #[test]
    fn passes_repeat_and_stats_add_up() {
        let dev = Device::new_default("t", 300.0, 300.0);
        let mut proj = project(vec![square(0.0, 0.0, 10.0)]);
        proj.layers[0].cut.passes = 3;
        proj.layers[0].cut.speed_mm_s = 10.0;
        let p = plan(&proj, &dev);
        assert_eq!(p.blocks.len(), 3);
        assert!((p.cut_mm - 120.0).abs() < 1e-9);
        // a cabeça parte do zero da máquina (na frente à esquerda = y 300 no projeto)
        // e caminhos fechados começam no primeiro ponto, (0,0): 300 mm de deslocamento
        assert!((p.rapid_mm - 300.0).abs() < 1e-9, "rapid {}", p.rapid_mm);
        // sem aceleração seriam 12 s de corte + 3 s de deslocamento; com ela, um pouco mais,
        // mas a 10 mm/s as rampas são curtas (o deslocamento de 300 mm perde 0,1 s)
        let naive = 12.0 + 300.0 / dev.max_speed_mm_s;
        assert!(p.est_seconds > naive && p.est_seconds < naive + 0.5, "{} vs {naive}", p.est_seconds);
        // com aceleração altíssima, volta à conta simples
        let fast = Device { accel_mm_s2: crate::model::MAX_ACCEL_MM_S2, ..dev.clone() };
        let q = plan(&proj, &fast);
        assert!((q.est_seconds - naive).abs() < 0.05, "{}", q.est_seconds);
    }

    #[test]
    fn timeline_follows_the_clock_and_groups_image_rows() {
        let dev = Device::new_default("teste", 400.0, 400.0);
        let p = plan(&project(vec![square(10.0, 10.0, 20.0), square(50.0, 10.0, 5.0)]), &dev);
        let tl = timeline(&p.blocks, &dev);
        let rows: Vec<&[f32]> = tl.chunks_exact(TIMELINE_STRIDE).collect();
        assert_eq!(tl.len(), rows.len() * TIMELINE_STRIDE);
        assert_eq!(rows.iter().filter(|r| r[4] == 1.0).count(), 2);
        assert_eq!(rows.iter().filter(|r| r[4] == 0.0).count(), 8);
        let cut: f32 = rows.iter().filter(|r| r[4] == 0.0).map(|r| (r[2] - r[0]).hypot(r[3] - r[1])).sum();
        assert!((cut as f64 - p.cut_mm).abs() < 1e-3);
        assert_eq!(rows[0][5], 0.0);
        assert!(rows.iter().all(|r| r[6] >= r[5]) && rows.windows(2).all(|w| w[1][5] >= w[0][6]));
        assert!((rows.last().unwrap()[6] as f64 - p.est_seconds).abs() < 0.01);

        // foto listrada de 20 × 10 mm, a 1 mm: um trecho por linha gravada, não por ponto
        let img = plan(&image_project(photo(20, 10, 1.0, |x, _| if x % 2 == 0 { 0 } else { 255 })), &dev);
        let tl = timeline(&img.blocks, &dev);
        let lines: Vec<&[f32]> = tl.chunks_exact(TIMELINE_STRIDE).filter(|r| r[4] == 2.0).collect();
        assert_eq!(lines.len(), 10);
        assert!(lines.iter().all(|r| r[1] == r[3] && (r[2] - r[0]).abs() > 18.0), "{:?}", lines[0]);
        assert!((tl[tl.len() - 1] as f64 - img.est_seconds).abs() < 0.5);
    }

    #[test]
    fn disabled_layer_and_out_of_area_are_reported() {
        let dev = Device::new_default("t", 50.0, 50.0);
        let p = plan(&project(vec![square(40.0, 40.0, 30.0)]), &dev);
        assert!(p.warnings.iter().any(|w| w.contains("sai da área")));
        let mut proj = project(vec![square(0.0, 0.0, 10.0)]);
        proj.layers[0].output = false;
        assert!(plan(&proj, &dev).blocks.is_empty());
    }
}
