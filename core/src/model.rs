//! Modelo do projeto e do aparelho, com as mesmas regras de `core/schema.sql`
//! e do formato `.lzp` de `project_file.rs`.
//!
//! Unidades internas: mm, mm/s, potência em % (0 a 100).

use crate::geom::{Bounds, Polyline, Pt};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OriginCorner {
    FrontLeft,
    FrontRight,
    RearLeft,
    RearRight,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Firmware {
    Grbl,
    GrblM3,
    Grblhal,
    Fluidnc,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub firmware: Firmware,
    pub port: Option<String>,
    pub baud_rate: u32,
    pub width_mm: f64,
    pub height_mm: f64,
    pub origin_corner: OriginCorner,
    pub has_homing: bool,
    pub auto_home: bool,
    /// Valor de S que corresponde a 100 % ($30 do GRBL).
    pub s_max: u32,
    /// Velocidade usada nos deslocamentos (G0) para estimar o tempo ($110/$111 do GRBL).
    pub max_speed_mm_s: f64,
    /// Teto da velocidade ao andar apagado num trabalho; None = na máxima da máquina (G0).
    #[serde(default)]
    pub travel_speed_mm_s: Option<f64>,
    /// Aceleração dos eixos ($120/$121 do GRBL), para estimar o tempo.
    #[serde(default = "default_accel")]
    pub accel_mm_s2: f64,
    pub start_gcode: String,
    pub end_gcode: String,
    pub air_assist_supported: bool,
    /// Enquadrar com o laser aceso em potência baixa (para ver o contorno no material).
    #[serde(default)]
    pub laser_on_when_framing: bool,
    /// Potência do enquadramento com laser aceso, em %. Teto de segurança: 5 %.
    #[serde(default = "default_framing_power")]
    pub framing_power_pct: f64,
    /// Rotativo ligado no lugar do Y; None = nunca configurado.
    #[serde(default)]
    pub rotary: Option<crate::rotary::Rotary>,
}

fn default_framing_power() -> f64 {
    1.0
}

/// Valor típico de laser de diodo de mesa; a detecção pela porta troca pelo da máquina.
pub const DEFAULT_ACCEL_MM_S2: f64 = 1000.0;
pub const MAX_ACCEL_MM_S2: f64 = 50_000.0;
fn default_accel() -> f64 {
    DEFAULT_ACCEL_MM_S2
}

/// Teto de potência ao enquadrar com o laser aceso (diodo aberto: só para ver o ponto).
pub const FRAMING_POWER_CAP_PCT: f64 = 5.0;

/// De onde o trabalho parte (S07 "Start From").
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum StartFrom {
    /// As coordenadas da área de trabalho são as da máquina.
    #[default]
    Absolute,
    /// O ponto de ancoragem do trabalho vai para onde a cabeça está agora.
    CurrentPosition,
    /// O ponto de ancoragem vai para a origem que o usuário marcou.
    UserOrigin,
}

/// Qual ponto da caixa do trabalho fica na referência (grade 3x3), visto na área de trabalho.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Anchor {
    TopLeft,
    Top,
    TopRight,
    Left,
    Center,
    Right,
    #[default]
    BottomLeft,
    Bottom,
    BottomRight,
}

impl Anchor {
    /// Frações (fx, fy) da caixa, em coordenadas do projeto (y para baixo).
    pub fn fractions(self) -> (f64, f64) {
        match self {
            Anchor::TopLeft => (0.0, 0.0),
            Anchor::Top => (0.5, 0.0),
            Anchor::TopRight => (1.0, 0.0),
            Anchor::Left => (0.0, 0.5),
            Anchor::Center => (0.5, 0.5),
            Anchor::Right => (1.0, 0.5),
            Anchor::BottomLeft => (0.0, 1.0),
            Anchor::Bottom => (0.5, 1.0),
            Anchor::BottomRight => (1.0, 1.0),
        }
    }
}

