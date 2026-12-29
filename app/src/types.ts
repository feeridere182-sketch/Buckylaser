// Espelho dos tipos do núcleo Rust (laser_core). Unidades: mm, mm/s, %.

export type Pt = { x: number; y: number };
export type Polyline = { points: Pt[]; closed: boolean };
export type Bounds = { min: Pt; max: Pt };

export type OriginCorner = "front_left" | "front_right" | "rear_left" | "rear_right";
export type Firmware = "grbl" | "grbl_m3" | "grblhal" | "fluidnc";

export type Device = {
  id: string;
  name: string;
  firmware: Firmware;
  port: string | null;
  baud_rate: number;
  width_mm: number;
  height_mm: number;
  origin_corner: OriginCorner;
  has_homing: boolean;
  auto_home: boolean;
  s_max: number;
  max_speed_mm_s: number;
  /** Teto da velocidade ao andar apagado num trabalho; null = na máxima da máquina. */
  travel_speed_mm_s: number | null;
  /** Aceleração dos eixos ($120/$121), mm/s². */
  accel_mm_s2: number;
  start_gcode: string;
  end_gcode: string;
  air_assist_supported: boolean;
  /** Enquadrar com o laser aceso em potência baixa (teto de 5 %). */
  laser_on_when_framing: boolean;
  framing_power_pct: number;
  /** null = nunca configurado. */
  rotary: Rotary | null;
};

/** Rotativo no lugar do eixo Y. */
export type Rotary = { enabled: boolean; kind: "roller" | "chuck"; mm_per_turn: number; roller_diameter_mm: number; object_diameter_mm: number; reverse: boolean };

/** S07 "Start From": de onde o trabalho parte. */
export type StartFrom = "absolute" | "current_position" | "user_origin";
/** Ponto da caixa do trabalho que fica na referência (grade 3x3, como na tela). */
export type Anchor = "top_left" | "top" | "top_right" | "left" | "center" | "right" | "bottom_left" | "bottom" | "bottom_right";
/** `reference` em coordenadas da máquina; só usado fora de "absolute". */
export type Placement = { start_from: StartFrom; anchor: Anchor; reference: [number, number] | null };

export type LayerMode = "line" | "fill" | "image";
export type DitherMode = "threshold" | "ordered" | "floyd" | "jarvis" | "stucki" | "atkinson" | "grayscale";
export type PowerMode = "m4" | "m3";
export type CutSetting = {
  speed_mm_s: number;
  power_max: number;
  power_min: number;
  passes: number;
  power_mode: PowerMode;
  air: boolean;
  /** Preenchimento: distância entre as linhas (mm), ângulo delas (°) e ida e volta. */
  interval_mm: number;
  scan_angle_deg: number;
  bidirectional: boolean;
  /** Imagem: como os tons viram pontos. */
  dither: DitherMode;
  /** Preenchimento e imagem: quanto a cabeça passa de cada linha, apagada (mm). */
  overscan_mm: number;
  /** Linha: largura que o laser come (mm); a linha é deslocada metade disso. 0 = desligado. */
  kerf_mm: number;
  /** Preenchimento: repete o contorno para dentro em vez de linhas paralelas. */
  fill_contours: boolean;
  /** Preenchimento em linhas: varre juntas as formas vizinhas (um nome inteiro). Ausente = ligado. */
  fill_together?: boolean;
  /** Linha: picote (mm cortados e mm sem cortar; 0 = desligado) e pontes por contorno fechado. */
  perf_on_mm: number;
  perf_off_mm: number;
  tab_count: number;
  tab_mm: number;
};
/** Ajuste guardado na biblioteca de materiais; `id` vazio = ainda não guardado. */
export type MaterialPreset = { id: string; material: string; thickness_mm: number | null; description: string; mode: LayerMode; cut: CutSetting };
export type Layer = { index: number; name: string; mode: LayerMode; output: boolean; show: boolean; cut: CutSetting;
  /** Id do ajuste guardado de onde vieram os valores; só informação, nunca muda o corte sozinho. */
  material?: string;
  /** Outras operações nas mesmas formas, feitas logo depois da principal. */
  extra?: LayerOp[] };
export type LayerOp = { mode: LayerMode; cut: CutSetting };
/** `renamed`: entraram com outro nome, porque o deles já tinha outros valores. */
export type MaterialsImported = { added: number; same: number; renamed: number };

/** [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f */
export type Transform = [number, number, number, number, number, number];
/** Bitmap em tons de cinza (0 = preto); `gray` = width_px × height_px bytes em base64. */
export type ImageData = { width_px: number; height_px: number; width_mm: number; height_mm: number; gray: string; adjust?: ImageAdjust };
/** Brilho e contraste em % (-100 a 100), gama de 0,1 a 5; `gray` continua sendo a foto original. */
export type ImageAdjust = { brightness: number; contrast: number; gamma: number; invert: boolean };
/** Numa imagem, `polylines` é só o retângulo dela (0,0)–(width_mm, height_mm). */
export type Shape = { id: string; layer: number; transform: Transform; polylines: Polyline[]; hidden: boolean; image?: ImageData; text?: TextSpec; group?: string;
  /** Pontes postas à mão. */
  bridges?: Bridge[];
  /** Medida deixada no desenho: uma linha de dois pontos, sempre com `hidden`, que nunca é gravada. */
  measure?: boolean };
