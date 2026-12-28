//! Banco local (SQLite). O esquema é o mesmo arquivo de `core/schema.sql`.

use crate::model::{CutSetting, Device, Firmware, LayerMode, MaterialPreset, OriginCorner};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;

const SCHEMA: &str = include_str!("../schema.sql");

pub struct Store {
    conn: Connection,
}

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("erro no banco local: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("{0}")]
    Invalid(String),
    #[error("aparelho não encontrado")]
    NotFound,
}

fn firmware_str(f: Firmware) -> &'static str {
    match f {
        Firmware::Grbl => "grbl",
        Firmware::GrblM3 => "grbl_m3",
        Firmware::Grblhal => "grblhal",
        Firmware::Fluidnc => "fluidnc",
    }
}
fn firmware_from(s: &str) -> Firmware {
    match s {
        "grbl_m3" => Firmware::GrblM3,
        "grblhal" => Firmware::Grblhal,
        "fluidnc" => Firmware::Fluidnc,
        _ => Firmware::Grbl,
    }
}
fn corner_str(c: OriginCorner) -> &'static str {
    match c {
        OriginCorner::FrontLeft => "front_left",
        OriginCorner::FrontRight => "front_right",
        OriginCorner::RearLeft => "rear_left",
        OriginCorner::RearRight => "rear_right",
    }
}
fn corner_from(s: &str) -> OriginCorner {
    match s {
        "front_right" => OriginCorner::FrontRight,
        "rear_left" => OriginCorner::RearLeft,
        "rear_right" => OriginCorner::RearRight,
        _ => OriginCorner::FrontLeft,
    }
}

/// O que vai na coluna `cut_setting` de um material: o modo da camada e os ajustes.
#[derive(Serialize, Deserialize)]
struct StoredCut {
    mode: LayerMode,
    #[serde(flatten)]
    cut: CutSetting,
}

const COLS: &str = "id, name, firmware, port, baud_rate, width_mm, height_mm, origin_corner, has_homing, auto_home, s_max, max_speed_mm_s, start_gcode, end_gcode, air_assist_supported, laser_on_when_framing, framing_power_pct, accel_mm_s2, rotary, travel_speed_mm_s";

/// Bancos criados antes de cada mudança de esquema ganham a mudança aqui, uma vez.
fn migrate(conn: &Connection) -> Result<(), StoreError> {
    let at: i64 = conn.query_row("select coalesce(max(version), 0) from schema_migrations", [], |r| r.get(0))?;
    if at < 2 {
        conn.execute_batch(
            "begin;
             alter table devices add column accel_mm_s2 real not null default 1000 check (accel_mm_s2 >= 1 and accel_mm_s2 <= 50000);
             insert into schema_migrations (version) values (2);
             commit;",
        )?;
    }
    if at < 3 {
        conn.execute_batch("begin; alter table devices add column rotary text; insert into schema_migrations (version) values (3); commit;")?;
    }
    if at < 4 {
        conn.execute_batch("begin; alter table devices add column travel_speed_mm_s real; insert into schema_migrations (version) values (4); commit;")?;
    }
    Ok(())
}

fn row_to_device(r: &rusqlite::Row) -> rusqlite::Result<Device> {
    Ok(Device {
        id: r.get(0)?,
        name: r.get(1)?,
        firmware: firmware_from(&r.get::<_, String>(2)?),
        port: r.get(3)?,
        baud_rate: r.get(4)?,
        width_mm: r.get(5)?,
        height_mm: r.get(6)?,
        origin_corner: corner_from(&r.get::<_, String>(7)?),
        has_homing: r.get(8)?,
        auto_home: r.get(9)?,
        s_max: r.get(10)?,
        max_speed_mm_s: r.get(11)?,
        start_gcode: r.get(12)?,
        end_gcode: r.get(13)?,
        air_assist_supported: r.get(14)?,
        laser_on_when_framing: r.get(15)?,
        framing_power_pct: r.get(16)?,
        accel_mm_s2: r.get(17)?,
        // um texto que não se lê vira "nunca configurado", não um aparelho que não abre
        rotary: r.get::<_, Option<String>>(18)?.and_then(|t| serde_json::from_str(&t).ok()),
        travel_speed_mm_s: r.get(19)?,
    })
}

