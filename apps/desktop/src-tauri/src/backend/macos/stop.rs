//! How the VM stops (spec 4.3 Shutdown, A2's measurements):
//! 1. "stop" over vsock: s6 runs stage 3 (Postgres and Redis shut down, disks
//!    synced) and powers off, and vfkit exits by itself.
//! 2. HardStop through vfkit's REST socket, 15 s after the request (not after
//!    the reply: a halted guest leaves the vsock connection hanging).
//! 3. SIGKILL to vfkit 10 s later. A2 never needed it.
//!
//! vfkit can exit before its HardStop reply is written, so vfkit's exit is the
//! answer at every step, never an HTTP status.
use super::control;
use super::layout::VmLayout;
use super::vfkit;
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopMethod {
    Clean,
    HardStop,
    Killed,
}

#[derive(Debug, Clone, Copy)]
pub struct Stopped {
    pub method: StopMethod,
    pub seconds: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct StopTimings {
    /// From the stop request to HardStop.
    pub stop: Duration,
    /// From HardStop to SIGKILL.
    pub grace: Duration,
}

/// A2's slowest clean stop took 3.4 s; spec 4.3 gives 15 s.
pub const PRODUCTION: StopTimings = StopTimings {
    stop: Duration::from_secs(15),
    grace: Duration::from_secs(10),
};

/// The vfkit process: our own child, or a stale one found by pid.
pub trait Target {
    fn is_running(&mut self) -> bool;
    fn force_kill(&mut self);
}

impl Target for Child {
    fn is_running(&mut self) -> bool {
        matches!(self.try_wait(), Ok(None))
    }
    fn force_kill(&mut self) {
        let _ = Child::kill(self);
        let _ = self.wait();
    }
}

/// What `ps` says a pid is: its owner and the name of the file it executes.
/// `ucomm` is the kernel's name for the executable, so unlike `comm` or argv[0]
/// a process can't choose it.
fn identity(pid: i32) -> Option<String> {
    let out = Command::new("/bin/ps")
        .args(["-ww", "-p", &pid.to_string(), "-o", "uid=,ucomm="])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// True when `ps_line` ("  501 vfkit") is `program`, run by `uid`. The bundled
/// sidecar is plain `vfkit`; a dev build runs `vfkit-aarch64-apple-darwin`,
/// which the kernel cuts to 16 bytes.
pub fn identity_matches(ps_line: &str, program: &str, uid: u32) -> bool {
    let mut fields = ps_line.split_whitespace();
    let (Some(owner), Some(name), None) = (fields.next(), fields.next(), fields.next()) else {
        return false;
    };
    owner.parse::<u32>().ok() == Some(uid)
        && (name == program
            || name
                .strip_prefix(program)
                .is_some_and(|rest| rest.starts_with('-')))
}

/// A process this shell didn't start, so it can't be reaped here (launchd
/// does). Built only through `verified`, and checked again before every
/// signal: a pid file can outlive its process and the pid be reused.
#[derive(Debug)]
pub struct Pid {
    pid: i32,
    program: &'static str,
    uid: u32,
}

impl Pid {
    /// `pid` if it is a running `program` this user owns. Never pid 0 or 1
    /// (kill(0) is our process group, 1 is launchd), and never this process.
    pub fn verified(pid: i32, program: &'static str) -> Option<Pid> {
        if pid <= 1 || pid == std::process::id() as i32 {
            return None;
        }
        // SAFETY: getuid has no preconditions and can't fail.
        let uid = unsafe { libc::getuid() };
        let candidate = Pid { pid, program, uid };
        candidate.still_ours().then_some(candidate)
    }

    pub fn pid(&self) -> i32 {
        self.pid
    }

    fn still_ours(&self) -> bool {
        identity(self.pid).is_some_and(|line| identity_matches(&line, self.program, self.uid))
    }

    /// Sends `signal` only while the pid still names our program.
    pub fn signal(&self, signal: libc::c_int) -> bool {
        // SAFETY: plain kill(2) on a pid just checked to be our own program.
        self.still_ours() && unsafe { libc::kill(self.pid, signal) } == 0
    }
}

impl Target for Pid {
    fn is_running(&mut self) -> bool {
        // SAFETY: signal 0 only checks that the process exists.
        let exists = unsafe { libc::kill(self.pid, 0) } == 0;
        // A reused pid running something else means ours is gone.
        exists && self.still_ours()
    }
    fn force_kill(&mut self) {
        self.signal(libc::SIGKILL);
    }
}

fn gone_by(target: &mut dyn Target, deadline: Instant) -> bool {
    loop {
        if !target.is_running() {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(100));
    }
}

/// Every deadline counts from this call, so a guest that hangs the vsock
/// connection can't push HardStop back.
pub fn stop_sequence(
    layout: &VmLayout,
    timings: StopTimings,
    vfkit_process: &mut dyn Target,
) -> Stopped {
    let started = Instant::now();
    let done = |method| Stopped {
        method,
        seconds: started.elapsed().as_secs_f64(),
    };
    if !vfkit_process.is_running() {
        return done(StopMethod::Clean);
    }
    let read_timeout = timings.stop.min(Duration::from_secs(3));
    let _ = control::send(&layout.socket("control.sock"), "stop", read_timeout);
    if gone_by(vfkit_process, started + timings.stop) {
        return done(StopMethod::Clean);
    }
    let _ = vfkit::hard_stop(layout);
    if gone_by(vfkit_process, started + timings.stop + timings.grace) {
        return done(StopMethod::HardStop);
    }
    vfkit_process.force_kill();
    let _ = gone_by(vfkit_process, Instant::now() + Duration::from_secs(5));
    done(StopMethod::Killed)
}

/// Stand-in vfkit and gvproxy processes for tests: this test binary, hard
/// linked under the program's name so the kernel's executable name matches,
/// running only the ignored `process` test below. Copies of system binaries
/// won't do: macOS kills a copied platform binary at exec.
#[cfg(test)]
pub(crate) mod stand_in {
    use std::ffi::OsStr;
    use std::path::Path;
    use std::process::{Child, Command, Stdio};
    use std::time::Duration;

    const ENABLE: &str = "SNAPOTTER_TEST_STAND_IN";
    const IGNORE_TERM: &str = "SNAPOTTER_TEST_STAND_IN_IGNORE_TERM";

    /// Starts `dir/<program>` with `args` visible in ps. `ignore_term` makes it
    /// shrug off SIGTERM, like a wedged gvproxy.
    pub(crate) fn spawn<I, S>(dir: &Path, program: &str, args: I, ignore_term: bool) -> Child
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        let exe = std::env::current_exe().expect("the test binary's path");
        let link = dir.join(program);
        if !link.exists() && std::fs::hard_link(&exe, &link).is_err() {
            std::fs::copy(&exe, &link).expect("copy the test binary as a stand-in");
        }
        let mut cmd = Command::new(&link);
        cmd.args([
            "--ignored",
            "--exact",
            "--test-threads=1",
            "backend::macos::stop::stand_in::process",
            "--",
        ])
        .args(args)
        .env(ENABLE, "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
        if ignore_term {
            cmd.env(IGNORE_TERM, "1");
        }
        let child = cmd.spawn().expect("start a stand-in");
        wait_until_named(child.id() as i32, program);
        child
    }

    /// The kernel names the process after the exec, so wait for ps to see it.
    fn wait_until_named(pid: i32, program: &str) {
        for _ in 0..100 {
            if super::identity(pid).is_some_and(|l| l.contains(program)) {
                // libtest installs no SIGTERM handler, so once named it's ready
                // unless it still has to ignore SIGTERM; give that a moment.
                std::thread::sleep(Duration::from_millis(200));
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("stand-in {program} (pid {pid}) never showed up in ps");
    }

    /// Reaps `child` in the background, so a killed stand-in doesn't linger as
    /// a zombie that kill(pid, 0) still finds.
    pub(crate) fn reap(mut child: Child) -> i32 {
        let pid = child.id() as i32;
        std::thread::spawn(move || child.wait());
        pid
    }

    pub(crate) fn alive(pid: i32) -> bool {
        // SAFETY: signal 0 only checks that the process exists.
        unsafe { libc::kill(pid, 0) == 0 }
    }

    #[test]
    #[ignore = "runs only as a stand-in process spawned by other tests"]
    fn process() {
        if std::env::var_os(ENABLE).is_none() {
            return;
        }
        if std::env::var_os(IGNORE_TERM).is_some() {
            // SAFETY: setting a signal to SIG_IGN has no preconditions.
            unsafe {
                libc::signal(libc::SIGTERM, libc::SIG_IGN);
            }
        }
        // Bounded, so a test that fails before stopping it leaks nothing for long.
        std::thread::sleep(Duration::from_secs(60));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::macos::scratch_dir;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::os::unix::net::UnixListener;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    const FAST: StopTimings = StopTimings {
        stop: Duration::from_millis(400),
        grace: Duration::from_millis(400),
    };

    /// A VM stand-in that goes away when `gone` flips.
    struct Fake {
        gone: Arc<AtomicBool>,
        killed: bool,
    }
    impl Target for Fake {
        fn is_running(&mut self) -> bool {
            !self.gone.load(Ordering::SeqCst) && !self.killed
        }
        fn force_kill(&mut self) {
            self.killed = true;
        }
    }

    fn layout(name: &str) -> VmLayout {
        let dir = scratch_dir(name);
        VmLayout {
            root: dir.clone(),
            run: dir,
        }
    }

    /// Answers "stop" on control.sock with `reply`, and flips `gone` if `stops`.
    fn fake_guest(l: &VmLayout, reply: &'static str, stops: bool, gone: Arc<AtomicBool>) {
        let listener = UnixListener::bind(l.socket("control.sock")).unwrap();
        thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let mut line = String::new();
            BufReader::new(&conn).read_line(&mut line).unwrap();
            conn.write_all(reply.as_bytes()).unwrap();
            if stops {
                gone.store(true, Ordering::SeqCst);
            }
        });
    }

    /// Takes the stop and then holds the connection open, like a halted guest.
    fn hung_guest(l: &VmLayout) {
        let listener = UnixListener::bind(l.socket("control.sock")).unwrap();
        thread::spawn(move || {
            let (conn, _) = listener.accept().unwrap();
            thread::sleep(Duration::from_secs(5));
            drop(conn);
        });
    }

    /// Flips `gone` when a HardStop arrives on vfkit.sock.
    fn fake_vfkit(l: &VmLayout, gone: Arc<AtomicBool>) {
        let listener = UnixListener::bind(l.socket("vfkit.sock")).unwrap();
        thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            // The head and the body arrive in separate writes, so read on
            // until the body shows up or the client gives up.
            let mut seen = Vec::new();
            let mut buf = [0u8; 512];
            while let Ok(n @ 1..) = conn.read(&mut buf) {
                seen.extend_from_slice(&buf[..n]);
                if String::from_utf8_lossy(&seen).contains("HardStop") {
                    gone.store(true, Ordering::SeqCst);
                    break;
                }
            }
            // Like vfkit at times: gone before the reply is written.
        });
    }

    #[test]
    fn a_guest_that_powers_off_is_a_clean_stop() {
        let l = layout("stop-clean");
        let gone = Arc::new(AtomicBool::new(false));
        fake_guest(&l, "ok\n", true, gone.clone());
        let stopped = stop_sequence(
            &l,
            FAST,
            &mut Fake {
                gone,
                killed: false,
            },
        );
        assert_eq!(stopped.method, StopMethod::Clean);
    }

    #[test]
    fn a_vfkit_already_gone_is_a_clean_stop() {
        let l = layout("stop-gone");
        let gone = Arc::new(AtomicBool::new(true));
        let stopped = stop_sequence(
            &l,
            FAST,
            &mut Fake {
                gone,
                killed: false,
            },
        );
        assert_eq!(stopped.method, StopMethod::Clean);
    }

    #[test]
    fn a_guest_that_ignores_the_stop_gets_hardstop_even_with_no_reply() {
        let l = layout("stop-hard");
        let gone = Arc::new(AtomicBool::new(false));
        fake_guest(&l, "ignored\n", false, gone.clone());
        fake_vfkit(&l, gone.clone());
        let stopped = stop_sequence(
            &l,
            FAST,
            &mut Fake {
                gone,
                killed: false,
            },
        );
        assert_eq!(stopped.method, StopMethod::HardStop);
        // The deadline runs from the request: stop window plus grace, not more.
        assert!(stopped.seconds < 1.5, "{}", stopped.seconds);
    }

    #[test]
    fn a_hung_guest_does_not_push_hardstop_back() {
        let l = layout("stop-hung");
        let gone = Arc::new(AtomicBool::new(false));
        hung_guest(&l);
        fake_vfkit(&l, gone.clone());
        let stopped = stop_sequence(
            &l,
            FAST,
            &mut Fake {
                gone,
                killed: false,
            },
        );
        assert_eq!(stopped.method, StopMethod::HardStop);
        assert!(stopped.seconds < 1.5, "{}", stopped.seconds);
    }

    #[test]
    fn a_vfkit_that_survives_hardstop_is_killed() {
        let l = layout("stop-kill");
        let gone = Arc::new(AtomicBool::new(false));
        let mut fake = Fake {
            gone,
            killed: false,
        };
        let stopped = stop_sequence(&l, FAST, &mut fake);
        assert_eq!(stopped.method, StopMethod::Killed);
        assert!(fake.killed);
    }

    #[test]
    fn identity_needs_the_program_and_this_user() {
        assert!(identity_matches("  501 vfkit           ", "vfkit", 501));
        assert!(identity_matches("501 vfkit-aarch64-ap", "vfkit", 501));
        assert!(identity_matches("501 gvproxy", "gvproxy", 501));
        assert!(!identity_matches("0 vfkit", "vfkit", 501), "root's vfkit");
        assert!(
            !identity_matches("502 vfkit", "vfkit", 501),
            "another user's"
        );
        assert!(!identity_matches("501 vfkitx", "vfkit", 501));
        assert!(!identity_matches("501 sleep", "vfkit", 501));
        assert!(!identity_matches("501 gvproxy", "vfkit", 501));
        assert!(!identity_matches("", "vfkit", 501));
        assert!(!identity_matches("501", "vfkit", 501));
        assert!(!identity_matches("501 vfkit extra", "vfkit", 501));
    }

    #[test]
    fn pid_0_1_and_this_process_are_never_targets() {
        assert!(Pid::verified(0, "vfkit").is_none());
        assert!(Pid::verified(1, "launchd").is_none());
        assert!(Pid::verified(-1, "vfkit").is_none());
        assert!(Pid::verified(std::process::id() as i32, "vfkit").is_none());
    }

    #[test]
    fn a_stale_vfkit_pid_is_killed_after_the_deadlines() {
        let l = layout("stop-pid");
        let child = stand_in::spawn(&l.run, "vfkit", ["--pidfile", "x"], true);
        let pid = stand_in::reap(child);
        let mut target = Pid::verified(pid, "vfkit").expect("the stand-in is our vfkit");
        let stopped = stop_sequence(&l, FAST, &mut target);
        assert_eq!(stopped.method, StopMethod::Killed);
        assert!(gone_by(
            &mut target,
            Instant::now() + Duration::from_secs(5)
        ));
    }

    #[test]
    fn a_pid_running_another_program_is_never_signalled() {
        let dir = scratch_dir("stop-wrong");
        let child = stand_in::spawn(&dir, "sleeper", ["x"], false);
        let mut child = child;
        assert!(Pid::verified(child.id() as i32, "vfkit").is_none());
        assert!(Pid::verified(child.id() as i32, "sleeper").is_some());
        assert!(matches!(child.try_wait(), Ok(None)), "still running");
        child.kill().unwrap();
        child.wait().unwrap();
    }
}
