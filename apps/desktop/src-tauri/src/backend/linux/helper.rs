//! The AppImage's one-time sandbox permission (spec §4.4): pkexec runs
//! linux/install-sandbox.sh as root. Root can't read the AppImage's FUSE
//! mount, so the script and the bwrap are copied to a private directory
//! first, and the script checks the bwrap's sha256 before installing it.

use std::fs;
use std::io;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::backend::PrereqOutcome;

pub const SCRIPT: &str = include_str!("../../../linux/install-sandbox.sh");

pub struct Staged {
    pub dir: PathBuf,
    pub script: PathBuf,
    pub bwrap: PathBuf,
    pub sha256: String,
}

/// `base` is $XDG_RUNTIME_DIR (or the temp dir): user-private on systemd hosts.
pub fn stage(bundled_bwrap: &Path, base: &Path) -> io::Result<Staged> {
    let dir = base.join(format!("snapotter-helper-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir(&dir)?;
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
    let script = dir.join("install-sandbox.sh");
    fs::write(&script, SCRIPT)?;
    let bwrap = dir.join("bwrap");
    fs::copy(bundled_bwrap, &bwrap)?;
    fs::set_permissions(&bwrap, fs::Permissions::from_mode(0o755))?;
    let sha256 = crate::download::sha256_file(&bwrap)?;
    Ok(Staged {
        dir,
        script,
        bwrap,
        sha256,
    })
}

pub fn map_exit(code: Option<i32>) -> PrereqOutcome {
    match code {
        Some(0) => PrereqOutcome::Completed,
        // pkexec: 126 means the user dismissed the dialog, 127 not authorized
        // or no authentication agent.
        Some(126) => PrereqOutcome::Declined,
        Some(127) => PrereqOutcome::Failed {
            error_code: "pkexec_not_authorized".into(),
        },
        Some(3) => PrereqOutcome::Failed {
            error_code: "helper_checksum".into(),
        },
        Some(n) => PrereqOutcome::Failed {
            error_code: format!("helper_exit_{n}"),
        },
        None => PrereqOutcome::Failed {
            error_code: "helper_killed".into(),
        },
    }
}

fn staging_base() -> PathBuf {
    std::env::var_os("XDG_RUNTIME_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
}

fn pkexec(args: &[&std::ffi::OsStr]) -> PrereqOutcome {
    match Command::new("pkexec").args(args).status() {
        Ok(s) => map_exit(s.code()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => PrereqOutcome::Failed {
            error_code: "pkexec_missing".into(),
        },
        Err(_) => PrereqOutcome::Failed {
            error_code: "pkexec_failed".into(),
        },
    }
}

pub fn install(bundled_bwrap: &Path) -> PrereqOutcome {
    let staged = match stage(bundled_bwrap, &staging_base()) {
        Ok(s) => s,
        Err(_) => {
            return PrereqOutcome::Failed {
                error_code: "helper_stage_failed".into(),
            }
        }
    };
    let outcome = pkexec(&[
        "/bin/sh".as_ref(),
        staged.script.as_os_str(),
        "install".as_ref(),
        staged.bwrap.as_os_str(),
        staged.sha256.as_ref(),
    ]);
    let _ = fs::remove_dir_all(&staged.dir);
    outcome
}

pub fn remove() -> PrereqOutcome {
    let base = staging_base();
    let dir = base.join(format!("snapotter-helper-{}", std::process::id()));
    if fs::create_dir_all(&dir).is_err()
        || fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).is_err()
    {
        return PrereqOutcome::Failed {
            error_code: "helper_stage_failed".into(),
        };
    }
    let script = dir.join("install-sandbox.sh");
    if fs::write(&script, SCRIPT).is_err() {
        return PrereqOutcome::Failed {
            error_code: "helper_stage_failed".into(),
        };
    }
    let outcome = pkexec(&["/bin/sh".as_ref(), script.as_os_str(), "remove".as_ref()]);
    let _ = fs::remove_dir_all(&dir);
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkexec_exit_codes_map_to_prereq_outcomes() {
        assert_eq!(map_exit(Some(0)), PrereqOutcome::Completed);
        assert_eq!(map_exit(Some(126)), PrereqOutcome::Declined);
        assert_eq!(
            map_exit(Some(127)),
            PrereqOutcome::Failed {
                error_code: "pkexec_not_authorized".into()
            }
        );
        assert_eq!(
            map_exit(Some(3)),
            PrereqOutcome::Failed {
                error_code: "helper_checksum".into()
            }
        );
        assert_eq!(
            map_exit(Some(9)),
            PrereqOutcome::Failed {
                error_code: "helper_exit_9".into()
            }
        );
        assert_eq!(
            map_exit(None),
            PrereqOutcome::Failed {
                error_code: "helper_killed".into()
            }
        );
    }

    #[test]
    fn staging_copies_the_script_and_bwrap_privately() {
        let dir = tempfile::tempdir().unwrap();
        let fake = dir.path().join("bwrap");
        std::fs::write(&fake, b"not really bwrap").unwrap();
        let staged = stage(&fake, dir.path()).unwrap();
        assert_eq!(
            std::fs::metadata(&staged.dir).unwrap().permissions().mode() & 0o777,
            0o700
        );
        assert_eq!(std::fs::read(&staged.bwrap).unwrap(), b"not really bwrap");
        assert!(std::fs::read_to_string(&staged.script)
            .unwrap()
            .starts_with("#!/bin/sh"));
        assert_eq!(staged.sha256, crate::download::sha256_file(&fake).unwrap());
    }
}
