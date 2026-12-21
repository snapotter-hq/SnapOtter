//! The AppImage's one-time sandbox permission (spec §4.4): pkexec runs
//! linux/install-sandbox.sh as root. The script goes to `/bin/sh -s` on
//! stdin, never as a file a user-owned process could swap after consent.
//! Root can't read the AppImage's FUSE mount, so the bwrap is copied to a
//! private directory first; the script copies it once more into a root-owned
//! directory, checks that copy's sha256, and installs only that copy.

use std::ffi::OsStr;
use std::fs;
use std::io::{self, Write};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::time::Duration;

use crate::backend::PrereqOutcome;

pub const SCRIPT: &str = include_str!("../../../linux/install-sandbox.sh");
/// By absolute path: a PATH entry the user controls must not pick it.
pub const PKEXEC: &str = "/usr/bin/pkexec";

pub struct Staged {
    pub dir: PathBuf,
    pub bwrap: PathBuf,
    pub sha256: String,
}

/// `base` is $XDG_RUNTIME_DIR (or the temp dir): user-private on systemd hosts.
pub fn stage(bundled_bwrap: &Path, base: &Path) -> io::Result<Staged> {
    let dir = base.join(format!("snapotter-helper-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir(&dir)?;
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
    let bwrap = dir.join("bwrap");
    fs::copy(bundled_bwrap, &bwrap)?;
    fs::set_permissions(&bwrap, fs::Permissions::from_mode(0o755))?;
    let sha256 = crate::download::sha256_file(&bwrap)?;
    Ok(Staged { dir, bwrap, sha256 })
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
        Some(4) => PrereqOutcome::Failed {
            error_code: "helper_bad_source".into(),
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

/// `pkexec /bin/sh -s -- <args>`; the caller writes SCRIPT to its stdin.
pub fn command(args: &[&OsStr]) -> Command {
    let mut c = Command::new(PKEXEC);
    c.args(["/bin/sh", "-s", "--"])
        .args(args)
        .stdin(Stdio::piped());
    c
}

/// Waits for `child`, polling `cancelled`. On a cancel it kills the child
/// and returns None. pkexec's real uid is still ours while its password
/// dialog is up, so the kill lands there; once it has become root the kill
/// fails and the short script finishes on its own.
pub fn wait_cancellable(
    child: &mut Child,
    cancelled: &dyn Fn() -> bool,
) -> io::Result<Option<ExitStatus>> {
    loop {
        if let Some(status) = child.try_wait()? {
            return Ok(Some(status));
        }
        if cancelled() {
            let _ = child.kill();
            let _ = child.wait();
            return Ok(None);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn pkexec(args: &[&OsStr], cancelled: &dyn Fn() -> bool) -> PrereqOutcome {
    let mut child = match command(args).spawn() {
        Ok(c) => c,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return PrereqOutcome::Failed {
                error_code: "pkexec_missing".into(),
            }
        }
        Err(_) => {
            return PrereqOutcome::Failed {
                error_code: "pkexec_failed".into(),
            }
        }
    };
    // A dismissed dialog closes the pipe before the shell reads it; the exit
    // code still says what happened, so a failed write is not the error.
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(SCRIPT.as_bytes());
    }
    match wait_cancellable(&mut child, cancelled) {
        Ok(Some(s)) => map_exit(s.code()),
        Ok(None) => PrereqOutcome::Failed {
            error_code: "cancelled".into(),
        },
        Err(_) => PrereqOutcome::Failed {
            error_code: "pkexec_failed".into(),
        },
    }
}

/// `cancelled` is the shell quitting while the password dialog is up.
pub fn install(bundled_bwrap: &Path, cancelled: &dyn Fn() -> bool) -> PrereqOutcome {
    let staged = match stage(bundled_bwrap, &staging_base()) {
        Ok(s) => s,
        Err(_) => {
            return PrereqOutcome::Failed {
                error_code: "helper_stage_failed".into(),
            }
        }
    };
    let outcome = pkexec(
        &[
            "install".as_ref(),
            staged.bwrap.as_os_str(),
            staged.sha256.as_ref(),
        ],
        cancelled,
    );
    let _ = fs::remove_dir_all(&staged.dir);
    outcome
}

/// `--remove-sandbox-helper`: run from a terminal, nothing to cancel it.
pub fn remove() -> PrereqOutcome {
    pkexec(&["remove".as_ref()], &|| false)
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
    fn staging_copies_only_the_bwrap_privately() {
        let dir = tempfile::tempdir().unwrap();
        let fake = dir.path().join("bwrap");
        std::fs::write(&fake, b"not really bwrap").unwrap();
        let staged = stage(&fake, dir.path()).unwrap();
        assert_eq!(
            std::fs::metadata(&staged.dir).unwrap().permissions().mode() & 0o777,
            0o700
        );
        assert_eq!(std::fs::read(&staged.bwrap).unwrap(), b"not really bwrap");
        assert_eq!(std::fs::read_dir(&staged.dir).unwrap().count(), 1);
        assert_eq!(staged.sha256, crate::download::sha256_file(&fake).unwrap());
    }

    #[test]
    fn a_cancel_kills_a_helper_still_waiting_for_its_password() {
        let mut child = Command::new("sleep").arg("30").spawn().unwrap();
        let started = std::time::Instant::now();
        let flag = std::sync::atomic::AtomicBool::new(false);
        std::thread::scope(|s| {
            s.spawn(|| {
                std::thread::sleep(Duration::from_millis(200));
                flag.store(true, std::sync::atomic::Ordering::SeqCst);
            });
            let got = wait_cancellable(&mut child, &|| {
                flag.load(std::sync::atomic::Ordering::SeqCst)
            })
            .unwrap();
            assert_eq!(got, None);
        });
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(child.try_wait().unwrap().is_some(), "the child is reaped");
        let mut quick = Command::new("sh").args(["-c", "exit 7"]).spawn().unwrap();
        let got = wait_cancellable(&mut quick, &|| false).unwrap().unwrap();
        assert_eq!(got.code(), Some(7));
    }

    #[test]
    fn pkexec_runs_by_absolute_path_with_the_script_on_stdin() {
        let c = command(&["install".as_ref(), "/run/x/bwrap".as_ref(), "ab12".as_ref()]);
        assert_eq!(c.get_program(), PKEXEC);
        assert_eq!(PKEXEC, "/usr/bin/pkexec");
        let args: Vec<&OsStr> = c.get_args().collect();
        let want: Vec<&OsStr> = ["/bin/sh", "-s", "--", "install", "/run/x/bwrap", "ab12"]
            .iter()
            .map(OsStr::new)
            .collect();
        assert_eq!(args, want);
        assert!(!args.iter().any(|a| a.to_string_lossy().ends_with(".sh")));
        let remove = command(&["remove".as_ref()]);
        let args: Vec<&OsStr> = remove.get_args().collect();
        assert_eq!(args, ["/bin/sh", "-s", "--", "remove"].map(OsStr::new));
    }

    /// Runs the helper's functions without its last line (`main "$@"`), then
    /// `body`, under /bin/sh (dash on Ubuntu). Returns (exit code, stderr).
    fn run_functions(dir: &Path, body: &str) -> (Option<i32>, String) {
        let last = "main \"$@\" </dev/null\n";
        assert!(
            SCRIPT.ends_with(last),
            "the script must end by calling main"
        );
        let script = dir.join("t.sh");
        fs::write(
            &script,
            format!("{}{body}\n", &SCRIPT[..SCRIPT.len() - last.len()]),
        )
        .unwrap();
        let out = Command::new("/bin/sh").arg(&script).output().unwrap();
        (
            out.status.code(),
            String::from_utf8_lossy(&out.stderr).into_owned(),
        )
    }

    fn sha_hex(b: &[u8]) -> String {
        hex::encode(<sha2::Sha256 as sha2::Digest>::digest(b))
    }

    #[test]
    fn the_script_read_from_stdin_runs_and_refuses_unknown_commands() {
        let mut child = Command::new("/bin/sh")
            .args(["-s", "--", "bogus"])
            .stdin(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(SCRIPT.as_bytes())
            .unwrap();
        let out = child.wait_with_output().unwrap();
        assert_eq!(out.status.code(), Some(2));
        assert!(String::from_utf8_lossy(&out.stderr).contains("usage:"));
    }

    #[test]
    fn a_symlinked_source_is_refused_before_anything_is_copied() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real");
        fs::write(&real, b"bwrap").unwrap();
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        let into = dir.path().join("into");
        fs::create_dir(&into).unwrap();
        let (code, err) = run_functions(
            dir.path(),
            &format!(
                "copy_verified '{}' '{}' '{}'",
                link.display(),
                sha_hex(b"bwrap"),
                into.display()
            ),
        );
        assert_eq!(code, Some(4), "{err}");
        assert_eq!(
            map_exit(code),
            PrereqOutcome::Failed {
                error_code: "helper_bad_source".into()
            }
        );
        assert_eq!(fs::read_dir(&into).unwrap().count(), 0);
        let (code, _) = run_functions(
            dir.path(),
            &format!(
                "copy_verified '{}' x '{}'",
                dir.path().display(),
                into.display()
            ),
        );
        assert_eq!(code, Some(4), "a directory is not a regular file");
    }

    #[test]
    fn a_checksum_mismatch_installs_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("bwrap");
        fs::write(&src, b"evil").unwrap();
        let dest = dir.path().join("dest");
        let (code, err) = run_functions(
            dir.path(),
            &format!(
                "{}\ndo_install '{}' '{}'",
                stubs(dir.path(), &dest),
                src.display(),
                sha_hex(b"bwrap")
            ),
        );
        assert_eq!(code, Some(3), "{err}");
        assert!(!dest.join("bwrap").exists());
    }

    /// Shell functions that stand in for root-only commands, and a dest dir
    /// and profile path under `dir`.
    fn stubs(dir: &Path, dest: &Path) -> String {
        format!(
            r#"DEST_DIR='{dest}'
PROFILE='{profile}'
apparmor_on() {{ false; }}
install() {{
  mkdir_only=
  while :; do
    case "$1" in
      -d) mkdir_only=1; shift ;;
      -o|-g|-m) shift 2 ;;
      *) break ;;
    esac
  done
  if [ -n "$mkdir_only" ]; then mkdir -p "$1"; else cp "$1" "$2"; fi
}}"#,
            dest = dest.display(),
            profile = dir.join("profile").display()
        )
    }

    #[test]
    fn a_source_swapped_after_the_hash_is_never_installed() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("bwrap");
        fs::write(&src, b"good bwrap").unwrap();
        let dest = dir.path().join("dest");
        // The hash runs, then the user-owned source is replaced before the
        // install step: what lands must still be the bytes that were hashed.
        let body = format!(
            "{}\napparmor_on() {{ true; }}\napparmor_parser() {{ return 0; }}\nsha256sum() {{ command sha256sum \"$@\"; printf evil > '{src}'; }}\ndo_install '{src}' '{sha}'",
            stubs(dir.path(), &dest),
            src = src.display(),
            sha = sha_hex(b"good bwrap")
        );
        let (code, err) = run_functions(dir.path(), &body);
        assert_eq!(code, Some(0), "{err}");
        assert_eq!(fs::read(&src).unwrap(), b"evil", "the swap happened");
        assert_eq!(fs::read(dest.join("bwrap")).unwrap(), b"good bwrap");
        assert!(dir.path().join("profile").exists());
    }

    #[test]
    fn an_older_apparmor_installs_bwrap_without_writing_the_profile() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("bwrap");
        fs::write(&src, b"good bwrap").unwrap();
        let dest = dir.path().join("dest");
        // Ubuntu 22.04 and Debian 12 have apparmor_parser 3.0, which rejects
        // abi 4.0 and the userns rule; bwrap still works there without it.
        let body = format!(
            "{}\napparmor_on() {{ true; }}\napparmor_parser() {{ return 1; }}\ndo_install '{}' '{}'",
            stubs(dir.path(), &dest),
            src.display(),
            sha_hex(b"good bwrap")
        );
        let (code, err) = run_functions(dir.path(), &body);
        assert_eq!(code, Some(0), "{err}");
        assert!(dest.join("bwrap").exists());
        assert!(!dir.path().join("profile").exists());
        assert!(!dir.path().join("profile.new").exists());
    }
}
