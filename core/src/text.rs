//! Texto com as fontes instaladas: o texto vira contornos (polilinhas em mm).
//!
//! A montagem (kerning, acentos, ligaduras, fonte reserva para letras que faltam) fica com o
//! usvg, que já usamos para SVG: o texto vira um SVG pequeno com `<text>`, e o usvg devolve os
//! contornos. A altura pedida é a das letras maiúsculas (a de um "H"), que é o que se mede na peça.

use crate::geom::{Polyline, Pt, FLATTEN_TOLERANCE_MM};
use crate::svg_import::{walk, MM_PER_PX};
use serde::{Deserialize, Serialize};
use std::sync::{Arc, OnceLock};
use usvg::fontdb;

pub const MAX_TEXT_CHARS: usize = 5_000;
pub const MIN_SIZE_MM: f64 = 0.5;
pub const MAX_SIZE_MM: f64 = 1_000.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum TextAlign {
    #[default]
    Left,
    Center,
    Right,
}

/// O que o usuário escreveu e como. Fica guardado na forma, para editar o texto depois.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TextSpec {
    pub text: String,
    pub family: String,
    /// Altura das maiúsculas, em mm.
    pub size_mm: f64,
    #[serde(default)]
    pub bold: bool,
    #[serde(default)]
    pub italic: bool,
    #[serde(default)]
    pub align: TextAlign,
    /// Espaço extra entre as letras, em mm (pode ser negativo).
    #[serde(default)]
    pub letter_spacing_mm: f64,
    /// Distância entre linhas, em vezes a normal da fonte.
    #[serde(default = "one")]
    pub line_spacing: f64,
}

