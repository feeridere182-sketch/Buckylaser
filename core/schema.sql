-- Banco local do app (SQLite, um arquivo na pasta de dados do usuário).
-- Guarda o que é do computador, não do projeto: perfis de laser, biblioteca
-- de materiais, preferências, atalhos, macros e arquivos recentes.
-- Os projetos NÃO ficam aqui: cada projeto é um arquivo próprio.
--
-- Convenções (adaptadas do Postgres para SQLite):
--   id         TEXT, UUID v7 gerado no Rust (ordenável por tempo)
--   datas      TEXT em ISO 8601 UTC ('2026-12-20T14:03:00Z')
--   medidas    REAL em milímetros e mm/s internamente; a UI converte para a unidade escolhida
--   potência   REAL de 0 a 100 (%), convertida para o S máximo do GRBL ($30) só na hora de gerar GCode
--   dono       app de um usuário só, sem contas: não há user_id. Acesso = permissões do sistema de arquivos.

PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE schema_migrations (
  version     INTEGER PRIMARY KEY,
  applied_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

-- Perfis de laser (S01, S02, S03, S19)
CREATE TABLE devices (
  id                     TEXT PRIMARY KEY,
  name                   TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  firmware               TEXT NOT NULL DEFAULT 'grbl'
                           CHECK (firmware IN ('grbl','grbl_m3','grblhal','fluidnc')),
  connection             TEXT NOT NULL DEFAULT 'serial' CHECK (connection IN ('serial','tcp')),
  port                   TEXT,                       -- 'COM3', '/dev/ttyUSB0'; NULL = perguntar
  baud_rate              INTEGER NOT NULL DEFAULT 115200 CHECK (baud_rate > 0),
  host                   TEXT,                       -- só para tcp (FluidNC por Wi-Fi)
  tcp_port               INTEGER CHECK (tcp_port IS NULL OR tcp_port BETWEEN 1 AND 65535),
  width_mm               REAL NOT NULL CHECK (width_mm > 0 AND width_mm <= 5000),
  height_mm              REAL NOT NULL CHECK (height_mm > 0 AND height_mm <= 5000),
  origin_corner          TEXT NOT NULL DEFAULT 'front_left'
                           CHECK (origin_corner IN ('front_left','front_right','rear_left','rear_right')),
  auto_home              INTEGER NOT NULL DEFAULT 0 CHECK (auto_home IN (0,1)),
  has_homing             INTEGER NOT NULL DEFAULT 0 CHECK (has_homing IN (0,1)),
  s_max                  INTEGER NOT NULL DEFAULT 1000 CHECK (s_max > 0),  -- $30 do GRBL
  max_speed_mm_s         REAL NOT NULL DEFAULT 100 CHECK (max_speed_mm_s > 0),
  accel_mm_s2            REAL NOT NULL DEFAULT 1000 CHECK (accel_mm_s2 >= 1 AND accel_mm_s2 <= 50000),  -- $120/$121 (migração 2)
  ui_length_unit         TEXT NOT NULL DEFAULT 'mm' CHECK (ui_length_unit IN ('mm','in')),
  ui_speed_unit          TEXT NOT NULL DEFAULT 'mm_min' CHECK (ui_speed_unit IN ('mm_s','mm_min','in_min')),
  start_gcode            TEXT NOT NULL DEFAULT '',
  end_gcode              TEXT NOT NULL DEFAULT '',
  frame_continuously     INTEGER NOT NULL DEFAULT 0 CHECK (frame_continuously IN (0,1)),
  laser_on_when_framing  INTEGER NOT NULL DEFAULT 0 CHECK (laser_on_when_framing IN (0,1)),
  framing_power_pct      REAL NOT NULL DEFAULT 1 CHECK (framing_power_pct BETWEEN 0 AND 5),  -- teto de segurança
  air_assist_supported   INTEGER NOT NULL DEFAULT 0 CHECK (air_assist_supported IN (0,1)),
  rotary_enabled         INTEGER NOT NULL DEFAULT 0 CHECK (rotary_enabled IN (0,1)),
  rotary_type            TEXT CHECK (rotary_type IS NULL OR rotary_type IN ('roller','chuck')),
  rotary_axis            TEXT CHECK (rotary_axis IS NULL OR rotary_axis IN ('y','a')),
  rotary_steps_per_rev   REAL CHECK (rotary_steps_per_rev IS NULL OR rotary_steps_per_rev > 0),
  rotary_object_diam_mm  REAL CHECK (rotary_object_diam_mm IS NULL OR rotary_object_diam_mm > 0),
  rotary_roller_diam_mm  REAL CHECK (rotary_roller_diam_mm IS NULL OR rotary_roller_diam_mm > 0),
  sort_order             INTEGER NOT NULL DEFAULT 0,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  CHECK (connection = 'serial' OR host IS NOT NULL)
);
CREATE UNIQUE INDEX devices_name_unique ON devices (name);
CREATE INDEX devices_sort ON devices (sort_order);

-- Qual perfil está ativo (uma linha só)
CREATE TABLE app_state (
  id                 INTEGER PRIMARY KEY CHECK (id = 1),
  active_device_id   TEXT REFERENCES devices(id) ON DELETE SET NULL,
  active_library_id  TEXT REFERENCES material_libraries(id) ON DELETE SET NULL,
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX app_state_device ON app_state (active_device_id);
CREATE INDEX app_state_library ON app_state (active_library_id);

-- Biblioteca de materiais (S12): biblioteca -> material -> preset
CREATE TABLE material_libraries (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  device_id   TEXT REFERENCES devices(id) ON DELETE SET NULL,  -- presets dependem da máquina; NULL = genérica
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX material_libraries_device ON material_libraries (device_id);

CREATE TABLE material_presets (
  id            TEXT PRIMARY KEY,
  library_id    TEXT NOT NULL REFERENCES material_libraries(id) ON DELETE CASCADE,
  material      TEXT NOT NULL CHECK (length(material) BETWEEN 1 AND 80),   -- 'MDF', 'Couro'
  thickness_mm  REAL CHECK (thickness_mm IS NULL OR thickness_mm > 0),     -- NULL = operação de superfície
  title         TEXT,                                                      -- 'Gravar', 'Marcar' quando sem espessura
  description   TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 200),
  cut_setting   TEXT NOT NULL CHECK (json_valid(cut_setting)),             -- JSON de CutSetting do projeto + "mode" da camada
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  CHECK (thickness_mm IS NOT NULL OR title IS NOT NULL)
);
CREATE INDEX material_presets_library ON material_presets (library_id, material, thickness_mm);

-- Preferências (S22): chave/valor tipado em JSON
CREATE TABLE preferences (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL CHECK (json_valid(value)),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

-- Atalhos (S23): só o que o usuário mudou; o resto vem do padrão no código
CREATE TABLE hotkeys (
  action      TEXT PRIMARY KEY,                     -- 'tool.rect', 'job.start'
  keys        TEXT NOT NULL,                        -- 'Ctrl+Shift+R'
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE UNIQUE INDEX hotkeys_keys_unique ON hotkeys (keys);

-- Macros (S24)
CREATE TABLE macros (
  id          TEXT PRIMARY KEY,
  device_id   TEXT REFERENCES devices(id) ON DELETE CASCADE,   -- NULL = todas as máquinas
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  gcode       TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX macros_device ON macros (device_id, sort_order);

-- Arquivos recentes
CREATE TABLE recent_files (
  path        TEXT PRIMARY KEY,
  opened_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX recent_files_opened ON recent_files (opened_at DESC);

-- Histórico de trabalhos enviados (para retomar e para estatísticas)
CREATE TABLE job_runs (
  id               TEXT PRIMARY KEY,
  device_id        TEXT REFERENCES devices(id) ON DELETE SET NULL,
  project_path     TEXT,
  gcode_sha256     TEXT NOT NULL,
  total_lines      INTEGER NOT NULL CHECK (total_lines >= 0),
  last_acked_line  INTEGER NOT NULL DEFAULT 0 CHECK (last_acked_line >= 0),
  est_seconds      REAL,
  status           TEXT NOT NULL DEFAULT 'running'
                     CHECK (status IN ('running','paused','done','stopped','error','alarm')),
  error_message    TEXT,
  started_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  ended_at         TEXT,
  CHECK (last_acked_line <= total_lines),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX job_runs_device ON job_runs (device_id, started_at DESC);
CREATE INDEX job_runs_status ON job_runs (status);

INSERT INTO app_state (id) VALUES (1);
INSERT INTO schema_migrations (version) VALUES (1);
INSERT INTO schema_migrations (version) VALUES (2);