/// Onde o trabalho vai rodar. `reference` é em coordenadas da máquina (mm) e
/// só é usado quando `start_from` não é `Absolute`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
pub struct Placement {
    pub start_from: StartFrom,
    pub anchor: Anchor,
    pub reference: Option<[f64; 2]>,
}

impl Device {
    pub fn new_default(name: &str, width_mm: f64, height_mm: f64) -> Device {
        Device {
            id: uuid::Uuid::now_v7().to_string(),
            name: name.to_string(),
            firmware: Firmware::Grbl,
            port: None,
            baud_rate: 115_200,
            width_mm,
            height_mm,
            origin_corner: OriginCorner::FrontLeft,
            has_homing: false,
            auto_home: false,
            s_max: 1000,
            max_speed_mm_s: 100.0,
            travel_speed_mm_s: None,
            accel_mm_s2: DEFAULT_ACCEL_MM_S2,
            start_gcode: String::new(),
            end_gcode: String::new(),
            air_assist_supported: false,
            laser_on_when_framing: false,
            framing_power_pct: 1.0,
            rotary: None,
        }
    }

    /// O teto dos deslocamentos. Vale sempre que está ligado: a máxima do perfil pode estar abaixo
    /// da que está gravada na placa ($110), e o G0 anda na da placa.
    pub fn travel_limit_mm_s(&self) -> Option<f64> {
        self.travel_speed_mm_s
    }

    /// O rotativo, só quando está em uso.
    pub fn active_rotary(&self) -> Option<&crate::rotary::Rotary> {
        self.rotary.as_ref().filter(|r| r.enabled)
    }

    /// Mesmas regras dos CHECKs do banco. Devolve a primeira mensagem de erro.
    pub fn validate(&self) -> Result<(), String> {
        let name_len = self.name.trim().chars().count();
        if !(1..=80).contains(&name_len) {
            return Err("O nome precisa ter de 1 a 80 caracteres.".into());
        }
        if !(self.width_mm > 0.0 && self.width_mm <= 5000.0) || !(self.height_mm > 0.0 && self.height_mm <= 5000.0) {
            return Err("A área de trabalho precisa ficar entre 0 e 5000 mm em cada lado.".into());
        }
        if self.s_max == 0 {
            return Err("O valor máximo de S precisa ser maior que 0.".into());
        }
        if !(0.0..=FRAMING_POWER_CAP_PCT).contains(&self.framing_power_pct) {
            return Err(format!("A potência do enquadramento precisa ficar entre 0 e {FRAMING_POWER_CAP_PCT} %."));
        }
        if self.baud_rate == 0 {
            return Err("A velocidade da porta (baud) precisa ser maior que 0.".into());
        }
        if !(self.max_speed_mm_s > 0.0 && self.max_speed_mm_s <= 2000.0) {
            return Err("A velocidade de deslocamento precisa ficar entre 0 e 120000 mm/min.".into());
        }
        if self.travel_speed_mm_s.is_some_and(|v| !(1.0..=2000.0).contains(&v)) {
            return Err("O limite de velocidade sem gravar precisa ficar entre 60 e 120000 mm/min.".into());
        }
        if self.baud_rate > 2_000_000 {
            return Err("A velocidade da porta (baud) é alta demais.".into());
        }
        if !(self.accel_mm_s2 >= 1.0 && self.accel_mm_s2 <= MAX_ACCEL_MM_S2) {
            return Err(format!("A aceleração precisa ficar entre 1 e {MAX_ACCEL_MM_S2:.0} mm/s²."));
        }
        if let Some(r) = &self.rotary {
            r.validate()?;
        }
        check_user_gcode(&self.start_gcode, "de início")?;
        check_user_gcode(&self.end_gcode, "de fim")?;
        Ok(())
    }
}

/// Máximo de linhas e de caracteres por linha no GCode de início/fim (o GRBL lê até 256 por linha).
pub const USER_GCODE_MAX_LINES: usize = 50;
pub const USER_GCODE_MAX_LINE: usize = 200;

