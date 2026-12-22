//! The runtime's life in the distro (spec 4.2 Boot, Lifetime, Shutdown),
//! apart from the wsl.exe process itself: clearing what an earlier session
//! left, the stop order, and what boot.sh's exit statuses mean. It builds on
//! every OS so its tests run anywhere; win/lifetime.rs supplies the process.
//!
//! Measured on `windows` (W4 P7, P8): when wsl.exe dies, boot.sh gets EOF
//! and SIGHUP and its later writes fail. It survives that and stops the
//! runtime within a few seconds, before WSL stops the idle distro (about
//! 15 s later, with no SIGTERM). A boot.sh killed inside the distro still
//! leaves the runtime running and holding the boot lock, so the next
//! boot.sh would exit 75; every start clears such a runtime first.

use super::cli::{WslCli, WslOutput};
use super::distro::{Distro, DistroError, LauncherStatus, DISK_NOT_ATTACHED, LOCK_BUSY};
use super::env_protocol;
use super::errors::WslErrorKind;
use std::time::{Duration, Instant};

/// boot.sh's exit statuses before it starts the runtime
/// (wsl-launcher/rootfs/opt/launcher/boot.sh).
const BAD_VERSION: i32 = 64;
const NOT_INSTALLED: i32 = 65;
const BAD_ENV: i32 = 66;

/// The lock boot.sh holds for the runtime's whole life (lib.sh's STATE).
pub const BOOT_LOCK: &str = "/run/snapotter-launcher/boot.lock";

/// stop.sh's deadline when clearing a runtime an earlier session left.
pub const STALE_STOP_S: u64 = 15;

/// The wsl.exe process that runs boot.sh.
pub trait BootProcess: Send {
    /// Write to boot.sh's stdin.
    fn send(&mut self, bytes: &[u8]) -> std::io::Result<()>;
    /// wsl.exe's exit status (boot.sh's, or -1) once it has exited.
    fn try_wait(&mut self) -> Option<i32>;
    /// EOF on boot.sh's stdin, which makes boot.sh stop the runtime.
    fn close_stdin(&mut self);
    /// Kill wsl.exe and reap it.
    fn kill(&mut self);
    /// The handle is going away with the runtime still up: stop it in the
    /// background, in a way that still works if the shell exits right after
    /// and the job kills wsl.exe. Must not block, since it runs in Drop.
    fn abandon(&mut self);
}

#[derive(Clone, Copy, Debug)]
pub struct Timing {
    /// How long the boot lock may stay held, after stop.sh, before the
    /// distro is terminated. boot.sh's own stop gives s6 15 s.
    pub lock_wait: Duration,
    /// boot.sh's exit after its stdin closes. Its watcher wakes it at once, so
    /// this is the stop plus s6's shutdown, not a poll interval.
    pub exit_after_eof: Duration,
    /// How long a boot.sh that refused to start gets to report its status.
    pub refuse_wait: Duration,
    pub poll: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            lock_wait: Duration::from_secs(30),
            exit_after_eof: Duration::from_secs(10),
            refuse_wait: Duration::from_secs(5),
            poll: Duration::from_secs(1),
        }
    }
}

/// What `start` had to clear before it could boot.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Recovery {
    Nothing,
    /// stop.sh stopped a runtime an earlier session left; `clean` when it
    /// went down on SIGTERM.
    Stopped {
        clean: bool,
    },
    /// The boot lock stayed held, so the distro was terminated.
    Terminated,
}

#[derive(Debug)]
pub struct StopOutcome {
    pub clean_exit: bool,
    pub duration: Duration,
}

