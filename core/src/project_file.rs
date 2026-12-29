//! Arquivo de projeto `.lzp`: um ZIP com `project.json` dentro (formato próprio, versionado).
//! O ZIP deixa espaço para guardar as imagens originais quando o modo Imagem chegar.
//!
//! Versão 1: camadas e formas no nível de cima. Versão 2: mais a lista `pages`, com a página
//! aberta (`page`) repetida no nível de cima. Um projeto de uma página só continua na versão 1.
//! Abrir nunca confia no arquivo: tudo é conferido.

use std::collections::HashSet;
use std::io::{Cursor, Read, Write};
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::model::{Layer, ProjectSnapshot, Shape};

pub const FORMAT: &str = "lzp";
pub const VERSION: u32 = 2;
/// Projetos sem páginas são gravados assim, e versões antigas do app ainda abrem.
const VERSION_ONE_PAGE: u32 = 1;
const MAX_PAGES: usize = 50;
const MAX_PAGE_NAME: usize = 40;
pub const EXTENSION: &str = "lzp";
const ENTRY: &str = "project.json";
/// Tamanho máximo do `project.json` descompactado (protege contra ZIP-bomba).
const MAX_JSON_BYTES: u64 = 512 * 1024 * 1024;
const MAX_SHAPES: usize = 200_000;
const MAX_POINTS: usize = 20_000_000;
const LAYER_COUNT: u8 = 30;

/// Aparelho para o qual o projeto foi feito: só para avisar se a máquina mudou.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DeviceHint {
    pub name: String,
    pub width_mm: f64,
    pub height_mm: f64,
}

/// Uma página do projeto, com camadas próprias.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Page {
    pub name: String,
    #[serde(flatten)]
    pub content: ProjectSnapshot,
}

#[derive(Debug, Serialize, Deserialize)]
struct File {
    format: String,
    version: u32,
    units: String,
    #[serde(default)]
    device_hint: Option<DeviceHint>,
    layers: Vec<Layer>,
    shapes: Vec<Shape>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pages: Vec<Page>,
    /// A página aberta, contando de 0.
    #[serde(default)]
    page: usize,
    #[serde(default)]
    notes: String,
}

/// O que se lê de um `.lzp`, já conferido.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct OpenedProject {
    /// O conteúdo da página aberta.
    pub project: ProjectSnapshot,
    /// Todas as páginas; vazio quando o projeto tem uma só.
    pub pages: Vec<Page>,
    pub page: usize,
    pub device_hint: Option<DeviceHint>,
    /// Coisas corrigidas ao abrir, em português, para mostrar ao usuário.
    pub warnings: Vec<String>,
}

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum ProjectFileError {
    #[error("Não foi possível ler o arquivo: {0}")]
    Io(String),
    #[error("Este arquivo não é um projeto deste app (ou está corrompido).")]
    NotAProject,
    #[error("Este projeto foi salvo por uma versão mais nova do app (formato {0}). Atualize o app para abri-lo.")]
    TooNew(u32),
    #[error("O projeto está danificado: {0}")]
    Invalid(String),
    #[error("O projeto é grande demais para abrir ({0}).")]
    TooBig(String),
}

/// Monta o `.lzp` em memória.
pub fn to_bytes(p: &ProjectSnapshot, device_hint: Option<DeviceHint>) -> Result<Vec<u8>, ProjectFileError> {
    to_bytes_pages(p, &[], 0, device_hint)
}

fn to_bytes_pages(p: &ProjectSnapshot, pages: &[Page], page: usize, device_hint: Option<DeviceHint>) -> Result<Vec<u8>, ProjectFileError> {
    let file = File {
        format: FORMAT.into(),
        version: if pages.is_empty() { VERSION_ONE_PAGE } else { VERSION },
        units: "mm".into(),
        device_hint,
        layers: p.layers.clone(),
        shapes: p.shapes.clone(),
        pages: pages.to_vec(),
        page,
        notes: String::new(),
    };
    let json = serde_json::to_vec(&file).map_err(|e| ProjectFileError::Io(e.to_string()))?;
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    zip.start_file(ENTRY, opts).map_err(|e| ProjectFileError::Io(e.to_string()))?;
    zip.write_all(&json).map_err(|e| ProjectFileError::Io(e.to_string()))?;
    Ok(zip.finish().map_err(|e| ProjectFileError::Io(e.to_string()))?.into_inner())
}