/// GCode que o usuário escreve para rodar antes ou depois de cada trabalho.
/// Recusa o que o GRBL leria como comando de tempo real (`?`, `!`, `~` param, pausam ou retomam
/// a máquina mesmo dentro de um comentário) e linhas que acendem o laser parado (M3/M4 com S > 0).
pub fn check_user_gcode(text: &str, which: &str) -> Result<(), String> {
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    if lines.len() > USER_GCODE_MAX_LINES {
        return Err(format!("O GCode {which} pode ter no máximo {USER_GCODE_MAX_LINES} linhas."));
    }
    for (i, line) in lines.iter().enumerate() {
        let n = i + 1;
        if line.chars().count() > USER_GCODE_MAX_LINE {
            return Err(format!("A linha {n} do GCode {which} passa de {USER_GCODE_MAX_LINE} caracteres."));
        }
        if let Some(c) = line.chars().find(|c| !c.is_ascii() || c.is_ascii_control()) {
            return Err(format!("A linha {n} do GCode {which} tem um caractere que o controlador não entende ({c:?})."));
        }
        if line.contains(['?', '!', '~']) {
            return Err(format!("A linha {n} do GCode {which} tem ?, ! ou ~: o GRBL lê esses sinais como pausa ou retomada na hora, mesmo dentro de comentário."));
        }
        if lights_laser(line) {
            return Err(format!("A linha {n} do GCode {which} acende o laser parado (M3 ou M4 com S maior que 0). Use S0, ou deixe a potência com as camadas."));
        }
    }
    Ok(())
}

