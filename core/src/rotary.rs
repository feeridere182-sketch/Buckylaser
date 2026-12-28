//! Rotativo ligado no lugar do eixo Y: converte milímetros na superfície da peça em milímetros de
//! motor. Feito sobre as linhas de GCode prontas, girando em torno do ponto de partida, para o
//! resto do app continuar a pensar na peça aberta, em tamanho real.

use crate::gcode::num;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RotaryKind {
    /// A peça rola sobre rolos: conta o diâmetro do rolo.
    Roller,
    /// A peça gira presa na ponta: conta o diâmetro da peça.
    Chuck,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Rotary {
    pub enabled: bool,
    pub kind: RotaryKind,
    /// Quantos mm o eixo Y precisa "andar" para o rolo (ou a placa) dar uma volta.
    pub mm_per_turn: f64,
    pub roller_diameter_mm: f64,
    pub object_diameter_mm: f64,
    #[serde(default)]
    pub reverse: bool,
}

impl Rotary {
    /// Milímetros de motor por milímetro na superfície (negativo com o sentido invertido).
    pub fn scale(&self) -> f64 {
        let d = match self.kind {
            RotaryKind::Roller => self.roller_diameter_mm,
            RotaryKind::Chuck => self.object_diameter_mm,
        };
        self.mm_per_turn / (std::f64::consts::PI * d) * if self.reverse { -1.0 } else { 1.0 }
    }

    pub fn circumference_mm(&self) -> f64 {
        std::f64::consts::PI * self.object_diameter_mm
    }

    pub fn validate(&self) -> Result<(), String> {
        if !(self.mm_per_turn > 0.0 && self.mm_per_turn <= 10_000.0) {
            return Err("No rotativo, o avanço por volta precisa ficar entre 0 e 10000 mm.".into());
        }
        if [self.roller_diameter_mm, self.object_diameter_mm].iter().any(|d| !(*d >= 1.0 && *d <= 1000.0)) {
            return Err("No rotativo, os diâmetros precisam ficar entre 1 e 1000 mm.".into());
        }
        Ok(())
    }
}

/// Converte as linhas do trabalho. `y0` é o Y de partida, que não se mexe. O avanço de cada trecho
/// é corrigido para a velocidade na superfície da peça continuar a pedida.
pub fn apply(lines: &mut [String], r: &Rotary, y0: f64) {
    let k = r.scale();
    let (mut at, mut feed, mut sent) = ([0.0f64, y0], None::<f64>, None::<u32>);
    for line in lines {
        let g1 = line.starts_with("G1 ");
        if !g1 && !line.starts_with("G0 ") {
            continue;
        }
        let mut to = at;
        let mut words = Vec::new();
        for w in line.split(' ') {
            let value = w.get(1..).and_then(|v| v.parse::<f64>().ok());
            match (w.as_bytes().first(), value) {
                (Some(b'X'), Some(v)) => {
                    to[0] = v;
                    words.push(w.to_string());
                }
                (Some(b'Y'), Some(v)) => {
                    to[1] = v;
                    words.push(format!("Y{}", num(y0 + (v - y0) * k)));
                }
                (Some(b'F'), Some(v)) => feed = Some(v),
                _ => words.push(w.to_string()),
            }
        }
        if let (true, Some(f)) = (g1, feed) {
            let (dx, dy) = (to[0] - at[0], to[1] - at[1]);
            let len = dx.hypot(dy);
            let ratio = if len > 1e-9 { dx.hypot(dy * k) / len } else { 1.0 };
            let f = (f * ratio).round().max(1.0) as u32;
            if sent != Some(f) {
                words.push(format!("F{f}"));
                sent = Some(f);
            }
        }
        at = to;
        *line = words.join(" ");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roller() -> Rotary {
        // 1 mm na superfície = 2 mm de motor
        Rotary { enabled: true, kind: RotaryKind::Roller, mm_per_turn: 40.0 * std::f64::consts::PI, roller_diameter_mm: 20.0, object_diameter_mm: 80.0, reverse: false }
    }

    #[test]
    fn scales_y_around_the_start_and_keeps_the_surface_speed() {
        let mut g: Vec<String> = ["G0 X0 Y10", "M4 S500", "G1 X5 Y10 F1000", "G1 X5 Y15", "G1 X8 Y19", "G1 X0 S0", "M5 S0"].map(String::from).into();
        apply(&mut g, &roller(), 10.0);
        // 3-4-5 vira 3-8: 8,544/5 do avanço
        assert_eq!(g, ["G0 X0 Y10", "M4 S500", "G1 X5 Y10 F1000", "G1 X5 Y20 F2000", "G1 X8 Y28 F1709", "G1 X0 S0 F1000", "M5 S0"]);
    }

    #[test]
    fn chuck_uses_the_object_and_reverse_flips() {
        let r = Rotary { kind: RotaryKind::Chuck, reverse: true, ..roller() };
        assert!((r.scale() + 0.5).abs() < 1e-12);
        let mut g = vec!["G0 X0 Y4".to_string()];
        apply(&mut g, &r, 0.0);
        assert_eq!(g, ["G0 X0 Y-2"]);
        assert!(Rotary { object_diameter_mm: 0.0, ..roller() }.validate().is_err());
        assert!(Rotary { mm_per_turn: f64::NAN, ..roller() }.validate().is_err());
    }
}
