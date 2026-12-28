//! Ponte entre a janela (React) e o núcleo (`laser_core`).
//! Cada função `#[tauri::command]` é um comando que `app/src/bridge.ts` chama.

use laser_core::resume::{fraction_at_line, skip};
use laser_core::gcode::{frame_shape, generate_job, line_count, place, OUT_OF_AREA};
use laser_core::geom::Pt;
use laser_core::grbl::link::Link;
use laser_core::grbl::machine::{probe, Machine, MachineEvent, ProbeResult};
use laser_core::grbl::sim::{SimConfig, SimTransport};
use laser_core::grbl::transport::{list_ports, PortInfo, SerialTransport, Transport};
use laser_core::model::{Device, MaterialPreset, Placement, ProjectSnapshot, StartFrom};
use laser_core::plan::{plan, Plan};
use laser_core::{art_library, device_file, material_file};
use laser_core::project_file::{self, DeviceHint, OpenedProject};
use laser_core::store::Store;
use laser_core::image_import::import_image;
use laser_core::raster::RasterPreview;
use laser_core::svg_import::{import_svg, ImportResult};
use laser_core::text::{font_db, font_families, render_text, TextOutline, TextSpec};
use serde::Serialize;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

/// Porta especial que liga no simulador em vez de um laser.
pub const SIM_PORT: &str = "simulador";

struct AppState {
    store: Mutex<Store>,
    machine: Mutex<Option<Machine>>,
    /// Resumo da conexão, para a tela se recompor depois de recarregar.
    link: Arc<Mutex<Option<Link>>>,
}

type CmdResult<T> = Result<T, String>;

fn open_transport(port: &str, baud: u32) -> CmdResult<Box<dyn Transport>> {
    if port == SIM_PORT {
        // Simulador lento o bastante para dar tempo de ver o progresso e pausar.
        Ok(Box::new(SimTransport::start(SimConfig { line_time: Duration::from_millis(4), ..Default::default() })))
    } else {
        Ok(Box::new(SerialTransport::open(port, baud).map_err(|e| e.to_string())?))
    }
}

// ---------- F01: aparelhos ----------

#[tauri::command]
fn serial_list_ports() -> Vec<PortInfo> {
    list_ports()
}

#[tauri::command]
fn device_list(state: State<AppState>) -> CmdResult<Vec<Device>> {
    state.store.lock().unwrap().list_devices().map_err(|e| e.to_string())
}

#[tauri::command]
fn device_new(name: String, width_mm: f64, height_mm: f64) -> Device {
    Device::new_default(&name, width_mm, height_mm)
}

#[tauri::command]
fn device_save(state: State<AppState>, device: Device) -> CmdResult<Device> {
    let s = state.store.lock().unwrap();
    s.save_device(&device).map_err(|e| e.to_string())?;
    if s.active_device_id().map_err(|e| e.to_string())?.is_none() {
        s.set_active_device(Some(&device.id)).map_err(|e| e.to_string())?;
    }
    Ok(device)
}

/// Grava os perfis pedidos num arquivo `.lzdev`; devolve quantos foram.
#[tauri::command]
fn devices_export(state: State<AppState>, ids: Vec<String>, path: String) -> CmdResult<usize> {
    let all = state.store.lock().unwrap().list_devices().map_err(|e| e.to_string())?;
    let chosen: Vec<Device> = all.into_iter().filter(|d| ids.contains(&d.id)).collect();
    if chosen.is_empty() {
        return Err("Nenhum aparelho para exportar.".into());
    }
    let ext = format!(".{}", device_file::EXTENSION);
    let path = if path.to_lowercase().ends_with(&ext) { path } else { format!("{path}{ext}") };
    device_file::save(std::path::Path::new(&path), &chosen).map_err(|e| e.to_string())?;
    Ok(chosen.len())
}

