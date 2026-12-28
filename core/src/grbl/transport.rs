//! Meio de transporte de bytes até o controlador: porta serial real ou o simulador.

use serde::{Deserialize, Serialize};
use std::io::{self, Read, Write};
use std::time::Duration;

/// Leitura com tempo limite: `Ok(0)` quando nada chegou dentro do prazo.
pub trait Transport: Send {
    fn write_all(&mut self, data: &[u8]) -> io::Result<()>;
    fn read_some(&mut self, buf: &mut [u8]) -> io::Result<usize>;
}

pub struct SerialTransport {
    port: Box<dyn serialport::SerialPort>,
}

impl SerialTransport {
    pub fn open(path: &str, baud: u32) -> io::Result<SerialTransport> {
        let port = serialport::new(path, baud)
            .timeout(Duration::from_millis(20))
            .open()
            .map_err(|e| {
                let listed = list_ports().iter().any(|p| p.path == path);
                io::Error::other(friendly_open_error(path, &e, listed))
            })?;
        Ok(SerialTransport { port })
    }
}

/// No Windows a biblioteca devolve `NoDevice` também para "acesso negado", que é a porta em uso
/// por outro programa. Se ela ainda está na lista (`listed`), é esse o caso.
fn friendly_open_error(path: &str, e: &serialport::Error, listed: bool) -> String {
    match e.kind() {
        serialport::ErrorKind::NoDevice if listed => {
            format!("A porta {path} está em uso por outro programa. Feche-o e tente conectar de novo.")
        }
        serialport::ErrorKind::NoDevice => format!("A porta {path} não existe mais. O cabo foi desconectado?"),
        serialport::ErrorKind::Io(io::ErrorKind::PermissionDenied) => format!(
            "Sem permissão para abrir {path}. Feche outros programas que usam o laser. No Linux, adicione seu usuário ao grupo dialout."
        ),
        _ => format!("Não foi possível abrir {path}: {e}"),
    }
}

impl Transport for SerialTransport {
    fn write_all(&mut self, data: &[u8]) -> io::Result<()> {
        self.port.write_all(data)?;
        self.port.flush()
    }
    fn read_some(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self.port.read(buf) {
            Ok(n) => Ok(n),
            Err(e) if e.kind() == io::ErrorKind::TimedOut => Ok(0),
            Err(e) => Err(e),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PortInfo {
    pub path: String,
    pub description: String,
    /// Chips USB-serial mais comuns em lasers de diodo (CH340, CP210x, FTDI).
    pub likely_laser: bool,
}

pub fn list_ports() -> Vec<PortInfo> {
    let mut ports: Vec<PortInfo> = serialport::available_ports()
        .unwrap_or_default()
        .into_iter()
        .map(|p| {
            let (description, likely) = match &p.port_type {
                serialport::SerialPortType::UsbPort(u) => {
                    let likely = matches!(u.vid, 0x1a86 | 0x10c4 | 0x0403 | 0x2341 | 0x0483);
                    let name = u.product.clone().unwrap_or_else(|| format!("USB {:04x}:{:04x}", u.vid, u.pid));
                    (name, likely)
                }
                serialport::SerialPortType::BluetoothPort => ("Bluetooth".to_string(), false),
                serialport::SerialPortType::PciPort => ("Porta serial".to_string(), false),
                serialport::SerialPortType::Unknown => ("Desconhecida".to_string(), false),
            };
            PortInfo { path: p.port_name, description, likely_laser: likely }
        })
        .collect();
    ports.sort_by(|a, b| b.likely_laser.cmp(&a.likely_laser).then(a.path.cmp(&b.path)));
    ports
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn busy_port_is_not_reported_as_unplugged() {
        let e = serialport::Error::new(serialport::ErrorKind::NoDevice, "Acesso negado.");
        assert!(friendly_open_error("COM3", &e, true).contains("em uso por outro programa"));
        assert!(friendly_open_error("COM3", &e, false).contains("não existe mais"));
    }
}
