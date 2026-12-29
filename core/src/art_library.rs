//! Biblioteca de desenhos do usuário: uma pasta com um arquivo `.lzp` por desenho. O nome do
//! arquivo é o nome do desenho, então a pasta também serve de cópia de segurança.

use crate::model::ProjectSnapshot;
use crate::project_file::{self, EXTENSION};
use std::path::{Path, PathBuf};

const MAX_NAME: usize = 60;

/// Só nomes que o Windows aceita como arquivo e que não saem da pasta.
fn file_of(dir: &Path, name: &str) -> Result<PathBuf, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME {
        return Err(format!("O nome precisa ter de 1 a {MAX_NAME} caracteres."));
    }
    if name.starts_with('.') || name.ends_with('.') || name.chars().any(|c| c.is_control() || r#"\/:*?"<>|"#.contains(c)) {
        return Err(r#"O nome não pode ter \ / : * ? " < > | nem começar ou terminar com ponto."#.into());
    }
    let base = name.split('.').next().unwrap_or("").trim().to_ascii_uppercase();
    let numbered = |p: &str| base.strip_prefix(p).is_some_and(|r| r.len() == 1 && r.chars().all(|c| c.is_ascii_digit()));
    if ["CON", "PRN", "AUX", "NUL"].contains(&base.as_str()) || numbered("COM") || numbered("LPT") {
        return Err("O Windows reserva esse nome. Escolha outro.".into());
    }
    Ok(dir.join(format!("{name}.{EXTENSION}")))
}

pub fn list(dir: &Path) -> Result<Vec<String>, String> {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.to_string()),
    };
    let mut names: Vec<String> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case(EXTENSION)))
        .filter_map(|p| p.file_stem()?.to_str().map(String::from))
        .collect();
    names.sort_by_key(|n| n.to_lowercase());
    Ok(names)
}

/// Nunca escreve por cima de um desenho já guardado.
pub fn save(dir: &Path, name: &str, art: &ProjectSnapshot) -> Result<(), String> {
    let path = file_of(dir, name)?;
    if art.shapes.is_empty() {
        return Err("Selecione o que quer guardar.".into());
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    if path.exists() {
        return Err(format!("Já existe \"{}\" na biblioteca. Use outro nome ou apague o antigo.", name.trim()));
    }
    project_file::save(&path, art, None).map_err(|e| e.to_string())
}

pub fn open(dir: &Path, name: &str) -> Result<ProjectSnapshot, String> {
    project_file::open(&file_of(dir, name)?).map(|o| o.project).map_err(|e| e.to_string())
}

pub fn delete(dir: &Path, name: &str) -> Result<(), String> {
    std::fs::remove_file(file_of(dir, name)?).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::{Polyline, Pt};
    use crate::model::{Layer, Shape, IDENTITY};

    #[test]
    fn saves_lists_opens_and_never_overwrites_or_leaves_the_folder() {
        let dir = std::env::temp_dir().join(format!("lz-arte-{}", uuid::Uuid::now_v7()));
        assert!(list(&dir).unwrap().is_empty());
        let art = ProjectSnapshot {
            layers: vec![Layer::new(3)],
            shapes: vec![Shape { id: "a".into(), layer: 3, transform: IDENTITY, polylines: vec![Polyline { points: vec![Pt::new(0.0, 0.0), Pt::new(5.0, 5.0)], closed: false }], hidden: false, image: None, text: None, group: None, bridges: Vec::new(), measure: false }],
        };
        save(&dir, " Coração 2.0 ", &art).unwrap();
        save(&dir, "árvore", &art).unwrap();
        assert!(save(&dir, "Coração 2.0", &art).unwrap_err().contains("Já existe"));
        assert_eq!(list(&dir).unwrap(), ["Coração 2.0", "árvore"]);
        assert_eq!(open(&dir, "Coração 2.0").unwrap().shapes, art.shapes);
        for bad in ["", "..", "../x", r"a\b", "C:x", "nul", "COM1", "x."] {
            assert!(save(&dir, bad, &art).is_err(), "{bad}");
            assert!(delete(&dir, bad).is_err(), "{bad}");
        }
        delete(&dir, "árvore").unwrap();
        assert_eq!(list(&dir).unwrap(), ["Coração 2.0"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
