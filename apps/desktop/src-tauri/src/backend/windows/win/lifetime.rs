//! The wsl.exe process that runs boot.sh for the runtime's whole life (spec
//! 4.2 Boot, Lifetime, Shutdown). The order of things is in runtime_life.rs.
//!
//! The shell keeps the wsl.exe child and its stdin open while the runtime
//! runs: WSL stops idle distros within seconds otherwise. A normal quit asks
//! first with stop.sh, then closes that stdin. Dropping the handle closes
//! stdin too and starts a stop.sh of its own, in case the job kills wsl.exe
//! before boot.sh is done. If the shell dies, the Job Object kills wsl.exe
//! and boot.sh stops the runtime; the next start stops whatever a boot.sh
//! killed inside the distro left.

use super::job::Job;
use crate::backend::windows::cli::RealWsl;
use crate::backend::windows::runtime_life::{self, BootProcess, Recovery, Runtime, Timing};
use crate::backend::windows::runtime_log::CappedLog;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub use crate::backend::windows::runtime_life::StopOutcome;

type Log = Arc<Mutex<CappedLog>>;

/// How long a dropped handle's wsl.exe may keep running while boot.sh stops
/// the runtime and logs it; then the job kills it.
const ABANDON_WAIT: Duration = Duration::from_secs(30);

pub struct WslBoot {
    distro: String,
    // None once `abandon` handed it to its reaper thread.
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    job: Option<Job>,
}

impl BootProcess for WslBoot {
    fn send(&mut self, bytes: &[u8]) -> std::io::Result<()> {
        let stdin = self
            .stdin
            .as_mut()
            .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::BrokenPipe))?;
        stdin.write_all(bytes)?;
        stdin.flush()
    }

    fn try_wait(&mut self) -> Option<i32> {
        let child = self.child.as_mut()?;
        child
            .try_wait()
            .ok()
            .flatten()
            .map(|s| s.code().unwrap_or(-1))
    }

    fn close_stdin(&mut self) {
        drop(self.stdin.take());
    }

    fn kill(&mut self) {
        // Closing the job kills wsl.exe, as it would if the shell died.
        drop(self.job.take());
        if let Some(child) = self.child.as_mut() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn abandon(&mut self) {
        // EOF: boot.sh stops the runtime itself, and its lines and the
        // runtime's still reach the log while wsl.exe lives.
        self.close_stdin();
        if let Some(mut child) = self.child.take() {
            let job = self.job.take();
            std::thread::spawn(move || {
                let deadline = Instant::now() + ABANDON_WAIT;
                while Instant::now() < deadline {
                    if let Ok(Some(_)) = child.try_wait() {
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(250));
                }
                drop(job);
                let _ = child.kill();
                let _ = child.wait();
            });
        }
        // If the shell exits first, its job kills wsl.exe and boot.sh with
        // it, so a stop.sh in its own wsl.exe, outside the job and never
        // waited for, stops the runtime anyway.
        let _ = RealWsl::command(&[
            "-d",
            &self.distro,
            "-u",
            "root",
            "--",
            "/opt/launcher/stop.sh",
            "15",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    }
}

pub type WslRuntime = Runtime<WslBoot>;

fn pump(reader: impl std::io::Read + Send + 'static, log: Log) {
    std::thread::spawn(move || {
        for line in BufReader::new(reader).lines().map_while(Result::ok) {
            let mut log = log.lock().unwrap_or_else(|e| e.into_inner());
            let _ = log.line(&line);
        }
    });
}

fn spawn(distro: &str, version: &str, log: Log) -> Result<WslBoot, String> {
    let mut child = RealWsl::command(&[
        "-d",
        distro,
        "-u",
        "root",
        "--",
        "/opt/launcher/boot.sh",
        version,
    ])
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .spawn()
    .map_err(|e| format!("starting wsl.exe: {e}"))?;
    let job = match Job::kill_on_close().and_then(|job| job.assign(&child).map(|_| job)) {
        Ok(job) => job,
        Err(e) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("job object: {e}"));
        }
    };
    pump(child.stdout.take().expect("piped stdout"), log.clone());
    pump(child.stderr.take().expect("piped stderr"), log);
    let stdin = child.stdin.take();
    Ok(WslBoot {
        distro: distro.to_string(),
        child: Some(child),
        stdin,
        job: Some(job),
    })
}

