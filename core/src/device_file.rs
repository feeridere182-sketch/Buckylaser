//! Arquivo de perfis `.lzdev`: um ou mais aparelhos em JSON (formato próprio, versionado),
//! para levar a configuração da máquina para outro computador ou guardar uma cópia.
//!
//! Importar nunca confia no arquivo: cada perfil é conferido com as mesmas regras de salvar,
//! ganha um id novo (nada é sobrescrito), perde a porta (é de outro computador) e, se o nome
//! já existir, ganha um número no fim.

use std::collections::HashSet;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::model::Device;

pub const FORMAT: &str = "lzdev";
pub const VERSION: u32 = 1;
pub const EXTENSION: &str = "lzdev";
const MAX_BYTES: u64 = 1024 * 1024;
pub const MAX_DEVICES: usize = 100;

#[derive(Serialize, Deserialize)]
struct FileV1 {
    format: String,
    version: u32,
    devices: Vec<serde_json::Value>,
}

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum DeviceFileError {
    #[error("Não foi possível ler o arquivo: {0}")]
    Io(String),
    #[error("Este arquivo não é um arquivo de perfis deste app (ou está corrompido).")]
    NotAProfileFile,
    #[error("Este arquivo foi salvo por uma versão mais nova do app (formato {0}). Atualize o app para importá-lo.")]
    TooNew(u32),
    #[error("O arquivo não tem nenhum perfil.")]
    Empty,
    #[error("O arquivo tem perfis demais (máximo {MAX_DEVICES}).")]
    TooMany,
    #[error("O perfil {0} do arquivo é inválido: {1}")]
    BadDevice(usize, String),
}

/// JSON do arquivo, com os perfis na ordem dada. A porta fica de fora: é deste computador.
pub fn to_json(devices: &[Device]) -> String {
    let devices = devices
        .iter()
        .map(|d| serde_json::to_value(Device { port: None, ..d.clone() }).expect("Device vira JSON"))
        .collect();
    serde_json::to_string_pretty(&FileV1 { format: FORMAT.into(), version: VERSION, devices }).expect("arquivo vira JSON")
}

/// Lê os perfis de um arquivo, prontos para salvar: ids novos, sem porta, nomes sem repetir `taken`.
pub fn from_json(text: &str, taken: &[String]) -> Result<Vec<Device>, DeviceFileError> {
    let file: FileV1 = serde_json::from_str(text).map_err(|_| DeviceFileError::NotAProfileFile)?;
    if file.format != FORMAT {
        return Err(DeviceFileError::NotAProfileFile);
    }
    if file.version > VERSION {
        return Err(DeviceFileError::TooNew(file.version));
    }
    if file.devices.is_empty() {
        return Err(DeviceFileError::Empty);
    }
    if file.devices.len() > MAX_DEVICES {
        return Err(DeviceFileError::TooMany);
    }
    let mut names: HashSet<String> = taken.iter().map(|n| n.trim().to_lowercase()).collect();
    let mut out = Vec::with_capacity(file.devices.len());
    for (i, v) in file.devices.into_iter().enumerate() {
        let n = i + 1;
        let mut d: Device = serde_json::from_value(v).map_err(|e| DeviceFileError::BadDevice(n, short(&e.to_string())))?;
        d.id = uuid::Uuid::now_v7().to_string();
        d.port = None;
        d.name = unique_name(d.name.trim(), &names);
        d.validate().map_err(|e| DeviceFileError::BadDevice(n, e))?;
        names.insert(d.name.to_lowercase());
        out.push(d);
    }
    Ok(out)
}

fn short(s: &str) -> String {
    // o erro do serde diz o campo; a posição no arquivo não ajuda o usuário
    s.split(" at line").next().unwrap_or(s).to_string()
}

/// "Meu laser" → "Meu laser (2)", "(3)"…, cortando para caber nos 80 caracteres.
fn unique_name(name: &str, taken: &HashSet<String>) -> String {
    if !taken.contains(&name.to_lowercase()) {
        return name.to_string();
    }
    (2..)
        .map(|k| {
            let tail = format!(" ({k})");
            let base: String = name.chars().take(80 - tail.chars().count()).collect();
            format!("{}{tail}", base.trim_end())
        })
        .find(|c| !taken.contains(&c.to_lowercase()))
        .expect("sempre há um número livre")
}

