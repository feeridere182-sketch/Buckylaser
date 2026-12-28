//! Resumo da conexão, montado a partir dos eventos. Serve para a tela se recompor se for recarregada
//! com a máquina ligada: sem ele, o Parar sumiria no meio de um trabalho.

use super::machine::MachineEvent;
use super::protocol::{MachineState, Status};
use serde::Serialize;
use std::time::Instant;

#[derive(Debug, Clone, Serialize)]
pub struct Link {
    pub port: String,
    pub device_id: String,
    pub ready: bool,
    pub status: Option<Status>,
    pub job: Option<LinkJob>,
    pub alarm: Option<LinkAlarm>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LinkJob {
    pub id: String,
    pub total: usize,
    pub acked: usize,
    pub paused: bool,
    /// Há quanto tempo começou; preenchido na hora de ler.
    pub elapsed_ms: u64,
    #[serde(skip)]
    started: Instant,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LinkAlarm {
    pub code: u32,
    pub message: String,
}

impl Link {
    pub fn new(port: &str, device_id: &str) -> Link {
        Link { port: port.into(), device_id: device_id.into(), ready: false, status: None, job: None, alarm: None }
    }

    /// Cópia para a tela, com o tempo de trabalho em dia.
    pub fn snapshot(&self) -> Link {
        let mut l = self.clone();
        if let Some(j) = &mut l.job {
            j.elapsed_ms = j.started.elapsed().as_millis() as u64;
        }
        l
    }

    /// Aplica um evento. Devolve false quando a conexão acabou.
    pub fn apply(&mut self, ev: &MachineEvent) -> bool {
        match ev {
            MachineEvent::Welcome { .. } => self.ready = true,
            MachineEvent::Status { status } => {
                self.ready = true;
                if status.state != MachineState::Alarm {
                    self.alarm = None;
                } else if self.alarm.is_none() {
                    self.alarm = Some(LinkAlarm { code: 0, message: "A máquina está em alarme e travada por segurança.".into() });
                }
                self.status = Some(status.clone());
            }
            MachineEvent::JobStarted { job_id, total } => {
                self.job = Some(LinkJob { id: job_id.clone(), total: *total, acked: 0, paused: false, elapsed_ms: 0, started: Instant::now() })
            }
            MachineEvent::JobProgress { acked, total, .. } => {
                if let Some(j) = &mut self.job {
                    (j.acked, j.total) = (*acked, *total);
                }
            }
            MachineEvent::JobPaused { .. } | MachineEvent::JobResumed { .. } => {
                if let Some(j) = &mut self.job {
                    j.paused = matches!(ev, MachineEvent::JobPaused { .. });
                }
            }
            MachineEvent::JobDone { .. } | MachineEvent::JobStopped { .. } => self.job = None,
            MachineEvent::Alarm { code, message } => {
                self.job = None;
                self.alarm = Some(LinkAlarm { code: *code, message: message.clone() });
            }
            MachineEvent::CommandError { .. } | MachineEvent::Console { .. } => {}
            MachineEvent::Disconnected { .. } => return false,
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn status(state: MachineState) -> MachineEvent {
        MachineEvent::Status { status: Status { state, mpos: Some([1.0, 2.0, 0.0]), wpos: None, feed: None, spindle: None, overrides: None } }
    }

    #[test]
    fn link_remembers_a_running_job() {
        let mut l = Link::new("COM3", "d");
        assert!(l.apply(&MachineEvent::Welcome { text: "Grbl 1.1h".into() }));
        assert!(l.apply(&MachineEvent::JobStarted { job_id: "a".into(), total: 10 }));
        l.apply(&MachineEvent::JobProgress { job_id: "a".into(), acked: 4, total: 10 });
        l.apply(&MachineEvent::JobPaused { job_id: "a".into() });
        l.apply(&status(MachineState::Hold));
        let s = l.snapshot();
        let j = s.job.unwrap();
        assert!(s.ready && j.paused);
        assert_eq!((j.acked, j.total), (4, 10));
        l.apply(&MachineEvent::JobResumed { job_id: "a".into() });
        assert!(!l.job.as_ref().unwrap().paused);
        l.apply(&MachineEvent::JobDone { job_id: "a".into() });
        assert!(l.job.is_none());
    }

    #[test]
    fn link_keeps_the_alarm_until_unlocked_and_ends_when_lost() {
        let mut l = Link::new("COM3", "d");
        l.apply(&MachineEvent::Alarm { code: 3, message: "x".into() });
        l.apply(&status(MachineState::Alarm));
        assert_eq!(l.alarm.as_ref().unwrap().code, 3);
        l.apply(&status(MachineState::Idle));
        assert!(l.alarm.is_none());
        assert!(!l.apply(&MachineEvent::Disconnected { reason: "cabo".into() }));
    }
}