/// Lê e confere um `.lzp`.
pub fn from_bytes(bytes: &[u8]) -> Result<OpenedProject, ProjectFileError> {
    from_bytes_limited(bytes, MAX_JSON_BYTES)
}

fn from_bytes_limited(bytes: &[u8], max_json: u64) -> Result<OpenedProject, ProjectFileError> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| ProjectFileError::NotAProject)?;
    let mut entry = zip.by_name(ENTRY).map_err(|_| ProjectFileError::NotAProject)?;
    if entry.size() > max_json {
        return Err(ProjectFileError::TooBig(format!("{} MB de dados", entry.size() / 1024 / 1024)));
    }
    let mut json = Vec::new();
    // `take` também limita se o tamanho declarado no ZIP mentir
    (&mut entry).take(max_json + 1).read_to_end(&mut json).map_err(|_| ProjectFileError::NotAProject)?;
    if json.len() as u64 > max_json {
        return Err(ProjectFileError::TooBig("dados demais".into()));
    }
    drop(entry);

    // Primeiro só o cabeçalho: um arquivo de versão mais nova pode ter um formato que esta não entende.
    #[derive(Deserialize)]
    struct Head {
        format: String,
        version: u32,
    }
    let head: Head = serde_json::from_slice(&json).map_err(|_| ProjectFileError::NotAProject)?;
    if head.format != FORMAT {
        return Err(ProjectFileError::NotAProject);
    }
    if head.version > VERSION {
        return Err(ProjectFileError::TooNew(head.version));
    }
    if head.version == 0 {
        return Err(ProjectFileError::Invalid("versão 0 não existe".into()));
    }
    let file: File = serde_json::from_slice(&json).map_err(|e| ProjectFileError::Invalid(e.to_string()))?;
    check(file)
}

fn check(file: File) -> Result<OpenedProject, ProjectFileError> {
    if file.units != "mm" {
        return Err(ProjectFileError::Invalid(format!("unidade \"{}\" desconhecida", file.units)));
    }
    let mut warnings = Vec::new();
    if file.pages.is_empty() {
        let project = check_page(ProjectSnapshot { layers: file.layers, shapes: file.shapes }, &mut warnings)?;
        return Ok(OpenedProject { project, pages: Vec::new(), page: 0, device_hint: file.device_hint, warnings });
    }
    if file.pages.len() > MAX_PAGES {
        return Err(ProjectFileError::TooBig(format!("{} páginas", file.pages.len())));
    }
    if file.pages.iter().map(|p| p.content.shapes.len()).sum::<usize>() > MAX_SHAPES {
        return Err(ProjectFileError::TooBig("objetos demais".into()));
    }
    let page = file.page.min(file.pages.len() - 1);
    let mut pages = Vec::with_capacity(file.pages.len());
    for (i, p) in file.pages.into_iter().enumerate() {
        let name: String = p.name.trim().chars().filter(|c| !c.is_control()).take(MAX_PAGE_NAME).collect();
        let name = if name.is_empty() { format!("Página {}", i + 1) } else { name };
        let mut own = Vec::new();
        let content = check_page(p.content, &mut own).map_err(|e| match e {
            ProjectFileError::Invalid(m) => ProjectFileError::Invalid(format!("{m} (página \"{name}\")")),
            other => other,
        })?;
        warnings.extend(own.into_iter().map(|w| format!("{name}: {w}")));
        pages.push(Page { name, content });
    }
    Ok(OpenedProject { project: pages[page].content.clone(), pages, page, device_hint: file.device_hint, warnings })
}

