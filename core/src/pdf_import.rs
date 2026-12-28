//! Importação de PDF e de AI. Um arquivo do Illustrator salvo com "compatível com PDF" é um PDF por
//! dentro, então os dois passam por aqui. Entram os traços e os textos (em contorno) da primeira página.

use crate::geom::{Bounds, FLATTEN_TOLERANCE_MM, Polyline, Pt, flatten_cubic, flatten_quad};
use crate::svg_import::{ImportResult, ImportedShape};
use hayro_interpret::font::{Glyph, GlyphRun};
use hayro_interpret::hayro_cmap::BfString;
use hayro_interpret::hayro_syntax::{LoadPdfError, Pdf};
use hayro_interpret::kurbo::{Affine, BezPath, PathEl, Point, Rect, Shape as _};
use hayro_interpret::{
    BlendMode, ClipPath, Context, Device, DrawMode, DrawProps, Image, ImageDrawProps, InterpreterCache, InterpreterSettings, Paint, SoftMask, TransformExt, interpret_page,
};

/// 1 ponto de PDF = 1/72 de polegada.
const MM_PER_PT: f64 = 25.4 / 72.0;
const MAX_BYTES: usize = 200 * 1024 * 1024;
/// Folga ao comparar com a página e com os recortes.
const SLACK_MM: f64 = 0.05;
/// O interpretador é recursivo: numa linha própria, um arquivo malfeito não derruba o app.
const STACK_BYTES: usize = 32 * 1024 * 1024;

#[derive(Debug, PartialEq, thiserror::Error)]
pub enum PdfImportError {
    #[error("O arquivo não é um PDF válido (ou está corrompido).")]
    Invalid,
    #[error("Este arquivo do Illustrator foi salvo sem a parte em PDF. No Illustrator, salve de novo com a opção de compatibilidade com PDF ligada, ou exporte em SVG.")]
    OldAi,
    #[error("Este PDF tem senha. Salve uma cópia sem senha e importe de novo.")]
    Locked,
    #[error("O arquivo passa de 200 MB. Exporte só a arte que vai gravar.")]
    TooBig,
    #[error("A primeira página não tem nenhum traço que dê para usar. Se ela é uma imagem, importe a imagem (PNG ou JPG).")]
    Empty,
}

pub fn import_pdf(bytes: &[u8]) -> Result<ImportResult, PdfImportError> {
    if bytes.len() > MAX_BYTES {
        return Err(PdfImportError::TooBig);
    }
    let head = &bytes[..bytes.len().min(1024)];
    let has = |mark: &[u8]| head.windows(mark.len()).any(|w| w == mark);
    if !has(b"%PDF-") {
        return Err(if has(b"%!PS") { PdfImportError::OldAi } else { PdfImportError::Invalid });
    }
    let data = bytes.to_vec();
    std::thread::Builder::new()
        .stack_size(STACK_BYTES)
        .spawn(move || read(data))
        .map_err(|_| PdfImportError::Invalid)?
        .join()
        .unwrap_or(Err(PdfImportError::Invalid))
}

fn read(data: Vec<u8>) -> Result<ImportResult, PdfImportError> {
    let pdf = Pdf::new(data).map_err(|e| match e {
        LoadPdfError::Decryption(_) => PdfImportError::Locked,
        LoadPdfError::Invalid => PdfImportError::Invalid,
    })?;
    let page = pdf.pages().first().ok_or(PdfImportError::Invalid)?;
    // páginas muito grandes declaram uma unidade maior que o ponto
    let unit = page.raw().get::<f32>(b"UserUnit".as_slice()).filter(|u| u.is_finite() && *u > 0.0).unwrap_or(1.0) as f64;
    let k = MM_PER_PT * unit;
    let (w, h) = page.render_dimensions();
    let (width_mm, height_mm) = (w as f64 * k, h as f64 * k);

    let initial = page.initial_transform(true).to_kurbo();
    let cache = InterpreterCache::new();
    let mut ctx = Context::new(initial, Rect::new(0.0, 0.0, w as f64, h as f64), &cache, pdf.xref(), InterpreterSettings::default());
    let mut out = Collector { to_mm: Affine::scale(k), page: Bounds { min: Pt::new(0.0, 0.0), max: Pt::new(width_mm, height_mm) }, shapes: Vec::new(), last_was_fill: false, clips: Vec::new(), warnings: Vec::new(), text: String::new() };
    interpret_page(page, &mut ctx, &mut out);

    if out.text.replace(char::is_whitespace, "").contains("savedwithoutPDFContent") {
        return Err(PdfImportError::OldAi);
    }
    if out.shapes.is_empty() {
        return Err(PdfImportError::Empty);
    }
    let pages = pdf.pages().len();
    if pages > 1 {
        out.warn(&format!("O arquivo tem {pages} páginas. Só a primeira foi importada."));
    }
    Ok(ImportResult { shapes: out.shapes, width_mm, height_mm, warnings: out.warnings })
}

