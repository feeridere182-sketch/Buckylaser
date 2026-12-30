//! Fatia vertical de ponta a ponta, sem laser: SVG → camadas → plano → GCode →
//! envio por contagem de caracteres → simulador GRBL.

use laser_core::gcode::generate;
use laser_core::grbl::machine::{probe, Machine, MachineEvent};
use laser_core::grbl::sim::{SimConfig, SimTransport, Spurious};
use laser_core::model::{Device, Layer, ProjectSnapshot, Shape, IDENTITY};
use laser_core::plan::plan;
use laser_core::svg_import::import_svg;
use std::sync::mpsc::{self, Receiver};
use std::time::Duration;

const SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="120mm" height="80mm" viewBox="0 0 120 80">
  <rect x="5" y="5" width="110" height="70" rx="6" fill="none" stroke="#ff0000"/>
  <circle cx="35" cy="40" r="15" fill="none" stroke="#0000ff"/>
  <path d="M70 25 C 90 10, 110 40, 90 55 S 70 60, 70 25 Z" fill="none" stroke="#0000ff"/>
</svg>"##;

fn project_from_svg() -> ProjectSnapshot {
    let imp = import_svg(SVG).unwrap();
    // uma camada por cor, na ordem em que aparecem
    let mut colors: Vec<[u8; 3]> = vec![];
    let mut shapes = vec![];
    for (i, s) in imp.shapes.iter().enumerate() {
        let idx = match colors.iter().position(|c| *c == s.color) {
            Some(p) => p,
            None => {
                colors.push(s.color);
                colors.len() - 1
            }
        };
        shapes.push(Shape { id: format!("s{i}"), layer: idx as u8, transform: IDENTITY, polylines: s.polylines.clone(), hidden: false, image: None, text: None, group: None, bridges: Vec::new(), measure: false });
    }
    // Ordem de execução: detalhes (azul, camada 1) antes do contorno (vermelho, camada 0)
    let mut detail = Layer::new(1);
    detail.cut.speed_mm_s = 25.0;
    detail.cut.power_max = 30.0;
    let mut outline = Layer::new(0);
    outline.cut.speed_mm_s = 5.0;
    outline.cut.power_max = 100.0;
    outline.cut.passes = 2;
    ProjectSnapshot { layers: vec![detail, outline], shapes }
}

fn collect(rx: &Receiver<MachineEvent>, until: impl Fn(&MachineEvent) -> bool, secs: u64) -> Vec<MachineEvent> {
    let mut evs = vec![];
    let deadline = std::time::Instant::now() + Duration::from_secs(secs);
    while std::time::Instant::now() < deadline {
        if let Ok(e) = rx.recv_timeout(Duration::from_millis(50)) {
            let stop = until(&e);
            evs.push(e);
            if stop {
                return evs;
            }
        }
    }
    let notable: Vec<_> = evs.iter().filter(|e| !matches!(e, MachineEvent::Status { .. })).collect();
    panic!("tempo esgotado; eventos (sem status): {:?}", notable);
}

fn job_lines(dev: &Device) -> Vec<String> {
    let p = plan(&project_from_svg(), dev);
    assert!(p.warnings.is_empty(), "{:?}", p.warnings);
    generate(&p, dev)
}

#[test]
fn svg_to_simulated_laser_end_to_end() {
    let dev = Device::new_default("Diodo de teste", 400.0, 400.0);
    let gcode = job_lines(&dev);
    let expected: Vec<String> = gcode.iter().filter_map(|l| laser_core::grbl::machine::clean_line(l)).map(|l| l.to_uppercase()).collect();
    assert!(expected.len() > 200, "GCode curto demais: {}", expected.len());

    let sim = SimTransport::start(SimConfig { line_time: Duration::from_micros(200), ..Default::default() });
    let log = sim.log.clone();
    // espera o "olá" do controlador: um trabalho que começa antes dele é interrompido como reinício
    let (m, rx) = ready(sim);
    m.start_job("job-1".into(), gcode).unwrap();
    let evs = collect(&rx, |e| matches!(e, MachineEvent::JobDone { .. } | MachineEvent::JobStopped { .. }), 30);
    assert!(matches!(evs.last(), Some(MachineEvent::JobDone { .. })), "{:?}", evs.last());
    let total = evs.iter().find_map(|e| match e {
        MachineEvent::JobStarted { total, .. } => Some(*total),
        _ => None,
    });
    assert_eq!(total, Some(expected.len()));
    m.disconnect();

    let log = log.lock().unwrap();
    assert_eq!(log.executed, expected, "o simulador executou exatamente o GCode gerado, na ordem");
    assert!(!log.overflow, "estourou o buffer de recepção");
    assert!(log.max_rx_used <= 127 && log.max_rx_used > 60, "uso do buffer: {}", log.max_rx_used);
    assert!(log.unsafe_rapids.is_empty(), "deslocamento com laser ligado: {:?}", log.unsafe_rapids);
    assert_eq!(log.executed.last().map(String::as_str), Some("M5 S0"));
}

