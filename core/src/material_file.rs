//! Arquivo de materiais `.lzmat`: os ajustes guardados em JSON (formato próprio, versionado),
//! para levar a outro computador ou guardar uma cópia.
//!
//! Importar nunca troca um ajuste que já existe: o que é igual fica de fora, e o que tem o mesmo
//! nome com outros valores entra com um número no uso ("Cortar (2)").

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::model::MaterialPreset;

pub const FORMAT: &str = "lzmat";
pub const VERSION: u32 = 1;
pub const EXTENSION: &str = "lzmat";
const MAX_BYTES: u64 = 4 * 1024 * 1024;
pub const MAX_MATERIALS: usize = 500;
/// Limite do modelo para o uso ("Cortar").
const MAX_USE: usize = 60;

#[derive(Serialize, Deserialize)]
struct FileV1 {
    format: String,
    version: u32,
    materials: Vec<serde_json::Value>,
}

#[derive(Debug, Default)]
pub struct Merge {
    /// Prontos para guardar (id vazio).
    pub add: Vec<MaterialPreset>,
    /// Quantos já existiam iguais.
    pub same: usize,
    /// Quantos entraram com outro nome, porque o deles já tinha outros valores.
    pub renamed: usize,
}

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum MaterialFileError {
    #[error("Não foi possível ler ou gravar o arquivo: {0}")]
    Io(String),
    #[error("Este arquivo não é um arquivo de materiais deste app (ou está corrompido).")]
    NotAMaterialFile,
    #[error("Este arquivo foi salvo por uma versão mais nova do app (formato {0}). Atualize o app para importá-lo.")]
    TooNew(u32),
    #[error("O arquivo não tem nenhum material.")]
    Empty,
    #[error("O arquivo tem materiais demais (máximo {MAX_MATERIALS}).")]
    TooMany,
    #[error("O material {0} do arquivo é inválido: {1}")]
    BadMaterial(usize, String),
}

pub fn to_json(presets: &[MaterialPreset]) -> String {
    let materials = presets
        .iter()
        .map(|p| serde_json::to_value(MaterialPreset { id: String::new(), ..p.clone() }).expect("material vira JSON"))
        .collect();
    serde_json::to_string_pretty(&FileV1 { format: FORMAT.into(), version: VERSION, materials }).expect("arquivo vira JSON")
}

/// Lê o arquivo e separa o que falta em `have`. Tudo ou nada: um material inválido recusa o arquivo.
pub fn merge(text: &str, have: &[MaterialPreset]) -> Result<Merge, MaterialFileError> {
    let file: FileV1 = serde_json::from_str(text).map_err(|_| MaterialFileError::NotAMaterialFile)?;
    if file.format != FORMAT {
        return Err(MaterialFileError::NotAMaterialFile);
    }
    if file.version > VERSION {
        return Err(MaterialFileError::TooNew(file.version));
    }
    if file.materials.is_empty() {
        return Err(MaterialFileError::Empty);
    }
    if file.materials.len() > MAX_MATERIALS {
        return Err(MaterialFileError::TooMany);
    }
    let mut out = Merge::default();
    let mut all = have.to_vec();
    for (i, v) in file.materials.into_iter().enumerate() {
        let bad = |m: String| MaterialFileError::BadMaterial(i + 1, m);
        let mut p: MaterialPreset = serde_json::from_value(v).map_err(|e| bad(e.to_string().split(" at line").next().unwrap_or_default().into()))?;
        p.id.clear();
        p.material = p.material.trim().into();
        p.description = p.description.trim().into();
        p.validate().map_err(bad)?;
        let base = p.description.clone();
        let mut n = 1;
        let known = loop {
            match all.iter().find(|o| same_name(o, &p)) {
                None => break false,
                Some(o) if o.mode == p.mode && o.cut == p.cut => break true,
                Some(_) => {
                    n += 1;
                    let tail = format!(" ({n})");
                    let head: String = base.chars().take(MAX_USE - tail.len()).collect();
                    p.description = format!("{}{tail}", head.trim_end());
                }
            }
        };
        if known {
            out.same += 1;
            continue;
        }
        out.renamed += usize::from(n > 1);
        all.push(p.clone());
        out.add.push(p);
    }
    Ok(out)
}

