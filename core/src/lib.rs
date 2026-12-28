//! Núcleo do app de laser. Sem dependência de UI: tudo aqui roda e é testado
//! sem abrir janela. A UI (Tauri + React) chama estas funções por comandos.

pub mod combine;
pub mod fill;
pub mod gcode;
pub mod image_import;
pub mod geom;
pub mod grbl;
pub mod kerf;
pub mod material_file;
pub mod model;
pub mod motion;
pub mod dash;
pub mod plan;
pub mod resume;
pub mod art_library;
pub mod pdf_import;
pub mod rotary;
pub mod raster;
pub mod device_file;
pub mod project_file;
pub mod store;
pub mod svg_import;
pub mod text;
pub mod trace;