/// M3 ou M4 com S diferente de zero na mesma linha (comentários entre parênteses ou depois de ; não contam).
fn lights_laser(line: &str) -> bool {
    let code: String = {
        let mut out = String::new();
        let mut depth = 0;
        for c in line.chars() {
            match c {
                ';' if depth == 0 => break,
                '(' => depth += 1,
                ')' if depth > 0 => depth -= 1,
                _ if depth == 0 && !c.is_whitespace() => out.push(c.to_ascii_uppercase()),
                _ => {}
            }
        }
        out
    };
    // palavras: letra seguida de número
    let mut words: Vec<(char, f64)> = Vec::new();
    let mut chars = code.chars().peekable();
    while let Some(c) = chars.next() {
        if c.is_ascii_alphabetic() {
            let mut num = String::new();
            while let Some(&d) = chars.peek() {
                if d.is_ascii_digit() || d == '.' || d == '-' || d == '+' {
                    num.push(d);
                    chars.next();
                } else {
                    break;
                }
            }
            if let Ok(v) = num.parse::<f64>() {
                words.push((c, v));
            }
        }
    }
    let on = words.iter().any(|&(l, v)| l == 'M' && (v == 3.0 || v == 4.0));
    let power = words.iter().any(|&(l, v)| l == 'S' && v != 0.0);
    on && power
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LayerMode {
    Line,
    Fill,
    /// Grava as imagens da camada, linha por linha (as formas vetoriais dela ficam de fora).
    Image,
}

/// Como os tons de cinza viram pontos acesos ou apagados.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum DitherMode {
    /// Corte seco em 50 %: só preto e branco, bom para logos e desenhos a traço.
    Threshold,
    /// Padrão regular (matriz de Bayer 8×8): textura uniforme, tolera variação de foco.
    Ordered,
    /// Difusão de erro clássica (Floyd–Steinberg).
    Floyd,
    /// Difusão de erro mais espalhada (Jarvis, Judice e Ninke): bom padrão para fotos.
    #[default]
    Jarvis,
    /// Variação do Jarvis, um pouco mais nítida.
    Stucki,
    /// Difusão parcial: mais contraste, perde um pouco das sombras.
    Atkinson,
    /// Sem pontilhado: a potência acompanha o tom (entre a mínima e a máxima).
    Grayscale,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PowerMode {
    /// Potência variável com a velocidade (recomendado para diodo).
    M4,
    /// Potência constante.
    M3,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CutSetting {
    pub speed_mm_s: f64,
    pub power_max: f64,
    pub power_min: f64,
    pub passes: u32,
    pub power_mode: PowerMode,
    pub air: bool,
    /// Preenchimento: distância entre as linhas, em mm.
    pub interval_mm: f64,
    /// Preenchimento: ângulo das linhas, em graus (0 = horizontal).
    #[serde(default)]
    pub scan_angle_deg: f64,
    /// Preenchimento: ir e voltar. Desligado, toda linha vai no mesmo sentido (mais lento, às vezes mais uniforme).
    #[serde(default = "yes")]
    pub bidirectional: bool,
    /// Imagem: como transformar os tons em pontos.
    #[serde(default)]
    pub dither: DitherMode,
    /// Preenchimento e imagem: quanto a cabeça passa de cada linha, apagada, em mm, para já
    /// chegar na velocidade quando o laser acende (sem isso as bordas saem mais escuras).
    #[serde(default)]
    pub overscan_mm: f64,
    /// Linha: largura que o laser come, em mm. A linha é deslocada metade disso (ver `kerf`). 0 = desligado.
    #[serde(default)]
    pub kerf_mm: f64,
    /// Preenchimento: em vez de linhas paralelas, repete o contorno para dentro, a cada `interval_mm`.
    #[serde(default)]
    pub fill_contours: bool,
    /// Preenchimento em linhas: varre juntas as formas vizinhas (um nome inteiro), linha por linha.
    /// Desligado, termina uma forma antes de ir para a próxima.
    #[serde(default = "yes")]
    pub fill_together: bool,
    /// Linha: picote, com `perf_on_mm` cortados e `perf_off_mm` sem cortar. Só vale com os dois acima de 0.
    #[serde(default)]
    pub perf_on_mm: f64,
    #[serde(default)]
    pub perf_off_mm: f64,
    /// Linha: pontes que seguram a peça na chapa, em cada contorno fechado: quantas e de que largura.
    #[serde(default)]
    pub tab_count: u32,
    #[serde(default)]
    pub tab_mm: f64,
}

/// Overscan máximo, em mm.
pub const MAX_OVERSCAN_MM: f64 = 50.0;
/// Maior largura de corte aceita, em mm.
pub const MAX_KERF_MM: f64 = 2.0;
/// Menor trecho e maior trecho de um picote, em mm.
pub const PERF_MM: std::ops::RangeInclusive<f64> = 0.1..=100.0;
pub const MAX_TABS: u32 = 50;
pub const MAX_TAB_MM: f64 = 20.0;
/// Operações a mais numa camada, além da principal.
pub const MAX_EXTRA_OPS: usize = 4;

impl CutSetting {
    /// Confere valores vindos de fora (projeto aberto, material guardado).
    pub fn check(&self) -> Result<(), String> {
        if !(self.speed_mm_s.is_finite() && self.speed_mm_s > 0.0) {
            return Err("velocidade inválida".into());
        }
        for (what, v) in [("potência máxima", self.power_max), ("potência mínima", self.power_min)] {
            if !(0.0..=100.0).contains(&v) {
                return Err(format!("{what} fora de 0 a 100 %"));
            }
        }
        if self.passes == 0 || self.passes > 1000 {
            return Err("número de passadas inválido".into());
        }
        if !self.scan_angle_deg.is_finite() {
            return Err("ângulo de varredura inválido".into());
        }
        if !(self.interval_mm.is_finite() && self.interval_mm > 0.0) {
            return Err("intervalo inválido".into());
        }
        if !(0.0..=MAX_OVERSCAN_MM).contains(&self.overscan_mm) {
            return Err(format!("overscan fora de 0 a {MAX_OVERSCAN_MM} mm"));
        }
        if !(0.0..=MAX_KERF_MM).contains(&self.kerf_mm) {
            return Err(format!("largura do corte fora de 0 a {MAX_KERF_MM} mm"));
        }
        if [self.perf_on_mm, self.perf_off_mm].iter().any(|v| *v != 0.0 && !PERF_MM.contains(v)) {
            return Err("picote fora de 0,1 a 100 mm".into());
        }
        if self.tab_count > MAX_TABS || !(0.0..=MAX_TAB_MM).contains(&self.tab_mm) {
            return Err(format!("pontes fora do limite ({MAX_TABS} pontes de até {MAX_TAB_MM} mm)"));
        }
        Ok(())
    }
}

/// Ajuste guardado na biblioteca de materiais (S12).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MaterialPreset {
    /// Vazio = ainda não guardado.
    pub id: String,
    pub material: String,
    /// None = a espessura não importa (gravação de superfície).
    pub thickness_mm: Option<f64>,
    /// Para que serve: "Cortar", "Gravar".
    pub description: String,
    pub mode: LayerMode,
    pub cut: CutSetting,
}

impl MaterialPreset {
    pub fn validate(&self) -> Result<(), String> {
        if !(1..=80).contains(&self.material.trim().chars().count()) {
            return Err("O nome do material precisa ter de 1 a 80 caracteres.".into());
        }
        if !(1..=60).contains(&self.description.trim().chars().count()) {
            return Err("O uso precisa ter de 1 a 60 caracteres.".into());
        }
        if self.thickness_mm.is_some_and(|t| !(t > 0.0 && t <= 500.0)) {
            return Err("A espessura precisa ficar entre 0 e 500 mm.".into());
        }
        self.cut.check().map_err(|m| format!("Ajuste recusado: {m}."))
    }
}

fn yes() -> bool {
    true
}

impl Default for CutSetting {
    fn default() -> Self {
        CutSetting {
            speed_mm_s: 10.0,
            power_max: 20.0,
            power_min: 0.0,
            passes: 1,
            power_mode: PowerMode::M4,
            air: false,
            interval_mm: 0.1,
            scan_angle_deg: 0.0,
            bidirectional: true,
            dither: DitherMode::Jarvis,
            overscan_mm: 0.0,
            kerf_mm: 0.0,
            fill_contours: false,
            fill_together: true,
            perf_on_mm: 0.0,
            perf_off_mm: 0.0,
            tab_count: 0,
            tab_mm: 1.0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Layer {
    /// 0 a 29: cor da paleta.
    pub index: u8,
    pub name: String,
    pub mode: LayerMode,
    pub output: bool,
    pub show: bool,
    pub cut: CutSetting,
    /// Id do ajuste guardado (`MaterialPreset`) de onde vieram os valores. Só informação: nunca muda o corte sozinho.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material: Option<String>,
    /// Outras operações nas mesmas formas, feitas logo depois da principal (por exemplo, preencher e depois contornar).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extra: Vec<LayerOp>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LayerOp {
    pub mode: LayerMode,
    pub cut: CutSetting,
}

impl Layer {
    pub fn new(index: u8) -> Layer {
        Layer {
            index,
            name: format!("C{index:02}"),
            mode: LayerMode::Line,
            output: true,
            show: true,
            cut: CutSetting::default(),
            material: None,
            extra: Vec::new(),
        }
    }
}

/// Matriz afim [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f.
pub type Transform = [f64; 6];
pub const IDENTITY: Transform = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

pub fn apply(t: &Transform, p: Pt) -> Pt {
    Pt::new(t[0] * p.x + t[2] * p.y + t[4], t[1] * p.x + t[3] * p.y + t[5])
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Shape {
    pub id: String,
    pub layer: u8,
    pub transform: Transform,
    pub polylines: Vec<Polyline>,
    #[serde(default)]
    pub hidden: bool,
    /// Imagem (bitmap). As polilinhas de uma imagem são só o retângulo dela, (0,0) a (largura, altura)
    /// em mm: é o que se seleciona, move e gira. Nunca são cortadas.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<ImageData>,
    /// Texto: o que foi escrito e como, para editar depois. As polilinhas são os contornos das letras.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<crate::text::TextSpec>,
    /// Formas com o mesmo grupo se selecionam e se movem juntas.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// Pontes postas à mão: onde o corte para e deixa a peça presa.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bridges: Vec<Bridge>,
    /// Medida deixada no desenho. Vai sempre com `hidden`, então nunca é gravada (nem por versões antigas do app).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub measure: bool,
}

/// Uma ponte: o ponto dela no sistema da forma, e a largura em mm do projeto (não estica com a forma).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Bridge {
    pub x: f64,
    pub y: f64,
    pub w: f64,
}
/// Limite de pontes à mão por forma.
pub const MAX_BRIDGES: usize = 500;

/// Bitmap em tons de cinza (0 = preto, 255 = branco), linha por linha, de cima para baixo.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ImageData {
    pub width_px: u32,
    pub height_px: u32,
    /// Tamanho no sistema da forma (antes da transformação), em mm.
    pub width_mm: f64,
    pub height_mm: f64,
    /// `width_px × height_px` bytes em base64.
    pub gray: String,
    /// Ajustes feitos na hora de gravar e de mostrar; `gray` continua sendo a foto original.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adjust: Option<ImageAdjust>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ImageAdjust {
    /// -100 a 100 %
    pub brightness: f64,
    /// -100 a 100 %
    pub contrast: f64,
    /// 0,1 a 5; acima de 1 clareia os tons médios
    pub gamma: f64,
    pub invert: bool,
}

impl ImageAdjust {
    pub fn check(&self) -> Result<(), String> {
        let pct = -100.0..=100.0;
        if !pct.contains(&self.brightness) || !pct.contains(&self.contrast) || !(0.1..=5.0).contains(&self.gamma) {
            return Err("os ajustes têm valores inválidos".into());
        }
        Ok(())
    }

    /// Tom de saída para cada tom de entrada. A mesma conta de `adjustLut` em `app/src/image.ts`.
    pub fn lut(&self) -> [u8; 256] {
        let slope = (100.0 + self.contrast) / (100.0 - self.contrast).max(1.0);
        std::array::from_fn(|i| {
            let v = ((i as f64 / 255.0 + self.brightness / 100.0 - 0.5) * slope + 0.5).clamp(0.0, 1.0).powf(1.0 / self.gamma);
            ((if self.invert { 1.0 - v } else { v }) * 255.0).round() as u8
        })
    }
}

impl ImageData {
    pub fn new(width_px: u32, height_px: u32, width_mm: f64, height_mm: f64, pixels: &[u8]) -> ImageData {
        use base64::Engine;
        ImageData { width_px, height_px, width_mm, height_mm, gray: base64::engine::general_purpose::STANDARD.encode(pixels), adjust: None }
    }

    /// Os pixels como serão gravados: conferidos e com os ajustes.
    pub fn adjusted_pixels(&self) -> Result<Vec<u8>, String> {
        let mut px = self.pixels()?;
        if let Some(a) = &self.adjust {
            a.check()?;
            let lut = a.lut();
            px.iter_mut().for_each(|p| *p = lut[*p as usize]);
        }
        Ok(px)
    }

    /// Os pixels originais, conferidos: tamanho batendo com as dimensões.
    pub fn pixels(&self) -> Result<Vec<u8>, String> {
        use base64::Engine;
        let px = base64::engine::general_purpose::STANDARD.decode(&self.gray).map_err(|_| "a imagem está corrompida".to_string())?;
        if self.width_px == 0 || self.height_px == 0 || px.len() != self.width_px as usize * self.height_px as usize {
            return Err("o tamanho da imagem não bate com os pixels".into());
        }
        if !(self.width_mm.is_finite() && self.width_mm > 0.0 && self.height_mm.is_finite() && self.height_mm > 0.0) {
            return Err("a imagem tem tamanho inválido".into());
        }
        Ok(px)
    }

    /// O retângulo da imagem, que serve de contorno para selecionar e mover.
    pub fn outline(&self) -> Polyline {
        let (w, h) = (self.width_mm, self.height_mm);
        Polyline { points: vec![Pt::new(0.0, 0.0), Pt::new(w, 0.0), Pt::new(w, h), Pt::new(0.0, h)], closed: true }
    }
}

impl Shape {
    pub fn world_polylines(&self) -> Vec<Polyline> {
        self.polylines
            .iter()
            .map(|pl| Polyline { points: pl.points.iter().map(|p| apply(&self.transform, *p)).collect(), closed: pl.closed })
            .collect()
    }
    pub fn world_bounds(&self) -> Option<Bounds> {
        self.world_polylines().iter().filter_map(|p| p.bounds()).reduce(Bounds::union)
    }
}

/// O que a UI manda para o núcleo planejar um trabalho.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectSnapshot {
    /// Na ordem em que devem ser executadas.
    pub layers: Vec<Layer>,
    pub shapes: Vec<Shape>,
}

#[cfg(test)]
mod device_rules {
    use super::*;

    #[test]
    fn name_of_only_spaces_is_refused() {
        let mut d = Device::new_default("   ", 100.0, 100.0);
        assert!(d.validate().is_err());
        d.name = " Meu laser ".into();
        assert!(d.validate().is_ok());
    }

    #[test]
    fn framing_power_has_a_five_percent_ceiling() {
        let mut d = Device::new_default("t", 100.0, 100.0);
        d.framing_power_pct = 5.0;
        assert!(d.validate().is_ok());
        d.framing_power_pct = 5.1;
        assert!(d.validate().is_err());
        d.framing_power_pct = -1.0;
        assert!(d.validate().is_err());
    }

    #[test]
    fn user_gcode_refuses_realtime_signs_and_a_lit_laser() {
        let mut d = Device::new_default("t", 100.0, 100.0);
        d.start_gcode = "$H\nG92 X0 Y0 ; zera\nM8\nM3 S0".into();
        d.end_gcode = "M9\nG0 X0 Y0\nM30".into();
        assert!(d.validate().is_ok(), "{:?}", d.validate());
        for (start, why) in [
            ("G0 X10 ; pronto?", "?"),
            ("M3 S1000", "acende"),
            ("m4s500", "acende"),
            ("G0 X0 (ok!)", "?"),
            ("M3 S0.0 (M3 S100)", ""),
        ] {
            d.start_gcode = start.into();
            let r = d.validate();
            if why.is_empty() { assert!(r.is_ok(), "{start}: {r:?}"); } else { assert!(r.unwrap_err().contains(if why == "?" { "?, !" } else { why }), "{start}"); }
        }
        d.start_gcode = String::new();
        d.end_gcode = "G0 X1\n".repeat(USER_GCODE_MAX_LINES + 1);
        assert!(d.validate().unwrap_err().contains("50 linhas"));
        d.end_gcode = "G0 X1 ".repeat(40);
        assert!(d.validate().unwrap_err().contains("200 caracteres"));
        d.end_gcode = "G0 X1 ; ação".into();
        assert!(d.validate().unwrap_err().contains("caractere"));
        d.end_gcode = String::new();
        d.max_speed_mm_s = 0.0;
        assert!(d.validate().is_err());
    }

    #[test]
    fn anchors_cover_the_three_by_three_grid() {
        assert_eq!(Anchor::TopLeft.fractions(), (0.0, 0.0));
        assert_eq!(Anchor::Center.fractions(), (0.5, 0.5));
        assert_eq!(Anchor::BottomRight.fractions(), (1.0, 1.0));
        assert_eq!(Placement::default().start_from, StartFrom::Absolute);
    }
}
