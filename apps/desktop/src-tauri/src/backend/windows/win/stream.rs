//! Streaming tars into the distro through wsl.exe's stdin (spec 4.2 Install
//! step 3). The Rust zstd decoder feeds plain tar, so zstd never reaches WSL.

use crate::backend::windows::cli::RealWsl;
use crate::backend::windows::distro::{Distro, LOCK_BUSY};
use std::io::{Read, Write};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

/// extract.sh's exit statuses (wsl-launcher/rootfs/opt/launcher/extract.sh).
const BAD_USAGE: i32 = 64;
const NOT_A_RUNTIME: i32 = 65;
const ALREADY_INSTALLED: i32 = 73;

/// After the last byte, extract.sh still moves the tree, syncs 7 GB and
/// sizes it. After a cancel, tar only has to notice the EOF.
const FINISH_TIMEOUT: Duration = Duration::from_secs(30 * 60);
const CANCEL_TIMEOUT: Duration = Duration::from_secs(120);

/// remove.sh waits for extract.sh's lock: 30 tries 2 s apart.
const DISCARD_TRIES: u32 = 30;
const DISCARD_WAIT: Duration = Duration::from_secs(2);

#[derive(Debug)]
pub enum StreamError {
    AlreadyInstalled,
    NotARuntime(String),
    /// `on_bytes` returned false. `cleanup` is set when the partial tree
    /// could not be removed (the next install of that version replaces it).
    Cancelled {
        cleanup: Option<String>,
    },
    Failed {
        status: Option<i32>,
        stderr_tail: String,
    },
    Io(std::io::Error),
}

