//! The one change SnapOtter makes to the user's .wslconfig, and only after
//! the user consents on the memory card (spec 4.2 Memory): `memory=` under
//! [wsl2], with a backup, then `wsl --shutdown` so it applies. That stops the
//! user's other distros and Docker Desktop for a moment, which the card says.

use crate::backend::windows::wslconfig::set_wsl2_memory;
use std::path::{Path, PathBuf};

pub fn wslconfig_path() -> PathBuf {
    #[cfg(feature = "fleet-test")]
    if let Some(p) = crate::backend::windows::test_hooks::wslconfig_override() {
        return p;
    }
    let home = std::env::var_os("USERPROFILE").unwrap_or_default();
    PathBuf::from(home).join(".wslconfig")
}

/// Errors are fixed snake_case codes (they become telemetry's error_code).
pub fn apply(gb: u32) -> Result<PathBuf, String> {
    if !(1..=64).contains(&gb) {
        return Err("bad_memory_value".into());
    }
    let path = wslconfig_path();
    let old = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        // Never overwrite a file we couldn't read (it may not be UTF-8).
        Err(_) => return Err("read_failed".into()),
    };
    if path.exists() {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let backup = path.with_file_name(format!(".wslconfig.snapotter-{stamp}.bak"));
        std::fs::copy(&path, &backup).map_err(|_| "backup_failed".to_string())?;
    }
    std::fs::write(&path, set_wsl2_memory(&old, gb)).map_err(|_| "write_failed".to_string())?;
    shutdown_wsl(&path)?;
    Ok(path)
}

#[cfg(feature = "fleet-test")]
fn shutdown_wsl(config: &Path) -> Result<(), String> {
    // Never on the fleet: it would stop the laptop's test distros.
    let dir = config.parent().map(PathBuf::from).unwrap_or_default();
    crate::backend::windows::test_hooks::write_marker(
        &dir,
        crate::backend::windows::test_hooks::SHUTDOWN_MARKER,
    );
    Ok(())
}

#[cfg(not(feature = "fleet-test"))]
fn shutdown_wsl(_config: &Path) -> Result<(), String> {
    use crate::backend::windows::cli::{RealWsl, WslCli};
    let out = RealWsl
        .run(&["--shutdown"], None, std::time::Duration::from_secs(120))
        .map_err(|_| "shutdown_failed".to_string())?;
    if out.success() {
        Ok(())
    } else {
        Err("shutdown_failed".into())
    }
}

#[cfg(all(test, feature = "fleet-test"))]
mod tests {
    //! Windows only (win/ builds nowhere else); the fleet-test feature keeps
    //! them off the real .wslconfig and away from wsl --shutdown. One test,
    //! because the override is process-wide.
    use super::*;
    use crate::backend::windows::test_hooks::{SHUTDOWN_MARKER, WSLCONFIG_PATH};

    #[test]
    fn apply_backs_up_writes_and_marks_the_shutdown() {
        let dir = tempfile::tempdir().unwrap();
        let cfg = dir.path().join(".wslconfig");
        std::env::set_var(WSLCONFIG_PATH, &cfg);
        assert_eq!(apply(0), Err("bad_memory_value".into()));

        assert_eq!(apply(6).unwrap(), cfg);
        assert!(std::fs::read_to_string(&cfg)
            .unwrap()
            .contains("memory=6GB"));
        assert!(dir.path().join(SHUTDOWN_MARKER).exists());
        // No file before, so nothing to back up.
        let backups = |d: &Path| {
            std::fs::read_dir(d)
                .unwrap()
                .filter(|e| {
                    e.as_ref()
                        .unwrap()
                        .file_name()
                        .to_string_lossy()
                        .ends_with(".bak")
                })
                .count()
        };
        assert_eq!(backups(dir.path()), 0);

        std::fs::write(&cfg, "[wsl2]\nprocessors=4\n").unwrap();
        apply(5).unwrap();
        let text = std::fs::read_to_string(&cfg).unwrap();
        assert!(
            text.contains("processors=4") && text.contains("memory=5GB"),
            "{text}"
        );
        assert_eq!(backups(dir.path()), 1);
        std::env::remove_var(WSLCONFIG_PATH);
    }
}