#[test]
fn pause_resume_then_stop_mid_job() {
    let dev = Device::new_default("t", 400.0, 400.0);
    let gcode = job_lines(&dev);
    let sim = SimTransport::start(SimConfig { line_time: Duration::from_millis(2), ..Default::default() });
    let log = sim.log.clone();
    // espera o "olá" do controlador: um trabalho que começa antes dele é interrompido como reinício
    let (m, rx) = ready(sim);
    m.start_job("job-2".into(), gcode.clone()).unwrap();
    collect(&rx, |e| matches!(e, MachineEvent::JobProgress { acked, .. } if *acked >= 20), 10);
    m.pause().unwrap();
    collect(&rx, |e| matches!(e, MachineEvent::JobPaused { .. }), 5);
    std::thread::sleep(Duration::from_millis(150));
    let frozen = log.lock().unwrap().executed.len();
    std::thread::sleep(Duration::from_millis(150));
    assert_eq!(log.lock().unwrap().executed.len(), frozen, "continuou executando em pausa");
    m.resume().unwrap();
    collect(&rx, |e| matches!(e, MachineEvent::JobProgress { acked, .. } if *acked >= frozen + 20), 10);
    m.stop().unwrap();
    let evs = collect(&rx, |e| matches!(e, MachineEvent::JobStopped { .. }), 5);
    let MachineEvent::JobStopped { acked, reason, .. } = evs.last().unwrap() else { unreachable!() };
    assert!(*acked < gcode.len());
    assert!(reason.contains("usuário"));
    std::thread::sleep(Duration::from_millis(100));
    let l = log.lock().unwrap();
    assert_eq!(l.resets, 1);
    let after = l.executed.len();
    drop(l);
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(log.lock().unwrap().executed.len(), after, "continuou depois do Parar");
    m.disconnect();
}

#[test]
fn alarm_mid_job_stops_and_explains() {
    let dev = Device::new_default("t", 400.0, 400.0);
    let sim = SimTransport::start(SimConfig { alarm_at_line: Some(30), ..Default::default() });
    let log = sim.log.clone();
    // espera o "olá" do controlador: um trabalho que começa antes dele é interrompido como reinício
    let (m, rx) = ready(sim);
    m.start_job("job-3".into(), job_lines(&dev)).unwrap();
    let evs = collect(&rx, |e| matches!(e, MachineEvent::Alarm { .. }), 10);
    assert!(evs.iter().any(|e| matches!(e, MachineEvent::JobStopped { .. })));
    let MachineEvent::Alarm { code, message } = evs.last().unwrap() else { unreachable!() };
    assert_eq!(*code, 1);
    assert!(message.contains("fim de curso"));
    std::thread::sleep(Duration::from_millis(100));
    // depois do alarme o simulador recusa GCode; o streamer não pode ter seguido enviando trabalho
    let executed = log.lock().unwrap().executed.len();
    assert!(executed < 30, "{executed}");
    m.disconnect();
}

#[test]
fn controller_error_stops_the_job_without_resending() {
    let sim = SimTransport::start(SimConfig::default());
    let log = sim.log.clone();
    // espera o "olá" do controlador: um trabalho que começa antes dele é interrompido como reinício
    let (m, rx) = ready(sim);
    // 300 linhas, com uma inválida na posição 3.
    let mut lines: Vec<String> = vec!["G21".into(), "G90".into(), "Q99 linha inválida".into()];
    lines.extend((0..297).map(|i| format!("G1 X{} Y10 F600", i % 50)));
    m.start_job("job-4".into(), lines).unwrap();
    let evs = collect(&rx, |e| matches!(e, MachineEvent::JobStopped { .. }), 5);
    assert!(evs.iter().any(|e| matches!(e, MachineEvent::CommandError { code: 1, .. })));
    std::thread::sleep(Duration::from_millis(100));
    let l = log.lock().unwrap();
    assert_eq!(l.resets, 1);
    // Limite conhecido do envio por contagem de caracteres: as linhas que já
    // estavam no buffer do controlador (até 127 bytes, ~7 linhas aqui) ainda podem
    // rodar antes do reset chegar. O que não pode acontecer é o envio continuar.
    let g1 = l.executed.iter().filter(|x| x.starts_with("G1")).count();
    assert!(g1 <= 8, "seguiu enviando depois do erro: {g1} linhas G1 executadas");
    drop(l);
    m.disconnect();
}