impl std::fmt::Display for StreamError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::AlreadyInstalled => write!(f, "runtime already installed"),
            Self::NotARuntime(m) => write!(f, "not a SnapOtter runtime: {m}"),
            Self::Cancelled { cleanup: None } => write!(f, "cancelled"),
            Self::Cancelled { cleanup: Some(e) } => write!(f, "cancelled; cleanup failed: {e}"),
            Self::Failed {
                status,
                stderr_tail,
            } => write!(f, "exit {status:?}: {stderr_tail}"),
            Self::Io(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for StreamError {}

fn tail(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let lines: Vec<&str> = text.lines().rev().take(5).collect();
    lines.into_iter().rev().collect::<Vec<_>>().join("\n")
}

/// How the copy into the child's stdin ended.
#[derive(Debug)]
enum Fed {
    All,
    Cancelled,
    /// Our side failed: the zstd stream or the file is bad.
    ReadFailed(std::io::Error),
    /// The far side stopped reading; its exit status says why.
    WriteFailed,
}

fn feed(input: &mut dyn Read, sink: &mut dyn Write, on_bytes: &mut dyn FnMut(u64) -> bool) -> Fed {
    let mut buf = vec![0u8; 1 << 20];
    let mut copied = 0u64;
    loop {
        let n = match input.read(&mut buf) {
            Ok(0) => return Fed::All,
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Fed::ReadFailed(e),
        };
        if sink.write_all(&buf[..n]).is_err() {
            return Fed::WriteFailed;
        }
        copied += n as u64;
        if !on_bytes(copied) {
            return Fed::Cancelled;
        }
    }
}

fn wait_bounded(child: &mut Child, timeout: Duration) -> std::io::Result<Option<i32>> {
    let deadline = Instant::now() + timeout;
    loop {
        if let Some(status) = child.try_wait()? {
            return Ok(status.code());
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                format!("no exit within {} s, killed", timeout.as_secs()),
            ));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// Whether a run that ended this way may have left a tree behind that only
/// remove.sh can take away. Never after "already installed" (that tree is a
/// good install), "busy" (another install owns the partial tree) or a bad
/// argument (extract.sh created nothing).
fn needs_discard(fed: &Fed, status: Option<i32>) -> bool {
    match status {
        Some(ALREADY_INSTALLED | LOCK_BUSY | BAD_USAGE) => false,
        // A cut-short tar can end on a block boundary and pass, so a cancel
        // or a read error is discarded even when extract.sh says 0.
        Some(0) => matches!(fed, Fed::Cancelled | Fed::ReadFailed(_)),
        _ => true,
    }
}

fn verdict(fed: Fed, status: Option<i32>, stderr: &[u8]) -> Result<(), StreamError> {
    match (status, fed) {
        (Some(ALREADY_INSTALLED), _) => Err(StreamError::AlreadyInstalled),
        (_, Fed::Cancelled) => Err(StreamError::Cancelled { cleanup: None }),
        (_, Fed::ReadFailed(e)) => Err(StreamError::Io(e)),
        // tar stops at the end-of-archive blocks and may leave padding
        // unread, so a write error after a clean exit is still a success.
        (Some(0), _) => Ok(()),
        (Some(NOT_A_RUNTIME), _) => Err(StreamError::NotARuntime(tail(stderr))),
        (status, _) => Err(StreamError::Failed {
            status,
            stderr_tail: tail(stderr),
        }),
    }
}

/// Pipe `input` into `cmd`, wait, and clean up through `discard` when the
/// run may have left a partial or truncated tree.
fn stream_into(
    mut cmd: Command,
    input: &mut dyn Read,
    on_bytes: &mut dyn FnMut(u64) -> bool,
    discard: &dyn Fn() -> Result<(), String>,
) -> Result<(), StreamError> {
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(StreamError::Io)?;
    let mut out = child.stdout.take().expect("piped stdout");
    let mut err = child.stderr.take().expect("piped stderr");
    // extract.sh prints its installed size on stdout; nothing reads it, but
    // the pipe must be drained so the script never blocks on it.
    let out_reader = std::thread::spawn(move || {
        let _ = std::io::copy(&mut out, &mut std::io::sink());
    });
    let err_reader = std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = err.read_to_end(&mut b);
        b
    });
    let mut stdin = child.stdin.take().expect("piped stdin");
    let fed = feed(input, &mut stdin, on_bytes);
    // The EOF tells tar the input is over, a cut-short one included.
    drop(stdin);
    let timeout = match fed {
        Fed::All | Fed::WriteFailed => FINISH_TIMEOUT,
        Fed::Cancelled | Fed::ReadFailed(_) => CANCEL_TIMEOUT,
    };
    let waited = wait_bounded(&mut child, timeout);
    let _ = out_reader.join();
    let stderr = err_reader.join().unwrap_or_default();
    let status = match waited {
        Ok(status) => status,
        Err(e) => {
            let cleanup = discard().err();
            return Err(match fed {
                Fed::Cancelled => StreamError::Cancelled { cleanup },
                _ => StreamError::Io(e),
            });
        }
    };
    let cleanup = if needs_discard(&fed, status) {
        discard().err()
    } else {
        None
    };
    match (verdict(fed, status, &stderr), cleanup) {
        (Err(StreamError::Cancelled { .. }), cleanup) => Err(StreamError::Cancelled { cleanup }),
        (
            Err(StreamError::Failed {
                status,
                stderr_tail,
            }),
            Some(c),
        ) => Err(StreamError::Failed {
            status,
            stderr_tail: format!("{stderr_tail}\ncleanup failed: {c}"),
        }),
        (result, _) => result,
    }
}

fn in_distro(distro: &str, cmd: &[&str]) -> Command {
    let mut args = vec!["-d", distro, "-u", "root", "--"];
    args.extend_from_slice(cmd);
    RealWsl::command(&args)
}

/// Unpack a runtime tar into `/runtimes/<version>` in `distro`. `on_bytes`
/// gets the bytes sent so far; false cancels, and what the cancel left in
/// the distro is removed before this returns.
pub fn extract(
    distro: &str,
    version: &str,
    tar: &mut dyn Read,
    on_bytes: &mut dyn FnMut(u64) -> bool,
) -> Result<(), StreamError> {
    let cli = RealWsl;
    let d = Distro::named(&cli, distro);
    let discard = || {
        d.discard_install(version, DISCARD_TRIES, DISCARD_WAIT, &std::thread::sleep)
            .map_err(|e| e.to_string())
    };
    stream_into(
        in_distro(distro, &["/opt/launcher/extract.sh", version]),
        tar,
        on_bytes,
        &discard,
    )
}