/// Recebe os desenhos da página e guarda só os caminhos, em milímetros.
struct Collector {
    to_mm: Affine,
    page: Bounds,
    shapes: Vec<ImportedShape>,
    /// A última forma veio de um preenchimento (o contorno dela pode chegar logo em seguida).
    last_was_fill: bool,
    /// Recortes ativos: a caixa e se o recorte é um retângulo reto.
    clips: Vec<(Option<Bounds>, bool)>,
    warnings: Vec<String>,
    text: String,
}

impl Collector {
    fn warn(&mut self, msg: &str) {
        if !self.warnings.iter().any(|w| w == msg) {
            self.warnings.push(msg.into());
        }
    }

    fn add(&mut self, polylines: Vec<Polyline>, paint: &Paint<'_>, fill: bool) {
        let Some(b) = polylines.iter().filter_map(Polyline::bounds).reduce(Bounds::union) else { return };
        let color = match paint {
            Paint::Color(c) => {
                let [r, g, b, _] = c.to_rgba().to_rgba8();
                [r, g, b]
            }
            Paint::Pattern(_) => [0, 0, 0],
        };
        let covers = |outer: Bounds, inner: Bounds| {
            outer.min.x <= inner.min.x + SLACK_MM && outer.min.y <= inner.min.y + SLACK_MM && outer.max.x >= inner.max.x - SLACK_MM && outer.max.y >= inner.max.y - SLACK_MM
        };
        // o fundo branco que muitos programas põem na página não é arte
        if fill && color == [255; 3] && covers(b, self.page) {
            return;
        }
        for (clip, straight) in self.clips.clone() {
            let outside = clip.is_none_or(|c| b.max.x < c.min.x || b.min.x > c.max.x || b.max.y < c.min.y || b.min.y > c.max.y);
            if outside {
                return; // escondido no original
            }
            if !straight || !clip.is_some_and(|c| covers(c, b)) {
                self.warn("Partes da arte ficam escondidas por um recorte (máscara) no original e entraram inteiras. Confira antes de gravar.");
            }
        }
        // preenchimento e contorno do mesmo desenho são uma forma só, com a cor do contorno (como no SVG)
        if !fill
            && self.last_was_fill
            && let Some(last) = self.shapes.last_mut()
            && last.polylines == polylines
        {
            last.color = color;
            self.last_was_fill = false;
            return;
        }
        self.last_was_fill = fill;
        self.shapes.push(ImportedShape { color, polylines, image: None });
    }
}

impl<'a> Device<'a> for Collector {
    fn draw_path(&mut self, path: &BezPath, props: DrawProps<'a>, mode: &DrawMode) {
        let fill = matches!(mode, DrawMode::Fill(_));
        self.add(polylines(path, self.to_mm * props.transform, fill), &props.paint, fill);
    }

    fn draw_glyph_run(&mut self, run: &GlyphRun<'_, 'a>, props: DrawProps<'a>, mode: &DrawMode) {
        if matches!(mode, DrawMode::Invisible) {
            return; // texto de busca por cima de uma página escaneada
        }
        let fill = !matches!(mode, DrawMode::Stroke(_));
        let mut all = Vec::new();
        for g in run.glyphs() {
            match &**g {
                Glyph::Outline(o) => {
                    match o.as_unicode() {
                        Some(BfString::Char(c)) => self.text.push(c),
                        Some(BfString::String(s)) => self.text.push_str(&s),
                        None => {}
                    }
                    all.extend(polylines(&o.outline(), self.to_mm * props.transform * g.transform(), true));
                }
                Glyph::Type3(t) => t.interpret(self, props.transform, g.transform(), &props.paint),
            }
        }
        self.add(all, &props.paint, fill);
    }

    fn draw_image(&mut self, _: Image<'a, '_>, _: ImageDrawProps<'a>) {
        self.warn("As imagens dentro do arquivo foram ignoradas. Importe a imagem separadamente.");
    }

    fn push_clip_path(&mut self, clip: &ClipPath) {
        let mut path = clip.path.clone();
        path.apply_affine(self.to_mm);
        let r = path.bounding_box();
        let empty = path.elements().is_empty() || !r.is_finite();
        let straight = (path.area().abs() - r.area()).abs() <= r.area() * 1e-3 + 1e-6;
        self.clips.push(((!empty).then(|| Bounds { min: Pt::new(r.x0, r.y0), max: Pt::new(r.x1, r.y1) }), straight));
    }