#[test]
fn probe_reads_version_and_settings() {
    let mut sim = SimTransport::start(SimConfig::default());
    let r = probe(&mut sim, Duration::from_millis(500)).unwrap();
    assert!(r.welcome.starts_with("Grbl 1.1"));
    assert_eq!(r.version.as_deref(), Some("1.1h.20190825"));
    assert_eq!(r.s_max, Some(1000));
    assert_eq!(r.laser_mode, Some(true));
    assert_eq!(r.width_mm, Some(400.0));
    assert_eq!(r.accel_mm_s2, Some(1200.0)); // o menor de $120 e $121
    assert_eq!(r.max_rate_mm_s, Some(100.0)); // $110 = 6000 mm/min
}

/// Transporte que deixa de funcionar quando `cut` vira true, como um cabo USB arrancado.
struct Unpluggable {
    inner: SimTransport,
    cut: std::sync::Arc<std::sync::atomic::AtomicBool>,
}
impl laser_core::grbl::transport::Transport for Unpluggable {
    fn write_all(&mut self, data: &[u8]) -> std::io::Result<()> {
        if self.cut.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(std::io::Error::new(std::io::ErrorKind::BrokenPipe, "cabo solto"));
        }
        self.inner.write_all(data)
    }
    fn read_some(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.cut.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(std::io::Error::new(std::io::ErrorKind::BrokenPipe, "cabo solto"));
        }
        self.inner.read_some(buf)
    }
}