fn in_distro<'a>(distro: &'a str, cmd: &[&'a str]) -> Vec<&'a str> {
    let mut args = vec!["-d", distro, "-u", "root", "--"];
    args.extend_from_slice(cmd);
    args
}

fn wsl_failure(out: &WslOutput) -> Option<DistroError> {
    match out.error_kind() {
        WslErrorKind::Unrecognized => None,
        kind => Some(DistroError::Wsl(kind)),
    }
}

/// Whether some process still holds boot.sh's lock. A runtime holds it until
/// its last process is gone, whether or not boot.sh is still alive.
pub fn boot_lock_held(cli: &dyn WslCli, distro: &str) -> Result<bool, DistroError> {
    let out = cli.run(
        &in_distro(distro, &["flock", "-n", "-E", "75", BOOT_LOCK, "true"]),
        None,
        Duration::from_secs(60),
    )?;
    if out.success() {
        return Ok(false);
    }
    if let Some(e) = wsl_failure(&out) {
        return Err(e);
    }
    // Any other failure means flock couldn't open the file: no boot.sh has
    // run since the distro started, so nothing holds it.
    Ok(out.exit_code == Some(LOCK_BUSY))
}

/// Stop a runtime an earlier session left (a crashed shell, a dropped handle
/// whose stop is still running, a boot.sh that was killed), so the next
/// boot.sh gets its lock. Terminates the distro when stop.sh can't free it.
/// `status` is status.sh's answer from just before.
pub fn recover_stale(
    cli: &dyn WslCli,
    distro: &str,
    status: &LauncherStatus,
    timing: &Timing,
    sleep: &dyn Fn(Duration),
) -> Result<Recovery, DistroError> {
    let d = Distro::named(cli, distro);
    let mut recovery = Recovery::Nothing;
    if status.running {
        recovery = Recovery::Stopped {
            clean: d.stop_runtime(STALE_STOP_S).unwrap_or(false),
        };
    }
    // status.sh already read the lock, a second ago: free with nothing running
    // is the common start, and it needs no wsl.exe call of its own.
    if !status.running && status.boot_lock_held == Some(false) {
        return Ok(recovery);
    }
    let poll_ms = timing.poll.as_millis().max(1);
    let tries = (timing.lock_wait.as_millis() / poll_ms).max(1);
    for attempt in 0..tries {
        if !boot_lock_held(cli, distro)? {
            return Ok(recovery);
        }
        if attempt + 1 < tries {
            sleep(timing.poll);
        }
    }
    d.terminate()?;
    Ok(Recovery::Terminated)
}

/// What a launch does with the distro it finds: stop a runtime a crashed
/// shell left, then the distro. `status` and `replaced` are ready_launcher's.
/// Its swap leaves a live runtime alone (that one's state is in /run, and
/// its boot.sh holds the old file open), so the new scripts find it here.
pub fn clear_stale(
    cli: &dyn WslCli,
    distro: &str,
    status: &LauncherStatus,
    replaced: bool,
    timing: &Timing,
    sleep: &dyn Fn(Duration),
) -> Result<(), DistroError> {
    let recovery = recover_stale(cli, distro, status, timing, sleep)?;
    // A distro that held nothing stale has nothing to shut down, and the
    // start that follows would only boot it again. New scripts can come with
    // a new wsl.conf, which only a restart of the distro reads.
    if recovery == Recovery::Nothing && !replaced {
        return Ok(());
    }
    Distro::named(cli, distro).terminate()
}

fn refusal(status: Option<i32>, version: &str, write: &std::io::Error) -> String {
    match status {
        Some(LOCK_BUSY) => "boot.sh: a runtime is still running in the distro".into(),
        Some(NOT_INSTALLED) => format!("boot.sh: runtime {version} is not installed"),
        Some(BAD_VERSION) => format!("boot.sh: bad runtime version {version:?}"),
        Some(BAD_ENV) => "boot.sh: the environment was refused".into(),
        Some(DISK_NOT_ATTACHED) => {
            format!("boot.sh: the disk of runtime {version} is not attached")
        }
        other => format!("boot.sh exited {other:?} before it read the environment: {write}"),
    }
}

fn wait_exit<P: BootProcess>(proc: &mut P, limit: Duration, poll: Duration) -> Option<i32> {
    let deadline = Instant::now() + limit;
    loop {
        if let Some(code) = proc.try_wait() {
            return Some(code);
        }
        if Instant::now() >= deadline {
            return None;
        }
        std::thread::sleep(poll.min(Duration::from_millis(100)));
    }
}

/// A runtime boot.sh is running. Dropping it while the runtime is up stops
/// the runtime in the background (`BootProcess::abandon`).
pub struct Runtime<P: BootProcess> {
    distro: String,
    proc: P,
    exit: Option<i32>,
    timing: Timing,
    recovered: Recovery,
    done: bool,
}

/// Clear what an earlier session left, spawn boot.sh and hand it the
/// environment. Readiness is the caller's: it polls readyz, and watches
/// `exited` for a boot.sh that gave up.
pub fn start<P: BootProcess>(
    cli: &dyn WslCli,
    distro: &str,
    version: &str,
    env: &[(String, String)],
    timing: Timing,
    sleep: &dyn Fn(Duration),
    spawn: impl FnOnce() -> Result<P, String>,
) -> Result<Runtime<P>, String> {
    let payload = env_protocol::encode(env).map_err(|e| e.to_string())?;
    let status = Distro::named(cli, distro)
        .status()
        .map_err(|e| format!("reading the launcher status: {e}"))?;
    // boot.sh would refuse too, but its exit can come after the environment
    // is already in the pipe, so this is the one place to say it plainly.
    if !status.installed.iter().any(|v| v == version) {
        return Err(format!("runtime {version} is not installed in the distro"));
    }
    let recovered = recover_stale(cli, distro, &status, &timing, sleep)
        .map_err(|e| format!("clearing an earlier runtime: {e}"))?;
    let mut proc = spawn()?;
    if let Err(e) = proc.send(&payload) {
        // boot.sh exits before it reads stdin when it refuses to start.
        let status = wait_exit(&mut proc, timing.refuse_wait, timing.poll);
        proc.kill();
        return Err(refusal(status, version, &e));
    }
    Ok(Runtime {
        distro: distro.to_string(),
        proc,
        exit: None,
        timing,
        recovered,
        done: false,
    })
}

impl<P: BootProcess> Runtime<P> {
    pub fn recovered(&self) -> Recovery {
        self.recovered
    }

    /// boot.sh's exit status once wsl.exe has exited. A runtime can outlive
    /// it (a boot.sh killed inside the distro); the next `start` clears that.
    pub fn exited(&mut self) -> Option<i32> {
        if self.exit.is_none() {
            self.exit = self.proc.try_wait();
        }
        self.exit
    }

    /// SIGTERM through stop.sh, at most `grace` for s6's stage 3 (Postgres
    /// checkpoints and shuts down there), then close stdin and wait for
    /// boot.sh; `wsl --terminate` only as the backstop. Bounded: stop.sh's
    /// call times out at `grace` + 30 s.
    pub fn stop(mut self, cli: &dyn WslCli, grace: Duration) -> StopOutcome {
        let t0 = Instant::now();
        self.done = true;
        if let Some(code) = self.exited() {
            return StopOutcome {
                clean_exit: code == 0,
                duration: t0.elapsed(),
            };
        }
        let d = Distro::named(cli, &self.distro);
        let graceful = d.stop_runtime(grace.as_secs().max(1)).unwrap_or(false);
        self.proc.close_stdin();
        let mut code = wait_exit(&mut self.proc, self.timing.exit_after_eof, self.timing.poll);
        if code.is_none() {
            let _ = d.terminate();
            self.proc.kill();
            code = self.proc.try_wait();
        }
        self.exit = Some(code.unwrap_or(-1));
        StopOutcome {
            clean_exit: graceful && code == Some(0),
            duration: t0.elapsed(),
        }
    }

    /// Kill wsl.exe the way a crashed shell's Job Object does, with no stop
    /// at all, for the Windows tests of the next start's recovery.
    #[cfg(test)]
    pub fn crash(mut self) {
        self.done = true;
        self.proc.kill();
    }
}

impl<P: BootProcess> Drop for Runtime<P> {
    fn drop(&mut self) {
        if !self.done && self.exited().is_none() {
            self.proc.abandon();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::windows::cli::fake::{FakeResponse, FakeWsl};
    use std::sync::{Arc, Mutex};

    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    pub enum Exits {
        /// Exits with this status once its stdin closes.
        OnEof(i32),
        /// Exited before anything was sent (boot.sh refused).
        Already(i32),
        /// Never exits until killed.
        Never,
    }

    #[derive(Clone, Default)]
    pub struct Events(Arc<Mutex<Vec<String>>>);

    impl Events {
        fn push(&self, e: &str) {
            self.0.lock().unwrap().push(e.to_string());
        }
        pub fn list(&self) -> Vec<String> {
            self.0.lock().unwrap().clone()
        }
    }

    pub struct FakeBoot {
        exits: Exits,
        stdin_open: bool,
        killed: bool,
        events: Events,
    }

    impl FakeBoot {
        pub fn new(exits: Exits, events: &Events) -> Self {
            Self {
                exits,
                stdin_open: true,
                killed: false,
                events: events.clone(),
            }
        }
    }

    impl BootProcess for FakeBoot {
        fn send(&mut self, bytes: &[u8]) -> std::io::Result<()> {
            if let Exits::Already(_) = self.exits {
                return Err(std::io::Error::from(std::io::ErrorKind::BrokenPipe));
            }
            self.events.push(&format!(
                "send {}",
                String::from_utf8_lossy(bytes).escape_debug()
            ));
            Ok(())
        }
        fn try_wait(&mut self) -> Option<i32> {
            if self.killed {
                return Some(1);
            }
            match self.exits {
                Exits::Already(code) => Some(code),
                Exits::OnEof(code) if !self.stdin_open => Some(code),
                _ => None,
            }
        }
        fn close_stdin(&mut self) {
            self.stdin_open = false;
            self.events.push("eof");
        }
        fn kill(&mut self) {
            self.killed = true;
            self.events.push("kill");
        }
        fn abandon(&mut self) {
            self.events.push("abandon");
            self.close_stdin();
            self.kill();
        }
    }

    const D: &str = "SoPlan5Lt";

    fn call(cmd: &[&'static str]) -> Vec<&'static str> {
        let mut args = vec!["-d", D, "-u", "root", "--"];
        args.extend_from_slice(cmd);
        args
    }

    fn status(running: bool) -> (Vec<&'static str>, FakeResponse) {
        let text = if running {
            "launcher=1\nrunning=yes\ninstalled=0.0.9-r1\n"
        } else {
            "launcher=1\nrunning=no\ninstalled=0.0.9-r1\n"
        };
        (call(&["/opt/launcher/status.sh"]), FakeWsl::ok(text))
    }

    fn exit(code: i32, stderr: &str) -> FakeResponse {
        FakeResponse::Out(WslOutput {
            exit_code: Some(code),
            stdout: String::new(),
            stderr: stderr.into(),
        })
    }

    fn lock(held: bool) -> (Vec<&'static str>, FakeResponse) {
        (
            call(&["flock", "-n", "-E", "75", BOOT_LOCK, "true"]),
            if held { exit(75, "") } else { FakeWsl::ok("") },
        )
    }

    fn stop_sh(secs: &'static str, clean: bool) -> (Vec<&'static str>, FakeResponse) {
        (
            call(&["/opt/launcher/stop.sh", secs]),
            if clean {
                FakeWsl::ok("")
            } else {
                exit(1, "stop: runtime still up after 15s, killing it\n")
            },
        )
    }

    fn fast() -> Timing {
        Timing {
            lock_wait: Duration::from_secs(5),
            exit_after_eof: Duration::from_millis(50),
            refuse_wait: Duration::from_millis(50),
            poll: Duration::from_secs(1),
        }
    }

    fn env() -> Vec<(String, String)> {
        vec![
            ("PORT".into(), "18452".into()),
            ("SNAPOTTER_DESKTOP_TOKEN".into(), "abc123".into()),
        ]
    }

    fn no_sleep(_: Duration) {}

    #[test]
    fn a_quiet_distro_boots_straight_away() {
        let fake = FakeWsl::new(vec![status(false), lock(false)]);
        let events = Events::default();
        let rt = start(&fake, D, "0.0.9-r1", &env(), fast(), &no_sleep, || {
            Ok(FakeBoot::new(Exits::OnEof(0), &events))
        })
        .unwrap();
        assert_eq!(rt.recovered(), Recovery::Nothing);
        assert_eq!(
            events.list(),
            vec!["send PORT=18452\\nSNAPOTTER_DESKTOP_TOKEN=abc123\\n\\n"]
        );
        fake.assert_done();
        drop(rt);
    }

    #[test]
    fn a_runtime_left_running_is_stopped_before_the_boot() {
        // boot.sh killed inside the distro, the runtime still up.
        let fake = FakeWsl::new(vec![status(true), stop_sh("15", true), lock(false)]);
        let events = Events::default();
        let rt = start(&fake, D, "0.0.9-r1", &env(), fast(), &no_sleep, || {
            Ok(FakeBoot::new(Exits::OnEof(0), &events))
        })
        .unwrap();
        assert_eq!(rt.recovered(), Recovery::Stopped { clean: true });
        fake.assert_done();
    }

    fn launcher(running: bool) -> LauncherStatus {
        LauncherStatus {
            launcher: "1".into(),
            running,
            installed: vec!["0.0.9-r1".into()],
            mem_total_kib: None,
            boot_lock_held: None,
            disks: vec![],
        }
    }

    #[test]
    fn a_runtime_that_is_not_installed_is_refused_before_wsl_runs_it() {
        let fake = FakeWsl::new(vec![status(false)]);
        let err = start(
            &fake,
            D,
            "9.9.9-r1",
            &env(),
            fast(),
            &no_sleep,
            || -> Result<FakeBoot, String> { panic!("spawned") },
        )
        .err()
        .unwrap();
        assert_eq!(err, "runtime 9.9.9-r1 is not installed in the distro");
        fake.assert_done();
    }

    #[test]
    fn a_lock_still_held_is_waited_for_then_terminated() {
        let fake = FakeWsl::new(vec![
            stop_sh("15", false),
            lock(true),
            lock(true),
            lock(false),
        ]);
        let slept = Mutex::new(0);
        let got = recover_stale(&fake, D, &launcher(true), &fast(), &|_| {
            *slept.lock().unwrap() += 1
        })
        .unwrap();
        assert_eq!(got, Recovery::Stopped { clean: false });
        assert_eq!(*slept.lock().unwrap(), 2);
        fake.assert_done();

        // Five tries (5 s at 1 s), then the backstop.
        let mut script: Vec<_> = (0..5).map(|_| lock(true)).collect();
        script.push((vec!["--terminate", D], FakeWsl::ok("")));
        let fake = FakeWsl::new(script);
        let slept = Mutex::new(0);
        let got = recover_stale(&fake, D, &launcher(false), &fast(), &|_| {
            *slept.lock().unwrap() += 1
        })
        .unwrap();
        assert_eq!(got, Recovery::Terminated);
        assert_eq!(*slept.lock().unwrap(), 4);
        fake.assert_done();
    }

    #[test]
    fn a_free_lock_in_the_status_needs_no_call() {
        let mut free = launcher(false);
        free.boot_lock_held = Some(false);
        let fake = FakeWsl::new(vec![]);
        let got = recover_stale(&fake, D, &free, &fast(), &|_| {}).unwrap();
        assert_eq!(got, Recovery::Nothing);
        fake.assert_done();

        // A held lock, or a status from a launcher that can't say, is checked.
        let mut held = launcher(false);
        held.boot_lock_held = Some(true);
        let fake = FakeWsl::new(vec![lock(false)]);
        let got = recover_stale(&fake, D, &held, &fast(), &|_| {}).unwrap();
        assert_eq!(got, Recovery::Nothing);
        fake.assert_done();
        let fake = FakeWsl::new(vec![lock(false)]);
        recover_stale(&fake, D, &launcher(false), &fast(), &|_| {}).unwrap();
        fake.assert_done();

        // A running runtime is stopped first, so the status's lock is stale.
        let mut running = launcher(true);
        running.boot_lock_held = Some(false);
        let fake = FakeWsl::new(vec![stop_sh("15", true), lock(false)]);
        let got = recover_stale(&fake, D, &running, &fast(), &|_| {}).unwrap();
        assert_eq!(got, Recovery::Stopped { clean: true });
        fake.assert_done();
    }

    #[test]
    fn a_launch_replaces_a_bad_launcher_then_stops_the_runtime_it_hid() {
        let answer = |version: &str, running: &str, lock: &str| {
            FakeWsl::ok(&format!(
                "launcher={version}\nrunning={running}\ninstalled=2.4.0-r1\nboot_lock={lock}\n"
            ))
        };
        let status_sh = || call(&["/opt/launcher/status.sh"]);
        let terminate = || (vec!["--terminate", D], FakeWsl::ok(""));
        let states: [fn() -> FakeResponse; 3] = [
            || exit(127, "sh: /opt/launcher/status.sh: not found\n"),
            || exit(2, "lib.sh: line 19: syntax error: unexpected end of file\n"),
            || FakeWsl::ok("launcher=7\nrunning=yes\ninstalled=2.4.0-r1\n"),
        ];
        let launch = |script| {
            let fake = FakeWsl::new(script);
            let (status, replaced) = Distro::named(&fake, D)
                .ready_launcher("8", &mut || Ok(()))
                .unwrap();
            clear_stale(&fake, D, &status, replaced, &fast(), &no_sleep).unwrap();
            fake.assert_done();
        };
        for state in states {
            for running in [true, false] {
                let mut script = vec![
                    (status_sh(), state()),
                    (call(&["rm", "-rf", "/opt/.launcher-new"]), FakeWsl::ok("")),
                    (
                        call(&["sh", "/opt/.launcher-new/opt/launcher/refresh.sh", "8"]),
                        FakeWsl::ok(""),
                    ),
                ];
                if running {
                    script.push((status_sh(), answer("8", "yes", "held")));
                    script.push(stop_sh("15", true));
                    script.push(lock(false));
                } else {
                    script.push((status_sh(), answer("8", "no", "free")));
                }
                script.push(terminate());
                launch(script);
            }
        }
        // A current launcher with nothing running costs its one status call.
        launch(vec![(status_sh(), answer("8", "no", "free"))]);
    }

    #[test]
    fn a_lock_file_that_cannot_open_is_free_and_wsl_errors_stop_the_start() {
        let fake = FakeWsl::new(vec![(
            call(&["flock", "-n", "-E", "75", BOOT_LOCK, "true"]),
            exit(
                66,
                "flock: cannot open lock file /run/snapotter-launcher/boot.lock\n",
            ),
        )]);
        assert!(!boot_lock_held(&fake, D).unwrap());
        let fake = FakeWsl::new(vec![(
            call(&["/opt/launcher/status.sh"]),
            FakeWsl::fail("Error code: Wsl/Service/WSL_E_DISTRO_NOT_FOUND"),
        )]);
        let events = Events::default();
        let err = start(&fake, D, "0.0.9-r1", &env(), fast(), &no_sleep, || {
            Ok(FakeBoot::new(Exits::Never, &events))
        })
        .err()
        .unwrap();
        assert!(err.contains("reading the launcher status"), "{err}");
        assert!(events.list().is_empty(), "spawned anyway");
    }

    #[test]
    fn a_bad_environment_never_reaches_wsl() {
        let fake = FakeWsl::new(vec![]);
        let bad = vec![("PUID".to_string(), "1000".to_string())];
        let err = start(
            &fake,
            D,
            "0.0.9-r1",
            &bad,
            fast(),
            &no_sleep,
            || -> Result<FakeBoot, String> { panic!("spawned") },
        )
        .err()
        .unwrap();
        assert_eq!(err, "environment key not allowed: PUID");
    }

    #[test]
    fn a_refused_boot_says_why() {
        for (code, want) in [
            (75, "still running"),
            (65, "not installed"),
            (66, "environment was refused"),
            (1, "exited Some(1)"),
        ] {
            let fake = FakeWsl::new(vec![status(false), lock(false)]);
            let events = Events::default();
            let err = start(&fake, D, "0.0.9-r1", &env(), fast(), &no_sleep, || {
                Ok(FakeBoot::new(Exits::Already(code), &events))
            })
            .err()
            .unwrap();
            assert!(err.contains(want), "{code}: {err}");
            assert_eq!(events.list(), vec!["kill"]);
        }
    }

    fn running(events: &Events, exits: Exits) -> Runtime<FakeBoot> {
        let fake = FakeWsl::new(vec![status(false), lock(false)]);
        start(&fake, D, "0.0.9-r1", &env(), fast(), &no_sleep, || {
            Ok(FakeBoot::new(exits, events))
        })
        .unwrap()
    }

    #[test]
    fn stop_asks_stop_sh_first_then_closes_stdin() {
        let events = Events::default();
        let rt = running(&events, Exits::OnEof(0));
        let fake = FakeWsl::new(vec![stop_sh("15", true)]);
        let out = rt.stop(&fake, Duration::from_secs(15));
        assert!(out.clean_exit, "{out:?}");
        fake.assert_done();
        // Dropping after a stop does nothing more.
        assert_eq!(events.list()[1..], ["eof".to_string()]);
    }

    #[test]
    fn a_runtime_that_needed_sigkill_or_failed_is_not_clean() {
        let events = Events::default();
        let rt = running(&events, Exits::OnEof(0));
        let fake = FakeWsl::new(vec![stop_sh("15", false)]);
        assert!(!rt.stop(&fake, Duration::from_secs(15)).clean_exit);

        let rt = running(&events, Exits::OnEof(1));
        let fake = FakeWsl::new(vec![stop_sh("15", true)]);
        assert!(!rt.stop(&fake, Duration::from_secs(15)).clean_exit);
    }

    #[test]
    fn a_boot_sh_that_never_exits_is_terminated_and_killed() {
        let events = Events::default();
        let rt = running(&events, Exits::Never);
        let fake = FakeWsl::new(vec![
            stop_sh("15", true),
            (vec!["--terminate", D], FakeWsl::ok("")),
        ]);
        let out = rt.stop(&fake, Duration::from_secs(15));
        assert!(!out.clean_exit);
        assert!(out.duration < Duration::from_secs(5), "{out:?}");
        fake.assert_done();
        assert_eq!(events.list()[1..], ["eof".to_string(), "kill".to_string()]);
    }

    #[test]
    fn a_stop_sh_that_cannot_run_still_ends_with_eof() {
        let events = Events::default();
        let rt = running(&events, Exits::OnEof(0));
        let fake = FakeWsl::new(vec![(
            call(&["/opt/launcher/stop.sh", "15"]),
            FakeResponse::TimedOut,
        )]);
        let out = rt.stop(&fake, Duration::from_secs(15));
        assert!(!out.clean_exit);
        assert_eq!(events.list()[1..], ["eof".to_string()]);
    }

    #[test]
    fn stopping_an_exited_runtime_reports_its_status_only() {
        let events = Events::default();
        let mut rt = running(&events, Exits::OnEof(0));
        rt.proc.stdin_open = false;
        assert_eq!(rt.exited(), Some(0));
        let fake = FakeWsl::new(vec![]);
        assert!(rt.stop(&fake, Duration::from_secs(15)).clean_exit);
    }

    #[test]
    fn dropping_a_running_runtime_abandons_it_without_blocking() {
        let events = Events::default();
        let rt = running(&events, Exits::Never);
        let t0 = Instant::now();
        drop(rt);
        assert!(t0.elapsed() < Duration::from_millis(500));
        assert_eq!(
            events.list()[1..],
            ["abandon".to_string(), "eof".to_string(), "kill".to_string()]
        );

        // Already exited: nothing to abandon.
        let events = Events::default();
        let mut rt = running(&events, Exits::OnEof(3));
        rt.proc.stdin_open = false;
        assert_eq!(rt.exited(), Some(3));
        drop(rt);
        assert_eq!(events.list().len(), 1);
    }
}