impl Store {
    pub fn open(path: &Path) -> Result<Store, StoreError> {
        Self::init(Connection::open(path)?)
    }
    pub fn open_in_memory() -> Result<Store, StoreError> {
        Self::init(Connection::open_in_memory()?)
    }
    fn init(conn: Connection) -> Result<Store, StoreError> {
        conn.pragma_update(None, "foreign_keys", "ON")?;
        let has_schema: bool = conn
            .query_row("select count(*) from sqlite_master where type='table' and name='schema_migrations'", [], |r| r.get::<_, i64>(0))
            .map(|n| n > 0)?;
        if !has_schema {
            conn.execute_batch(SCHEMA)?;
        }
        migrate(&conn)?;
        Ok(Store { conn })
    }

    pub fn list_devices(&self) -> Result<Vec<Device>, StoreError> {
        let mut st = self.conn.prepare(&format!("select {COLS} from devices order by sort_order, name"))?;
        let rows = st.query_map([], row_to_device)?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn get_device(&self, id: &str) -> Result<Device, StoreError> {
        self.conn
            .query_row(&format!("select {COLS} from devices where id = ?1"), [id], row_to_device)
            .optional()?
            .ok_or(StoreError::NotFound)
    }

    pub fn save_device(&self, d: &Device) -> Result<(), StoreError> {
        d.validate().map_err(StoreError::Invalid)?;
        let rotary = d.rotary.as_ref().map(|r| serde_json::to_string(r).expect("rotativo vira JSON"));
        let res = self.conn.execute(
            "insert into devices (id, name, firmware, port, baud_rate, width_mm, height_mm, origin_corner, has_homing, auto_home, s_max, max_speed_mm_s, start_gcode, end_gcode, air_assist_supported, laser_on_when_framing, framing_power_pct, accel_mm_s2, rotary, travel_speed_mm_s)
             values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)
             on conflict(id) do update set name=excluded.name, firmware=excluded.firmware, port=excluded.port, baud_rate=excluded.baud_rate,
               width_mm=excluded.width_mm, height_mm=excluded.height_mm, origin_corner=excluded.origin_corner, has_homing=excluded.has_homing,
               auto_home=excluded.auto_home, s_max=excluded.s_max, max_speed_mm_s=excluded.max_speed_mm_s, start_gcode=excluded.start_gcode,
               end_gcode=excluded.end_gcode, air_assist_supported=excluded.air_assist_supported,
               laser_on_when_framing=excluded.laser_on_when_framing, framing_power_pct=excluded.framing_power_pct,
               accel_mm_s2=excluded.accel_mm_s2, rotary=excluded.rotary, travel_speed_mm_s=excluded.travel_speed_mm_s, updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now')",
            params![
                d.id, d.name, firmware_str(d.firmware), d.port, d.baud_rate, d.width_mm, d.height_mm, corner_str(d.origin_corner),
                d.has_homing, d.auto_home, d.s_max, d.max_speed_mm_s, d.start_gcode, d.end_gcode, d.air_assist_supported,
                d.laser_on_when_framing, d.framing_power_pct, d.accel_mm_s2, rotary, d.travel_speed_mm_s
            ],
        );
        match res {
            Ok(_) => Ok(()),
            Err(rusqlite::Error::SqliteFailure(e, _)) if e.extended_code.get() == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE => {
                Err(StoreError::Invalid(format!("Já existe um aparelho chamado \"{}\".", d.name)))
            }
            Err(e) => Err(e.into()),
        }
    }

    pub fn delete_device(&self, id: &str) -> Result<(), StoreError> {
        let n = self.conn.execute("delete from devices where id = ?1", [id])?;
        if n == 0 { Err(StoreError::NotFound) } else { Ok(()) }
    }

    pub fn active_device_id(&self) -> Result<Option<String>, StoreError> {
        Ok(self.conn.query_row("select active_device_id from app_state where id = 1", [], |r| r.get(0))?)
    }

