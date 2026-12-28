//! Conexão com a máquina: uma thread dedicada que conversa com o GRBL.
//!
//! Envio por contagem de caracteres: cada linha só sai quando cabe no buffer de
//! recepção do controlador; cada `ok`/`error` libera o espaço da linha mais antiga.
//! Comandos de tempo real (`?`, `!`, `~`, reset) não entram nessa conta.
//!
//! Segurança:
//! - Parar = soft reset (0x18). No GRBL o reset desliga o laser e esvazia o
//!   planejador na hora; nenhum comando posterior é necessário para apagar o feixe.
//! - Um `error:n` durante um trabalho para o trabalho (reset). Nada é reenviado.
//! - Perder a porta gera um evento com o aviso de que o laser pode estar ligado.

use super::protocol::{self, parse_line, MachineState, Response, Status, DEFAULT_RX_BUFFER, RT_HOLD, RT_JOG_CANCEL, RT_OVERRIDES_RESET, RT_RESET, RT_RESUME, RT_STATUS};
use super::transport::Transport;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::mpsc::{self, Receiver, Sender, TryRecvError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

const STATUS_EVERY: Duration = Duration::from_millis(200);
/// Logo depois de iniciar ou continuar, um relatório atrasado ainda pode dizer "Hold".
const HOLD_GRACE: Duration = Duration::from_secs(1);
const BAD_LINK: &str = "Pode ser falha na comunicação: troque o cabo USB por um curto, ligue direto no computador e longe da fonte do laser.";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MachineEvent {
    Welcome { text: String },
    Status { status: Status },
    JobStarted { job_id: String, total: usize },
    JobProgress { job_id: String, acked: usize, total: usize },
    JobPaused { job_id: String },
    JobResumed { job_id: String },
    JobDone { job_id: String },
    JobStopped { job_id: String, acked: usize, reason: String },
    Alarm { code: u32, message: String },
    CommandError { line: String, code: u32, message: String },
    Console { sent: bool, text: String },
    Disconnected { reason: String },
}

#[derive(Debug)]
enum Cmd {
    Start { job_id: String, lines: Vec<String> },
    Pause,
    Resume,
    Stop,
    Raw(String),
    /// Linha de movimento manual ($J= ou $H): só com a máquina sem trabalho.
    Motion(String),
    JogCancel,
    Disconnect,
}

#[derive(Debug, thiserror::Error)]
pub enum MachineError {
    #[error("já existe um trabalho rodando")]
    Busy,
    #[error("a conexão com a máquina foi encerrada")]
    Closed,
    #[error("a linha é maior que o buffer do controlador ({0} bytes)")]
    LineTooLong(usize),
    #[error("{0}")]
    Invalid(String),
}

/// Monta um `$J=` relativo (G91) em mm e mm/min. O GRBL mantém o laser apagado no jog.
pub fn jog_line(dx: f64, dy: f64, feed_mm_min: f64) -> Result<String, MachineError> {
    if !(dx.is_finite() && dy.is_finite()) || (dx == 0.0 && dy == 0.0) {
        return Err(MachineError::Invalid("Passo de movimento inválido.".into()));
    }
    if !(feed_mm_min.is_finite() && feed_mm_min > 0.0 && feed_mm_min <= 60_000.0) {
        return Err(MachineError::Invalid("A velocidade do movimento precisa ficar entre 0 e 60000 mm/min.".into()));
    }
    let mut l = String::from("$J=G91 G21");
    if dx != 0.0 {
        l += &format!(" X{}", fmt3(dx));
    }
    if dy != 0.0 {
        l += &format!(" Y{}", fmt3(dy));
    }
    l += &format!(" F{}", feed_mm_min.round() as u32);
    Ok(l)
}

/// Como `jog_line`, mas absoluto (G90): para "ir até a origem".
pub fn jog_to_line(x: f64, y: f64, feed_mm_min: f64) -> Result<String, MachineError> {
    if !(x.is_finite() && y.is_finite()) {
        return Err(MachineError::Invalid("Posição inválida.".into()));
    }
    if !(feed_mm_min.is_finite() && feed_mm_min > 0.0 && feed_mm_min <= 60_000.0) {
        return Err(MachineError::Invalid("A velocidade do movimento precisa ficar entre 0 e 60000 mm/min.".into()));
    }
    Ok(format!("$J=G90 G21 X{} Y{} F{}", fmt3(x), fmt3(y), feed_mm_min.round() as u32))
}

fn fmt3(v: f64) -> String {
    let s = format!("{v:.3}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" { "0".into() } else { s.into() }
}

pub struct Machine {
    tx: Sender<Cmd>,
    handle: Option<JoinHandle<()>>,
}

impl Machine {
    /// Inicia a thread de comunicação. `on_event` é chamado dentro dela: deve ser rápido.
    pub fn connect(transport: Box<dyn Transport>, rx_buffer: Option<usize>, on_event: impl Fn(MachineEvent) + Send + 'static) -> Machine {
        let (tx, rx) = mpsc::channel();
        let rx_size = rx_buffer.unwrap_or(DEFAULT_RX_BUFFER);
        let handle = thread::spawn(move || Worker::new(transport, rx, rx_size, Box::new(on_event)).run());
        Machine { tx, handle: Some(handle) }
    }

    pub fn start_job(&self, job_id: String, gcode: Vec<String>) -> Result<(), MachineError> {
        let lines: Vec<String> = gcode.into_iter().filter_map(|l| clean_line(&l)).collect();
        if let Some(l) = lines.iter().find(|l| l.len() + 1 > DEFAULT_RX_BUFFER) {
            return Err(MachineError::LineTooLong(l.len()));
        }
        self.tx.send(Cmd::Start { job_id, lines }).map_err(|_| MachineError::Closed)
    }
    pub fn pause(&self) -> Result<(), MachineError> {
        self.tx.send(Cmd::Pause).map_err(|_| MachineError::Closed)
    }
    pub fn resume(&self) -> Result<(), MachineError> {
        self.tx.send(Cmd::Resume).map_err(|_| MachineError::Closed)
    }
    pub fn stop(&self) -> Result<(), MachineError> {
        self.tx.send(Cmd::Stop).map_err(|_| MachineError::Closed)
    }
    pub fn jog(&self, dx: f64, dy: f64, feed_mm_min: f64) -> Result<(), MachineError> {
        let l = jog_line(dx, dy, feed_mm_min)?;
        self.tx.send(Cmd::Motion(l)).map_err(|_| MachineError::Closed)
    }
    pub fn jog_to(&self, x: f64, y: f64, feed_mm_min: f64) -> Result<(), MachineError> {
        let l = jog_to_line(x, y, feed_mm_min)?;
        self.tx.send(Cmd::Motion(l)).map_err(|_| MachineError::Closed)
    }
    /// Para um movimento manual em andamento (tempo real 0x85), sem reset.
    pub fn jog_cancel(&self) -> Result<(), MachineError> {
        self.tx.send(Cmd::JogCancel).map_err(|_| MachineError::Closed)
    }
    pub fn home(&self) -> Result<(), MachineError> {
        self.tx.send(Cmd::Motion("$H".into())).map_err(|_| MachineError::Closed)
    }
    pub fn send_raw(&self, line: &str) -> Result<(), MachineError> {
        // Bytes acima de 0x7F e os de controle são comandos de tempo real do GRBL (mudam a potência,
        // pausam, reiniciam): um "ç" digitado sem querer não pode chegar lá.
        if !line.chars().all(|c| c == ' ' || c.is_ascii_graphic()) {
            return Err(MachineError::Invalid("O comando só pode ter letras sem acento, números e sinais comuns.".into()));
        }
        match clean_line(line) {
            Some(l) if l.len() > 1 && l.contains(['?', '!', '~']) => Err(MachineError::Invalid("Mande ?, ! e ~ sozinhos, um por vez.".into())),
            Some(l) if l.len() + 1 > DEFAULT_RX_BUFFER => Err(MachineError::LineTooLong(l.len())),
            Some(l) => self.tx.send(Cmd::Raw(l)).map_err(|_| MachineError::Closed),
            None => Ok(()),
        }
    }
    /// A comunicação já acabou (cabo solto, porta fechada): esta conexão não serve mais.
    pub fn is_closed(&self) -> bool {
        self.handle.as_ref().is_none_or(|h| h.is_finished())
    }
    pub fn disconnect(mut self) {
        let _ = self.tx.send(Cmd::Disconnect);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

impl Drop for Machine {
    fn drop(&mut self) {
        let _ = self.tx.send(Cmd::Disconnect);
    }
}

/// Tira comentários e espaços das pontas. Linhas vazias somem.
pub fn clean_line(line: &str) -> Option<String> {
    let mut s = line.split(';').next().unwrap_or("").to_string();
    // comentários entre parênteses
    while let (Some(a), Some(b)) = (s.find('('), s.find(')')) {
        if b < a {
            break;
        }
        s.replace_range(a..=b, "");
    }
    let s = s.trim().to_string();
    if s.is_empty() { None } else { Some(s) }
}

struct Job {
    id: String,
    lines: Vec<String>,
    next: usize,
    acked: usize,
    paused: bool,
}

/// Uma linha que já foi para o controlador e ainda espera `ok`.
struct InFlight {
    len: usize,
    from_job: bool,
    text: String,
}

struct Worker {
    t: Box<dyn Transport>,
    rx: Receiver<Cmd>,
    rx_size: usize,
    emit: Box<dyn Fn(MachineEvent) + Send>,
    inflight: VecDeque<InFlight>,
    used: usize,
    job: Option<Job>,
    raw_queue: VecDeque<String>,
    partial: Vec<u8>,
    last_status_req: Instant,
    last_progress: usize,
    /// Estado, ajustes ao vivo e pinos do último relatório mostrado no console.
    shown: (String, Option<[u32; 3]>, String),
    /// Alguém pediu o estado: o próximo relatório aparece mesmo sem mudança.
    show_next: bool,
    /// Quando o trabalho começou ou continuou pela última vez.
    running_since: Instant,
}

impl Worker {
    fn new(t: Box<dyn Transport>, rx: Receiver<Cmd>, rx_size: usize, emit: Box<dyn Fn(MachineEvent) + Send>) -> Worker {
        Worker {
            t,
            rx,
            rx_size,
            emit,
            inflight: VecDeque::new(),
            used: 0,
            job: None,
            raw_queue: VecDeque::new(),
            partial: Vec::new(),
            last_status_req: Instant::now() - STATUS_EVERY,
            last_progress: 0,
            shown: Default::default(),
            show_next: false,
            running_since: Instant::now(),
        }
    }

    fn run(mut self) {
        loop {
            // 1. comandos da UI
            loop {
                match self.rx.try_recv() {
                    Ok(Cmd::Disconnect) => return,
                    Ok(cmd) => {
                        if let Err(reason) = self.handle_cmd(cmd) {
                            self.lost(reason);
                            return;
                        }
                    }
                    Err(TryRecvError::Empty) => break,
                    Err(TryRecvError::Disconnected) => return,
                }
            }
            // 2. bytes do controlador
            let mut buf = [0u8; 512];
            match self.t.read_some(&mut buf) {
                Ok(0) => {}
                Ok(n) => {
                    self.partial.extend_from_slice(&buf[..n]);
                    while let Some(i) = self.partial.iter().position(|b| *b == b'\n') {
                        let line: Vec<u8> = self.partial.drain(..=i).collect();
                        let text = String::from_utf8_lossy(&line).trim().to_string();
                        if !text.is_empty() {
                            self.handle_line(&text);
                        }
                    }
                }
                Err(e) => {
                    self.lost(e.to_string());
                    return;
                }
            }
            // 3. enviar o que couber
            if let Err(e) = self.pump() {
                self.lost(e);
                return;
            }
            // 4. status periódico
            if self.last_status_req.elapsed() >= STATUS_EVERY {
                self.last_status_req = Instant::now();
                if let Err(e) = self.t.write_all(&[RT_STATUS]) {
                    self.lost(e.to_string());
                    return;
                }
            }
        }
    }

    fn lost(&mut self, reason: String) {
        if let Some(job) = self.job.take() {
            (self.emit)(MachineEvent::JobStopped { job_id: job.id, acked: job.acked, reason: "conexão perdida".into() });
        }
        (self.emit)(MachineEvent::Disconnected {
            reason: format!(
                "A conexão com a máquina caiu ({reason}). O laser pode continuar ligado: desligue a máquina no botão de energia antes de mexer nela."
            ),
        });
    }

    fn handle_cmd(&mut self, cmd: Cmd) -> Result<(), String> {
        match cmd {
            Cmd::Start { job_id, lines } => {
                if self.job.is_some() {
                    (self.emit)(MachineEvent::CommandError { line: String::new(), code: 0, message: MachineError::Busy.to_string() });
                    return Ok(());
                }
                // o app não usa os ajustes ao vivo: o trabalho sempre começa em 100 %
                self.realtime(&RT_OVERRIDES_RESET, "ajustes a 100 %")?;
                self.running_since = Instant::now();
                let total = lines.len();
                self.last_progress = 0;
                self.job = Some(Job { id: job_id.clone(), lines, next: 0, acked: 0, paused: false });
                (self.emit)(MachineEvent::JobStarted { job_id, total });
                if total == 0 {
                    self.finish_job_if_done();
                }
            }
            Cmd::Pause => {
                self.realtime(&[RT_HOLD], "! (pausar)")?;
                if let Some(j) = self.job.as_mut() {
                    j.paused = true;
                    (self.emit)(MachineEvent::JobPaused { job_id: j.id.clone() });
                }
            }
            Cmd::Resume => {
                self.realtime(&[RT_RESUME], "~ (continuar)")?;
                self.running_since = Instant::now();
                if let Some(j) = self.job.as_mut() {
                    j.paused = false;
                    (self.emit)(MachineEvent::JobResumed { job_id: j.id.clone() });
                }
            }
            Cmd::Stop => {
                self.realtime(&[RT_RESET], "reset (parar)")?;
                self.inflight.clear();
                self.used = 0;
                self.raw_queue.clear();
                if let Some(job) = self.job.take() {
                    (self.emit)(MachineEvent::JobStopped { job_id: job.id, acked: job.acked, reason: "parado pelo usuário".into() });
                }
            }
            // Tempo real digitado no console: vale a qualquer hora e não entra na fila.
            Cmd::Raw(l) if l == "?" => {
                self.show_next = true;
                self.realtime(&[RT_STATUS], "?")?;
            }
            Cmd::Raw(l) if l == "!" => return self.handle_cmd(Cmd::Pause),
            Cmd::Raw(l) if l == "~" => return self.handle_cmd(Cmd::Resume),
            // Durante um trabalho, nada entra entre as linhas: um erro de um comando manual
            // pararia o trabalho, e um movimento manual estragaria a peça.
            Cmd::Raw(line) | Cmd::Motion(line) if self.job.is_some() => {
                (self.emit)(MachineEvent::CommandError {
                    line,
                    code: 0,
                    message: "Não dá para mandar comandos nem mover a cabeça durante um trabalho. Pause ou pare antes.".into(),
                });
            }
            Cmd::Raw(line) | Cmd::Motion(line) => self.raw_queue.push_back(line),
            Cmd::JogCancel => {
                self.realtime(&[RT_JOG_CANCEL], "cancelar movimento manual")?;
                self.raw_queue.retain(|l| !l.starts_with("$J="));
            }
            Cmd::Disconnect => {}
        }
        Ok(())
    }

    /// Manda um comando de tempo real e anota no console.
    fn realtime(&mut self, bytes: &[u8], what: &str) -> Result<(), String> {
        self.t.write_all(bytes).map_err(|e| e.to_string())?;
        (self.emit)(MachineEvent::Console { sent: true, text: what.into() });
        Ok(())
    }

    /// Põe o relatório no console só quando algo além da posição mudou (chegam 5 por segundo).
    fn show_status(&mut self, text: &str, s: &Status) {
        let body = text.trim_start_matches('<').trim_end_matches('>');
        let state = body.split('|').next().unwrap_or("").to_string();
        let pins = body.split('|').find(|p| p.starts_with("Pn:")).unwrap_or("").to_string();
        let now = (state, s.overrides.or(self.shown.1), pins);
        // os ajustes só vêm em alguns relatórios: a primeira vez que aparecem em 100 % não é mudança
        let same = now.0 == self.shown.0 && now.2 == self.shown.2 && now.1.unwrap_or([100; 3]) == self.shown.1.unwrap_or([100; 3]);
        if !same || std::mem::take(&mut self.show_next) {
            (self.emit)(MachineEvent::Console { sent: false, text: text.into() });
        }
        self.shown = now;
    }

    fn pump(&mut self) -> Result<(), String> {
        // Comandos do console têm prioridade, mas só entre linhas.
        while let Some(line) = self.raw_queue.front() {
            let len = line.len() + 1;
            if self.used + len > self.rx_size {
                break;
            }
            let line = self.raw_queue.pop_front().unwrap();
            self.send_line(line, false)?;
        }
        loop {
            let Some(job) = self.job.as_ref() else { break };
            if job.paused || job.next >= job.lines.len() {
                break;
            }
            let len = job.lines[job.next].len() + 1;
            if self.used + len > self.rx_size {
                break;
            }
            let job = self.job.as_mut().unwrap();
            let line = job.lines[job.next].clone();
            job.next += 1;
            self.send_line(line, true)?;
        }
        Ok(())
    }

    fn send_line(&mut self, line: String, from_job: bool) -> Result<(), String> {
        let mut bytes = line.clone().into_bytes();
        bytes.push(b'\n');
        self.t.write_all(&bytes).map_err(|e| e.to_string())?;
        self.used += bytes.len();
        if !from_job {
            (self.emit)(MachineEvent::Console { sent: true, text: line.clone() });
        }
        self.inflight.push_back(InFlight { len: bytes.len(), from_job, text: line });
        Ok(())
    }

    fn release(&mut self) -> Option<InFlight> {
        let f = self.inflight.pop_front()?;
        self.used -= f.len;
        Some(f)
    }

    fn handle_line(&mut self, text: &str) {
        let resp = parse_line(text);
        match resp {
            Response::Ok => {
                if let Some(f) = self.release() {
                    if f.from_job {
                        if let Some(j) = self.job.as_mut() {
                            j.acked += 1;
                            // progresso a cada 1 % ou a cada 20 linhas
                            let step = (j.lines.len() / 100).max(20);
                            if j.acked - self.last_progress >= step || j.acked == j.lines.len() {
                                self.last_progress = j.acked;
                                (self.emit)(MachineEvent::JobProgress { job_id: j.id.clone(), acked: j.acked, total: j.lines.len() });
                            }
                        }
                        self.finish_job_if_done();
                    } else {
                        (self.emit)(MachineEvent::Console { sent: false, text: text.to_string() });
                    }
                }
            }
            Response::Error(code) => {
                let f = self.release();
                let line = f.as_ref().map(|f| f.text.clone()).unwrap_or_default();
                (self.emit)(MachineEvent::CommandError { line: line.clone(), code, message: protocol::error_text(code).into() });
                if f.map(|f| f.from_job).unwrap_or(false) {
                    // Nunca seguir depois de um erro no meio do trabalho.
                    let _ = self.realtime(&[RT_RESET], "reset (erro no trabalho)");
                    self.inflight.clear();
                    self.used = 0;
                    if let Some(job) = self.job.take() {
                        (self.emit)(MachineEvent::JobStopped {
                            job_id: job.id,
                            acked: job.acked,
                            reason: format!("o controlador recusou a linha \"{line}\" (erro {code})"),
                        });
                    }
                }
            }
            Response::Alarm(code) => {
                self.inflight.clear();
                self.used = 0;
                self.raw_queue.clear();
                if let Some(job) = self.job.take() {
                    (self.emit)(MachineEvent::JobStopped { job_id: job.id, acked: job.acked, reason: format!("alarme {code}") });
                }
                (self.emit)(MachineEvent::Alarm { code, message: protocol::alarm_text(code).into() });
            }
            Response::Status(status) => {
                if status.state == MachineState::Alarm && self.job.is_some() {
                    // alarme sem a linha ALARM:n (por exemplo, depois de reconectar)
                    self.inflight.clear();
                    self.used = 0;
                    let job = self.job.take().unwrap();
                    (self.emit)(MachineEvent::JobStopped { job_id: job.id, acked: job.acked, reason: "a máquina está em alarme".into() });
                }
                self.show_status(text, &status);
                self.check_unasked(&status);
                (self.emit)(MachineEvent::Status { status });
            }
            Response::Welcome(w) => {
                // O controlador reiniciou: tudo que estava em voo foi perdido.
                self.inflight.clear();
                self.used = 0;
                if let Some(job) = self.job.take() {
                    (self.emit)(MachineEvent::JobStopped { job_id: job.id, acked: job.acked, reason: "o controlador reiniciou".into() });
                }
                (self.emit)(MachineEvent::Welcome { text: w });
            }
            Response::Feedback(_) | Response::Setting(_, _) | Response::Other(_) => {
                (self.emit)(MachineEvent::Console { sent: false, text: text.to_string() });
            }
        }
    }

    /// O app nunca muda os ajustes ao vivo nem pausa sem avisar. Se isso apareceu no relatório, um
    /// comando falso chegou ao controlador: com a potência errada, o trabalho para na hora.
    fn check_unasked(&mut self, s: &Status) {
        if let Some([feed, rapid, power]) = s.overrides.filter(|o| *o != [100; 3]) {
            let what = format!("avanço {feed} %, rápido {rapid} %, potência {power} %");
            let stopped = self.job.take();
            if let Some(job) = &stopped {
                let _ = self.realtime(&[RT_RESET], "reset (ajustes mudaram sozinhos)");
                self.inflight.clear();
                self.used = 0;
                (self.emit)(MachineEvent::JobStopped { job_id: job.id.clone(), acked: job.acked, reason: format!("os ajustes da máquina mudaram sozinhos: {what}") });
            }
            let _ = self.realtime(&RT_OVERRIDES_RESET, "ajustes a 100 %");
            let did = if stopped.is_some() { "O trabalho foi parado por segurança." } else { "O app pediu para voltar a 100 %." };
            self.warn(format!("A máquina mudou os ajustes sozinha ({what}). {did} {BAD_LINK}"));
        } else if s.state == MachineState::Hold && self.running_since.elapsed() >= HOLD_GRACE {
            let Some(id) = self.job.as_mut().filter(|j| !j.paused).map(|j| { j.paused = true; j.id.clone() }) else { return };
            (self.emit)(MachineEvent::JobPaused { job_id: id });
            self.warn(format!("A máquina entrou em pausa sozinha. {BAD_LINK}"));
        }
    }

    fn warn(&self, message: String) {
        (self.emit)(MachineEvent::CommandError { line: String::new(), code: 0, message });
    }

    fn finish_job_if_done(&mut self) {
        let done = matches!(&self.job, Some(j) if j.next >= j.lines.len() && j.acked >= j.lines.len());
        if done {
            let j = self.job.take().unwrap();
            (self.emit)(MachineEvent::JobDone { job_id: j.id });
        }
    }
}

/// Resultado da sondagem de uma porta (assistente "encontrar meu laser").
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProbeResult {
    pub welcome: String,
    pub version: Option<String>,
    pub settings: Vec<(u32, String)>,
    pub s_max: Option<u32>,
    pub laser_mode: Option<bool>,
    pub width_mm: Option<f64>,
    pub height_mm: Option<f64>,
    pub has_homing: Option<bool>,
    /// A menor das acelerações de X e Y ($120/$121), em mm/s².
    #[serde(default)]
    pub accel_mm_s2: Option<f64>,
    /// A menor das velocidades máximas de X e Y ($110/$111), convertida para mm/s.
    #[serde(default)]
    pub max_rate_mm_s: Option<f64>,
}

/// O menor de dois valores do `$$` que façam sentido (números positivos).
fn min_of(a: Option<String>, b: Option<String>) -> Option<f64> {
    [a, b].into_iter().flatten().filter_map(|v| v.trim().parse::<f64>().ok()).filter(|v| v.is_finite() && *v > 0.0).reduce(f64::min)
}

/// Abre a conversa, espera a saudação do GRBL e lê `$I` e `$$`.
/// Muitas placas reiniciam ao abrir a porta, por isso a espera inicial.
pub fn probe(t: &mut dyn Transport, wait: Duration) -> Result<ProbeResult, String> {
    let mut lines = Vec::new();
    let mut partial = Vec::new();
    let mut read_until = |t: &mut dyn Transport, deadline: Instant, stop: &dyn Fn(&str) -> bool, lines: &mut Vec<String>| -> Result<bool, String> {
        while Instant::now() < deadline {
            let mut buf = [0u8; 256];
            let n = t.read_some(&mut buf).map_err(|e| e.to_string())?;
            partial.extend_from_slice(&buf[..n]);
            while let Some(i) = partial.iter().position(|b| *b == b'\n') {
                let line: Vec<u8> = partial.drain(..=i).collect();
                let s = String::from_utf8_lossy(&line).trim().to_string();
                if !s.is_empty() {
                    let hit = stop(&s);
                    lines.push(s);
                    if hit {
                        return Ok(true);
                    }
                }
            }
        }
        Ok(false)
    };
    let is_welcome = |s: &str| matches!(parse_line(s), Response::Welcome(_));
    let mut got = read_until(t, Instant::now() + wait, &is_welcome, &mut lines)?;
    if !got {
        // Sem saudação espontânea: pede um soft reset (não há trabalho rodando).
        t.write_all(&[RT_RESET]).map_err(|e| e.to_string())?;
        got = read_until(t, Instant::now() + Duration::from_millis(1500), &is_welcome, &mut lines)?;
    }
    let welcome = lines.iter().rev().find(|l| is_welcome(l)).cloned();
    let Some(welcome) = welcome.filter(|_| got) else {
        return Err("Nenhum controlador GRBL respondeu nesta porta. Confira o cabo, a velocidade (baud) e se a máquina está ligada.".into());
    };
    let is_ok = |s: &str| s == "ok" || s.starts_with("error:");
    lines.clear();
    t.write_all(b"$I\n").map_err(|e| e.to_string())?;
    read_until(t, Instant::now() + Duration::from_millis(1000), &is_ok, &mut lines)?;
    let version = lines.iter().find_map(|l| l.strip_prefix("[VER:").map(|v| v.trim_end_matches(']').trim_end_matches(':').to_string()));
    lines.clear();
    t.write_all(b"$$\n").map_err(|e| e.to_string())?;
    read_until(t, Instant::now() + Duration::from_millis(1500), &is_ok, &mut lines)?;
    let settings: Vec<(u32, String)> = lines
        .iter()
        .filter_map(|l| match parse_line(l) {
            Response::Setting(k, v) => Some((k, v)),
            _ => None,
        })
        .collect();
    let get = |k: u32| settings.iter().find(|(n, _)| *n == k).map(|(_, v)| v.clone());
    Ok(ProbeResult {
        welcome,
        version,
        s_max: get(30).and_then(|v| v.parse::<f64>().ok()).map(|v| v as u32),
        laser_mode: get(32).map(|v| v.trim() == "1"),
        width_mm: get(130).and_then(|v| v.parse().ok()),
        height_mm: get(131).and_then(|v| v.parse().ok()),
        has_homing: get(22).map(|v| v.trim() != "0"),
        accel_mm_s2: min_of(get(120), get(121)),
        max_rate_mm_s: min_of(get(110), get(111)).map(|v| v / 60.0),
        settings,
    })
}

#[cfg(test)]
mod jog_tests {
    use super::*;

    #[test]
    fn jog_lines_are_relative_metric_with_feed() {
        assert_eq!(jog_line(-1.0, 0.0, 600.0).unwrap(), "$J=G91 G21 X-1 F600");
        assert_eq!(jog_line(0.1, -0.1, 1500.4).unwrap(), "$J=G91 G21 X0.1 Y-0.1 F1500");
        assert_eq!(jog_to_line(0.0, 12.3456, 3000.0).unwrap(), "$J=G90 G21 X0 Y12.346 F3000");
    }

    #[test]
    fn bad_jog_is_refused_before_reaching_the_machine() {
        assert!(jog_line(0.0, 0.0, 600.0).is_err());
        assert!(jog_line(f64::NAN, 0.0, 600.0).is_err());
        assert!(jog_line(1.0, 0.0, 0.0).is_err());
        assert!(jog_line(1.0, 0.0, 1e9).is_err());
        assert!(jog_to_line(f64::INFINITY, 0.0, 600.0).is_err());
    }
}