/// Start `version` in `distro`. `log_path` is Plan 3's `BootRequest.log_path`:
/// boot.sh's and the runtime's stdout and stderr are appended to it line by
/// line, capped at `log_max` bytes (runtime_log says why the shell caps it
/// here). The environment goes over stdin only, never into the log.
pub fn start(
    distro: &str,
    version: &str,
    env: &[(String, String)],
    log_path: &std::path::Path,
    log_max: u64,
) -> Result<WslRuntime, String> {
    let file =
        CappedLog::open(log_path, log_max).map_err(|e| format!("opening the runtime log: {e}"))?;
    let log: Log = Arc::new(Mutex::new(file));
    let rt = runtime_life::start(
        &RealWsl,
        distro,
        version,
        env,
        Timing::default(),
        &std::thread::sleep,
        || spawn(distro, version, log.clone()),
    )?;
    let note = match rt.recovered() {
        Recovery::Nothing => None,
        Recovery::Stopped { clean: true } => Some("stopped a runtime an earlier session left"),
        Recovery::Stopped { clean: false } => {
            Some("killed a runtime an earlier session left (no clean stop within 15 s)")
        }
        Recovery::Terminated => {
            Some("terminated the distro: an earlier runtime held the boot lock")
        }
    };
    if let Some(note) = note {
        let mut log = log.lock().unwrap_or_else(|e| e.into_inner());
        let _ = log.line(&format!("shell: {note}"));
    }
    Ok(rt)
}

#[cfg(test)]
mod it {
    //! windows only, test-slot@windows held, the distro list diffed after:
    //!   SNAPOTTER_IT_LAUNCHER_TAR=<tar> SNAPOTTER_IT_FAKE_RUNTIME_TAR=<tar>
    //!   cargo test backend::windows::win::lifetime::it::fake -- --ignored --test-threads=1
    //! The real runtime adds SNAPOTTER_IT_REAL_RUNTIME (the .tar.zst) and
    //! SNAPOTTER_IT_REAL_VERSION, and runs `it::real`.
    use super::*;
    use crate::backend::windows::cli::WslCli;
    use crate::backend::windows::distro::Distro;
    use crate::backend::windows::win::stream;
    use crate::supervisor::RUNTIME_LOG_MAX;
    use std::io::Read;
    use std::net::TcpStream;

    const NAME: &str = "SoPlan5Lt";
    const FAKE: &str = "0.0.9-r1";
    const PORT: u16 = 18452;
    // The API wants 43 to 128 URL-safe characters.
    const TOKEN: &str = "w10TestTokenAbcdefghijklmnopqrstuvwxyz0123456789";

    fn readyz() -> bool {
        let Ok(mut s) =
            TcpStream::connect_timeout(&([127, 0, 0, 1], PORT).into(), Duration::from_secs(1))
        else {
            return false;
        };
        let _ = s.set_read_timeout(Some(Duration::from_secs(3)));
        // The API's Host allowlist wants the port too, as reqwest sends it.
        let req = format!("GET /api/v1/readyz HTTP/1.0\r\nHost: 127.0.0.1:{PORT}\r\n\r\n");
        let _ = s.write_all(req.as_bytes());
        let mut body = String::new();
        let _ = s.read_to_string(&mut body);
        body.starts_with("HTTP/1.0 200") || body.starts_with("HTTP/1.1 200")
    }

