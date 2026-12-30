//! Simulador de controlador GRBL 1.1 em memória, para testar o envio sem laser.
//!
//! Imita o que importa para o streaming: buffer de recepção de 127 bytes,
//! `ok`/`error` por linha, relatório de status no `?`, feed hold e resume,
//! soft reset com mensagem de boas-vindas, e um tempo de execução por linha.
//! Registra todas as linhas executadas e se o laser ficou ligado num G0.

use super::protocol::{DEFAULT_RX_BUFFER, RT_HOLD, RT_JOG_CANCEL, RT_OVERRIDES_RESET, RT_RESET, RT_RESUME, RT_STATUS};
use super::transport::Transport;
use std::collections::VecDeque;
use std::io;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Default)]
pub struct SimLog {
    pub executed: Vec<String>,
    /// Linhas G0 executadas com o laser ligado em M3 (no M4 o GRBL desliga em G0).
    pub unsafe_rapids: Vec<String>,
    pub max_rx_used: usize,
    pub overflow: bool,
    pub resets: u32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Spurious {
    Hold,
    MorePower,
}

#[derive(Clone)]
pub struct SimConfig {
    pub rx_buffer: usize,
    pub line_time: Duration,
    /// Cada movimento leva o tempo que levaria na máquina (sem contar a aceleração), em vez de `line_time`.
    pub real_time: bool,
    /// Linha (1-based, contando só linhas de GCode) em que o simulador dispara ALARM:1.
    pub alarm_at_line: Option<usize>,
    /// Comando falso, como o de um cabo com ruído: depois da linha n, uma pausa ou +50 % de potência.
    pub spurious_at_line: Option<(usize, Spurious)>,
}

impl Default for SimConfig {
    fn default() -> Self {
        SimConfig { rx_buffer: DEFAULT_RX_BUFFER, line_time: Duration::from_millis(1), real_time: false, alarm_at_line: None, spurious_at_line: None }
    }
}

pub struct SimTransport {
    to_sim: Sender<u8>,
    from_sim: Receiver<Vec<u8>>,
    pending: VecDeque<u8>,
    pub log: Arc<Mutex<SimLog>>,
}

impl SimTransport {
    pub fn start(cfg: SimConfig) -> SimTransport {
        let (to_sim, sim_in) = mpsc::channel::<u8>();
        let (sim_out, from_sim) = mpsc::channel::<Vec<u8>>();
        let log = Arc::new(Mutex::new(SimLog::default()));
        let log2 = log.clone();
        thread::spawn(move || run_sim(cfg, sim_in, sim_out, log2));
        SimTransport { to_sim, from_sim, pending: VecDeque::new(), log }
    }
}

impl Transport for SimTransport {
    fn write_all(&mut self, data: &[u8]) -> io::Result<()> {
        for b in data {
            self.to_sim.send(*b).map_err(|_| io::Error::other("simulador encerrado"))?;
        }
        Ok(())
    }
    fn read_some(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.pending.is_empty() {
            match self.from_sim.recv_timeout(Duration::from_millis(20)) {
                Ok(chunk) => self.pending.extend(chunk),
                Err(RecvTimeoutError::Timeout) => return Ok(0),
                Err(RecvTimeoutError::Disconnected) => return Err(io::Error::other("simulador encerrado")),
            }
        }
        while let Ok(chunk) = self.from_sim.try_recv() {
            self.pending.extend(chunk);
        }
        let n = buf.len().min(self.pending.len());
        for (i, b) in self.pending.drain(..n).enumerate() {
            buf[i] = b;
        }
        Ok(n)
    }
}

#[derive(PartialEq)]
enum St {
    Idle,
    Run,
    Hold,
    Alarm,
}

/// Velocidade dos deslocamentos G0 no tempo de verdade, a mesma que o `$$` informa.
const RAPID_MM_S: f64 = 100.0;

/// Um movimento em andamento, no tempo de verdade.
struct Glide {
    from: [f64; 2],
    to: [f64; 2],
    seconds: f64,
    done: f64,
    jog: bool,
    /// O que responder ao chegar.
    reply: String,
}

/// Monta linhas a partir do buffer (o GRBL processa uma linha por vez,
/// mas o espaço só é liberado quando a linha sai do buffer de recepção).
fn next_line(rx: &mut VecDeque<u8>, partial: &mut String, lines: &mut VecDeque<String>) {
    while let Some(b) = rx.pop_front() {
        if b == b'\n' {
            lines.push_back(std::mem::take(partial));
            break;
        } else if b != b'\r' {
            partial.push(b as char);
        }
    }
}

fn run_sim(cfg: SimConfig, input: Receiver<u8>, out: Sender<Vec<u8>>, log: Arc<Mutex<SimLog>>) {
    let send = |s: &str| {
        let _ = out.send(s.as_bytes().to_vec());
    };
    send("\r\nGrbl 1.1h ['$' for help]\r\n");
    let mut rx: VecDeque<u8> = VecDeque::new(); // bytes recebidos ainda não processados
    let mut partial = String::new();
    let mut lines: VecDeque<String> = VecDeque::new();
    let mut state = St::Idle;
    let mut pos = [0.0f64; 2];
    let mut laser_m3 = false;
    let mut gcode_lines = 0usize;
    let mut power_ov = 100u32;
    let mut spurious = cfg.spurious_at_line;
    let mut next_exec = Instant::now();
    let mut glide: Option<Glide> = None;
    let mut feed_mm_min = 1000.0f64;
    let mut last = Instant::now();

    loop {
        // Bytes que chegaram
        let got = match input.recv_timeout(Duration::from_millis(1)) {
            Ok(b) => Some(b),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => return,
        };
        let mut incoming: Vec<u8> = got.into_iter().collect();
        while let Ok(b) = input.try_recv() {
            incoming.push(b);
        }
        for b in incoming {
            match b {
                RT_STATUS => {
                    let name = match state {
                        St::Idle if glide.as_ref().is_some_and(|g| g.jog) => "Jog",
                        St::Idle => "Idle",
                        St::Run => "Run",
                        St::Hold => "Hold:0",
                        St::Alarm => "Alarm",
                    };
                    send(&format!("<{name}|MPos:{:.3},{:.3},0.000|FS:0,0|Ov:100,100,{power_ov}>\r\n", pos[0], pos[1]));
                }
                RT_HOLD => {
                    if state == St::Run || state == St::Idle && !lines.is_empty() {
                        state = St::Hold;
                    }
                }
                RT_RESUME => {
                    if state == St::Hold {
                        state = if lines.is_empty() { St::Idle } else { St::Run };
                    }
                }
                RT_RESET => {
                    glide = None;
                    rx.clear();
                    lines.clear();
                    partial.clear();
                    laser_m3 = false;
                    power_ov = 100;
                    let mut l = log.lock().unwrap();
                    l.resets += 1;
                    drop(l);
                    // Depois de um reset no meio de um movimento, o GRBL entra em alarme.
                    if state == St::Run || state == St::Hold {
                        state = St::Alarm;
                        send("ALARM:3\r\n");
                    }
                    send("\r\nGrbl 1.1h ['$' for help]\r\n");
                    if state == St::Alarm {
                        send("[MSG:'$H'|'$X' to unlock]\r\n");
                    }
                }
                RT_JOG_CANCEL => {
                    if glide.as_ref().is_some_and(|g| g.jog) {
                        glide = None;
                        while rx.contains(&b'\n') {
                            next_line(&mut rx, &mut partial, &mut lines);
                        }
                        // os movimentos manuais que estavam na fila também não acontecem mais
                        lines.retain(|l| {
                            let jog = l.trim().to_uppercase().starts_with("$J=");
                            if jog {
                                send("ok\r\n");
                            }
                            !jog
                        });
                    }
                }
                b if RT_OVERRIDES_RESET.contains(&b) => power_ov = 100,
                _ => {
                    rx.push_back(b);
                    let used = rx.len();
                    let mut l = log.lock().unwrap();
                    l.max_rx_used = l.max_rx_used.max(used);
                    if used > cfg.rx_buffer {
                        l.overflow = true;
                    }
                }
            }
        }
        if cfg.real_time {
            let mut budget = last.elapsed().as_secs_f64();
            last = Instant::now();
            while budget > 0.0 && state != St::Hold {
                if let Some(g) = &mut glide {
                    let step = budget.min(g.seconds - g.done);
                    budget -= step;
                    g.done += step;
                    if g.done < g.seconds - 1e-9 {
                        let k = g.done / g.seconds;
                        pos = [0, 1].map(|i| g.from[i] + (g.to[i] - g.from[i]) * k);
                        break;
                    }
                    pos = g.to;
                    send(&g.reply);
                    glide = None;
                } else {
                    if lines.is_empty() {
                        next_line(&mut rx, &mut partial, &mut lines);
                    }
                    let Some(line) = lines.pop_front() else { break };
                    let t = line.trim().to_uppercase();
                    let from = pos;
                    let reply = execute(&t, &mut state, &mut pos, &mut laser_m3, &mut gcode_lines, &cfg, &log);
                    if let Some(f) = t.split_whitespace().find_map(|w| w.strip_prefix('F')?.parse::<f64>().ok()).filter(|f| *f > 0.0) {
                        feed_mm_min = f;
                    }
                    let mm = (pos[0] - from[0]).hypot(pos[1] - from[1]);
                    if mm > 0.0 && t != "$H" {
                        let speed = if t.split_whitespace().any(|w| w == "G0") { RAPID_MM_S } else { feed_mm_min / 60.0 };
                        let jog = t.starts_with("$J=");
                        // no movimento manual, o GRBL responde na hora e anda depois
                        let reply = if jog { send(&reply); String::new() } else { reply };
                        glide = Some(Glide { from, to: pos, seconds: mm / speed, done: 0.0, jog, reply });
                        pos = from;
                        continue;
                    }
                    send(&reply);
                }
                if state == St::Run && glide.is_none() && lines.is_empty() && rx.is_empty() {
                    state = St::Idle;
                }
            }
            continue;
        }
        if lines.is_empty() {
            next_line(&mut rx, &mut partial, &mut lines);
        }
        // Executa uma linha quando chega a hora
        if state != St::Hold && !lines.is_empty() && Instant::now() >= next_exec {
            let line = lines.pop_front().unwrap();
            let t = line.trim().to_uppercase();
            let reply = execute(&t, &mut state, &mut pos, &mut laser_m3, &mut gcode_lines, &cfg, &log);
            send(&reply);
            if state == St::Run && lines.is_empty() && rx.is_empty() {
                state = St::Idle;
            }
            if let Some((_, kind)) = spurious.filter(|(n, _)| gcode_lines >= *n) {
                spurious = None;
                match kind {
                    Spurious::Hold => state = St::Hold,
                    Spurious::MorePower => power_ov = 150,
                }
            }
            next_exec = Instant::now() + cfg.line_time;
        }
    }
}

fn execute(
    t: &str,
    state: &mut St,
    pos: &mut [f64; 2],
    laser_m3: &mut bool,
    gcode_lines: &mut usize,
    cfg: &SimConfig,
    log: &Arc<Mutex<SimLog>>,
) -> String {
    if t.is_empty() {
        return "ok\r\n".into();
    }
    if t == "$X" {
        if *state == St::Alarm {
            *state = St::Idle;
            return "[MSG:Caution: Unlocked]\r\nok\r\n".into();
        }
        return "ok\r\n".into();
    }
    if t == "$I" {
        return "[VER:1.1h.20190825:]\r\n[OPT:V,15,128]\r\nok\r\n".into();
    }
    if t == "$$" {
        return "$30=1000\r\n$31=0\r\n$32=1\r\n$110=6000.000\r\n$111=6000.000\r\n$120=1500.000\r\n$121=1200.000\r\n$130=400.000\r\n$131=400.000\r\nok\r\n".into();
    }
    if t == "$H" {
        *pos = [0.0, 0.0];
        log.lock().unwrap().executed.push(t.to_string());
        if *state == St::Alarm {
            *state = St::Idle;
        }
        return "ok\r\n".into();
    }
    if *state == St::Alarm {
        return "error:9\r\n".into();
    }
    if let Some(j) = t.strip_prefix("$J=") {
        // Jog: G91 relativo ou G90 absoluto, sempre com o laser apagado.
        let words: Vec<&str> = j.split_whitespace().collect();
        if !words.iter().any(|w| w.starts_with('F')) {
            return "error:22\r\n".into(); // feed rate não definido
        }
        let relative = words.contains(&"G91");
        for w in &words {
            for (axis, i) in [('X', 0usize), ('Y', 1usize)] {
                if let Some(v) = w.strip_prefix(axis).and_then(|v| v.parse::<f64>().ok()) {
                    pos[i] = if relative { pos[i] + v } else { v };
                }
            }
        }
        log.lock().unwrap().executed.push(t.to_string());
        return "ok\r\n".into();
    }
    if t.starts_with('$') {
        return "ok\r\n".into();
    }
    let first = t.chars().next().unwrap_or(' ');
    if !matches!(first, 'G' | 'M' | 'S' | 'F' | 'X' | 'Y' | 'Z' | ';' | '(') {
        return "error:1\r\n".into();
    }
    if first == ';' || first == '(' {
        return "ok\r\n".into();
    }
    *gcode_lines += 1;
    if cfg.alarm_at_line == Some(*gcode_lines) {
        *state = St::Alarm;
        return "ALARM:1\r\n".into();
    }
    *state = St::Run;
    // Interpreta o mínimo: M3/M4/M5 e destino X/Y
    let words: Vec<&str> = t.split_whitespace().collect();
    for w in &words {
        match *w {
            "M3" => *laser_m3 = true,
            "M4" | "M5" => *laser_m3 = false,
            _ => {}
        }
    }
    let is_rapid = words.iter().any(|w| *w == "G0" || *w == "G00");
    let mut s_on = true;
    for w in &words {
        if let Some(v) = w.strip_prefix('X') {
            if let Ok(v) = v.parse() {
                pos[0] = v;
            }
        }
        if let Some(v) = w.strip_prefix('Y') {
            if let Ok(v) = v.parse() {
                pos[1] = v;
            }
        }
        if *w == "S0" {
            s_on = false;
        }
    }
    let mut l = log.lock().unwrap();
    if is_rapid && *laser_m3 && s_on {
        l.unsafe_rapids.push(t.to_string());
    }
    l.executed.push(t.to_string());
    "ok\r\n".into()
}