pub fn save(path: &Path, devices: &[Device]) -> Result<(), DeviceFileError> {
    std::fs::write(path, to_json(devices)).map_err(|e| DeviceFileError::Io(e.to_string()))
}

pub fn open(path: &Path, taken: &[String]) -> Result<Vec<Device>, DeviceFileError> {
    let len = std::fs::metadata(path).map_err(|e| DeviceFileError::Io(e.to_string()))?.len();
    if len > MAX_BYTES {
        return Err(DeviceFileError::NotAProfileFile);
    }
    let bytes = std::fs::read(path).map_err(|e| DeviceFileError::Io(e.to_string()))?;
    let text = String::from_utf8(bytes).map_err(|_| DeviceFileError::NotAProfileFile)?;
    from_json(text.trim_start_matches('\u{feff}'), taken)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dev(name: &str) -> Device {
        let mut d = Device::new_default(name, 300.0, 200.0);
        d.port = Some("COM3".into());
        d.start_gcode = "$H".into();
        d.air_assist_supported = true;
        d
    }

    #[test]
    fn round_trip_gives_new_ids_no_port_and_unique_names() {
        let a = dev("Meu laser");
        let text = to_json(&[a.clone(), dev("Oficina")]);
        assert!(!text.contains("COM3"));
        let back = from_json(&text, &["meu LASER".into()]).unwrap();
        assert_eq!(back.len(), 2);
        assert_ne!(back[0].id, a.id);
        assert_eq!(back[0].port, None);
        assert_eq!(back[0].name, "Meu laser (2)");
        assert_eq!(back[1].name, "Oficina");
        assert_eq!(back[0].start_gcode, "$H");
        assert!(back[0].air_assist_supported);
        assert_eq!((back[0].width_mm, back[0].height_mm), (300.0, 200.0));
        // o mesmo nome duas vezes no próprio arquivo
        let twice = from_json(&to_json(&[dev("X"), dev("X")]), &[]).unwrap();
        assert_eq!((twice[0].name.as_str(), twice[1].name.as_str()), ("X", "X (2)"));
        // nome no limite de 80: o número cabe
        let long = "a".repeat(80);
        assert_eq!(from_json(&to_json(&[dev(&long)]), &[long.clone()]).unwrap()[0].name.chars().count(), 80);
    }

    #[test]
    fn bad_files_are_refused_with_a_reason() {
        assert_eq!(from_json("isto não é json", &[]), Err(DeviceFileError::NotAProfileFile));
        assert_eq!(from_json(r#"{"format":"lzp","version":1,"devices":[]}"#, &[]), Err(DeviceFileError::NotAProfileFile));
        assert_eq!(from_json(r#"{"format":"lzdev","version":9,"devices":[]}"#, &[]), Err(DeviceFileError::TooNew(9)));
        assert_eq!(from_json(r#"{"format":"lzdev","version":1,"devices":[]}"#, &[]), Err(DeviceFileError::Empty));
        // GCode perigoso no perfil: a mesma regra de salvar
        let mut d = dev("Perigoso");
        d.start_gcode = "M3 S1000".into();
        match from_json(&to_json(&[dev("Bom"), d]), &[]) {
            Err(DeviceFileError::BadDevice(2, why)) => assert!(why.contains("acende"), "{why}"),
            r => panic!("{r:?}"),
        }
        // campo faltando
        let text = to_json(&[dev("A")]).replace("\"width_mm\"", "\"largura\"");
        assert!(matches!(from_json(&text, &[]), Err(DeviceFileError::BadDevice(1, _))));
        let many: Vec<Device> = (0..=MAX_DEVICES).map(|i| dev(&format!("L{i}"))).collect();
        assert_eq!(from_json(&to_json(&many), &[]), Err(DeviceFileError::TooMany));
    }
}