fn one() -> f64 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextOutline {
    /// Com o canto de cima à esquerda em (0, 0).
    pub polylines: Vec<Polyline>,
    pub width_mm: f64,
    pub height_mm: f64,
    /// Do topo até a linha de base da primeira linha (onde as letras se apoiam).
    pub baseline_mm: f64,
}

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum TextError {
    #[error("escreva algum texto")]
    Empty,
    #[error("o texto é longo demais (máximo {MAX_TEXT_CHARS} caracteres)")]
    TooLong,
    #[error("a altura precisa ficar entre {MIN_SIZE_MM} e {MAX_SIZE_MM} mm")]
    BadSize,
    #[error("valor inválido no texto: {0}")]
    BadValue(&'static str),
    #[error("a fonte \"{0}\" não está instalada neste computador")]
    NoFont(String),
    #[error("nenhuma letra desse texto existe nas fontes instaladas")]
    NoGlyphs,
}

impl TextSpec {
    /// Confere os valores (também os de um projeto aberto).
    pub fn check(&self) -> Result<(), TextError> {
        if self.text.trim().is_empty() {
            return Err(TextError::Empty);
        }
        if self.text.chars().count() > MAX_TEXT_CHARS {
            return Err(TextError::TooLong);
        }
        if !(self.size_mm.is_finite() && (MIN_SIZE_MM..=MAX_SIZE_MM).contains(&self.size_mm)) {
            return Err(TextError::BadSize);
        }
        if !(self.letter_spacing_mm.is_finite() && self.letter_spacing_mm.abs() <= self.size_mm * 5.0) {
            return Err(TextError::BadValue("espaço entre letras"));
        }
        if !(self.line_spacing.is_finite() && (0.3..=5.0).contains(&self.line_spacing)) {
            return Err(TextError::BadValue("espaço entre linhas"));
        }
        if self.family.trim().is_empty() || self.family.len() > 200 {
            return Err(TextError::BadValue("fonte"));
        }
        Ok(())
    }
}

/// As fontes do sistema, carregadas uma vez (no Windows leva uns décimos de segundo).
pub fn font_db() -> Arc<fontdb::Database> {
    static DB: OnceLock<Arc<fontdb::Database>> = OnceLock::new();
    DB.get_or_init(|| {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        Arc::new(db)
    })
    .clone()
}

/// Nomes das famílias instaladas, em ordem alfabética, sem repetir.
pub fn font_families(db: &fontdb::Database) -> Vec<String> {
    let mut names: Vec<String> = db.faces().filter_map(|f| f.families.first().map(|(n, _)| n.clone())).collect();
    names.sort_by_key(|n| n.to_lowercase());
    names.dedup();
    names
}

/// O texto em contornos, com a altura das maiúsculas igual a `size_mm`.
pub fn render_text(spec: &TextSpec, db: Arc<fontdb::Database>) -> Result<TextOutline, TextError> {
    spec.check()?;
    let family = db
        .faces()
        .flat_map(|f| f.families.iter())
        .find(|(n, _)| n.eq_ignore_ascii_case(spec.family.trim()))
        .map(|(n, _)| n.clone())
        .ok_or_else(|| TextError::NoFont(spec.family.clone()))?;

    // 1) a altura do "H" a 100 px diz quantos px de fonte dão a altura pedida
    const PROBE_PX: f64 = 100.0;
    let probe = outline(&svg_for(&family, spec, &["H"], PROBE_PX, 0.0), &db);
    let cap_mm = probe.iter().filter_map(|p| p.bounds()).reduce(|a, b| a.union(b)).map(|b| b.max.y - b.min.y).unwrap_or(0.0);
    // fonte sem "H" (símbolos, por exemplo): usa o tamanho da fonte como altura
    let cap_per_px = if cap_mm > 0.0 { cap_mm / PROBE_PX } else { MM_PER_PX * 0.7 };
    let font_px = spec.size_mm / cap_per_px;

    // 2) o texto de verdade
    let lines: Vec<&str> = spec.text.lines().collect();
    let mut polylines = outline(&svg_for(&family, spec, &lines, font_px, spec.letter_spacing_mm / MM_PER_PX), &db);
    let b = polylines.iter().filter_map(|p| p.bounds()).reduce(|a, b| a.union(b)).ok_or(TextError::NoGlyphs)?;
    for pl in &mut polylines {
        for p in &mut pl.points {
            *p = Pt::new(p.x - b.min.x, p.y - b.min.y);
        }
    }
    let baseline_mm = line_px(font_px, spec) * MM_PER_PX - b.min.y;
    Ok(TextOutline { polylines, width_mm: b.max.x - b.min.x, height_mm: b.max.y - b.min.y, baseline_mm })
}

fn line_px(font_px: f64, spec: &TextSpec) -> f64 {
    font_px * 1.2 * spec.line_spacing
}

fn svg_for(family: &str, spec: &TextSpec, lines: &[&str], font_px: f64, letter_px: f64) -> String {
    let anchor = match spec.align {
        TextAlign::Left => "start",
        TextAlign::Center => "middle",
        TextAlign::Right => "end",
    };
    let line_px = line_px(font_px, spec);
    let mut body = String::new();
    for (i, line) in lines.iter().enumerate() {
        if line.trim().is_empty() {
            continue; // linha em branco só ocupa espaço
        }
        body.push_str(&format!(r#"<text x="0" y="{:.4}" xml:space="preserve">{}</text>"#, (i as f64 + 1.0) * line_px, xml(line)));
    }
    format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><g font-family="'{}'" font-size="{font_px:.4}" font-weight="{}" font-style="{}" letter-spacing="{letter_px:.4}" text-anchor="{anchor}" fill="black">{body}</g></svg>"#,
        xml(family).replace('\'', "&apos;"),
        if spec.bold { "bold" } else { "normal" },
        if spec.italic { "italic" } else { "normal" },
    )
}

fn outline(svg: &str, db: &Arc<fontdb::Database>) -> Vec<Polyline> {
    // um resolvedor por base de fontes (o do sistema fica guardado; ele também guarda as fontes já abertas)
    static SYSTEM: OnceLock<usvg::FontdbResolver> = OnceLock::new();
    let own;
    let resolver: &usvg::FontdbResolver = if Arc::ptr_eq(db, &font_db()) {
        SYSTEM.get_or_init(|| usvg::FontdbResolver::new(font_db))
    } else {
        let d = db.clone();
        own = usvg::FontdbResolver::new(move || d);
        &own
    };
    let resolvers = usvg::Resolvers { font: resolver, ..Default::default() };
    let Ok(tree) = usvg::Tree::from_str(svg, &usvg::Options::default(), &resolvers) else { return Vec::new() };
    let (mut shapes, mut warnings) = (Vec::new(), Vec::new());
    walk(tree.root(), FLATTEN_TOLERANCE_MM / MM_PER_PX, &mut shapes, &mut warnings);
    shapes.into_iter().flat_map(|s| s.polylines).collect()
}

fn xml(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_control() || *c == '\t')
        .map(|c| match c {
            '&' => "&amp;".to_string(),
            '<' => "&lt;".to_string(),
            '>' => "&gt;".to_string(),
            '"' => "&quot;".to_string(),
            _ => c.to_string(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(text: &str) -> TextSpec {
        TextSpec { text: text.into(), family: "Arial".into(), size_mm: 10.0, bold: false, italic: false, align: TextAlign::Left, letter_spacing_mm: 0.0, line_spacing: 1.0 }
    }
    fn has_arial(db: &fontdb::Database) -> bool {
        font_families(db).iter().any(|f| f == "Arial")
    }

    #[test]
    fn capital_height_is_the_size_asked() {
        let db = font_db();
        if !has_arial(&db) {
            return; // máquina sem Arial (CI em Linux): nada a medir
        }
        // letras retas: a altura é exatamente a pedida (o "O" passa um pouco, como em toda fonte)
        let o = render_text(&spec("HELL"), db.clone()).unwrap();
        assert!((o.height_mm - 10.0).abs() < 0.05, "altura {}", o.height_mm);
        assert!(o.width_mm > 20.0 && o.width_mm < 40.0, "largura {}", o.width_mm);
        // começa no canto (0, 0) e tudo fechado (contornos de letra)
        assert!(o.polylines.iter().all(|p| p.closed));
        let b = o.polylines.iter().filter_map(|p| p.bounds()).reduce(|a, b| a.union(b)).unwrap();
        assert!(b.min.x.abs() < 1e-9 && b.min.y.abs() < 1e-9);
        // o "O" tem furo: dois contornos
        assert_eq!(render_text(&spec("O"), db.clone()).unwrap().polylines.len(), 2);
    }

    #[test]
    fn baseline_ignores_accents_and_descenders() {
        let db = font_db();
        if !has_arial(&db) {
            return;
        }
        // sem acento, a linha de base fica uma altura de maiúscula abaixo do topo, com ou sem "g"
        for t in ["HANA", "Hugo"] {
            let o = render_text(&spec(t), db.clone()).unwrap();
            assert!((o.baseline_mm - 10.0).abs() < 0.25, "{t}: {}", o.baseline_mm);
        }
        // o acento sobe o topo, e a linha de base conta essa diferença
        let e = render_text(&spec("ÉH"), db).unwrap();
        assert!(e.baseline_mm > 11.0 && (e.baseline_mm - e.height_mm).abs() < 0.05, "{e:?}");
    }

    #[test]
    fn accents_two_lines_and_spacing() {
        let db = font_db();
        if !has_arial(&db) {
            return;
        }
        let one = render_text(&spec("AÇÃO"), db.clone()).unwrap();
        // acentos sobem além da altura das maiúsculas
        assert!(one.height_mm > 11.0, "altura {}", one.height_mm);
        let two = render_text(&spec("AB\nAB"), db.clone()).unwrap();
        assert!(two.height_mm > 20.0 && two.height_mm < 30.0, "altura {}", two.height_mm);
        let mut wide = spec("AB");
        wide.letter_spacing_mm = 5.0;
        let w0 = render_text(&spec("AB"), db.clone()).unwrap().width_mm;
        let w1 = render_text(&wide, db.clone()).unwrap().width_mm;
        assert!((w1 - w0 - 5.0).abs() < 0.2, "{w0} → {w1}");
        let mut centered = spec("A\nAAA");
        centered.align = TextAlign::Center;
        let c = render_text(&centered, db).unwrap();
        let first_line_min_x = c.polylines.iter().filter_map(|p| p.bounds()).filter(|b| b.max.y < 12.0).map(|b| b.min.x).fold(f64::INFINITY, f64::min);
        assert!(first_line_min_x > c.width_mm * 0.25, "a primeira linha não ficou no meio");
    }

    #[test]
    fn a_name_is_filled_in_one_sweep_not_letter_by_letter() {
        use crate::model::{Device, Layer, LayerMode, ProjectSnapshot, Shape};
        let db = font_db();
        if !has_arial(&db) {
            return;
        }
        let o = render_text(&spec("João da Silva"), db).unwrap();
        let mut p = ProjectSnapshot {
            layers: vec![Layer::new(0)],
            shapes: vec![Shape { id: "a".into(), layer: 0, transform: [1.0, 0.0, 0.0, 1.0, 50.0, 50.0], polylines: o.polylines, hidden: false, image: None, text: None, group: None, bridges: Vec::new(), measure: false }],
        };
        p.layers[0].mode = LayerMode::Fill;
        p.layers[0].cut.speed_mm_s = 50.0;
        let mut dev = Device::new_default("t", 300.0, 300.0);
        dev.travel_speed_mm_s = Some(100.0);
        let together = crate::plan::plan(&p, &dev);
        p.layers[0].cut.fill_together = false;
        let apart = crate::plan::plan(&p, &dev);
        assert_eq!(together.blocks.len(), 1);
        assert!(apart.blocks.len() >= 11);
        // mesma área gravada
        assert!((together.cut_mm - apart.cut_mm).abs() < 0.01 * apart.cut_mm);
    }

    #[test]
    fn bad_input_is_refused_with_a_clear_message() {
        let db = font_db();
        assert_eq!(render_text(&spec("   "), db.clone()).unwrap_err(), TextError::Empty);
        let mut s = spec("A");
        s.size_mm = 0.0;
        assert_eq!(render_text(&s, db.clone()).unwrap_err(), TextError::BadSize);
        s = spec("A");
        s.family = "Fonte Que Não Existe 123".into();
        assert_eq!(render_text(&s, db.clone()).unwrap_err(), TextError::NoFont("Fonte Que Não Existe 123".into()));
        assert_eq!(render_text(&spec(&"a".repeat(MAX_TEXT_CHARS + 1)), db).unwrap_err(), TextError::TooLong);
    }

    #[test]
    fn markup_in_the_text_is_just_text() {
        let db = font_db();
        if !has_arial(&db) {
            return;
        }
        assert!(render_text(&spec("<b>&\"'</b>"), db).is_ok());
    }
}