    pub fn set_active_device(&self, id: Option<&str>) -> Result<(), StoreError> {
        self.conn.execute(
            "update app_state set active_device_id = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') where id = 1",
            params![id],
        )?;
        Ok(())
    }

    /// Materiais deste aparelho e os que ficaram sem aparelho (o dono foi apagado).
    pub fn list_materials(&self, device_id: &str) -> Result<Vec<MaterialPreset>, StoreError> {
        let mut st = self.conn.prepare(
            "select p.id, p.material, p.thickness_mm, p.description, p.cut_setting from material_presets p
             join material_libraries l on l.id = p.library_id
             where l.device_id = ?1 or l.device_id is null order by p.material, p.thickness_mm, p.description",
        )?;
        let rows = st.query_map([device_id], |r| {
            let json: String = r.get(4)?;
            let c: StoredCut = serde_json::from_str(&json).map_err(|e| rusqlite::Error::FromSqlConversionFailure(4, rusqlite::types::Type::Text, Box::new(e)))?;
            Ok(MaterialPreset { id: r.get(0)?, material: r.get(1)?, thickness_mm: r.get(2)?, description: r.get(3)?, mode: c.mode, cut: c.cut })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Guarda um material novo (id vazio) ou troca o que existe. Devolve como ficou.
    pub fn save_material(&self, device_id: &str, preset: &MaterialPreset) -> Result<MaterialPreset, StoreError> {
        preset.validate().map_err(StoreError::Invalid)?;
        self.get_device(device_id)?;
        let mut p = preset.clone();
        p.material = p.material.trim().into();
        p.description = p.description.trim().into();
        let key = |x: &MaterialPreset| (x.material.to_lowercase(), x.description.to_lowercase());
        if self.list_materials(device_id)?.iter().any(|o| o.id != p.id && key(o) == key(&p) && o.thickness_mm == p.thickness_mm) {
            return Err(StoreError::Invalid(format!("Já existe \"{}\" para {}.", p.description, p.material)));
        }
        let json = serde_json::to_string(&StoredCut { mode: p.mode, cut: p.cut.clone() }).map_err(|e| StoreError::Invalid(e.to_string()))?;
        if !p.id.is_empty() {
            let n = self.conn.execute(
                "update material_presets set material=?2, thickness_mm=?3, title=?4, description=?4, cut_setting=?5, updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') where id=?1",
                params![p.id, p.material, p.thickness_mm, p.description, json],
            )?;
            return if n == 0 { Err(StoreError::Invalid("Esse ajuste não existe mais.".into())) } else { Ok(p) };
        }
        p.id = uuid::Uuid::now_v7().to_string();
        let tx = self.conn.unchecked_transaction()?;
        // uma biblioteca por aparelho, criada no primeiro material
        let lib: Option<String> = tx.query_row("select id from material_libraries where device_id = ?1 limit 1", [device_id], |r| r.get(0)).optional()?;
        let lib = match lib {
            Some(id) => id,
            None => {
                let id = uuid::Uuid::now_v7().to_string();
                tx.execute("insert into material_libraries (id, name, device_id) values (?1, 'Materiais', ?2)", params![id, device_id])?;
                id
            }
        };
        tx.execute(
            "insert into material_presets (id, library_id, material, thickness_mm, title, description, cut_setting) values (?1, ?2, ?3, ?4, ?5, ?5, ?6)",
            params![p.id, lib, p.material, p.thickness_mm, p.description, json],
        )?;
        tx.commit()?;
        Ok(p)
    }

    pub fn delete_material(&self, id: &str) -> Result<(), StoreError> {
        self.conn.execute("delete from material_presets where id = ?1", [id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn device_round_trip_and_active() {
        let s = Store::open_in_memory().unwrap();
        let mut d = Device::new_default("Diodo 400", 400.0, 400.0);
        d.port = Some("COM3".into());
        d.origin_corner = OriginCorner::RearLeft;
        s.save_device(&d).unwrap();
        assert_eq!(s.get_device(&d.id).unwrap(), d);
        s.set_active_device(Some(&d.id)).unwrap();
        assert_eq!(s.active_device_id().unwrap(), Some(d.id.clone()));
        d.name = "Outro nome".into();
        s.save_device(&d).unwrap();
        assert_eq!(s.list_devices().unwrap().len(), 1);
        s.delete_device(&d.id).unwrap();
        assert_eq!(s.active_device_id().unwrap(), None);
    }

    #[test]
    fn old_database_gets_the_acceleration_column_once() {
        // banco da versão 1: sem a coluna e sem o registro da migração 2
        let old = SCHEMA
            .lines()
            .filter(|l| !l.contains("accel_mm_s2") && !l.contains("VALUES (2)"))
            .collect::<Vec<_>>()
            .join("\n");
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(&old).unwrap();
        conn.execute("insert into devices (id, name, width_mm, height_mm) values ('x', 'Antigo', 200, 200)", []).unwrap();
        let s = Store::init(conn).unwrap();
        let d = s.get_device("x").unwrap();
        assert_eq!(d.accel_mm_s2, crate::model::DEFAULT_ACCEL_MM_S2);
        assert_eq!(d.travel_speed_mm_s, None);
        let mut d2 = d.clone();
        d2.accel_mm_s2 = 2500.0;
        d2.travel_speed_mm_s = Some(80.0);
        s.save_device(&d2).unwrap();
        // abrir de novo não tenta migrar outra vez
        let s = Store::init(s.conn).unwrap();
        assert_eq!(s.get_device("x").unwrap(), d2);
        d2.accel_mm_s2 = 0.0;
        assert!(s.save_device(&d2).is_err());
    }

    #[test]
    fn materials_are_kept_per_device_and_survive_its_removal() {
        let s = Store::open_in_memory().unwrap();
        let (a, b) = (Device::new_default("A", 100.0, 100.0), Device::new_default("B", 100.0, 100.0));
        s.save_device(&a).unwrap();
        s.save_device(&b).unwrap();
        let cut = CutSetting { speed_mm_s: 5.0, power_max: 90.0, passes: 3, ..Default::default() };
        let new = MaterialPreset { id: String::new(), material: " Compensado ".into(), thickness_mm: Some(3.0), description: "Cortar".into(), mode: LayerMode::Fill, cut };
        let p = s.save_material(&a.id, &new).unwrap();
        assert_eq!(p.material, "Compensado");
        assert_eq!(s.list_materials(&a.id).unwrap(), vec![p.clone()]);
        assert!(s.list_materials(&b.id).unwrap().is_empty());
        // mesmo nome: recusa; outra espessura ou nenhuma: aceita
        assert!(s.save_material(&a.id, &MaterialPreset { material: "COMPENSADO".into(), ..new.clone() }).unwrap_err().to_string().contains("Já existe"));
        s.save_material(&a.id, &MaterialPreset { thickness_mm: None, ..new.clone() }).unwrap();
        // trocar os valores
        let mut p2 = p.clone();
        p2.cut.passes = 5;
        s.save_material(&a.id, &p2).unwrap();
        assert!(s.list_materials(&a.id).unwrap().contains(&p2));
        // valores ruins não entram
        let mut bad = new.clone();
        bad.cut.power_max = 150.0;
        assert!(s.save_material(&a.id, &bad).is_err());
        assert!(s.save_material(&a.id, &MaterialPreset { thickness_mm: Some(f64::NAN), ..new.clone() }).is_err());
        // apagar o aparelho não joga fora o que foi testado
        s.delete_device(&a.id).unwrap();
        assert_eq!(s.list_materials(&b.id).unwrap().len(), 2);
        s.delete_material(&p.id).unwrap();
        assert_eq!(s.list_materials(&b.id).unwrap().len(), 1);
    }

    #[test]
    fn duplicate_name_and_invalid_size_are_rejected() {
        let s = Store::open_in_memory().unwrap();
        s.save_device(&Device::new_default("A", 100.0, 100.0)).unwrap();
        let e = s.save_device(&Device::new_default("A", 100.0, 100.0)).unwrap_err();
        assert!(e.to_string().contains("Já existe"));
        let e = s.save_device(&Device::new_default("B", 0.0, 100.0)).unwrap_err();
        assert!(e.to_string().contains("área de trabalho"));
    }
}