fn check_page(file: ProjectSnapshot, warnings: &mut Vec<String>) -> Result<ProjectSnapshot, ProjectFileError> {
    let bad = |m: String| ProjectFileError::Invalid(m);
    if file.shapes.len() > MAX_SHAPES {
        return Err(ProjectFileError::TooBig(format!("{} objetos", file.shapes.len())));
    }
    let points: usize = file.shapes.iter().flat_map(|s| &s.polylines).map(|p| p.points.len()).sum();
    if points > MAX_POINTS {
        return Err(ProjectFileError::TooBig(format!("{points} pontos")));
    }

    let mut seen = HashSet::new();
    let mut layers = Vec::with_capacity(file.layers.len());
    for l in file.layers {
        if l.index >= LAYER_COUNT {
            return Err(bad(format!("camada {} não existe (são 0 a {})", l.index, LAYER_COUNT - 1)));
        }
        if !seen.insert(l.index) {
            return Err(bad(format!("a camada {} aparece duas vezes", l.index)));
        }
        if l.extra.len() > crate::model::MAX_EXTRA_OPS {
            return Err(bad(format!("operações demais na camada {}", l.name)));
        }
        for cut in std::iter::once(&l.cut).chain(l.extra.iter().map(|o| &o.cut)) {
            cut.check().map_err(|m| bad(format!("{m} na camada {}", l.name)))?;
        }
        layers.push(l);
    }

    let mut ids = HashSet::new();
    let mut shapes = Vec::with_capacity(file.shapes.len());
    let mut renamed = 0;
    for (i, mut s) in file.shapes.into_iter().enumerate() {
        if s.layer >= LAYER_COUNT {
            return Err(bad(format!("um objeto usa a camada {}, que não existe", s.layer)));
        }
        if !s.transform.iter().all(|v| v.is_finite()) || s.polylines.iter().flat_map(|p| &p.points).any(|p| !p.x.is_finite() || !p.y.is_finite()) {
            return Err(bad("um objeto tem coordenadas inválidas".into()));
        }
        if let Some(img) = &s.image {
            img.adjusted_pixels().map_err(|m| bad(format!("uma imagem: {m}")))?;
        }
        if let Some(t) = &s.text {
            t.check().map_err(|e| bad(format!("um texto: {e}")))?;
        }
        if s.group.as_ref().is_some_and(|g| g.is_empty() || g.len() > 64) {
            return Err(bad("um objeto tem um grupo inválido".into()));
        }
        if s.bridges.len() > crate::model::MAX_BRIDGES
            || s.bridges.iter().any(|b| !b.x.is_finite() || !b.y.is_finite() || !(b.w > 0.0 && b.w <= crate::model::MAX_TAB_MM))
        {
            return Err(bad("um objeto tem pontes inválidas".into()));
        }
        // uma medida nunca pode ser gravada, mesmo que o arquivo diga outra coisa
        s.hidden |= s.measure;
        if s.id.is_empty() || !ids.insert(s.id.clone()) {
            // ids repetidos quebrariam a seleção: dá um novo sem perder o objeto
            let mut n = i;
            while !ids.insert(format!("r{n}")) {
                n += 1;
            }
            s.id = format!("r{n}");
            renamed += 1;
        }
        if !s.measure && !seen.contains(&s.layer) {
            seen.insert(s.layer);
            layers.push(Layer::new(s.layer));
            warnings.push(format!("A camada {:02} não tinha configuração; foi criada com os valores padrão.", s.layer));
        }
        shapes.push(s);
    }
    if renamed > 0 {
        warnings.push(format!("{renamed} objeto(s) tinham identificação repetida e foram renumerados."));
    }
    Ok(ProjectSnapshot { layers, shapes })
}

