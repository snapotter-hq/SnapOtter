//! shell.json: what the shell keeps between launches (plan §1.4). Saved
//! atomically. Keys this version doesn't know are kept, so a newer shell's
//! fields survive a downgrade and Plans 4 to 6 can add their own.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};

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
    /// Why this file replaced a damaged one, until the supervisor has asked
    /// the backend which runtimes are installed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recovered: Option<String>,
    /// The analytics choice was lost with a damaged file. Analytics starts
    /// off and setup's checkbox unticked until the user chooses again.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub analytics_unknown: bool,
    /// The file these values replace could not be moved aside yet, so save
    /// has to do that before it writes.
    #[serde(skip)]
    pub original_in_place: bool,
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
            gpu: GpuMode::Auto,
            check_updates: true,
            setup_download_bytes: None,
            setup_disk_bytes: None,
            recovered: None,
            analytics_unknown: false,
            original_in_place: false,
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

/// A damaged file never stops the launch: it is set aside, and what still
/// reads in it carries over to its replacement.
pub fn load_or_create(path: &Path) -> Result<ShellConfig, ConfigError> {
    let bytes = match read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            let cfg = ShellConfig::fresh();
            save(path, &cfg).map_err(|e| ConfigError {
                code: "config_unwritable",
                detail: e.to_string(),
            })?;
            return Ok(cfg);
        }
        Err(e) => return Ok(recover(path, &[], &format!("unreadable: {e}"), set_aside)),
    };
    let why = match serde_json::from_slice::<ShellConfig>(&bytes) {
        Ok(cfg) if cfg.schema != 1 => format!("schema {}", cfg.schema),
        Ok(cfg) if !valid_instance_id(&cfg.instance_id) => "bad instance_id".into(),
        Ok(cfg) => return Ok(cfg),
        Err(e) => format!("invalid: {e}"),
    };
    Ok(recover(path, &bytes, &why, set_aside))
}

/// Tries for a second before calling the file unreadable: on Windows a virus
/// scanner can hold it for a moment.
fn read(path: &Path) -> io::Result<Vec<u8>> {
    let mut tries = 0;
    loop {
        match fs::read(path) {
            Err(e) if e.kind() != io::ErrorKind::NotFound && tries < 10 => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(100));
            }
            result => return result,
        }
    }
}

/// A failure to move or write a file is only noted. This launch then runs on
/// the values in memory, and a later save or the next launch tries again.
fn recover(
    path: &Path,
    bytes: &[u8],
    why: &str,
    aside: impl Fn(&Path) -> io::Result<PathBuf>,
) -> ShellConfig {
    let mut cfg = salvage(bytes);
    cfg.analytics_unknown = cfg.analytics_first_boot.is_none();
    match aside(path) {
        Ok(kept) => cfg.recovered = Some(format!("{why}; kept as {}", kept.display())),
        Err(e) => {
            cfg.recovered = Some(format!("{why}; setting it aside failed: {e}"));
            cfg.original_in_place = true;
            return cfg;
        }
    }
    if let Err(e) = save(path, &cfg) {
        if let Some(note) = &mut cfg.recovered {
            note.push_str(&format!("; writing a new one failed: {e}"));
        }
    }
    cfg
}

/// A fresh config with every field of the damaged one that reads on its own.
fn salvage(bytes: &[u8]) -> ShellConfig {
    let mut cfg = ShellConfig::fresh();
    let Ok(serde_json::Value::Object(old)) = serde_json::from_slice(bytes) else {
        return cfg;
    };
    for (key, value) in old {
        let Ok(serde_json::Value::Object(mut fields)) = serde_json::to_value(&cfg) else {
            break;
        };
        fields.insert(key, value);
        match serde_json::from_value::<ShellConfig>(fields.into()) {
            Ok(next) if next.schema == 1 && valid_instance_id(&next.instance_id) => cfg = next,
            _ => {}
        }
    }
    cfg
}