    fn pop_clip(&mut self) {
        self.clips.pop();
    }

    fn push_transparency_group(&mut self, _: f32, _: Option<SoftMask<'a>>, _: BlendMode, _: bool, _: bool) {}
    fn pop_transparency_group(&mut self) {}
}

/// Um caminho em polilinhas de milímetros. `fill`: quem preenche fecha todo contorno, mesmo sem pedir.
fn polylines(path: &BezPath, to_mm: Affine, fill: bool) -> Vec<Polyline> {
    let at = |p: Point| {
        let q = to_mm * p;
        Pt::new(q.x, q.y)
    };
    let mut out = Vec::new();
    let mut cur: Vec<Pt> = Vec::new();
    let finish = |cur: &mut Vec<Pt>, closed: bool, out: &mut Vec<Polyline>| {
        let mut points = std::mem::take(cur);
        points.dedup_by(|a, b| a.dist(*b) < 1e-9);
        // um traço que volta ao começo é um contorno fechado, mesmo sem o comando de fechar
        let returns = points.len() > 3 && points[0].dist(points[points.len() - 1]) < 1e-6;
        if returns {
            points.pop();
        }
        if points.len() >= 2 && points.iter().all(|p| p.x.is_finite() && p.y.is_finite()) {
            let closed = (closed || fill || returns) && points.len() > 2;
            out.push(Polyline { points, closed });
        }
    };
    let mut start = Pt::new(0.0, 0.0);
    for el in path.elements() {
        // depois de fechar, o traço seguinte sai do começo do contorno anterior
        if cur.is_empty() && !matches!(el, PathEl::MoveTo(_) | PathEl::ClosePath) {
            cur.push(start);
        }
        let last = cur.last().copied().unwrap_or(start);
        match *el {
            PathEl::MoveTo(p) => {
                finish(&mut cur, false, &mut out);
                start = at(p);
                cur.push(start);
            }
            PathEl::LineTo(p) => cur.push(at(p)),
            PathEl::QuadTo(c, p) => flatten_quad(last, at(c), at(p), FLATTEN_TOLERANCE_MM, &mut cur),
            PathEl::CurveTo(a, b, p) => flatten_cubic(last, at(a), at(b), at(p), FLATTEN_TOLERANCE_MM, &mut cur),
            PathEl::ClosePath => finish(&mut cur, true, &mut out),
        }
    }
    finish(&mut cur, false, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Um PDF mínimo, com a tabela de posições certa. `page`: entradas a mais na página.
    fn pdf(page: &str, content: &str, pages: usize) -> Vec<u8> {
        let kids: String = (0..pages).map(|i| format!("{} 0 R ", 5 + i)).collect();
        let mut objs = vec![
            "<</Type/Catalog/Pages 2 0 R>>".to_string(),
            format!("<</Type/Pages/Kids[{kids}]/Count {pages}>>"),
            format!("<</Length {}>>stream\n{content}\nendstream", content.len()),
            "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>".to_string(),
        ];
        for _ in 0..pages {
            objs.push(format!("<</Type/Page/Parent 2 0 R/MediaBox[0 0 720 360]{page}/Contents 3 0 R/Resources<</Font<</F1 4 0 R>>>>>>"));
        }
        let mut out = String::from("%PDF-1.7\n");
        let mut at = Vec::new();
        for (i, o) in objs.iter().enumerate() {
            at.push(out.len());
            out += &format!("{} 0 obj\n{o}\nendobj\n", i + 1);
        }
        let xref = out.len();
        out += &format!("xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1);
        for a in at {
            out += &format!("{a:010} 00000 n \n");
        }
        out += &format!("trailer<</Size {}/Root 1 0 R>>\nstartxref\n{xref}\n%%EOF", objs.len() + 1);
        out.into_bytes()
    }
    fn bounds(s: &ImportedShape) -> [f64; 4] {
        let b = s.polylines.iter().filter_map(Polyline::bounds).reduce(Bounds::union).unwrap();
        [b.min.x, b.min.y, b.max.x, b.max.y].map(|v| (v * 100.0).round() / 100.0)
    }

    #[test]
    fn a_box_lands_where_it_is_on_the_page_and_colors_become_shapes() {
        // 720 × 360 pt = 254 × 127 mm; o Y do PDF sobe, o do app desce
        let r = import_pdf(&pdf("", "1 1 1 rg 0 0 720 360 re f 1 0 0 RG 72 72 144 36 re S 0 0 1 rg 0 1 0 RG 288 72 72 72 re B 0 0 m 72 0 l S", 1)).unwrap();
        assert!((r.width_mm - 254.0).abs() < 1e-3 && (r.height_mm - 127.0).abs() < 1e-3);
        assert_eq!(r.shapes.len(), 3, "sem o fundo branco, e preenchido com contorno é uma forma só");
        assert_eq!(bounds(&r.shapes[0]), [25.4, 88.9, 76.2, 101.6]);
        assert!(r.shapes[0].polylines[0].closed && r.shapes[0].polylines[0].points.len() == 4);
        assert_eq!(r.shapes.iter().map(|s| s.color).collect::<Vec<_>>(), [[255, 0, 0], [0, 255, 0], [0, 255, 0]]);
        assert!(!r.shapes[2].polylines[0].closed);
        assert!(r.warnings.is_empty(), "{:?}", r.warnings);
    }

    #[test]
    fn rotation_unit_crop_and_curves_are_respected() {
        let r = import_pdf(&pdf("/Rotate 90", "72 72 144 36 re S", 1)).unwrap();
        assert!((r.width_mm - 127.0).abs() < 1e-3 && (r.height_mm - 254.0).abs() < 1e-3);
        assert_eq!(bounds(&r.shapes[0]), [25.4, 25.4, 38.1, 76.2]);
        let r = import_pdf(&pdf("/UserUnit 2", "72 72 144 36 re S", 1)).unwrap();
        assert_eq!(bounds(&r.shapes[0]), [50.8, 177.8, 152.4, 203.2]);
        let r = import_pdf(&pdf("/CropBox[72 72 216 108]", "72 72 144 36 re S", 1)).unwrap();
        assert_eq!(bounds(&r.shapes[0]), [0.0, 0.0, 50.8, 12.7]);
        // um quarto de círculo de raio 72 pt
        let r = import_pdf(&pdf("", "72 0 m 72 39.765 39.765 72 0 72 c S", 1)).unwrap();
        let len = r.shapes[0].polylines[0].length();
        assert!((len - 25.4 * std::f64::consts::FRAC_PI_2).abs() < 0.02, "{len}");
    }

    #[test]
    fn text_becomes_outlines_and_hidden_things_stay_out() {
        let r = import_pdf(&pdf("", "BT /F1 72 Tf 72 72 Td (Oi) Tj ET", 1)).unwrap();
        // O (dois contornos) e i (dois contornos), com cerca de 18 mm de altura
        assert_eq!(r.shapes.len(), 1);
        assert_eq!(r.shapes[0].polylines.len(), 4);
        let b = bounds(&r.shapes[0]);
        assert!((b[3] - b[1] - 18.5).abs() < 1.0 && (b[0] - 25.4).abs() < 2.0, "{b:?}");
        // invisível (página escaneada) e fora do recorte
        assert_eq!(import_pdf(&pdf("", "BT 3 Tr /F1 72 Tf 72 72 Td (Oi) Tj ET q 0 0 10 10 re W n 100 100 9 9 re S Q", 1)).unwrap_err(), PdfImportError::Empty);
        let r = import_pdf(&pdf("", "q 0 0 10 10 re W n 5 5 20 20 re S Q", 2)).unwrap();
        assert!(r.warnings[0].contains("recorte") && r.warnings[1].contains("2 páginas"), "{:?}", r.warnings);
    }

    #[test]
    fn bad_files_are_refused_with_the_reason() {
        assert_eq!(import_pdf(b"").unwrap_err(), PdfImportError::Invalid);
        assert_eq!(import_pdf(b"<svg/>").unwrap_err(), PdfImportError::Invalid);
        assert_eq!(import_pdf(b"%PDF-1.7\nlixo").unwrap_err(), PdfImportError::Invalid);
        assert_eq!(import_pdf(b"%!PS-Adobe-3.0\n%%Creator: Adobe Illustrator").unwrap_err(), PdfImportError::OldAi);
        assert_eq!(import_pdf(&pdf("", "BT /F1 12 Tf 9 99 Td (This is an Adobe Illustrator File that was) Tj 0 -14 Td (saved without PDF Content.) Tj ET", 1)).unwrap_err(), PdfImportError::OldAi);
        // cortado em qualquer ponto, nunca derruba o app
        let whole = pdf("", "72 72 144 36 re S BT /F1 72 Tf 72 72 Td (Oi) Tj ET", 1);
        for n in (0..whole.len()).step_by(13) {
            let _ = import_pdf(&whole[..n]);
        }
    }
}