/// Lê um `.lzdev` e salva os perfis dele como aparelhos novos (tudo ou nada).
#[tauri::command]
fn devices_import(state: State<AppState>, path: String) -> CmdResult<Vec<Device>> {
    let s = state.store.lock().unwrap();
    let taken: Vec<String> = s.list_devices().map_err(|e| e.to_string())?.into_iter().map(|d| d.name).collect();
    let devices = device_file::open(std::path::Path::new(&path), &taken).map_err(|e| e.to_string())?;
    let mut saved: Vec<String> = Vec::new();
    for d in &devices {
        if let Err(e) = s.save_device(d) {
            for id in &saved {
                let _ = s.delete_device(id);
            }
            return Err(e.to_string());
        }
        saved.push(d.id.clone());
    }
    Ok(devices)
}

#[tauri::command]
fn device_delete(state: State<AppState>, id: String) -> CmdResult<()> {
    state.store.lock().unwrap().delete_device(&id).map_err(|e| e.to_string())
}

#[tauri::command]
fn material_list(state: State<AppState>, device_id: String) -> CmdResult<Vec<MaterialPreset>> {
    state.store.lock().unwrap().list_materials(&device_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn material_save(state: State<AppState>, device_id: String, preset: MaterialPreset) -> CmdResult<MaterialPreset> {
    state.store.lock().unwrap().save_material(&device_id, &preset).map_err(|e| e.to_string())
}

#[tauri::command]
fn material_delete(state: State<AppState>, id: String) -> CmdResult<()> {
    state.store.lock().unwrap().delete_material(&id).map_err(|e| e.to_string())
}

/// Grava todos os ajustes do aparelho num arquivo `.lzmat`; devolve quantos foram.
#[tauri::command]
fn materials_export(state: State<AppState>, device_id: String, path: String) -> CmdResult<usize> {
    let all = state.store.lock().unwrap().list_materials(&device_id).map_err(|e| e.to_string())?;
    if all.is_empty() {
        return Err("Nenhum material para exportar.".into());
    }
    let ext = format!(".{}", material_file::EXTENSION);
    let path = if path.to_lowercase().ends_with(&ext) { path } else { format!("{path}{ext}") };
    material_file::save(std::path::Path::new(&path), &all).map_err(|e| e.to_string())?;
    Ok(all.len())
}

#[derive(serde::Serialize)]
struct MaterialsImported {
    added: usize,
    same: usize,
    renamed: usize,
}

/// Lê um `.lzmat` e junta os ajustes aos do aparelho, sem trocar nenhum (tudo ou nada).
#[tauri::command]
fn materials_import(state: State<AppState>, device_id: String, path: String) -> CmdResult<MaterialsImported> {
    let text = material_file::read(std::path::Path::new(&path)).map_err(|e| e.to_string())?;
    let s = state.store.lock().unwrap();
    let have = s.list_materials(&device_id).map_err(|e| e.to_string())?;
    let m = material_file::merge(&text, &have).map_err(|e| e.to_string())?;
    let mut saved: Vec<String> = Vec::new();
    for p in &m.add {
        match s.save_material(&device_id, p) {
            Ok(p) => saved.push(p.id),
            Err(e) => {
                for id in &saved {
                    let _ = s.delete_material(id);
                }
                return Err(e.to_string());
            }
        }
    }
    Ok(MaterialsImported { added: m.add.len(), same: m.same, renamed: m.renamed })
}

#[tauri::command]
fn device_get_active(state: State<AppState>) -> CmdResult<Option<Device>> {
    let s = state.store.lock().unwrap();
    match s.active_device_id().map_err(|e| e.to_string())? {
        Some(id) => Ok(s.get_device(&id).ok()),
        None => Ok(None),
    }
}

#[tauri::command]
fn device_set_active(state: State<AppState>, id: String) -> CmdResult<()> {
    state.store.lock().unwrap().set_active_device(Some(&id)).map_err(|e| e.to_string())
}

#[tauri::command]
async fn device_probe(port: String, baud: u32) -> CmdResult<ProbeResult> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut t = open_transport(&port, baud)?;
        probe(t.as_mut(), Duration::from_millis(2500))
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------- F02: importar, planejar, enviar ----------

#[tauri::command]
fn file_import_svg(path: String) -> CmdResult<ImportResult> {
    let t0 = std::time::Instant::now();
    let text = std::fs::read_to_string(&path).map_err(|e| format!("Não foi possível ler o arquivo: {e}"))?;
    let r = import_svg(&text).map_err(|e| e.to_string());
    #[cfg(debug_assertions)]
    if let Ok(i) = &r {
        let pts: usize = i.shapes.iter().flat_map(|s| &s.polylines).map(|l| l.points.len()).sum();
        eprintln!("[medida] importar: {} KB, {} formas, {} pontos, {:?}", text.len() / 1024, i.shapes.len(), pts, t0.elapsed());
    }
    r
}

/// PDF e AI (um AI compatível com PDF é um PDF por dentro).
#[tauri::command(async)]
fn file_import_pdf(path: String) -> CmdResult<ImportResult> {
    let bytes = std::fs::read(&path).map_err(|e| format!("Não foi possível ler o arquivo: {e}"))?;
    laser_core::pdf_import::import_pdf(&bytes).map_err(|e| e.to_string())
}

#[tauri::command]
fn file_import_image(path: String) -> CmdResult<ImportResult> {
    let t0 = std::time::Instant::now();
    let bytes = std::fs::read(&path).map_err(|e| format!("Não foi possível ler o arquivo: {e}"))?;
    let r = import_image(&bytes).map_err(|e| e.to_string());
    #[cfg(debug_assertions)]
    if let Ok(i) = &r {
        let d = i.shapes[0].image.as_ref().unwrap();
        eprintln!("[medida] importar imagem: {} KB, {} × {} px, {:?}", bytes.len() / 1024, d.width_px, d.height_px, t0.elapsed());
    }
    r
}

/// Fontes instaladas. A primeira chamada lê as fontes do sistema (fora da janela, para não travar).
#[tauri::command]
async fn fonts_list() -> CmdResult<Vec<String>> {
    tauri::async_runtime::spawn_blocking(|| font_families(&font_db())).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn text_render(spec: TextSpec) -> CmdResult<TextOutline> {
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = std::time::Instant::now();
        let r = render_text(&spec, font_db()).map_err(|e| e.to_string());
        #[cfg(debug_assertions)]
        eprintln!("[medida] texto: {} caracteres, {:?}", spec.text.chars().count(), t0.elapsed());
        let _ = t0;
        r
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Unir, recortar, parte em comum ou contorno das formas dadas; o resultado vem em mm do projeto.
#[tauri::command]
async fn shapes_combine(shapes: Vec<laser_core::model::Shape>, op: laser_core::combine::Combine) -> CmdResult<laser_core::combine::Combined> {
    tauri::async_runtime::spawn_blocking(move || laser_core::combine::combine(&shapes, op).map_err(|e| e.to_string())).await.map_err(|e| e.to_string())?
}

/// As linhas em volta das partes escuras (ou claras) da imagem, em mm do projeto.
#[tauri::command]
async fn image_trace(shape: laser_core::model::Shape, options: laser_core::trace::TraceOptions) -> CmdResult<laser_core::trace::Traced> {
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = std::time::Instant::now();
        let r = laser_core::trace::trace(&shape, options).map_err(|e| e.to_string());
        #[cfg(debug_assertions)]
        eprintln!("[medida] traçar imagem: {} contornos, {:?}", r.as_ref().map_or(0, |t| t.polylines.len()), t0.elapsed());
        let _ = t0;
        r
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
struct PlanSummary {
    warnings: Vec<String>,
    bounds: Option<laser_core::geom::Bounds>,
    cut_mm: f64,
    rapid_mm: f64,
    est_seconds: f64,
    blocks: usize,
    gcode_lines: usize,
    /// Segmentos do preview: [x1, y1, x2, y2, tipo] com tipo 0 = corte, 1 = deslocamento.
    segments: Vec<f32>,
    /// O que cada imagem vai gravar (níveis por célula), para o preview.
    rasters: Vec<RasterPreview>,
}

fn summarize(p: &Plan, dev: &Device) -> PlanSummary {
    let mut seg = Vec::new();
    let mut at = laser_core::gcode::machine_origin_in_project(dev);
    for b in &p.blocks {
        let pts = &b.path.points;
        if let Some(s) = pts.first() {
            seg.extend_from_slice(&[at.x as f32, at.y as f32, s.x as f32, s.y as f32, 1.0]);
        }
        if b.raster {
            // imagem: o preview desenha os pontos a partir de `rasters`
            at = b.path.end().unwrap_or(at);
            continue;
        }
        if b.fill {
            // só as linhas acesas: os saltos curtos entre elas encheriam o preview sem dizer nada
            for c in pts.chunks_exact(2) {
                seg.extend_from_slice(&[c[0].x as f32, c[0].y as f32, c[1].x as f32, c[1].y as f32, 0.0]);
            }
            at = b.path.end().unwrap_or(at);
            continue;
        }
        for w in pts.windows(2) {
            seg.extend_from_slice(&[w[0].x as f32, w[0].y as f32, w[1].x as f32, w[1].y as f32, 0.0]);
        }
        if b.path.closed && pts.len() > 2 {
            let (l, f) = (pts[pts.len() - 1], pts[0]);
            seg.extend_from_slice(&[l.x as f32, l.y as f32, f.x as f32, f.y as f32, 0.0]);
        }
        at = b.path.end().unwrap_or(at);
    }
    PlanSummary {
        warnings: p.warnings.clone(),
        bounds: p.bounds,
        cut_mm: p.cut_mm,
        rapid_mm: p.rapid_mm,
        est_seconds: p.est_seconds,
        blocks: p.blocks.len(),
        gcode_lines: line_count(p, dev),
        segments: seg,
        rasters: p.rasters.clone(),
    }
}

fn device_by_id(state: &State<AppState>, id: &str) -> CmdResult<Device> {
    state.store.lock().unwrap().get_device(id).map_err(|e| e.to_string())
}

/// Plano já posicionado conforme o Start From. Sem `placement`, coordenadas absolutas.
fn planned(state: &State<AppState>, project: &ProjectSnapshot, device_id: &str, placement: Option<Placement>) -> CmdResult<(Device, Plan, Pt)> {
    let dev = device_by_id(state, device_id)?;
    let mut p = plan(project, &dev);
    let off = place(&mut p, &dev, &placement.unwrap_or_default())?;
    Ok((dev, p, off))
}

/// O que impede de rodar ou enquadrar, na ordem em que o usuário precisa resolver.
fn ready_to_run(p: &Plan) -> CmdResult<()> {
    if p.blocks.is_empty() {
        return Err("Não há nada para gravar: nenhuma camada com saída ligada tem formas.".into());
    }
    if p.warnings.iter().any(|w| w.contains(OUT_OF_AREA)) {
        return Err("A arte sai da área da máquina. Mova a arte, a cabeça ou o ponto de ancoragem antes de iniciar.".into());
    }
    Ok(())
}

#[tauri::command]
fn job_plan(state: State<AppState>, project: ProjectSnapshot, device_id: String, placement: Option<Placement>, start_at: Option<f64>) -> CmdResult<PlanSummary> {
    let t0 = std::time::Instant::now();
    let r = job_plan_inner(&state, &project, &device_id, placement, start_at);
    #[cfg(debug_assertions)]
    {
        let pts: usize = project.shapes.iter().flat_map(|s| &s.polylines).map(|l| l.points.len()).sum();
        let segs = r.as_ref().map(|p| p.segments.len() / 5).unwrap_or(0);
        eprintln!("[medida] job_plan: {} formas, {} pontos, {} segmentos, {:?}", project.shapes.len(), pts, segs, t0.elapsed());
    }
    r
}

fn job_plan_inner(state: &State<AppState>, project: &ProjectSnapshot, device_id: &str, placement: Option<Placement>, start_at: Option<f64>) -> CmdResult<PlanSummary> {
    let dev = device_by_id(state, device_id)?;
    let mut p = plan(project, &dev);
    // Sem posição conhecida o Start From não tem como ser medido: avisa em vez de falhar.
    if let Err(e) = place(&mut p, &dev, &placement.unwrap_or_default()) {
        p.warnings.push(e);
    }
    skip(&mut p, &dev, start_at.unwrap_or(0.0));
    Ok(summarize(&p, &dev))
}

// ---------- F09: arquivo de projeto (.lzp) ----------

/// Grava o projeto em `path`. O aparelho atual vai junto só como referência.
#[tauri::command]
fn project_save(state: State<AppState>, project: ProjectSnapshot, pages: Vec<project_file::Page>, page: usize, device_id: Option<String>, path: String) -> CmdResult<()> {
    let hint = device_id
        .and_then(|id| device_by_id(&state, &id).ok())
        .map(|d| DeviceHint { name: d.name, width_mm: d.width_mm, height_mm: d.height_mm });
    let path = with_extension(&path);
    project_file::save_pages(std::path::Path::new(&path), &project, &pages, page, hint).map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct OpenedFile {
    path: String,
    #[serde(flatten)]
    opened: OpenedProject,
}

#[tauri::command]
fn project_open(path: String) -> CmdResult<OpenedFile> {
    let opened = project_file::open(std::path::Path::new(&path)).map_err(|e| e.to_string())?;
    Ok(OpenedFile { path, opened })
}

/// O diálogo de salvar nem sempre põe a extensão; sem ela o arquivo não aparece no filtro ao abrir.
fn with_extension(path: &str) -> String {
    let ext = format!(".{}", project_file::EXTENSION);
    if path.to_lowercase().ends_with(&ext) { path.to_string() } else { format!("{path}{ext}") }
}

#[tauri::command]
fn gcode_save(state: State<AppState>, project: ProjectSnapshot, device_id: String, path: String, placement: Option<Placement>, start_at: Option<f64>) -> CmdResult<usize> {
    let (dev, mut p, off) = planned(&state, &project, &device_id, placement)?;
    if p.blocks.is_empty() {
        return Err("Não há nada para gravar: nenhuma camada com saída ligada tem formas.".into());
    }
    skip(&mut p, &dev, start_at.unwrap_or(0.0));
    let lines = generate_job(&p, &dev, off, &placement.unwrap_or_default());
    let tmp = format!("{path}.tmp");
    std::fs::write(&tmp, lines.join("\n") + "\n").map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(lines.len())
}

#[tauri::command]
fn machine_connect(app: AppHandle, state: State<AppState>, device_id: String, port: String) -> CmdResult<()> {
    let dev = device_by_id(&state, &device_id)?;
    let mut slot = state.machine.lock().unwrap();
    // conexão que caiu sozinha (cabo solto) não impede ligar de novo
    if slot.as_ref().is_some_and(|m| !m.is_closed()) {
        return Err("Já existe uma máquina conectada. Desconecte antes.".into());
    }
    let t = open_transport(&port, dev.baud_rate)?;
    let app2 = app.clone();
    let link = state.link.clone();
    *link.lock().unwrap() = Some(Link::new(&port, &device_id));
    let m = Machine::connect(t, None, move |ev: MachineEvent| {
        {
            let mut l = link.lock().unwrap();
            if l.as_mut().is_some_and(|x| !x.apply(&ev)) {
                *l = None;
            }
        }
        let _ = app2.emit("machine://event", &ev);
    });
    *slot = Some(m);
    if port != SIM_PORT {
        let s = state.store.lock().unwrap();
        let mut d = dev;
        d.port = Some(port);
        let _ = s.save_device(&d);
    }
    Ok(())
}

#[tauri::command]
fn machine_disconnect(state: State<AppState>) {
    if let Some(m) = state.machine.lock().unwrap().take() {
        m.disconnect();
    }
    *state.link.lock().unwrap() = None;
}

/// A conexão aberta agora, se houver: a tela chama ao abrir.
#[tauri::command]
fn machine_link(state: State<AppState>) -> Option<Link> {
    state.link.lock().unwrap().as_ref().map(Link::snapshot)
}

fn with_machine<T>(state: &State<AppState>, f: impl FnOnce(&Machine) -> CmdResult<T>) -> CmdResult<T> {
    match state.machine.lock().unwrap().as_ref() {
        Some(m) => f(m),
        None => Err("Nenhuma máquina conectada.".into()),
    }
}

#[tauri::command]
fn job_start(state: State<AppState>, project: ProjectSnapshot, device_id: String, placement: Option<Placement>, start_at: Option<f64>) -> CmdResult<String> {
    let (dev, mut p, off) = planned(&state, &project, &device_id, placement)?;
    ready_to_run(&p)?;
    skip(&mut p, &dev, start_at.unwrap_or(0.0));
    ready_to_run(&p)?;
    let id = uuid::Uuid::now_v7().to_string();
    let lines = generate_job(&p, &dev, off, &placement.unwrap_or_default());
    with_machine(&state, |m| m.start_job(id.clone(), lines).map_err(|e| e.to_string()))?;
    Ok(id)
}

/// Que fração do trabalho inteiro (0 a 1) já tinha saído quando `line` linhas foram confirmadas,
/// num trabalho que começou em `start_at`.
#[tauri::command]
fn job_fraction_at(state: State<AppState>, project: ProjectSnapshot, device_id: String, start_at: Option<f64>, line: usize) -> CmdResult<f64> {
    let dev = device_by_id(&state, &device_id)?;
    let from = start_at.unwrap_or(0.0).clamp(0.0, 1.0);
    let mut p = plan(&project, &dev);
    let total = p.cut_mm;
    skip(&mut p, &dev, from);
    let left = if total > 0.0 { p.cut_mm / total } else { 0.0 };
    Ok((1.0 - left + left * fraction_at_line(&p, &dev, line)).clamp(0.0, 1.0))
}

// ---------- F08: posicionar no material ----------

/// Percorre a caixa do trabalho. Roda como um trabalho curto ("frame"): Pausar e Parar valem.
#[tauri::command]
fn machine_frame(state: State<AppState>, project: ProjectSnapshot, device_id: String, placement: Option<Placement>, laser_on: bool, speed_mm_s: f64, hull: Option<bool>) -> CmdResult<String> {
    // partindo da cabeça, ela volta para onde estava: senão o próximo trabalho começaria do canto da caixa
    let back = placement.as_ref().filter(|pl| pl.start_from == StartFrom::CurrentPosition).and_then(|pl| pl.reference).map(|[x, y]| Pt::new(x, y));
    let start_y = placement.as_ref().and_then(|pl| pl.reference).map(|r| r[1]);
    let (dev, p, off) = planned(&state, &project, &device_id, placement)?;
    ready_to_run(&p)?;
    if laser_on && !dev.laser_on_when_framing {
        return Err("O enquadramento com laser aceso está desligado neste aparelho.".into());
    }
    let mut lines = frame_shape(&p, &dev, off, laser_on, speed_mm_s, back, hull.unwrap_or(false))?;
    if let (Some(r), Some(y0)) = (dev.active_rotary(), start_y) {
        laser_core::rotary::apply(&mut lines, r, y0);
    }
    let id = format!("frame-{}", uuid::Uuid::now_v7());
    with_machine(&state, |m| m.start_job(id.clone(), lines).map_err(|e| e.to_string()))?;
    Ok(id)
}

#[tauri::command]
fn machine_jog(state: State<AppState>, dx: f64, dy: f64, feed_mm_min: f64) -> CmdResult<()> {
    with_machine(&state, |m| m.jog(dx, dy, feed_mm_min).map_err(|e| e.to_string()))
}

#[tauri::command]
fn machine_jog_to(state: State<AppState>, x: f64, y: f64, feed_mm_min: f64) -> CmdResult<()> {
    with_machine(&state, |m| m.jog_to(x, y, feed_mm_min).map_err(|e| e.to_string()))
}

#[tauri::command]
fn machine_jog_cancel(state: State<AppState>) -> CmdResult<()> {
    with_machine(&state, |m| m.jog_cancel().map_err(|e| e.to_string()))
}

#[tauri::command]
fn machine_home(state: State<AppState>, device_id: String) -> CmdResult<()> {
    let dev = device_by_id(&state, &device_id)?;
    if dev.active_rotary().is_some() {
        return Err("Com o rotativo ligado não há Home: o Y giraria a peça sem achar o fim de curso.".into());
    }
    if !dev.has_homing {
        return Err("Este aparelho não tem chaves de fim de curso ($22 desligado): não dá para mandar para o início.".into());
    }
    with_machine(&state, |m| m.home().map_err(|e| e.to_string()))
}

#[tauri::command]
fn job_pause(state: State<AppState>) -> CmdResult<()> {
    with_machine(&state, |m| m.pause().map_err(|e| e.to_string()))
}

#[tauri::command]
fn job_resume(state: State<AppState>) -> CmdResult<()> {
    with_machine(&state, |m| m.resume().map_err(|e| e.to_string()))
}

#[tauri::command]
fn job_stop(state: State<AppState>) -> CmdResult<()> {
    with_machine(&state, |m| m.stop().map_err(|e| e.to_string()))
}

#[tauri::command]
fn machine_send_raw(state: State<AppState>, line: String) -> CmdResult<()> {
    with_machine(&state, |m| m.send_raw(&line).map_err(|e| e.to_string()))
}

/// Confere uma macro: as mesmas regras do GCode de início e fim, e nada de `$` (ajustes têm tela própria).
fn macro_lines(gcode: &str) -> CmdResult<Vec<String>> {
    laser_core::model::check_user_gcode(gcode, "da macro")?;
    let mut lines: Vec<String> = gcode.lines().map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect();
    if lines.iter().any(|l| l.starts_with('$')) {
        return Err("Comandos com $ não entram em macros: use o Console ou os Ajustes da placa.".into());
    }
    lines.push("M5 S0".into());
    Ok(lines)
}

#[tauri::command]
fn macro_check(gcode: String) -> CmdResult<()> {
    macro_lines(&gcode).map(|_| ())
}

/// Roda a macro como um trabalho curto: Pausar e Parar valem, e o laser é apagado no fim.
#[tauri::command]
fn macro_run(state: State<AppState>, gcode: String) -> CmdResult<()> {
    let lines = macro_lines(&gcode)?;
    with_machine(&state, |m| m.start_job(format!("macro-{}", uuid::Uuid::now_v7()), lines).map_err(|e| e.to_string()))
}

// ---------- S25: biblioteca de desenhos ----------

fn art_dir(app: &AppHandle) -> CmdResult<std::path::PathBuf> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("biblioteca"))
}

#[tauri::command]
fn art_list(app: AppHandle) -> CmdResult<Vec<String>> {
    art_library::list(&art_dir(&app)?)
}

#[tauri::command]
fn art_save(app: AppHandle, name: String, project: ProjectSnapshot) -> CmdResult<()> {
    art_library::save(&art_dir(&app)?, &name, &project)
}

#[tauri::command]
fn art_open(app: AppHandle, name: String) -> CmdResult<ProjectSnapshot> {
    art_library::open(&art_dir(&app)?, &name)
}

#[tauri::command]
fn art_delete(app: AppHandle, name: String) -> CmdResult<()> {
    art_library::delete(&art_dir(&app)?, &name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let store = Store::open(&dir.join("app.db")).map_err(|e| e.to_string())?;
            app.manage(AppState { store: Mutex::new(store), machine: Mutex::new(None), link: Arc::default() });
            // lê as fontes já na abertura, para a ferramenta Texto abrir na hora
            std::thread::spawn(|| drop(font_db()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            serial_list_ports,
            device_list,
            device_new,
            device_save,
            device_delete,
            material_list,
            material_save,
            material_delete,
            materials_export,
            materials_import,
            devices_export,
            devices_import,
            device_get_active,
            device_set_active,
            device_probe,
            file_import_svg,
            file_import_image,
            file_import_pdf,
            fonts_list,
            text_render,
            shapes_combine,
            image_trace,
            job_plan,
            gcode_save,
            project_save,
            project_open,
            machine_connect,
            machine_disconnect,
            machine_link,
            job_start,
            job_fraction_at,
            job_pause,
            job_resume,
            job_stop,
            machine_send_raw,
            macro_check,
            macro_run,
            art_list,
            art_save,
            art_open,
            art_delete,
            machine_frame,
            machine_jog,
            machine_jog_to,
            machine_jog_cancel,
            machine_home
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o app");
}