/// Refresh the launcher scripts and wsl.conf from the tar bundled with this
/// shell. The caller terminates the distro afterwards so wsl.conf reloads.
pub fn update_launcher(distro: &str, launcher_tar: &mut dyn Read) -> Result<(), StreamError> {
    // Only to keep the guard: update never names a user distro either.
    let _ = Distro::named(&RealWsl, distro);
    stream_into(
        in_distro(
            distro,
            &[
                "tar",
                "-x",
                "-p",
                "-f",
                "-",
                "-C",
                "/",
                "opt/launcher",
                "etc/wsl.conf",
            ],
        ),
        launcher_tar,
        &mut |_| true,
        &|| Ok(()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    /// A child that reads all of stdin, then exits with `code`.
    fn drain_then_exit(code: i32) -> Command {
        let mut c = Command::new("powershell.exe");
        c.args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            &format!("[Console]::OpenStandardInput().CopyTo([IO.Stream]::Null); exit {code}"),
        ]);
        c
    }

    /// A child that never reads stdin.
    fn exit_now(code: i32) -> Command {
        let mut c = Command::new("cmd.exe");
        c.args(["/C", &format!("echo boom 1>&2 & exit {code}")]);
        c
    }

    fn bytes(n: usize) -> std::io::Cursor<Vec<u8>> {
        std::io::Cursor::new(vec![7u8; n])
    }

    struct Broken;
    impl Read for Broken {
        fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
            Err(std::io::Error::other("bad zstd frame"))
        }
    }

    #[test]
    fn a_full_copy_reports_progress_and_needs_no_cleanup() {
        let seen = Cell::new(0u64);
        let discarded = Cell::new(0);
        stream_into(
            drain_then_exit(0),
            &mut bytes(3 << 20),
            &mut |n| {
                seen.set(n);
                true
            },
            &|| {
                discarded.set(discarded.get() + 1);
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(seen.get(), 3 << 20);
        assert_eq!(discarded.get(), 0);
    }

    #[test]
    fn a_cancel_stops_early_and_discards() {
        let calls = Cell::new(0);
        let discarded = Cell::new(0);
        let err = stream_into(
            drain_then_exit(0),
            &mut bytes(8 << 20),
            &mut |_| {
                calls.set(calls.get() + 1);
                false
            },
            &|| {
                discarded.set(discarded.get() + 1);
                Ok(())
            },
        )
        .unwrap_err();
        assert!(
            matches!(err, StreamError::Cancelled { cleanup: None }),
            "{err}"
        );
        assert_eq!(calls.get(), 1);
        assert_eq!(discarded.get(), 1);
    }

    #[test]
    fn a_failed_cleanup_after_a_cancel_is_reported() {
        let err = stream_into(
            drain_then_exit(74),
            &mut bytes(2 << 20),
            &mut |_| false,
            &|| Err("remove.sh: an install is running".into()),
        )
        .unwrap_err();
        match err {
            StreamError::Cancelled { cleanup: Some(c) } => {
                assert!(c.contains("install is running"))
            }
            other => panic!("{other}"),
        }
    }

    #[test]
    fn exit_statuses_map_to_errors() {
        let no_cleanup = || -> Result<(), String> { panic!("must not discard") };
        let err = stream_into(
            exit_now(73),
            &mut bytes(4 << 20),
            &mut |_| true,
            &no_cleanup,
        )
        .unwrap_err();
        assert!(matches!(err, StreamError::AlreadyInstalled), "{err}");
        let err = stream_into(
            exit_now(75),
            &mut bytes(4 << 20),
            &mut |_| true,
            &no_cleanup,
        )
        .unwrap_err();
        assert!(
            matches!(
                err,
                StreamError::Failed {
                    status: Some(75),
                    ..
                }
            ),
            "{err}"
        );

        let discarded = Cell::new(0);
        let count = || {
            discarded.set(discarded.get() + 1);
            Ok(())
        };
        let err =
            stream_into(exit_now(65), &mut bytes(4 << 20), &mut |_| true, &count).unwrap_err();
        match err {
            StreamError::NotARuntime(m) => assert!(m.contains("boom"), "{m}"),
            other => panic!("{other}"),
        }
        let err =
            stream_into(exit_now(74), &mut bytes(4 << 20), &mut |_| true, &count).unwrap_err();
        assert!(
            matches!(
                err,
                StreamError::Failed {
                    status: Some(74),
                    ..
                }
            ),
            "{err}"
        );
        assert_eq!(discarded.get(), 2);
    }

    #[test]
    fn a_read_error_discards_even_when_tar_was_happy() {
        let discarded = Cell::new(0);
        let err = stream_into(drain_then_exit(0), &mut Broken, &mut |_| true, &|| {
            discarded.set(discarded.get() + 1);
            Ok(())
        })
        .unwrap_err();
        assert!(matches!(err, StreamError::Io(_)), "{err}");
        assert_eq!(discarded.get(), 1);
    }

    #[test]
    fn unread_padding_after_a_clean_exit_is_success() {
        assert!(verdict(Fed::WriteFailed, Some(0), b"").is_ok());
        assert!(!needs_discard(&Fed::WriteFailed, Some(0)));
        assert!(!needs_discard(&Fed::All, Some(0)));
        assert!(needs_discard(&Fed::Cancelled, Some(0)));
        assert!(needs_discard(&Fed::All, None));
        assert!(!needs_discard(&Fed::Cancelled, Some(LOCK_BUSY)));
    }

    #[test]
    fn tail_keeps_the_last_five_lines() {
        assert_eq!(tail(b"1\n2\n3\n4\n5\n6\n7\n"), "3\n4\n5\n6\n7");
    }
}

#[cfg(test)]
mod it {
    //! Run on windows only, with test-slot@windows held:
    //!   SNAPOTTER_IT_LAUNCHER_TAR=<path> SNAPOTTER_IT_FAKE_RUNTIME_TAR=<path>
    //!   cargo test backend::windows::win::stream::it -- --ignored --test-threads=1
    use super::*;
    use crate::backend::windows::cli::{RealWsl, WslCli};
    use crate::backend::windows::distro::Distro;

    const NAME: &str = "SoPlan5It";

    #[test]
    #[ignore]
    fn import_extract_status_remove_unregister() {
        let launcher = std::env::var("SNAPOTTER_IT_LAUNCHER_TAR").unwrap();
        let fake = std::env::var("SNAPOTTER_IT_FAKE_RUNTIME_TAR").unwrap();
        let cli = RealWsl;
        let d = Distro::named(&cli, NAME);
        let _ = d.unregister();
        let dir = std::env::temp_dir().join("so-plan5-it");
        let _ = std::fs::remove_dir_all(&dir);
        d.import(&dir, std::path::Path::new(&launcher)).unwrap();
        assert!(d.exists().unwrap());

        // A cancel halfway leaves nothing installed and no partial tree.
        let mut file = std::fs::File::open(&fake).unwrap();
        let err = extract(NAME, "0.0.9-r1", &mut file, &mut |n| n < 1_000_000).unwrap_err();
        assert!(
            matches!(err, StreamError::Cancelled { cleanup: None }),
            "{err}"
        );
        assert!(d.status().unwrap().installed.is_empty());
        let out = cli
            .run(
                &["-d", NAME, "-u", "root", "--", "ls", "-A", "/runtimes"],
                None,
                Duration::from_secs(60),
            )
            .unwrap();
        assert_eq!(out.stdout.trim(), "", "left behind: {}", out.stdout);

        let mut file = std::fs::File::open(&fake).unwrap();
        let mut seen = 0;
        extract(NAME, "0.0.9-r1", &mut file, &mut |n| {
            seen = n;
            true
        })
        .unwrap();
        assert!(seen > 1_000_000);
        let s = d.status().unwrap();
        assert_eq!(s.installed, vec!["0.0.9-r1".to_string()]);
        assert!(!s.running);
        let mut again = std::fs::File::open(&fake).unwrap();
        assert!(matches!(
            extract(NAME, "0.0.9-r1", &mut again, &mut |_| true),
            Err(StreamError::AlreadyInstalled)
        ));
        assert_eq!(d.status().unwrap().installed, vec!["0.0.9-r1".to_string()]);
        let mut tar = std::fs::File::open(&launcher).unwrap();
        update_launcher(NAME, &mut tar).unwrap();
        assert_eq!(
            d.status().unwrap().launcher,
            crate::backend::windows::LAUNCHER_VERSION
        );
        d.remove_runtime("0.0.9-r1").unwrap();
        assert!(d.status().unwrap().installed.is_empty());
        d.terminate().unwrap();
        d.unregister().unwrap();
        assert!(!d.exists().unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
