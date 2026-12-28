//! Respostas do GRBL 1.1 e o texto explicado de alarmes e erros.

use serde::{Deserialize, Serialize};

/// Comandos de tempo real (furam a fila, não levam quebra de linha).
pub const RT_STATUS: u8 = b'?';
pub const RT_HOLD: u8 = b'!';
pub const RT_RESUME: u8 = b'~';
pub const RT_RESET: u8 = 0x18;
pub const RT_JOG_CANCEL: u8 = 0x85;
/// Voltam avanço, movimento rápido e potência a 100 %.
pub const RT_OVERRIDES_RESET: [u8; 3] = [0x90, 0x95, 0x99];

/// Buffer de recepção do GRBL 1.1 em placas comuns (AVR / 328p).
pub const DEFAULT_RX_BUFFER: usize = 127;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MachineState {
    Idle,
    Run,
    Hold,
    Jog,
    Alarm,
    Door,
    Check,
    Home,
    Sleep,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Status {
    pub state: MachineState,
    pub mpos: Option<[f64; 3]>,
    pub wpos: Option<[f64; 3]>,
    pub feed: Option<f64>,
    pub spindle: Option<f64>,
    /// Ajustes ao vivo do controlador, em %: avanço, rápido e potência. Só vem em alguns relatórios.
    pub overrides: Option<[u32; 3]>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Response {
    Ok,
    Error(u32),
    Alarm(u32),
    Status(Status),
    /// "Grbl 1.1h ['$' for help]" (também chega depois de um reset)
    Welcome(String),
    /// [MSG:...], [VER:...], [GC:...] etc.
    Feedback(String),
    /// $n=v
    Setting(u32, String),
    Other(String),
}

pub fn parse_line(line: &str) -> Response {
    let l = line.trim();
    if l == "ok" {
        return Response::Ok;
    }
    if let Some(n) = l.strip_prefix("error:") {
        return Response::Error(n.trim().parse().unwrap_or(0));
    }
    if let Some(n) = l.strip_prefix("ALARM:") {
        return Response::Alarm(n.trim().parse().unwrap_or(0));
    }
    if l.starts_with('<') && l.ends_with('>') {
        return Response::Status(parse_status(&l[1..l.len() - 1]));
    }
    if l.starts_with("Grbl ") || l.starts_with("GrblHAL ") {
        return Response::Welcome(l.to_string());
    }
    if l.starts_with('[') && l.ends_with(']') {
        return Response::Feedback(l[1..l.len() - 1].to_string());
    }
    if let Some(rest) = l.strip_prefix('$') {
        if let Some((k, v)) = rest.split_once('=') {
            if let Ok(k) = k.parse() {
                return Response::Setting(k, v.to_string());
            }
        }
    }
    Response::Other(l.to_string())
}

fn parse_xyz(s: &str) -> Option<[f64; 3]> {
    let v: Vec<f64> = s.split(',').filter_map(|x| x.parse().ok()).collect();
    match v.len() {
        2 => Some([v[0], v[1], 0.0]),
        n if n >= 3 => Some([v[0], v[1], v[2]]),
        _ => None,
    }
}

fn parse_status(body: &str) -> Status {
    let mut parts = body.split('|');
    let state_txt = parts.next().unwrap_or("");
    let state = match state_txt.split(':').next().unwrap_or("") {
        "Idle" => MachineState::Idle,
        "Run" => MachineState::Run,
        "Hold" => MachineState::Hold,
        "Jog" => MachineState::Jog,
        "Alarm" => MachineState::Alarm,
        "Door" => MachineState::Door,
        "Check" => MachineState::Check,
        "Home" => MachineState::Home,
        "Sleep" => MachineState::Sleep,
        _ => MachineState::Unknown,
    };
    let mut st = Status { state, mpos: None, wpos: None, feed: None, spindle: None, overrides: None };
    for p in parts {
        if let Some(v) = p.strip_prefix("MPos:") {
            st.mpos = parse_xyz(v);
        } else if let Some(v) = p.strip_prefix("WPos:") {
            st.wpos = parse_xyz(v);
        } else if let Some(v) = p.strip_prefix("FS:") {
            let mut it = v.split(',');
            st.feed = it.next().and_then(|x| x.parse().ok());
            st.spindle = it.next().and_then(|x| x.parse().ok());
        } else if let Some(v) = p.strip_prefix("F:") {
            st.feed = v.parse().ok();
        } else if let Some(v) = p.strip_prefix("Ov:") {
            let n: Vec<u32> = v.split(',').filter_map(|x| x.parse().ok()).collect();
            st.overrides = n.try_into().ok();
        }
    }
    st
}

/// Explicação do alarme em português simples. Texto próprio, a partir da
/// documentação pública do GRBL 1.1.
pub fn alarm_text(code: u32) -> &'static str {
    match code {
        1 => "Um fim de curso foi acionado durante o movimento. A posição pode estar perdida: afaste a cabeça da borda e faça o Home de novo.",
        2 => "O movimento pedido sai dos limites da máquina (limite por software). Nada foi executado.",
        3 => "A máquina foi reiniciada enquanto se movia. A posição pode estar perdida.",
        4 => "A sonda já estava acionada antes de começar.",
        5 => "A sonda não tocou no material dentro da distância.",
        6 => "O Home foi cancelado por um reset.",
        7 => "O Home foi interrompido porque a porta de segurança abriu.",
        8 => "O Home não conseguiu sair do fim de curso. Verifique a fiação e os ajustes de recuo.",
        9 => "O Home não encontrou o fim de curso. Verifique se a máquina tem chaves de fim de curso.",
        10 => "Um fim de curso disparou ao afastar no Home.",
        _ => "A máquina entrou em alarme e travou por segurança.",
    }
}

pub fn error_text(code: u32) -> &'static str {
    match code {
        1 => "Linha de GCode sem letra de comando.",
        2 => "Número inválido numa linha de GCode.",
        3 => "Comando $ não reconhecido.",
        9 => "A máquina está travada (alarme). Desbloqueie antes de enviar comandos.",
        15 => "O movimento manual sai dos limites da máquina.",
        20 => "Comando GCode não suportado por este firmware.",
        22 => "Velocidade (F) não definida.",
        24 | 25 => "Comando repetido ou conflitante numa mesma linha.",
        33 => "Movimento com destino inválido.",
        _ => "O controlador recusou um comando.",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_status_reports() {
        let r = parse_line("<Run|MPos:10.000,20.500,0.000|FS:1200,500>");
        let Response::Status(s) = r else { panic!() };
        assert_eq!(s.state, MachineState::Run);
        assert_eq!(s.mpos, Some([10.0, 20.5, 0.0]));
        assert_eq!(s.feed, Some(1200.0));
        assert_eq!(s.spindle, Some(500.0));
        let Response::Status(h) = parse_line("<Hold:0|WPos:1,2,3>") else { panic!() };
        assert_eq!(h.state, MachineState::Hold);
        assert_eq!(h.wpos, Some([1.0, 2.0, 3.0]));
        assert_eq!(h.overrides, None);
        let Response::Status(o) = parse_line("<Idle|MPos:1,2,3|FS:0,0|Pn:P|Ov:100,25,170|A:M>") else { panic!() };
        assert_eq!(o.overrides, Some([100, 25, 170]));
    }

    #[test]
    fn parses_other_lines() {
        assert_eq!(parse_line("ok\r"), Response::Ok);
        assert_eq!(parse_line("error:9"), Response::Error(9));
        assert_eq!(parse_line("ALARM:1"), Response::Alarm(1));
        assert_eq!(parse_line("$30=1000"), Response::Setting(30, "1000".into()));
        assert!(matches!(parse_line("Grbl 1.1h ['$' for help]"), Response::Welcome(_)));
        assert!(matches!(parse_line("[MSG:Caution: Unlocked]"), Response::Feedback(_)));
    }
}