/** Ponte: ponto no sistema da forma; largura em mm do projeto. */
export type Bridge = { x: number; y: number; w: number };
export type TextAlign = "left" | "center" | "right";
/** Texto guardado na forma (para editar depois); as polilinhas são os contornos das letras. */
export type TextSpec = {
  text: string;
  family: string;
  /** Altura das maiúsculas, em mm. */
  size_mm: number;
  bold: boolean;
  italic: boolean;
  align: TextAlign;
  letter_spacing_mm: number;
  /** Distância entre linhas, em vezes a normal da fonte. */
  line_spacing: number;
};
/** Contornos com o canto de cima à esquerda em (0, 0). */
/** Combinar formas; em `outline`, distância positiva é por fora e negativa por dentro. */
export type CombineOp = { op: "union" } | { op: "subtract" } | { op: "intersect" } | { op: "outline"; distance_mm: number; round: boolean; fill_holes: boolean };
/** `polylines` em mm do projeto; `pieces` = peças separadas; `base` = posição da maior forma na lista enviada. */
export type Combined = { polylines: Polyline[]; pieces: number; base: number };
/** Traçar imagem: `threshold_pct` é o tom limite (0 = preto, 100 = branco; null = achar sozinho); `smooth` de 0 a 10. */
export type TraceOptions = { threshold_pct: number | null; light: boolean; smooth: number; speck_mm: number };
/** `polylines` em mm do projeto; `threshold_pct` é o limite usado. */
export type Traced = { polylines: Polyline[]; pieces: number; threshold_pct: number };
/** `baseline_mm`: do topo até onde as letras da primeira linha se apoiam. */
export type TextOutline = { polylines: Polyline[]; width_mm: number; height_mm: number; baseline_mm: number };
export type ProjectSnapshot = { layers: Layer[]; shapes: Shape[] };
export type Page = ProjectSnapshot & { name: string };

/** Aparelho para o qual um projeto foi salvo (só para avisar se a máquina mudou). */
export type DeviceHint = { name: string; width_mm: number; height_mm: number };
export type OpenedFile = { path: string; project: ProjectSnapshot; pages: Page[]; page: number; device_hint: DeviceHint | null; warnings: string[] };

export type ImportedShape = { color: [number, number, number]; polylines: Polyline[]; image?: ImageData };
export type ImportResult = { shapes: ImportedShape[]; width_mm: number; height_mm: number; warnings: string[] };

export type PortInfo = { path: string; description: string; likely_laser: boolean };
export type ProbeResult = {
  welcome: string;
  version: string | null;
  s_max: number | null;
  laser_mode: boolean | null;
  width_mm: number | null;
  height_mm: number | null;
  has_homing: boolean | null;
  accel_mm_s2?: number | null;
  max_rate_mm_s?: number | null;
};

export type PlanSummary = {
  warnings: string[];
  bounds: Bounds | null;
  cut_mm: number;
  rapid_mm: number;
  est_seconds: number;
  blocks: number;
  gcode_lines: number;
  /** [x1, y1, x2, y2, tipo] repetido; tipo 0 = corte, 1 = deslocamento */
  segments: number[];
  /** O que cada imagem vai gravar: níveis 0 (apagado) a 255 por célula, em base64. */
  rasters: RasterPreview[];
};
export type RasterPreview = { layer: number; x: number; y: number; cell_mm: number; cols: number; rows: number; levels: string };

export type MachineState = "idle" | "run" | "hold" | "jog" | "alarm" | "door" | "check" | "home" | "sleep" | "unknown";
export type Status = { state: MachineState; mpos: [number, number, number] | null; wpos: [number, number, number] | null; feed: number | null; spindle: number | null; /** Ajustes ao vivo, em %: avanço, rápido e potência. Só vêm em alguns relatórios. */ overrides?: [number, number, number] | null };

/** A conexão que o núcleo tem aberta, para a tela se recompor depois de recarregar. */
export type MachineLink = {
  port: string; device_id: string; ready: boolean; status: Status | null;
  job: { id: string; total: number; acked: number; paused: boolean; elapsed_ms: number } | null;
  alarm: { code: number; message: string } | null;
};
export type MachineEvent =
  | { kind: "welcome"; text: string }
  | { kind: "status"; status: Status }
  | { kind: "job_started"; job_id: string; total: number }
  | { kind: "job_progress"; job_id: string; acked: number; total: number }
  | { kind: "job_paused"; job_id: string }
  | { kind: "job_resumed"; job_id: string }
  | { kind: "job_done"; job_id: string }
  | { kind: "job_stopped"; job_id: string; acked: number; reason: string }
  | { kind: "alarm"; code: number; message: string }
  | { kind: "command_error"; line: string; code: number; message: string }
  | { kind: "console"; sent: boolean; text: string }
  | { kind: "disconnected"; reason: string };

export const SIM_PORT = "simulador";
export const LAYER_COUNT = 30;