/// Whether nothing is at `path`, or an earlier save of `cfg`. A file that was
/// only locked at launch reads fine later, but has another instance id.
fn is_ours(path: &Path, cfg: &ShellConfig) -> io::Result<bool> {
    match fs::read(path) {
        Ok(b) => Ok(serde_json::from_slice::<ShellConfig>(&b)
            .is_ok_and(|on_disk| on_disk.schema == 1 && on_disk.instance_id == cfg.instance_id)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(true),
        Err(e) => Err(e),
    }
}

/// Names the damaged files share: shell.json.damaged, then -2, -3 and on.
pub const DAMAGED: &str = "shell.json.damaged";

fn set_aside(path: &Path) -> io::Result<PathBuf> {
    let first = path.with_file_name(DAMAGED);
    let mut kept = first.clone();
    let mut n = 2;
    while kept.symlink_metadata().is_ok() {
        kept = first.with_file_name(format!("{DAMAGED}-{n}"));
        n += 1;
    }
    fs::rename(path, &kept)?;
    Ok(kept)
}

pub fn save(path: &Path, cfg: &ShellConfig) -> io::Result<()> {
    if cfg.original_in_place && !is_ours(path, cfg)? {
        set_aside(path)?;
    }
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
    fs::rename(&tmp, path)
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

    const ID: &str = "3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41";

    fn load_damaged(content: &[u8]) -> (tempfile::TempDir, std::path::PathBuf, ShellConfig) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("shell.json");
        fs::write(&path, content).unwrap();
        let cfg = load_or_create(&path).unwrap();
        assert_eq!(
            fs::read(dir.path().join("shell.json.damaged")).unwrap(),
            content,
            "the damaged file is kept as it was"
        );
        (dir, path, cfg)
    }

    #[test]
    fn a_file_that_is_not_json_is_set_aside_and_replaced() {
        for content in [
            &b""[..],
            &b"\0\0\0\0\0\0\0\0"[..],
            &br#"{"schema":1,"instance_id":"3f1c7a52-9a4e-4b8e-8f"#[..],
            &b"\xff\xfe{}"[..],
            &b"[]"[..],
        ] {
            let (_dir, path, cfg) = load_damaged(content);
            assert!(valid_instance_id(&cfg.instance_id));
            assert_eq!(cfg.analytics_first_boot, None);
            // The next launch reads the replacement, not a fresh one.
            assert_eq!(load_or_create(&path).unwrap(), cfg);
        }
    }

    #[test]
    fn a_damaged_file_keeps_every_field_that_still_reads() {
        let (_dir, _path, cfg) = load_damaged(
            format!(
                r#"{{"schema":1,"instance_id":"{ID}","port":1349,"pg_port":"x","redis_port":70000,
                "analytics_first_boot":false,"installed_runtime":"2.4.0-r1","gpu":"sideways",
                "check_updates":false,"wsl":{{"distro":"SnapOtter"}}}}"#
            )
            .as_bytes(),
        );
        assert_eq!(cfg.instance_id, ID);
        assert_eq!(cfg.port, Some(1349));
        assert_eq!((cfg.pg_port, cfg.redis_port), (None, None));
        assert_eq!(cfg.analytics_first_boot, Some(false));
        assert_eq!(cfg.installed_runtime.as_deref(), Some("2.4.0-r1"));
        assert_eq!(cfg.gpu, GpuMode::Auto);
        assert!(!cfg.check_updates);
        assert_eq!(cfg.extra["wsl"]["distro"], "SnapOtter");
    }

    #[test]
    fn a_bad_instance_id_or_schema_costs_only_itself() {
        let (_dir, _path, cfg) = load_damaged(
            br#"{"schema":7,"instance_id":"3F1C7A52-9A4E-4B8E-8F1D-2C6B9E0A7D41","port":1349}"#,
        );
        assert_eq!(cfg.schema, 1);
        assert!(valid_instance_id(&cfg.instance_id));
        assert_eq!(cfg.port, Some(1349));
    }

    #[test]
    fn a_second_damaged_file_does_not_replace_the_first() {
        let (dir, path, _) = load_damaged(b"first");
        fs::write(&path, b"second").unwrap();
        load_or_create(&path).unwrap();
        let read = |name: &str| fs::read(dir.path().join(name)).unwrap();
        assert_eq!(read("shell.json.damaged"), b"first");
        assert_eq!(read("shell.json.damaged-2"), b"second");
    }

    #[test]
    fn a_file_that_cannot_be_moved_is_never_overwritten() {
        let whole = format!(r#"{{"schema":1,"instance_id":"{ID}","port":1349}}"#);
        // Damaged, and one that was only locked for the first read.
        for original in ["{ damaged", whole.as_str()] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("shell.json");
            fs::write(&path, original).unwrap();
            let locked = |_: &Path| Err(io::Error::from(io::ErrorKind::PermissionDenied));
            let mut cfg = recover(&path, &[], "unreadable", locked);
            assert_eq!(fs::read_to_string(&path).unwrap(), original);
            assert!(cfg.analytics_unknown);

            // The supervisor saves later, when the file can be moved again.
            cfg.port = Some(2000);
            save(&path, &cfg).unwrap();
            cfg.port = Some(3000);
            save(&path, &cfg).unwrap();
            let kept = dir.path().join(DAMAGED);
            assert_eq!(fs::read_to_string(kept).unwrap(), original);
            assert!(!dir.path().join(format!("{DAMAGED}-2")).exists());
            assert_eq!(load_or_create(&path).unwrap().port, Some(3000));
        }
    }

    #[test]
    fn something_unreadable_in_its_place_is_set_aside_too() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("shell.json");
        fs::create_dir(&path).unwrap();
        load_or_create(&path).unwrap();
        assert!(dir.path().join("shell.json.damaged").is_dir());
        assert!(path.is_file());
    }

    #[test]
    fn instance_ids_must_be_lowercase_v4() {
        assert!(valid_instance_id("3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41"));
        assert!(!valid_instance_id("3f1c7a52-9a4e-1b8e-8f1d-2c6b9e0a7d41"));
        assert!(!valid_instance_id("not-a-uuid"));
    }
}