    fn wait_until(limit: Duration, mut f: impl FnMut() -> bool) -> Option<Duration> {
        let t0 = Instant::now();
        while t0.elapsed() < limit {
            if f() {
                return Some(t0.elapsed());
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        None
    }

    fn sh(script: &str) -> String {
        let out = RealWsl
            .run(
                &["-d", NAME, "-u", "root", "--", "/bin/sh", "-s"],
                Some(script.as_bytes()),
                Duration::from_secs(60),
            )
            .unwrap();
        format!("{}{}", out.stdout, out.stderr).trim().to_string()
    }

    fn running(d: &Distro) -> bool {
        d.status().map(|s| s.running).unwrap_or(false)
    }

    fn fresh_distro(cli: &RealWsl, dir_name: &str) -> std::path::PathBuf {
        let launcher = std::env::var("SNAPOTTER_IT_LAUNCHER_TAR").unwrap();
        let d = Distro::named(cli, NAME);
        let _ = d.terminate();
        let _ = d.unregister();
        let dir = std::env::temp_dir().join(dir_name);
        let _ = std::fs::remove_dir_all(&dir);
        d.import(&dir, std::path::Path::new(&launcher)).unwrap();
        dir
    }

    fn done(cli: &RealWsl, dir: &std::path::Path) {
        let d = Distro::named(cli, NAME);
        d.terminate().unwrap();
        d.unregister().unwrap();
        let _ = std::fs::remove_dir_all(dir);
    }

    fn fake_env() -> Vec<(String, String)> {
        [
            ("PORT", "18452"),
            ("HOST", "127.0.0.1"),
            ("SNAPOTTER_DESKTOP", "1"),
            ("SNAPOTTER_DESKTOP_TOKEN", TOKEN),
        ]
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
    }

    fn say(m: &str) {
        eprintln!("[w10] {m}");
    }

    #[test]
    #[ignore]
    fn fake() {
        let fake = std::env::var("SNAPOTTER_IT_FAKE_RUNTIME_TAR").unwrap();
        let cli = RealWsl;
        let dir = fresh_distro(&cli, "so-plan5-lt");
        let d = Distro::named(&cli, NAME);
        stream::extract(
            NAME,
            FAKE,
            &mut std::fs::File::open(&fake).unwrap(),
            &mut |_| true,
        )
        .unwrap();
        let log = std::env::temp_dir().join("so-plan5-lt.log");
        let _ = std::fs::remove_file(&log);
        let reset = "rm -f /data/fake/stopped.txt";

        // 1. Quit: stop.sh, then EOF, clean.
        sh(reset);
        let rt = start(NAME, FAKE, &fake_env(), &log, RUNTIME_LOG_MAX).unwrap();
        assert_eq!(rt.recovered(), Recovery::Nothing);
        let t = wait_until(Duration::from_secs(30), readyz).expect("never ready");
        say(&format!("1 ready in {t:?}"));
        assert!(running(&d));
        let out = rt.stop(&cli, Duration::from_secs(15));
        say(&format!("1 stop {out:?}"));
        assert!(out.clean_exit, "{out:?}");
        assert!(out.duration < Duration::from_secs(20));
        assert_eq!(sh("cat /data/fake/stopped.txt"), "clean");
        assert!(!running(&d) && !readyz());
        assert!(sh("cat /data/fake/env.txt").contains("LD_LIBRARY_PATH=/usr/lib/wsl/lib"));

        // 2. Drop with the runtime up: returns at once, the runtime still
        // gets its SIGTERM (the detached stop.sh).
        sh(reset);
        let rt = start(NAME, FAKE, &fake_env(), &log, RUNTIME_LOG_MAX).unwrap();
        wait_until(Duration::from_secs(30), readyz).expect("never ready");
        let t0 = Instant::now();
        drop(rt);
        let took = t0.elapsed();
        say(&format!("2 drop returned in {took:?}"));
        assert!(took < Duration::from_secs(3));
        let t = wait_until(Duration::from_secs(25), || !running(&d)).expect("outlived drop");
        say(&format!("2 runtime gone {t:?} after the drop"));
        assert_eq!(sh("cat /data/fake/stopped.txt"), "clean");

        // 3. The shell crashes: the job kills wsl.exe, nothing else runs.
        // boot.sh gets EOF and SIGHUP, survives its dead output pipes, and
        // stops the runtime itself, so the next start finds nothing to clear.
        sh(reset);
        let rt = start(NAME, FAKE, &fake_env(), &log, RUNTIME_LOG_MAX).unwrap();
        wait_until(Duration::from_secs(30), readyz).expect("never ready");
        rt.crash();
        let lock_free = || {
            sh("flock -n /run/snapotter-launcher/boot.lock true && echo free || echo held")
                == "free"
        };
        let t = wait_until(Duration::from_secs(5), || !running(&d) && lock_free());
        say(&format!("3 runtime down and lock free {t:?} after a crash"));
        assert!(t.is_some(), "the runtime outlived the crash by 5 s");
        assert_eq!(sh("cat /data/fake/stopped.txt"), "clean");
        let rt = start(NAME, FAKE, &fake_env(), &log, RUNTIME_LOG_MAX).unwrap();
        assert_eq!(rt.recovered(), Recovery::Nothing);
        wait_until(Duration::from_secs(30), readyz).expect("no boot after a crash");
        let out = rt.stop(&cli, Duration::from_secs(15));
        assert!(out.clean_exit, "{out:?}");

        // 4. boot.sh SIGKILLed inside the distro: wsl.exe exits, the runtime
        // keeps the boot lock, the next start must still boot.
        sh(reset);
        let mut rt = start(NAME, FAKE, &fake_env(), &log, RUNTIME_LOG_MAX).unwrap();
        wait_until(Duration::from_secs(30), readyz).expect("never ready");
        sh("pkill -KILL -f /opt/launcher/boot.sh");
        let t = wait_until(Duration::from_secs(10), || rt.exited().is_some());
        let left = running(&d);
        say(&format!(
            "4 wsl.exe exited {:?} after {t:?}; runtime running={left}",
            rt.exited()
        ));
        // Whatever wsl.exe still does, no stop from this handle.
        rt.crash();
        assert!(left, "runtime died with boot.sh");
        let rt = start(NAME, FAKE, &fake_env(), &log, RUNTIME_LOG_MAX).unwrap();
        say(&format!("4 next start recovered {:?}", rt.recovered()));
        assert_ne!(rt.recovered(), Recovery::Nothing);
        wait_until(Duration::from_secs(30), readyz).expect("no boot after a killed boot.sh");
        let out = rt.stop(&cli, Duration::from_secs(15));
        assert!(out.clean_exit, "{out:?}");

        // 5. A refused boot comes back as an error, not a hung start.
        let err = start(NAME, "9.9.9-r1", &fake_env(), &log, RUNTIME_LOG_MAX)
            .err()
            .unwrap();
        say(&format!("5 {err}"));
        assert!(err.contains("not installed"), "{err}");

        let text = std::fs::read_to_string(&log).unwrap();
        assert!(
            text.contains("boot: runtime exited with status 0"),
            "{text}"
        );
        assert!(
            text.contains("shell: stopped a runtime an earlier session left"),
            "{text}"
        );
        assert!(!text.contains(TOKEN), "token in the log");
        done(&cli, &dir);
    }

    #[test]
    #[ignore]
    fn real() {
        let archive = std::env::var("SNAPOTTER_IT_REAL_RUNTIME").unwrap();
        let version = std::env::var("SNAPOTTER_IT_REAL_VERSION").unwrap();
        let cli = RealWsl;
        let dir = fresh_distro(&cli, "so-plan5-lt-real");
        let d = Distro::named(&cli, NAME);
        let t0 = Instant::now();
        let file = std::io::BufReader::new(std::fs::File::open(&archive).unwrap());
        let mut tar = crate::extract::zstd_reader(file).unwrap();
        stream::extract(NAME, &version, &mut tar, &mut |_| true).unwrap();
        say(&format!("installed {version} in {:?}", t0.elapsed()));
        let log = std::env::temp_dir().join("so-plan5-lt-real.log");
        let _ = std::fs::remove_file(&log);
        let env: Vec<(String, String)> = [
            ("SNAPOTTER_DESKTOP", "1"),
            ("AUTH_ENABLED", "false"),
            ("PORT", "18452"),
            ("HOST", "127.0.0.1"),
            ("SNAPOTTER_DESKTOP_TOKEN", TOKEN),
            ("NODE_ENV", "production"),
            ("WORKSPACE_PATH", "/data/workspace"),
            ("SNAPOTTER_RUNTIME_BACKEND", "wsl2"),
        ]
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
        let shut_down = |text: &str| text.matches("database system is shut down").count();

        // First boot, then quit: Postgres must checkpoint and shut down.
        let mut rt = start(NAME, &version, &env, &log, RUNTIME_LOG_MAX).unwrap();
        let t = wait_until(Duration::from_secs(300), || {
            readyz() || rt.exited().is_some()
        });
        assert_eq!(rt.exited(), None, "boot.sh gave up, see {}", log.display());
        say(&format!(
            "first boot ready in {:?}",
            t.expect("never ready")
        ));
        let out = rt.stop(&cli, Duration::from_secs(15));
        say(&format!("quit {out:?}"));
        assert!(out.clean_exit, "{out:?}");
        assert!(!running(&d));
        // The pumps may still be writing the last lines.
        wait_until(Duration::from_secs(5), || {
            shut_down(&std::fs::read_to_string(&log).unwrap()) == 1
        })
        .expect("no Postgres shutdown in the log");

        // Second boot finds a cleanly shut down cluster, then a drop stops it
        // cleanly too.
        let rt = start(NAME, &version, &env, &log, RUNTIME_LOG_MAX).unwrap();
        let t = wait_until(Duration::from_secs(300), readyz).expect("never ready again");
        say(&format!("second boot ready in {t:?}"));
        drop(rt);
        wait_until(Duration::from_secs(40), || !running(&d)).expect("outlived drop");
        // boot.sh got its EOF while wsl.exe still carried its output.
        let exits = || {
            std::fs::read_to_string(&log)
                .unwrap()
                .matches("boot: runtime exited with status 0")
                .count()
        };
        wait_until(Duration::from_secs(10), || exits() == 2).expect("no clean exit after the drop");
        let text = std::fs::read_to_string(&log).unwrap();
        assert_eq!(shut_down(&text), 2, "{text}");
        let second = &text[text.find("database system is shut down").unwrap()..];
        assert!(
            !second.contains("not properly shut down") && !second.contains("automatic recovery"),
            "{second}"
        );
        assert!(!text.contains("shell: stopped a runtime"), "{text}");
        assert!(!text.contains(TOKEN), "token in the log");
        done(&cli, &dir);
    }
}
