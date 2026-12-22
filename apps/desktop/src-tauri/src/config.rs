//! shell.json: what the shell keeps between launches (plan §1.4). Saved
//! atomically. Keys this version doesn't know are kept, so a newer shell's
//! fields survive a downgrade and Plans 4 to 6 can add their own.

use std::fs;
use std::io::{self, Write};
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::engine_update::EngineUpdate;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GpuMode {
    #[default]
    Auto,
    Off,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ShellConfig {
    pub schema: u32,
    pub instance_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pg_port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub redis_port: Option<u16>,
    /// The first-run checkbox. Absent until the user pressed Start; after the
    /// first boot the runtime's own setting is the source of truth (§6.4).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub analytics_first_boot: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub installed_runtime: Option<String>,
    /// The Postgres major that wrote the data. Absent in a shell.json from
    /// before engine updates, when every runtime had engine_update's
    /// FIRST_PG_MAJOR.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_pg_major: Option<u32>,
    /// Where an engine update stands, so a launch after a crash or a power
    /// cut knows whether the data has to be put back (engine_update.rs).
    #[serde(
        default,
        deserialize_with = "crate::engine_update::lenient",
        skip_serializing_if = "Option::is_none"
    )]
    pub engine_update: Option<EngineUpdate>,
    #[serde(default)]
    pub gpu: GpuMode,
    /// "Check for Updates Automatically" in the app menu (spec 5.2 step 6):
    /// on unless the user turned it off, and independent of analytics.
    #[serde(default = "on")]
    pub check_updates: bool,
    /// The setup card's download and disk figures from the last manifest,
    /// kept across a reset when known so a warm launch can show setup
    /// without the network. Refreshed by the next manifest fetch.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub setup_download_bytes: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub setup_disk_bytes: Option<u64>,
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

fn on() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConfigError {
    pub code: &'static str,
    pub detail: String,
}

impl ShellConfig {
    pub fn fresh() -> Self {
        Self {
            schema: 1,
            instance_id: crate::token::new_instance_id(),
            port: None,
            pg_port: None,
            redis_port: None,
            analytics_first_boot: None,
            installed_runtime: None,
            data_pg_major: None,
            engine_update: None,
            gpu: GpuMode::Auto,
            check_updates: true,
            setup_download_bytes: None,
            setup_disk_bytes: None,
            extra: serde_json::Map::new(),
        }
    }
}

/// The API accepts only a lowercase UUIDv4 for SNAPOTTER_INSTANCE_ID (B6).
pub fn valid_instance_id(id: &str) -> bool {
    match uuid::Uuid::parse_str(id) {
        Ok(u) => u.get_version_num() == 4 && u.hyphenated().to_string() == id,
        Err(_) => false,
    }
}

pub fn load_or_create(path: &Path) -> Result<ShellConfig, ConfigError> {
    let text = match fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            let cfg = ShellConfig::fresh();
            save(path, &cfg).map_err(|e| ConfigError {
                code: "config_unwritable",
                detail: e.to_string(),
            })?;
            return Ok(cfg);
        }
        Err(e) => {
            return Err(ConfigError {
                code: "config_unreadable",
                detail: e.to_string(),
            })
        }
    };
    let cfg: ShellConfig = serde_json::from_str(&text).map_err(|e| ConfigError {
        code: "config_invalid",
        detail: e.to_string(),
    })?;
    if cfg.schema != 1 {
        return Err(ConfigError {
            code: "config_invalid",
            detail: format!("schema {}", cfg.schema),
        });
    }
    if !valid_instance_id(&cfg.instance_id) {
        return Err(ConfigError {
            code: "config_invalid",
            detail: "instance_id".into(),
        });
    }
    Ok(cfg)
}

pub fn save(path: &Path, cfg: &ShellConfig) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = std::path::PathBuf::from(tmp);
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(serde_json::to_string_pretty(cfg)?.as_bytes())?;
        f.write_all(b"\n")?;
        f.sync_all()?;
    }
    replace(&tmp, path)
}

/// Renames over `path` and returns only once the rename itself is on disk:
/// the engine update journal decides after a power cut whether the data is
/// put back, so it can't be older than the data.
#[cfg(unix)]
fn replace(tmp: &Path, path: &Path) -> io::Result<()> {
    fs::rename(tmp, path)?;
    match path.parent() {
        Some(dir) => fs::File::open(dir)?.sync_all(),
        None => Ok(()),
    }
}