/// Grava com segurança: arquivo temporário ao lado, depois troca de nome.
/// Se faltar luz no meio, o projeto antigo continua inteiro.
pub fn save(path: &Path, p: &ProjectSnapshot, device_hint: Option<DeviceHint>) -> Result<(), ProjectFileError> {
    save_pages(path, p, &[], 0, device_hint)
}

/// `pages`: todas as páginas (vazio = uma só); `p` é o conteúdo da aberta, `page`.
pub fn save_pages(path: &Path, p: &ProjectSnapshot, pages: &[Page], page: usize, device_hint: Option<DeviceHint>) -> Result<(), ProjectFileError> {
    let bytes = to_bytes_pages(p, pages, page, device_hint)?;
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = std::path::PathBuf::from(tmp);
    let io = |e: std::io::Error| ProjectFileError::Io(e.to_string());
    {
        let mut f = std::fs::File::create(&tmp).map_err(io)?;
        f.write_all(&bytes).map_err(io)?;
        f.sync_all().map_err(io)?;
    }
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        io(e)
    })
}

pub fn open(path: &Path) -> Result<OpenedProject, ProjectFileError> {
    let meta = std::fs::metadata(path).map_err(|e| ProjectFileError::Io(e.to_string()))?;
    if meta.len() > MAX_JSON_BYTES {
        return Err(ProjectFileError::TooBig(format!("{} MB", meta.len() / 1024 / 1024)));
    }
    let bytes = std::fs::read(path).map_err(|e| ProjectFileError::Io(e.to_string()))?;
    from_bytes(&bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::{Polyline, Pt};
    use crate::model::{IDENTITY, LayerMode};

    fn sample() -> ProjectSnapshot {
        let mut l0 = Layer::new(0);
        l0.name = "Corte ção 🔥".into();
        l0.cut.power_max = 85.0;
        let mut l3 = Layer::new(3);
        l3.mode = LayerMode::Line;
        l3.output = false;
        let sq = Polyline { points: vec![Pt::new(0.0, 0.0), Pt::new(10.0, 0.0), Pt::new(10.0, 10.0)], closed: true };
        ProjectSnapshot {
            layers: vec![l3, l0],
            shapes: vec![
                Shape { id: "a".into(), layer: 0, transform: [2.0, 0.0, 0.0, 0.5, 30.0, 40.0], polylines: vec![sq.clone()], hidden: false, image: None, text: Some(crate::text::TextSpec { text: "Olá\nMundo".into(), family: "Arial".into(), size_mm: 12.0, bold: true, italic: false, align: crate::text::TextAlign::Center, letter_spacing_mm: 0.5, line_spacing: 1.2 }), group: None, bridges: Vec::new(), measure: false },
                Shape { id: "b".into(), layer: 3, transform: IDENTITY, polylines: vec![sq], hidden: true, image: None, text: None, group: Some("g1".into()), bridges: Vec::new(), measure: false },
                {
                    let img = crate::model::ImageData::new(2, 2, 8.0, 8.0, &[0, 64, 128, 255]);
                    Shape { id: "c".into(), layer: 0, transform: IDENTITY, polylines: vec![img.outline()], hidden: false, image: Some(img), text: None, group: None, bridges: Vec::new(), measure: false }
                },
            ],
        }
    }

    fn json_zip(json: &str) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        zip.start_file(ENTRY, zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(json.as_bytes()).unwrap();
        zip.finish().unwrap().into_inner()
    }

    fn with(edit: impl FnOnce(&mut serde_json::Value)) -> Vec<u8> {
        let bytes = to_bytes(&sample(), None).unwrap();
        let mut z = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        let mut s = String::new();
        z.by_name(ENTRY).unwrap().read_to_string(&mut s).unwrap();
        let mut v: serde_json::Value = serde_json::from_str(&s).unwrap();
        edit(&mut v);
        json_zip(&v.to_string())
    }

    #[test]
    fn round_trip_keeps_everything_including_layer_order() {
        let hint = DeviceHint { name: "Meu laser".into(), width_mm: 400.0, height_mm: 300.0 };
        let o = from_bytes(&to_bytes(&sample(), Some(hint.clone())).unwrap()).unwrap();
        assert_eq!(o.project, sample());
        assert_eq!(o.device_hint, Some(hint));
        assert!(o.warnings.is_empty());
    }

    #[test]
    fn save_and_open_from_disk_leaves_no_temp_file() {
        let dir = std::env::temp_dir().join(format!("lzp-test-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("placa ção.lzp");
        save(&path, &sample(), None).unwrap();
        save(&path, &sample(), None).unwrap(); // regravar por cima também funciona
        assert_eq!(open(&path).unwrap().project, sample());
        let names: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(names.len(), 1, "sobrou arquivo temporário: {names:?}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn other_files_are_not_projects() {
        assert_eq!(from_bytes(b"<svg/>"), Err(ProjectFileError::NotAProject));
        assert_eq!(from_bytes(&json_zip(r#"{"format":"outro","version":1}"#)), Err(ProjectFileError::NotAProject));
        assert_eq!(from_bytes(&json_zip("não é json")), Err(ProjectFileError::NotAProject));
    }

    #[test]
    fn newer_version_says_to_update_instead_of_failing_on_fields() {
        let r = from_bytes(&json_zip(r#"{"format":"lzp","version":7,"pages":[]}"#));
        assert_eq!(r, Err(ProjectFileError::TooNew(7)));
        assert!(r.unwrap_err().to_string().contains("versão mais nova"));
    }

    #[test]
    fn bad_values_are_refused_with_a_reason() {
        let cases: Vec<(Box<dyn FnOnce(&mut serde_json::Value)>, &str)> = vec![
            (Box::new(|v| v["layers"][0]["cut"]["power_max"] = 150.into()), "potência máxima"),
            (Box::new(|v| v["layers"][0]["cut"]["kerf_mm"] = 5.into()), "largura do corte"),
            (Box::new(|v| v["layers"][0]["cut"]["speed_mm_s"] = 0.into()), "velocidade"),
            (Box::new(|v| v["layers"][0]["cut"]["passes"] = 0.into()), "passadas"),
            (Box::new(|v| v["layers"][0]["index"] = 40.into()), "camada 40"),
            (Box::new(|v| v["layers"][1]["index"] = 3.into()), "duas vezes"),
            (Box::new(|v| v["shapes"][0]["layer"] = 31.into()), "camada 31"),
            (Box::new(|v| v["units"] = "in".into()), "unidade"),
            (Box::new(|v| v["shapes"][0]["transform"] = serde_json::json!([1, 0, 0])), "O projeto está danificado"),
            (Box::new(|v| v["shapes"][2]["image"]["width_px"] = 3.into()), "uma imagem"),
            (Box::new(|v| v["shapes"][2]["image"]["gray"] = "%%%".into()), "uma imagem"),
            (Box::new(|v| v["shapes"][2]["image"]["adjust"] = serde_json::json!({"brightness": 0, "contrast": 0, "gamma": 0, "invert": false})), "os ajustes"),
            (Box::new(|v| v["shapes"][0]["text"]["size_mm"] = 0.0.into()), "um texto"),
            (Box::new(|v| v["shapes"][1]["group"] = "".into()), "grupo inválido"),
            (Box::new(|v| v["shapes"][0]["text"]["text"] = " ".into()), "um texto"),
        ];
        for (edit, want) in cases {
            let e = from_bytes(&with(edit)).unwrap_err().to_string();
            assert!(e.contains(want), "esperava \"{want}\" em: {e}");
        }
    }

    #[test]
    fn repeated_ids_and_missing_layers_are_fixed_and_reported() {
        let o = from_bytes(&with(|v| {
            v["shapes"][1]["id"] = "a".into();
            v["shapes"][1]["layer"] = 7.into();
        }))
        .unwrap();
        let ids: Vec<_> = o.project.shapes.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids.len(), 3);
        assert_ne!(ids[0], ids[1]);
        assert!(o.project.layers.iter().any(|l| l.index == 7));
        assert_eq!(o.warnings.len(), 2, "{:?}", o.warnings);
    }

    #[test]
    fn pages_round_trip_and_one_page_stays_in_the_old_format() {
        let blank = ProjectSnapshot { layers: vec![], shapes: vec![] };
        let pages = vec![Page { name: "Frente".into(), content: sample() }, Page { name: " ".into(), content: blank.clone() }];
        let o = from_bytes(&to_bytes_pages(&blank, &pages, 1, None).unwrap()).unwrap();
        assert_eq!((o.page, &o.project), (1, &blank));
        assert_eq!(o.pages[0], pages[0]);
        assert_eq!(o.pages[1].name, "Página 2", "sem nome ganha um");
        let version = |b: Vec<u8>| {
            let mut z = zip::ZipArchive::new(Cursor::new(b)).unwrap();
            serde_json::from_reader::<_, serde_json::Value>(z.by_name(ENTRY).unwrap()).unwrap()["version"].as_u64()
        };
        assert_eq!(version(to_bytes(&sample(), None).unwrap()), Some(1));
        assert_eq!(version(to_bytes_pages(&blank, &pages, 0, None).unwrap()), Some(2));
        // um erro diz em que página está, e uma página aberta que não existe vira a última
        let mut broken = pages.clone();
        broken[0].content.layers[0].cut.passes = 0;
        let e = from_bytes(&to_bytes_pages(&blank, &broken, 0, None).unwrap()).unwrap_err().to_string();
        assert!(e.contains("Frente") && e.contains("passadas"), "{e}");
        assert_eq!(from_bytes(&to_bytes_pages(&blank, &pages, 9, None).unwrap()).unwrap().page, 1);
    }

    #[test]
    fn zip_bomb_is_stopped() {
        // 4 MB de espaços compactam para quase nada; o limite real é 512 MB, aqui 1 MB
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        zip.start_file(ENTRY, opts).unwrap();
        zip.write_all(&vec![b' '; 4 * 1024 * 1024]).unwrap();
        let bytes = zip.finish().unwrap().into_inner();
        assert!(bytes.len() < 64 * 1024);
        assert!(matches!(from_bytes_limited(&bytes, 1024 * 1024), Err(ProjectFileError::TooBig(_))));
    }

    #[test]
    fn hand_bridges_and_measures_come_back_and_a_measure_is_always_hidden() {
        let line = crate::geom::Polyline { points: vec![crate::geom::Pt::new(0.0, 0.0), crate::geom::Pt::new(9.0, 0.0)], closed: false };
        let shape = |id: &str| Shape { id: id.into(), layer: 5, transform: crate::model::IDENTITY, polylines: vec![line.clone()], hidden: false, image: None, text: None, group: None, bridges: Vec::new(), measure: false };
        let cut = Shape { bridges: vec![crate::model::Bridge { x: 4.0, y: 0.0, w: 1.5 }], ..shape("a") };
        let measure = Shape { layer: 9, measure: true, ..shape("m") };
        let back = from_bytes(&to_bytes(&ProjectSnapshot { layers: vec![Layer::new(5)], shapes: vec![cut.clone(), measure] }, None).unwrap()).unwrap();
        assert_eq!(back.project.shapes[0], cut);
        assert!(back.project.shapes[1].measure && back.project.shapes[1].hidden);
        // a medida não cria camada
        assert_eq!((back.project.layers.len(), back.warnings.len()), (1, 0));
        let bad = Shape { bridges: vec![crate::model::Bridge { x: 4.0, y: 0.0, w: -1.0 }], ..shape("a") };
        assert!(from_bytes(&to_bytes(&ProjectSnapshot { layers: vec![Layer::new(5)], shapes: vec![bad] }, None).unwrap()).is_err());
    }
}