#[test]
fn port_lost_mid_job_stops_and_warns_laser_may_be_on() {
    let dev = Device::new_default("t", 400.0, 400.0);
    let gcode = job_lines(&dev);
    let cut = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let sim = SimTransport::start(SimConfig { line_time: Duration::from_millis(2), ..Default::default() });
    let t = Unpluggable { inner: sim, cut: cut.clone() };
    let (tx, rx) = mpsc::channel();
    let m = Machine::connect(Box::new(t), None, move |e| {
        let _ = tx.send(e);
    });
    // espera o "olá" do controlador, como os outros testes e o app
    collect(&rx, |e| matches!(e, MachineEvent::Welcome { .. }), 5);
    m.start_job("job-cabo".into(), gcode).unwrap();
    collect(&rx, |e| matches!(e, MachineEvent::JobProgress { acked, .. } if *acked >= 10), 10);
    cut.store(true, std::sync::atomic::Ordering::SeqCst);
    let evs = collect(&rx, |e| matches!(e, MachineEvent::Disconnected { .. }), 5);
    assert!(
        evs.iter().any(|e| matches!(e, MachineEvent::JobStopped { reason, .. } if reason.contains("conexão"))),
        "o trabalho não foi dado como interrompido: {evs:?}"
    );
    let MachineEvent::Disconnected { reason } = evs.last().unwrap() else { panic!("sem aviso de desconexão: {evs:?}") };
    assert!(reason.contains("laser pode continuar ligado"));
    // e a conexão morta se declara encerrada, para o app deixar conectar de novo
    for _ in 0..50 {
        if m.is_closed() {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(m.is_closed());
    m.disconnect();
}

// ---------- Frame, movimentar (jog), Home e Start From ----------

use laser_core::gcode::{frame, generate_placed, place};
use laser_core::model::{Anchor, Placement, StartFrom};

/// Conecta e espera as boas-vindas do controlador, como o app faz antes de liberar os botões.
fn ready(sim: SimTransport) -> (Machine, Receiver<MachineEvent>) {
    let (tx, rx) = mpsc::channel();
    let m = Machine::connect(Box::new(sim), None, move |e| {
        let _ = tx.send(e);
    });
    collect(&rx, |e| matches!(e, MachineEvent::Welcome { .. }), 5);
    (m, rx)
}

fn mpos(rx: &Receiver<MachineEvent>, want: [f64; 2]) -> [f64; 2] {
    let evs = collect(
        rx,
        |e| matches!(e, MachineEvent::Status { status } if status.mpos.map(|p| (p[0] - want[0]).abs() < 1e-6 && (p[1] - want[1]).abs() < 1e-6).unwrap_or(false)),
        5,
    );
    let MachineEvent::Status { status } = evs.last().unwrap() else { unreachable!() };
    let p = status.mpos.unwrap();
    [p[0], p[1]]
}

#[test]
fn jog_moves_the_head_and_home_goes_back() {
    let sim = SimTransport::start(SimConfig::default());
    let log = sim.log.clone();
    let (m, rx) = ready(sim);
    m.jog(10.0, 0.0, 3000.0).unwrap();
    m.jog(0.0, 2.5, 3000.0).unwrap();
    assert_eq!(mpos(&rx, [10.0, 2.5]), [10.0, 2.5]);
    m.jog_to(50.0, 60.0, 3000.0).unwrap();
    assert_eq!(mpos(&rx, [50.0, 60.0]), [50.0, 60.0]);
    m.home().unwrap();
    assert_eq!(mpos(&rx, [0.0, 0.0]), [0.0, 0.0]);
    m.disconnect();
    let log = log.lock().unwrap();
    assert_eq!(log.executed, vec!["$J=G91 G21 X10 F3000", "$J=G91 G21 Y2.5 F3000", "$J=G90 G21 X50 Y60 F3000", "$H"]);
    assert!(log.unsafe_rapids.is_empty());
}

#[test]
fn no_jog_or_console_while_a_job_runs() {
    let dev = Device::new_default("t", 400.0, 400.0);
    let sim = SimTransport::start(SimConfig { line_time: Duration::from_millis(2), ..Default::default() });
    let log = sim.log.clone();
    let (m, rx) = ready(sim);
    m.start_job("job-jog".into(), job_lines(&dev)).unwrap();
    collect(&rx, |e| matches!(e, MachineEvent::JobProgress { acked, .. } if *acked >= 5), 10);
    m.jog(5.0, 0.0, 3000.0).unwrap();
    m.home().unwrap();
    let evs = collect(&rx, |e| matches!(e, MachineEvent::CommandError { line, .. } if line == "$H"), 5);
    assert!(evs.iter().any(|e| matches!(e, MachineEvent::CommandError { line, message, .. } if line.starts_with("$J=") && message.contains("durante um trabalho"))));
    m.stop().unwrap();
    m.disconnect();
    let log = log.lock().unwrap();
    assert!(!log.executed.iter().any(|l| l.starts_with("$J=") || l == "$H"), "um movimento manual entrou no meio do trabalho");
}

#[test]
fn frame_traces_the_box_with_laser_off_by_default() {
    let dev = Device::new_default("t", 400.0, 400.0);
    let p = plan(&project_from_svg(), &dev);
    let lines = frame(&p, &dev, laser_core::geom::Pt::new(0.0, 0.0), false, 50.0, None).unwrap();
    // A arte vai de (5,5) a (115,75) no projeto; y da máquina = 400 - y.
    let body: Vec<&str> = lines.iter().map(String::as_str).collect();
    assert_eq!(body, vec!["G21", "G90", "M5 S0", "G1 X5 Y325 F3000", "G1 X115 Y325", "G1 X115 Y395", "G1 X5 Y395", "G1 X5 Y325", "M5 S0", "G4 P0.01"]);

    let sim = SimTransport::start(SimConfig::default());
    let log = sim.log.clone();
    let (m, rx) = ready(sim);
    m.start_job("frame".into(), lines).unwrap();
    collect(&rx, |e| matches!(e, MachineEvent::JobDone { .. }), 5);
    m.disconnect();
    assert!(!log.lock().unwrap().executed.iter().any(|l| l.starts_with("M3") || l.starts_with("M4")), "o Frame acendeu o laser");
}

/// O laser do usuário recebeu pausas e mudanças de potência que ninguém mandou (2026-12-22).
#[test]
fn a_power_change_nobody_asked_for_stops_the_job() {
    let sim = SimTransport::start(SimConfig { line_time: Duration::from_millis(5), spurious_at_line: Some((20, Spurious::MorePower)), ..Default::default() });
    let log = sim.log.clone();
    let (m, rx) = ready(sim);
    let lines = job_lines(&Device::new_default("t", 400.0, 400.0));
    let total = lines.len();
    m.start_job("j".into(), lines).unwrap();
    let evs = collect(&rx, |e| matches!(e, MachineEvent::CommandError { .. }), 5);
    assert!(evs.iter().any(|e| matches!(e, MachineEvent::JobStopped { reason, .. } if reason.contains("potência 150 %"))), "{evs:?}");
    // o simulador lê a porta noutra thread: dá tempo de o reset chegar antes de fechar
    let limit = std::time::Instant::now() + Duration::from_secs(2);
    while log.lock().unwrap().resets == 0 && std::time::Instant::now() < limit {
        std::thread::sleep(Duration::from_millis(5));
    }
    m.disconnect();
    let log = log.lock().unwrap();
    assert_eq!(log.resets, 1);
    assert!(log.executed.len() < total, "o trabalho seguiu com a potência errada");
}

#[test]
fn a_hold_nobody_asked_for_pauses_the_job_and_it_can_resume() {
    // a pausa falsa vem depois da folga de 1 s
    let sim = SimTransport::start(SimConfig { line_time: Duration::from_millis(5), spurious_at_line: Some((220, Spurious::Hold)), ..Default::default() });
    let (m, rx) = ready(sim);
    m.start_job("j".into(), job_lines(&Device::new_default("t", 400.0, 400.0))).unwrap();
    let evs = collect(&rx, |e| matches!(e, MachineEvent::CommandError { .. }), 10);
    assert!(evs.iter().any(|e| matches!(e, MachineEvent::JobPaused { .. })), "{evs:?}");
    m.resume().unwrap();
    let evs = collect(&rx, |e| matches!(e, MachineEvent::JobDone { .. }), 20);
    assert!(!evs.iter().any(|e| matches!(e, MachineEvent::JobPaused { .. })), "um relatório atrasado pausou de novo");
    m.disconnect();
}

#[test]
fn frame_speed_is_capped_and_it_can_end_where_it_started() {
    let mut dev = Device::new_default("t", 400.0, 400.0);
    dev.max_speed_mm_s = 500.0; // como a máquina do usuário ($110 = 30000)
    let p = plan(&project_from_svg(), &dev);
    let zero = laser_core::geom::Pt::new(0.0, 0.0);
    let f = |v, back| frame(&p, &dev, zero, true, v, back);
    assert!(f(900.0, None).unwrap()[3].ends_with(" F6000"));
    assert!(f(10.0, None).unwrap()[3].ends_with(" F600"));
    assert!(f(0.0, None).is_err() && f(f64::NAN, None).is_err());
    // volta apagado ao ponto de partida; se já terminou nele, não repete
    let l = f(50.0, Some(laser_core::geom::Pt::new(60.0, 360.0))).unwrap();
    assert_eq!(l[l.len() - 3..], ["M5 S0", "G1 X60 Y360", "G4 P0.01"]);
    let l = f(50.0, Some(laser_core::geom::Pt::new(5.0, 325.0))).unwrap();
    assert_eq!(l[l.len() - 2..], ["M5 S0", "G4 P0.01"]);
}

#[test]
fn lit_frame_is_capped_at_five_percent_and_never_rapids_lit() {
    let mut dev = Device::new_default("t", 400.0, 400.0);
    dev.framing_power_pct = 80.0; // perfil corrompido: o teto vale mesmo assim
    assert!(dev.validate().is_err(), "o perfil não pode guardar mais de 5 %");
    let p = plan(&project_from_svg(), &dev);
    let lines = frame(&p, &dev, laser_core::geom::Pt::new(0.0, 0.0), true, 50.0, None).unwrap();
    assert!(lines.contains(&"M3 S50".to_string()), "{lines:?}"); // 5 % de S1000
    let sim = SimTransport::start(SimConfig::default());
    let log = sim.log.clone();
    let (m, rx) = ready(sim);
    m.start_job("frame".into(), lines).unwrap();
    collect(&rx, |e| matches!(e, MachineEvent::JobDone { .. }), 5);
    m.disconnect();
    let log = log.lock().unwrap();
    assert!(log.unsafe_rapids.is_empty(), "{:?}", log.unsafe_rapids);
    assert_eq!(log.executed[log.executed.len() - 2..], ["M5 S0", "G4 P0.01"]);
}

#[test]
fn start_from_current_position_moves_the_whole_job() {
    let dev = Device::new_default("t", 400.0, 400.0);
    let mut p = plan(&project_from_svg(), &dev);
    // Cabeça em (100, 100) e ancoragem no canto de baixo à esquerda da arte.
    let placement = Placement { start_from: StartFrom::CurrentPosition, anchor: Anchor::BottomLeft, reference: Some([100.0, 100.0]) };
    let off = place(&mut p, &dev, &placement).unwrap();
    assert!(!p.warnings.iter().any(|w| w.contains("sai da área")), "{:?}", p.warnings);
    // Canto de baixo à esquerda da arte: projeto (5, 75) → máquina (5, 325).
    // A arte tem cantos arredondados achatados em segmentos: tolerância de 1 µm.
    assert!((off.x - 95.0).abs() < 1e-3 && (off.y + 225.0).abs() < 1e-3, "{off:?}");
    let g = generate_placed(&p, &dev, off);
    let first_move = g.iter().find(|l| l.starts_with("G0")).unwrap();
    let plain = generate(&p, &dev);
    let plain_move = plain.iter().find(|l| l.starts_with("G0")).unwrap();
    assert_ne!(first_move, plain_move);
    // A caixa do Frame começa exatamente na cabeça.
    let f = frame(&p, &dev, off, false, 50.0, None).unwrap();
    assert_eq!(f[3], "G1 X100 Y100 F3000");

    // Centro: a cabeça fica no meio da arte.
    let mut p2 = plan(&project_from_svg(), &dev);
    let c = Placement { start_from: StartFrom::UserOrigin, anchor: Anchor::Center, reference: Some([200.0, 200.0]) };
    let off2 = place(&mut p2, &dev, &c).unwrap();
    let f2 = frame(&p2, &dev, off2, false, 50.0, None).unwrap();
    assert_eq!(f2[3], "G1 X145 Y165 F3000"); // 200 - 110/2, 200 - 70/2
}

#[test]
fn without_homing_a_relative_start_only_checks_the_size() {
    // Visto na máquina real: ligada com a cabeça no meio, andar para a esquerda dá X negativo.
    let mut dev = Device::new_default("t", 400.0, 400.0);
    let here = Placement { start_from: StartFrom::CurrentPosition, anchor: Anchor::BottomLeft, reference: Some([-20.0, -2.75]) };
    let mut p = plan(&project_from_svg(), &dev);
    let off = place(&mut p, &dev, &here).unwrap();
    assert!(!p.warnings.iter().any(|w| w.contains("sai da área")), "{:?}", p.warnings);
    assert!(p.warnings.iter().any(|w| w.contains("110 × 70 mm livres")), "{:?}", p.warnings);
    assert_eq!(frame(&p, &dev, off, false, 50.0, None).unwrap()[3], "G1 X-20 Y-2.75 F3000");

    // maior que a máquina continua bloqueado
    dev.width_mm = 100.0;
    let mut p = plan(&project_from_svg(), &dev);
    let off = place(&mut p, &dev, &here).unwrap();
    assert!(frame(&p, &dev, off, false, 50.0, None).is_err());

    // nas coordenadas da área de trabalho, o limite continua valendo
    let mut p = plan(&project_from_svg(), &dev);
    place(&mut p, &dev, &Placement::default()).unwrap();
    assert!(p.warnings.iter().any(|w| w.contains("sai da área")));
}

#[test]
fn start_from_checks_the_area_where_the_job_really_runs() {
    let mut dev = Device::new_default("t", 400.0, 400.0);
    dev.has_homing = true;
    let mut p = plan(&project_from_svg(), &dev);
    let near_edge = Placement { start_from: StartFrom::CurrentPosition, anchor: Anchor::BottomLeft, reference: Some([350.0, 10.0]) };
    let off = place(&mut p, &dev, &near_edge).unwrap();
    assert!(p.warnings.iter().any(|w| w.contains("sai da área") && w.contains("a partir desse ponto")), "{:?}", p.warnings);
    assert!(frame(&p, &dev, off, false, 50.0, None).is_err());

    let mut p = plan(&project_from_svg(), &dev);
    let no_origin = Placement { start_from: StartFrom::UserOrigin, anchor: Anchor::BottomLeft, reference: None };
    assert!(place(&mut p, &dev, &no_origin).unwrap_err().contains("Marcar origem"));
}

#[test]
fn console_shows_state_changes_once_and_what_was_sent() {
    let texts = |evs: &[MachineEvent], from_app: bool| -> Vec<String> {
        evs.iter().filter_map(|e| match e { MachineEvent::Console { sent, text } if *sent == from_app => Some(text.clone()), _ => None }).collect()
    };
    let sim = SimTransport::start(SimConfig { line_time: Duration::from_millis(5), spurious_at_line: Some((220, Spurious::Hold)), ..Default::default() });
    let (m, rx) = ready(sim);
    m.start_job("j".into(), job_lines(&Device::new_default("t", 400.0, 400.0))).unwrap();
    let evs = collect(&rx, |e| matches!(e, MachineEvent::CommandError { .. }), 10);
    // vários relatórios por segundo, mas a pausa aparece uma vez só
    let got = texts(&evs, false);
    assert_eq!(got.iter().filter(|t| t.starts_with("<Hold")).count(), 1, "{got:?}");
    assert!(got.iter().filter(|t| t.starts_with('<')).count() < 6, "{got:?}");
    m.send_raw("?").unwrap(); // pedido à mão: aparece mesmo sem mudança, e no meio do trabalho
    let evs = collect(&rx, |e| matches!(e, MachineEvent::Console { sent: false, text } if text.starts_with("<Hold")), 3);
    assert!(texts(&evs, true).contains(&"?".to_string()));
    assert!(evs.iter().any(|e| matches!(e, MachineEvent::Console { sent: false, .. })), "{evs:?}");
    m.stop().unwrap();
    let evs = collect(&rx, |e| matches!(e, MachineEvent::JobStopped { .. }), 3);
    assert!(texts(&evs, true).iter().any(|t| t.starts_with("reset")), "{evs:?}");
    m.disconnect();
}

#[test]
fn console_refuses_bytes_the_controller_would_take_as_realtime_commands() {
    let sim = SimTransport::start(SimConfig::default());
    let log = sim.log.clone();
    let (m, rx) = ready(sim);
    for bad in ["G0 ç", "G1 X1\u{18}", "$$\n$X", "G0 X1 !", &"X".repeat(127)] {
        assert!(m.send_raw(bad).is_err(), "{bad:?}");
    }
    m.send_raw("$$").unwrap();
    let evs = collect(&rx, |e| matches!(e, MachineEvent::Console { sent: false, text } if text == "ok"), 3);
    assert!(evs.iter().any(|e| matches!(e, MachineEvent::Console { sent: true, text } if text == "$$")));
    m.disconnect();
    assert_eq!(log.lock().unwrap().resets, 0);
}

#[test]
fn elastic_frame_hugs_the_art_and_stays_inside_the_box() {
    use laser_core::gcode::frame_shape;
    use laser_core::geom::{Polyline, Pt};
    let dev = Device::new_default("t", 300.0, 200.0);
    let tri = Polyline { points: vec![Pt::new(50.0, 50.0), Pt::new(150.0, 50.0), Pt::new(100.0, 90.0), Pt::new(100.0, 60.0)], closed: true };
    let proj = laser_core::model::ProjectSnapshot {
        layers: vec![laser_core::model::Layer::new(0)],
        shapes: vec![laser_core::model::Shape { id: "a".into(), layer: 0, transform: laser_core::model::IDENTITY, polylines: vec![tri], hidden: false, image: None, text: None, group: None, bridges: Vec::new(), measure: false }],
    };
    let p = laser_core::plan::plan(&proj, &dev);
    let g = frame_shape(&p, &dev, Pt::new(0.0, 0.0), false, 50.0, None, true).unwrap();
    // só os três cantos de fora, e volta ao primeiro; a reentrância fica de fora
    assert_eq!(g[3..7], ["G1 X50 Y150 F3000", "G1 X100 Y110", "G1 X150 Y150", "G1 X50 Y150"]);
    assert!(g.iter().all(|l| !l.contains("M3") && !l.contains("M4")));
}

#[test]
fn rotary_scales_the_job_around_the_head_and_survives_the_database() {
    use laser_core::gcode::{generate_job, place};
    use laser_core::model::{Placement, StartFrom};
    use laser_core::rotary::{Rotary, RotaryKind};
    // placa (chuck): 100,5 mm de motor por volta, peça com 50,27 mm de volta = quase o dobro
    let r = Rotary { enabled: true, kind: RotaryKind::Chuck, mm_per_turn: 100.5, roller_diameter_mm: 10.0, object_diameter_mm: 16.0, reverse: false };
    let dev = Device { rotary: Some(r.clone()), start_gcode: "G0 X1 Y1".into(), end_gcode: "G0 X2 Y2".into(), ..Device::new_default("Rotativo", 300.0, 300.0) };
    let store = laser_core::store::Store::open_in_memory().unwrap();
    store.save_device(&dev).unwrap();
    assert_eq!(store.get_device(&dev.id).unwrap(), dev);

    let sq = |s: f64| laser_core::geom::Polyline { points: vec![laser_core::geom::Pt::new(0.0, 0.0), laser_core::geom::Pt::new(s, 0.0), laser_core::geom::Pt::new(s, s), laser_core::geom::Pt::new(0.0, s)], closed: true };
    let proj = |s: f64| laser_core::model::ProjectSnapshot {
        layers: vec![laser_core::model::Layer::new(0)],
        shapes: vec![laser_core::model::Shape { id: "a".into(), layer: 0, transform: laser_core::model::IDENTITY, polylines: vec![sq(s)], hidden: false, image: None, text: None, group: None, bridges: Vec::new(), measure: false }],
    };
    let from_head = Placement { start_from: StartFrom::CurrentPosition, reference: Some([5.0, 7.0]), ..Default::default() };
    let mut p = laser_core::plan::plan(&proj(20.0), &dev);
    let off = place(&mut p, &dev, &from_head).unwrap();
    assert!(p.warnings.is_empty(), "{:?}", p.warnings);
    let g = generate_job(&p, &dev, off, &from_head);
    let ys: Vec<f64> = g.iter().filter(|l| l.starts_with("G1")).filter_map(|l| l.split(' ').find_map(|w| w.strip_prefix('Y')?.parse().ok())).collect();
    let (lo, hi) = ys.iter().fold((f64::MAX, f64::MIN), |(a, b), y| (a.min(*y), b.max(*y)));
    assert!((hi - lo - 40.0).abs() < 0.05, "{ys:?}");
    assert!(lo == 7.0 || hi == 7.0, "a volta não parte da cabeça: {ys:?}");
    // o GCode do usuário não é mexido
    assert!(g.contains(&"G0 X1 Y1".to_string()) && g.contains(&"G0 X2 Y2".to_string()));

    // absoluto não faz sentido; passar de uma volta avisa mas não trava
    assert!(place(&mut p, &dev, &Placement::default()).is_err());
    let mut big = laser_core::plan::plan(&proj(60.0), &dev);
    place(&mut big, &dev, &from_head).unwrap();
    assert!(big.warnings.iter().any(|w| w.contains("por cima do começo") && !w.contains(laser_core::gcode::OUT_OF_AREA)));
}

#[test]
fn real_time_simulator_takes_as_long_as_the_machine_and_pauses_in_the_middle() {
    let sim = SimTransport::start(SimConfig { real_time: true, ..Default::default() });
    let (m, rx) = ready(sim);
    let at = |evs: &[MachineEvent]| evs.iter().rev().find_map(|e| match e {
        MachineEvent::Status { status } => status.mpos.map(|p| p[0]),
        _ => None,
    });
    // 60 mm a 40 mm/s: um segundo e meio
    let t0 = std::time::Instant::now();
    m.start_job("lento".into(), vec!["G21".into(), "G90".into(), "M4 S0".into(), "G1 X60 Y0 S100 F2400".into(), "M5 S0".into()]).unwrap();
    let evs = collect(&rx, |e| matches!(e, MachineEvent::Status { status } if status.mpos.is_some_and(|p| p[0] > 10.0)), 5);
    let x = at(&evs).unwrap();
    assert!(x < 45.0, "pulou direto para {x}");
    m.pause().unwrap();
    collect(&rx, |e| matches!(e, MachineEvent::JobPaused { .. }), 5);
    std::thread::sleep(Duration::from_millis(500));
    let held: Vec<f64> = rx.try_iter().filter_map(|e| match e { MachineEvent::Status { status } => status.mpos.map(|p| p[0]), _ => None }).collect();
    assert!(held.last().is_some_and(|h| *h < 60.0) && held[held.len() - 1] == held[held.len() - 2], "andou em pausa: {held:?}");
    m.resume().unwrap();
    let evs = collect(&rx, |e| matches!(e, MachineEvent::JobDone { .. }), 10);
    assert!(matches!(evs.last(), Some(MachineEvent::JobDone { .. })));
    assert!(t0.elapsed() > Duration::from_millis(1900), "{:?}", t0.elapsed());
    m.disconnect();
}