fn same_name(a: &MaterialPreset, b: &MaterialPreset) -> bool {
    a.material.to_lowercase() == b.material.to_lowercase() && a.description.to_lowercase() == b.description.to_lowercase() && a.thickness_mm == b.thickness_mm
}

pub fn save(path: &Path, presets: &[MaterialPreset]) -> Result<(), MaterialFileError> {
    std::fs::write(path, to_json(presets)).map_err(|e| MaterialFileError::Io(e.to_string()))
}

pub fn read(path: &Path) -> Result<String, MaterialFileError> {
    let io = |e: std::io::Error| MaterialFileError::Io(e.to_string());
    if std::fs::metadata(path).map_err(io)?.len() > MAX_BYTES {
        return Err(MaterialFileError::NotAMaterialFile);
    }
    let text = String::from_utf8(std::fs::read(path).map_err(io)?).map_err(|_| MaterialFileError::NotAMaterialFile)?;
    Ok(text.trim_start_matches('\u{feff}').to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{CutSetting, LayerMode};

    fn mat(name: &str, usage: &str, power: f64) -> MaterialPreset {
        MaterialPreset {
            id: "x".into(),
            material: name.into(),
            thickness_mm: Some(3.0),
            description: usage.into(),
            mode: LayerMode::Line,
            cut: CutSetting { power_max: power, ..Default::default() },
        }
    }

    #[test]
    fn merging_never_replaces_what_is_there() {
        let have = [mat("MDF", "Cortar", 90.0)];
        let text = to_json(&[mat("mdf", "cortar", 90.0), mat("MDF", "Cortar", 70.0), mat("MDF", "Gravar", 20.0)]);
        let m = merge(&text, &have).unwrap();
        assert_eq!((m.same, m.renamed), (1, 1));
        let names: Vec<_> = m.add.iter().map(|p| (p.description.as_str(), p.cut.power_max)).collect();
        assert_eq!(names, [("Cortar (2)", 70.0), ("Gravar", 20.0)]);
        assert!(m.add.iter().all(|p| p.id.is_empty()));
        // de novo: agora tudo já existe, sem "(3)"
        let all: Vec<_> = have.into_iter().chain(m.add).collect();
        let again = merge(&text, &all).unwrap();
        assert_eq!((again.add.len(), again.same), (0, 3));
        // o uso com o número continua cabendo no limite
        let long = "x".repeat(60);
        let m = merge(&to_json(&[mat("A", &long, 1.0)]), &[mat("A", &long, 2.0)]).unwrap();
        assert!(m.add[0].validate().is_ok() && m.add[0].description.ends_with(" (2)"));
    }

    #[test]
    fn bad_files_are_refused_whole() {
        assert_eq!(merge("{}", &[]).unwrap_err(), MaterialFileError::NotAMaterialFile);
        assert_eq!(merge(r#"{"format":"lzdev","version":1,"materials":[]}"#, &[]).unwrap_err(), MaterialFileError::NotAMaterialFile);
        assert_eq!(merge(r#"{"format":"lzmat","version":9,"materials":[]}"#, &[]).unwrap_err(), MaterialFileError::TooNew(9));
        assert_eq!(merge(r#"{"format":"lzmat","version":1,"materials":[]}"#, &[]).unwrap_err(), MaterialFileError::Empty);
        let e = merge(&to_json(&[mat("A", "Cortar", 50.0), mat("B", "Cortar", 500.0)]), &[]).unwrap_err();
        assert!(matches!(e, MaterialFileError::BadMaterial(2, _)), "{e}");
    }
}