#[cfg(windows)]
fn replace(tmp: &Path, path: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
    };
    let wide = |p: &Path| -> Vec<u16> { p.as_os_str().encode_wide().chain(Some(0)).collect() };
    let (from, to) = (wide(tmp), wide(path));
    // SAFETY: both are NUL-terminated and outlive the call.
    let ok = unsafe {
        MoveFileExW(
            from.as_ptr(),
            to.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_file_creates_a_fresh_config_with_a_v4_id() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("shell.json");
        let cfg = load_or_create(&path).unwrap();
        assert!(valid_instance_id(&cfg.instance_id));
        assert_eq!(cfg.gpu, GpuMode::Auto);
        assert_eq!(load_or_create(&path).unwrap(), cfg);
    }

    #[test]
    fn unknown_keys_survive_a_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("shell.json");
        fs::write(
            &path,
            r#"{"schema":1,"instance_id":"3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41","port":1349,"wsl":{"distro":"SnapOtter"}}"#,
        )
        .unwrap();
        let mut cfg = load_or_create(&path).unwrap();
        assert_eq!(cfg.port, Some(1349));
        cfg.pg_port = Some(23456);
        save(&path, &cfg).unwrap();
        let back: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(back["wsl"]["distro"], "SnapOtter");
        assert_eq!(back["pg_port"], 23456);
    }

    #[test]
    fn persisted_setup_sizes_survive_a_round_trip_and_fresh_clears_them() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("shell.json");
        let mut cfg = load_or_create(&path).unwrap();
        cfg.setup_download_bytes = Some(2_000_000_000);
        cfg.setup_disk_bytes = Some(12_000_000_000);
        save(&path, &cfg).unwrap();
        let back = load_or_create(&path).unwrap();
        assert_eq!(back.setup_download_bytes, Some(2_000_000_000));
        assert_eq!(back.setup_disk_bytes, Some(12_000_000_000));
        save(&path, &ShellConfig::fresh()).unwrap();
        let fresh = load_or_create(&path).unwrap();
        assert_eq!(fresh.setup_download_bytes, None);
        assert_eq!(fresh.setup_disk_bytes, None);
    }

    #[test]
    fn update_checks_are_on_unless_turned_off() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("shell.json");
        assert!(load_or_create(&path).unwrap().check_updates);
        // A shell.json from before the setting existed.
        fs::write(
            &path,
            r#"{"schema":1,"instance_id":"3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41"}"#,
        )
        .unwrap();
        let mut cfg = load_or_create(&path).unwrap();
        assert!(cfg.check_updates);
        cfg.check_updates = false;
        save(&path, &cfg).unwrap();
        assert!(!load_or_create(&path).unwrap().check_updates);
    }

    #[test]
    fn an_engine_update_nobody_here_knows_is_dropped_and_the_rest_kept() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("shell.json");
        let write = |update: &str| {
            fs::write(
                &path,
                format!(
                    r#"{{"schema":1,"instance_id":"3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41","port":1349,"engine_update":{update}}}"#
                ),
            )
            .unwrap();
            load_or_create(&path).unwrap()
        };
        assert_eq!(
            write(r#"{"phase":"cleanup","old":"2.4.0-r1"}"#).engine_update,
            Some(EngineUpdate::Cleanup {
                old: "2.4.0-r1".into()
            })
        );
        let cfg = write(r#"{"phase":"teleporting","to":"3.0.0-r1"}"#);
        assert_eq!(cfg.engine_update, None);
        assert_eq!(cfg.port, Some(1349));
    }

    #[test]
    fn a_bad_instance_id_is_refused_rather_than_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("shell.json");
        fs::write(
            &path,
            r#"{"schema":1,"instance_id":"3F1C7A52-9A4E-4B8E-8F1D-2C6B9E0A7D41"}"#,
        )
        .unwrap();
        assert_eq!(load_or_create(&path).unwrap_err().code, "config_invalid");
    }

    #[test]
    fn instance_ids_must_be_lowercase_v4() {
        assert!(valid_instance_id("3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41"));
        assert!(!valid_instance_id("3f1c7a52-9a4e-1b8e-8f1d-2c6b9e0a7d41"));
        assert!(!valid_instance_id("not-a-uuid"));
    }
}
