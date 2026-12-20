//! Starts bwrap and stops the sandbox (spec §4.4, spike A6). SIGTERM goes to
//! the init bwrap reports as child-pid, which is PID 1 of the sandbox thanks
//! to --as-pid-1; SIGKILL to it after the grace takes every process down,
//! because the kernel kills a PID namespace's members when its init dies and
//! bwrap only exits after that.

use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufReader, Write};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use super::bwrap::{ENV_FD, STATUS_FD};
use crate::backend::{BackendError, ExitStatus, RuntimeHandle, StopOutcome};

/// How long bwrap gets to report the init's PID before the start fails.
const CHILD_PID_TIMEOUT: Duration = Duration::from_secs(20);
/// After SIGKILL to the init, how long bwrap gets to exit before it is
/// killed too (--die-with-parent then takes the init down).
const KILL_WAIT: Duration = Duration::from_secs(5);
const POLL: Duration = Duration::from_millis(50);
/// launch.env travels over a pipe from a writer thread started after bwrap,
/// so a small pipe under a tight pipe-user-pages-soft can't deadlock the
/// start. The cap bounds that thread's allocation and the pipe volume.
const MAX_ENV_BYTES: usize = 32 * 1024;

fn os_err(code: &'static str, e: io::Error) -> BackendError {
    BackendError::new(code, e.to_string())
}

fn cloexec_pipe() -> io::Result<(OwnedFd, OwnedFd)> {
    let mut fds = [0 as RawFd; 2];
    // SAFETY: pipe2 writes two new descriptors into `fds` when it returns 0.
    if unsafe { libc::pipe2(fds.as_mut_ptr(), libc::O_CLOEXEC) } != 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: both are fresh descriptors that nothing else owns.
    Ok(unsafe { (OwnedFd::from_raw_fd(fds[0]), OwnedFd::from_raw_fd(fds[1])) })
}

/// A close-on-exec copy numbered 10 or higher, so the child's dup2 onto fds 3
/// and 4 can't overwrite one source with the other.
fn high_copy(fd: &OwnedFd) -> io::Result<OwnedFd> {
    // SAFETY: F_DUPFD_CLOEXEC returns a new descriptor or -1.
    let n = unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_DUPFD_CLOEXEC, 10) };
    if n < 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: `n` is a fresh descriptor that nothing else owns.
    Ok(unsafe { OwnedFd::from_raw_fd(n) })
}

/// Descriptors from here up are neither stdio nor the two pipes.
const FIRST_STRAY_FD: libc::c_uint = 5;

/// The soft RLIMIT_NOFILE, read before fork for cloexec_from's fallback.
fn open_fd_limit() -> libc::c_uint {
    let mut lim = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    // SAFETY: getrlimit fills `lim` when it returns 0.
    if unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut lim) } != 0 {
        return 65_536;
    }
    // RLIM_INFINITY would make the fallback loop run for hours; no kernel
    // default allows more than 2^20 descriptors.
    libc::c_uint::try_from(lim.rlim_cur.min(1 << 20)).unwrap_or(1 << 20)
}

/// Marks every descriptor from `first` up close-on-exec, so a stray one a
/// library left inheritable never reaches the sandbox. Close-on-exec rather
/// than close: std's own exec-error pipe must stay open until exec, or a
/// failed exec would look like a successful one. Runs between fork and exec,
/// so only async-signal-safe calls.
fn cloexec_from(first: libc::c_uint, limit: libc::c_uint) {
    // SAFETY: close_range(2) with CLOSE_RANGE_CLOEXEC only sets flags.
    let done = unsafe {
        libc::syscall(
            libc::SYS_close_range,
            first,
            libc::c_uint::MAX,
            libc::CLOSE_RANGE_CLOEXEC,
        )
    } == 0;
    if done {
        return;
    }
    // Kernels before 5.11 lack the flag (ENOSYS or EINVAL): set it one by one.
    for fd in first..limit {
        // SAFETY: F_SETFD on a descriptor that may not exist just fails.
        unsafe { libc::fcntl(fd as RawFd, libc::F_SETFD, libc::FD_CLOEXEC) };
    }
}

/// Field 22 of /proc/<pid>/stat, so a recycled PID isn't mistaken for ours.
fn start_ticks(pid: u32) -> Option<u64> {
    let stat = fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    stat.rsplit_once(')')?
        .1
        .split_whitespace()
        .nth(19)?
        .parse()
        .ok()
}

/// A PID a status line may name. 0 and negative numbers mean a process group
/// or every process to kill(2), and 1 is the host's init.
fn signalable(pid: i64) -> Option<u32> {
    u32::try_from(pid).ok().filter(|p| *p > 1)
}

/// Kills a bwrap a crashed shell left behind. Normally --die-with-parent got
/// there first and this only removes the file.
pub fn kill_stale(pid_file: &Path) {
    if let Ok(text) = fs::read_to_string(pid_file) {
        let mut it = text.split_whitespace();
        let pid = it
            .next()
            .and_then(|p| p.parse::<i64>().ok())
            .and_then(signalable);
        let ticks = it.next().and_then(|t| t.parse::<u64>().ok());
        if let (Some(pid), Some(ticks)) = (pid, ticks) {
            let comm = fs::read_to_string(format!("/proc/{pid}/comm")).unwrap_or_default();
            if start_ticks(pid) == Some(ticks) && comm.trim() == "bwrap" {
                // SAFETY: kill(2) on a PID just matched by its start time.
                unsafe { libc::kill(pid as i32, libc::SIGKILL) };
            }
        }
    }
    let _ = fs::remove_file(pid_file);
}

pub struct LinuxHandle {
    child: Child,
    init_pid: u32,
    /// The init's start time, checked before every signal: once the init has
    /// exited and bwrap reaped it, its PID can belong to anything.
    init_ticks: Option<u64>,
    exit_code: Arc<Mutex<Option<i32>>>,
    reader: Option<JoinHandle<()>>,
    pid_file: PathBuf,
    done: Option<ExitStatus>,
}

pub fn spawn(
    bwrap: &Path,
    args: &[OsString],
    env_sh: &str,
    log: &Path,
    pid_file: &Path,
) -> Result<LinuxHandle, BackendError> {
    spawn_with_env_pipe_size(bwrap, args, env_sh, log, pid_file, None)
}

#[cfg(test)]
fn spawn_with_small_env_pipe(
    bwrap: &Path,
    args: &[OsString],
    env_sh: &str,
    log: &Path,
    pid_file: &Path,
    bytes: libc::c_int,
) -> Result<LinuxHandle, BackendError> {
    spawn_with_env_pipe_size(bwrap, args, env_sh, log, pid_file, Some(bytes))
}

fn spawn_with_env_pipe_size(
    bwrap: &Path,
    args: &[OsString],
    env_sh: &str,
    log: &Path,
    pid_file: &Path,
    env_pipe_bytes: Option<libc::c_int>,
) -> Result<LinuxHandle, BackendError> {
    let start_err = |e| os_err("sandbox_start_failed", e);
    if env_sh.len() > MAX_ENV_BYTES {
        return Err(BackendError::new(
            "sandbox_start_failed",
            format!(
                "the launch environment is {} bytes, over the 32 KiB limit",
                env_sh.len()
            ),
        ));
    }
    let (status_r, status_w) = cloexec_pipe().map_err(start_err)?;
    let (env_r, env_w) = cloexec_pipe().map_err(start_err)?;
    if let Some(bytes) = env_pipe_bytes {
        // Tests shrink the env pipe to simulate a tight pipe-user-pages-soft
        // without touching the host sysctl.
        // SAFETY: F_SETPIPE_SZ only changes the capacity of our own pipe.
        if unsafe { libc::fcntl(env_w.as_raw_fd(), libc::F_SETPIPE_SZ, bytes) } < 0 {
            return Err(start_err(io::Error::last_os_error()));
        }
    }
    // The launch env is written by a thread after bwrap starts. A pipe can
    // be as small as 8 KiB under a tight pipe-user-pages-soft, so a blocking
    // write before spawn would deadlock whenever env_sh exceeded that (and
    // forever if bwrap exited before reading it).
    // The low originals must close now: a status write end left open here
    // means the reader never sees EOF when bwrap dies before reporting.
    let status_w = {
        let low = status_w;
        high_copy(&low).map_err(start_err)?
    };
    let env_r = {
        let low = env_r;
        high_copy(&low).map_err(start_err)?
    };
    let out = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log)
        .map_err(start_err)?;
    let err = out.try_clone().map_err(start_err)?;
    let (sw, er) = (status_w.as_raw_fd(), env_r.as_raw_fd());

    let mut cmd = Command::new(bwrap);
    // Its own process group, so a terminal's Ctrl+C reaches only the shell,
    // which then stops the runtime cleanly.
    cmd.args(args)
        .env_clear()
        .stdin(Stdio::null())
        .stdout(out)
        .stderr(err)
        .process_group(0);
    let fd_limit = open_fd_limit();
    // SAFETY: only dup2, close_range and fcntl, which are async-signal-safe,
    // run between fork and exec. dup2 clears close-on-exec on the new
    // descriptor.
    unsafe {
        cmd.pre_exec(move || {
            if libc::dup2(sw, STATUS_FD) < 0 || libc::dup2(er, ENV_FD) < 0 {
                return Err(io::Error::last_os_error());
            }
            cloexec_from(FIRST_STRAY_FD, fd_limit);
            Ok(())
        });
    }
    let mut child = cmd.spawn().map_err(start_err)?;
    // The parent's copies must go, or the reader never sees EOF and bwrap's
    // env read never ends.
    drop(status_w);
    drop(env_r);
    let env_bytes = env_sh.as_bytes().to_vec();
    let _env_writer = std::thread::spawn(move || {
        // BrokenPipe means bwrap exited before reading the env; the status
        // reader and the wait below already report that failure.
        let _ = File::from(env_w).write_all(&env_bytes);
    });

    let exit_code = Arc::new(Mutex::new(None));
    let (pid_tx, pid_rx) = mpsc::channel();
    let codes = exit_code.clone();
    let reader = std::thread::spawn(move || {
        let stream = serde_json::Deserializer::from_reader(BufReader::new(File::from(status_r)))
            .into_iter::<serde_json::Value>();
        for value in stream {
            let Ok(v) = value else { break };
            if let Some(pid) = v.get("child-pid").and_then(|p| p.as_i64()) {
                let _ = pid_tx.send(pid);
            }
            if let Some(code) = v.get("exit-code").and_then(|c| c.as_i64()) {
                *codes.lock().unwrap() = i32::try_from(code).ok();
            }
        }
    });
    // Disconnected (bwrap exited before reporting) returns at once.
    let reported = pid_rx.recv_timeout(CHILD_PID_TIMEOUT);
    let Some(init_pid) = reported.ok().and_then(signalable) else {
        let _ = child.kill();
        let _ = child.wait();
        let _ = reader.join();
        return Err(BackendError::new(
            "sandbox_start_failed",
            "bwrap reported no usable child pid; see runtime.log",
        ));
    };
    let init_ticks = start_ticks(init_pid);
    if let Some(ticks) = start_ticks(child.id()) {
        let _ = fs::write(pid_file, format!("{} {ticks}\n", child.id()));
    }
    Ok(LinuxHandle {
        child,
        init_pid,
        init_ticks,
        exit_code,
        reader: Some(reader),
        pid_file: pid_file.to_path_buf(),
        done: None,
    })
}

impl LinuxHandle {
    fn finish(&mut self, s: std::process::ExitStatus) -> ExitStatus {
        // bwrap writes {"exit-code": N} before it exits; wait for the reader
        // to take it, then prefer it over bwrap's own status.
        if let Some(r) = self.reader.take() {
            let _ = r.join();
        }
        let status = match (*self.exit_code.lock().unwrap(), s.code(), s.signal()) {
            (Some(code), _, _) | (None, Some(code), _) => ExitStatus::Code(code),
            (None, None, Some(sig)) => ExitStatus::Signal(sig),
            _ => ExitStatus::Unknown,
        };
        self.done = Some(status);
        let _ = fs::remove_file(&self.pid_file);
        status
    }

    fn init_alive(&self) -> bool {
        self.init_ticks.is_some() && start_ticks(self.init_pid) == self.init_ticks
    }

    fn signal_init(&self, sig: i32) {
        if self.init_alive() {
            // SAFETY: kill(2) on the sandbox's init, matched by its start time.
            unsafe { libc::kill(self.init_pid as i32, sig) };
        }
    }

    /// SIGKILL to the init, then to bwrap if it outlives KILL_WAIT, and reap.
    fn force(&mut self) -> Result<ExitStatus, BackendError> {
        self.signal_init(libc::SIGKILL);
        let deadline = Instant::now() + KILL_WAIT;
        loop {
            match self.child.try_wait() {
                Ok(Some(s)) => return Ok(self.finish(s)),
                Ok(None) if Instant::now() < deadline => std::thread::sleep(POLL),
                Ok(None) => break,
                Err(e) => return Err(os_err("sandbox_wait_failed", e)),
            }
        }
        let _ = self.child.kill();
        let s = self
            .child
            .wait()
            .map_err(|e| os_err("sandbox_wait_failed", e))?;
        Ok(self.finish(s))
    }
}

impl RuntimeHandle for LinuxHandle {
    fn try_wait(&mut self) -> Result<Option<ExitStatus>, BackendError> {
        if self.done.is_some() {
            return Ok(self.done);
        }
        match self.child.try_wait() {
            Ok(Some(s)) => Ok(Some(self.finish(s))),
            Ok(None) => Ok(None),
            Err(e) => Err(os_err("sandbox_wait_failed", e)),
        }
    }

    fn stop(&mut self, grace: Duration) -> Result<StopOutcome, BackendError> {
        let started = Instant::now();
        let outcome = |st: ExitStatus| StopOutcome {
            clean: st == ExitStatus::Code(0),
            took: started.elapsed(),
        };
        if let Some(st) = self.try_wait()? {
            return Ok(outcome(st));
        }
        self.signal_init(libc::SIGTERM);
        while started.elapsed() < grace {
            if let Some(st) = self.try_wait()? {
                return Ok(outcome(st));
            }
            std::thread::sleep(POLL);
        }
        self.force()?;
        Ok(StopOutcome {
            clean: false,
            took: started.elapsed(),
        })
    }
}

impl Drop for LinuxHandle {
    fn drop(&mut self) {
        if self.done.is_none() {
            let _ = self.force();
        }
    }
}

#[cfg(test)]
pub(crate) mod tests_support {
    use std::fs;
    use std::path::Path;

    /// The PID namespace of `pid`, as its /proc/<pid>/ns/pid link reads.
    pub fn pid_namespace(pid: u32) -> String {
        fs::read_link(format!("/proc/{pid}/ns/pid"))
            .unwrap()
            .to_string_lossy()
            .into_owned()
    }

    /// The sandbox's init, from the bwrap PID in `pid_file`: with
    /// --as-pid-1, bwrap's one child is the init.
    pub fn init_pid(pid_file: &Path) -> u32 {
        let text = fs::read_to_string(pid_file).unwrap();
        let bwrap: u32 = text.split_whitespace().next().unwrap().parse().unwrap();
        let children = fs::read_to_string(format!("/proc/{bwrap}/task/{bwrap}/children")).unwrap();
        children.split_whitespace().next().unwrap().parse().unwrap()
    }

    pub fn pid_namespace_of_child(pid_file: &Path) -> String {
        pid_namespace(init_pid(pid_file))
    }

    /// Every PID whose PID namespace is `ns`.
    pub fn pids_in(ns: &str) -> Vec<u32> {
        fs::read_dir("/proc")
            .unwrap()
            .flatten()
            .filter_map(|e| e.file_name().to_str()?.parse::<u32>().ok())
            .filter(|pid| {
                fs::read_link(format!("/proc/{pid}/ns/pid"))
                    .map(|l| l.to_string_lossy() == ns)
                    .unwrap_or(false)
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::tests_support::{pid_namespace, pids_in};
    use super::*;
    use crate::backend::linux::bwrap::{bwrap_args, SandboxSpec};
    use crate::backend::linux::select;
    use std::os::unix::fs::symlink;

    /// A bwrap that can make user namespaces here: on ubuntu_gpu, the .deb's
    /// /usr/lib/snapotter/bwrap or the AppImage helper's
    /// /usr/local/lib/snapotter/bwrap. Under CI the real-sandbox tests must
    /// run, so a missing SNAPOTTER_TEST_BWRAP fails them instead of passing.
    fn test_bwrap() -> Option<PathBuf> {
        let Some(p) = std::env::var_os("SNAPOTTER_TEST_BWRAP") else {
            let ci = std::env::var("CI").unwrap_or_default();
            assert!(
                matches!(ci.as_str(), "" | "0" | "false"),
                "CI={ci} but SNAPOTTER_TEST_BWRAP is unset: the real-sandbox tests would pass without running"
            );
            return None;
        };
        let p = PathBuf::from(p);
        assert!(
            select::probe(&p),
            "SNAPOTTER_TEST_BWRAP={} can't build a sandbox",
            p.display()
        );
        Some(p)
    }

    /// A runtime directory that borrows the host's /usr, enough for /bin/sh.
    fn runtime(dir: &Path) -> PathBuf {
        let rt = dir.join("rt");
        for d in ["usr", "data", "tmp", "run", "proc", "dev", "sys", "etc"] {
            fs::create_dir_all(rt.join(d)).unwrap();
        }
        for (link, target) in [
            ("bin", "usr/bin"),
            ("sbin", "usr/sbin"),
            ("lib", "usr/lib"),
            ("lib64", "usr/lib64"),
        ] {
            symlink(target, rt.join(link)).unwrap();
        }
        fs::write(rt.join("etc/resolv.conf"), "").unwrap();
        rt
    }

    fn start(dir: &Path, bwrap: &Path, script: &str) -> (LinuxHandle, PathBuf) {
        let (data, tmp) = (dir.join("data"), dir.join("tmp"));
        fs::create_dir_all(&data).unwrap();
        fs::create_dir_all(&tmp).unwrap();
        let spec = SandboxSpec {
            runtime: runtime(dir),
            data,
            tmp,
            dev_binds: vec![],
            ro_binds: vec![("/usr".into(), "/usr".into())],
            command: vec!["/bin/sh".into(), "-c".into(), script.into()],
        };
        let log = dir.join("runtime.log");
        let h = spawn(
            bwrap,
            &bwrap_args(&spec),
            "export FOO='bar'\n",
            &log,
            &dir.join("runtime.pid"),
        )
        .unwrap();
        (h, log)
    }

    fn wait_for_log(log: &Path, needle: &str) {
        let deadline = Instant::now() + Duration::from_secs(10);
        while !fs::read_to_string(log).unwrap_or_default().contains(needle) {
            assert!(
                Instant::now() < deadline,
                "no {needle:?} in {}",
                fs::read_to_string(log).unwrap_or_default()
            );
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn a_clean_stop_delivers_sigterm_to_the_init() {
        let Some(bwrap) = test_bwrap() else {
            return eprintln!("skipped: SNAPOTTER_TEST_BWRAP unset");
        };
        let dir = tempfile::tempdir().unwrap();
        let (mut h, log) = start(
            dir.path(),
            &bwrap,
            "trap 'echo got-term; exit 0' TERM; /usr/bin/cat /run/snapotter/launch.env; echo started; while :; do /usr/bin/sleep 0.1; done",
        );
        wait_for_log(&log, "started");
        assert!(fs::read_to_string(&log)
            .unwrap()
            .contains("export FOO='bar'"));
        assert!(dir.path().join("runtime.pid").exists());
        let out = h.stop(Duration::from_secs(5)).unwrap();
        assert!(out.clean, "{out:?}");
        assert!(out.took < Duration::from_secs(3));
        assert!(fs::read_to_string(&log).unwrap().contains("got-term"));
        assert!(!dir.path().join("runtime.pid").exists());
    }

    #[test]
    fn an_init_that_ignores_sigterm_is_killed_with_its_children() {
        let Some(bwrap) = test_bwrap() else {
            return eprintln!("skipped: SNAPOTTER_TEST_BWRAP unset");
        };
        let dir = tempfile::tempdir().unwrap();
        // A grandchild that also ignores SIGTERM must go with the init.
        let (mut h, log) = start(
            dir.path(),
            &bwrap,
            "trap '' TERM; (trap '' TERM; exec /usr/bin/sleep 600) & echo started; while :; do /usr/bin/sleep 0.1; done",
        );
        wait_for_log(&log, "started");
        let ns = pid_namespace(h.init_pid);
        assert!(pids_in(&ns).len() >= 2);
        let out = h.stop(Duration::from_secs(1)).unwrap();
        assert!(!out.clean);
        assert!(out.took >= Duration::from_secs(1));
        assert_eq!(pids_in(&ns), Vec::<u32>::new());
        assert!(!dir.path().join("runtime.pid").exists());
    }

    #[test]
    fn dropping_a_running_handle_kills_the_sandbox() {
        let Some(bwrap) = test_bwrap() else {
            return eprintln!("skipped: SNAPOTTER_TEST_BWRAP unset");
        };
        let dir = tempfile::tempdir().unwrap();
        let (h, log) = start(
            dir.path(),
            &bwrap,
            "echo started; while :; do /usr/bin/sleep 0.1; done",
        );
        wait_for_log(&log, "started");
        let ns = pid_namespace(h.init_pid);
        drop(h);
        assert_eq!(pids_in(&ns), Vec::<u32>::new());
    }

    #[test]
    fn an_exit_is_reported_with_its_code() {
        let Some(bwrap) = test_bwrap() else {
            return eprintln!("skipped: SNAPOTTER_TEST_BWRAP unset");
        };
        let dir = tempfile::tempdir().unwrap();
        let (mut h, _) = start(dir.path(), &bwrap, "echo started; exit 3");
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if let Some(st) = h.try_wait().unwrap() {
                assert_eq!(st, ExitStatus::Code(3));
                break;
            }
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(!dir.path().join("runtime.pid").exists());
    }

    #[test]
    fn a_bwrap_that_reports_no_child_fails_the_start() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("runtime.log");
        let pid_file = dir.path().join("runtime.pid");
        let e = spawn(Path::new("/bin/true"), &[], "", &log, &pid_file)
            .err()
            .unwrap();
        assert_eq!(e.code, "sandbox_start_failed");
        assert!(!pid_file.exists());
    }

    #[test]
    fn a_status_line_naming_pid_0_1_or_negative_is_never_signalled() {
        assert_eq!(signalable(0), None);
        assert_eq!(signalable(1), None);
        assert_eq!(signalable(-1), None);
        assert_eq!(signalable(i64::from(u32::MAX) + 1), None);
        assert_eq!(signalable(4242), Some(4242));
        // A fake bwrap that reports {"child-pid": -1}: kill(-1) would take
        // down every process of this user.
        let dir = tempfile::tempdir().unwrap();
        let fake = dir.path().join("fake-bwrap");
        fs::write(
            &fake,
            "#!/bin/sh\nprintf '{\"child-pid\": -1}' >&3\nexec sleep 30\n",
        )
        .unwrap();
        fs::set_permissions(&fake, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        let started = Instant::now();
        let e = spawn(
            &fake,
            &[],
            "",
            &dir.path().join("runtime.log"),
            &dir.path().join("runtime.pid"),
        )
        .err()
        .unwrap();
        assert_eq!(e.code, "sandbox_start_failed");
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn a_pid_file_for_a_dead_process_is_only_removed() {
        let dir = tempfile::tempdir().unwrap();
        let pf = dir.path().join("runtime.pid");
        fs::write(&pf, "999999 1\n").unwrap();
        kill_stale(&pf);
        assert!(!pf.exists());
    }

    #[test]
    fn a_pid_file_naming_a_live_non_bwrap_process_kills_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let mut sleeper = Command::new("sleep").arg("30").spawn().unwrap();
        let ticks = start_ticks(sleeper.id()).unwrap();
        let pf = dir.path().join("runtime.pid");
        fs::write(&pf, format!("{} {ticks}\n", sleeper.id())).unwrap();
        kill_stale(&pf);
        assert!(!pf.exists());
        assert!(sleeper.try_wait().unwrap().is_none());
        sleeper.kill().unwrap();
        let _ = sleeper.wait();
    }
    /// The descriptors `/usr/bin/ls /proc/$$/fd` printed: the shell's own,
    /// since ls is a separate process and `; :` stops sh from exec'ing it.
    fn listed_fds(log: &Path) -> Vec<String> {
        fs::read_to_string(log)
            .unwrap_or_default()
            .lines()
            .take_while(|l| *l != "started")
            .filter(|l| !l.is_empty() && l.bytes().all(|b| b.is_ascii_digit()))
            .map(str::to_string)
            .collect()
    }

    #[test]
    fn only_stdio_and_the_two_pipes_reach_bwrap() {
        let dir = tempfile::tempdir().unwrap();
        // A stray descriptor without close-on-exec, as a library might leave.
        let stray = File::open("/dev/null").unwrap();
        // SAFETY: clears FD_CLOEXEC on a descriptor this test owns.
        assert_eq!(
            unsafe { libc::fcntl(stray.as_raw_fd(), libc::F_SETFD, 0) },
            0
        );
        let log = dir.path().join("runtime.log");
        let _ = spawn(
            Path::new("/bin/sh"),
            &["-c".into(), "/usr/bin/ls /proc/$$/fd; :".into()],
            "",
            &log,
            &dir.path().join("runtime.pid"),
        );
        drop(stray);
        assert_eq!(listed_fds(&log), ["0", "1", "2", "3", "4"]);
    }

    #[test]
    fn the_sandbox_gets_no_stray_descriptors() {
        let Some(bwrap) = test_bwrap() else {
            return eprintln!("skipped: SNAPOTTER_TEST_BWRAP unset");
        };
        let dir = tempfile::tempdir().unwrap();
        let stray = File::open("/dev/null").unwrap();
        // SAFETY: clears FD_CLOEXEC on a descriptor this test owns.
        assert_eq!(
            unsafe { libc::fcntl(stray.as_raw_fd(), libc::F_SETFD, 0) },
            0
        );
        let (mut h, log) = start(
            dir.path(),
            &bwrap,
            "/usr/bin/ls /proc/$$/fd; echo started; while :; do /usr/bin/sleep 0.1; done",
        );
        drop(stray);
        wait_for_log(&log, "started");
        let fds = listed_fds(&log);
        assert!(fds.len() >= 3 && fds[..3] == ["0", "1", "2"], "{fds:?}");
        assert!(
            fds[3..].iter().all(|f| f == "3" || f == "4"),
            "only 0-2 (and bwrap's 3/4) belong in the sandbox: {fds:?}"
        );
        h.stop(Duration::from_secs(5)).unwrap();
    }

    #[test]
    fn a_launch_env_over_32_kib_is_refused_before_bwrap_starts() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("runtime.log");
        let e = spawn(
            Path::new("/bin/sh"),
            &["-c".into(), "echo ran".into()],
            &"x".repeat(32 * 1024 + 1),
            &log,
            &dir.path().join("runtime.pid"),
        )
        .err()
        .unwrap();
        assert_eq!(e.code, "sandbox_start_failed");
        assert!(e.detail.contains("32 KiB"), "{}", e.detail);
        assert!(!fs::read_to_string(&log).unwrap_or_default().contains("ran"));
        // At the limit it goes ahead (and /bin/true then reports no child).
        let e = spawn(
            Path::new("/bin/true"),
            &[],
            &"x".repeat(32 * 1024),
            &log,
            &dir.path().join("runtime.pid"),
        )
        .err()
        .unwrap();
        assert!(!e.detail.contains("32 KiB"), "{}", e.detail);
    }

    #[test]
    fn a_large_env_over_a_4k_pipe_does_not_block_spawn() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let fake = dir.path().join("fake-bwrap");
        fs::write(
            &fake,
            "#!/bin/sh\nprintf '{\"child-pid\": %d}\\n' \"$$\" >&3\nexec sleep 30\n",
        )
        .unwrap();
        fs::set_permissions(&fake, fs::Permissions::from_mode(0o755)).unwrap();
        let env_sh = format!("export A='{}'\n", "x".repeat(30_000));
        let log = dir.path().join("runtime.log");
        let pid_file = dir.path().join("runtime.pid");
        // Run in a detached thread so a regression that blocks before spawn
        // fails after the timeout instead of hanging the suite.
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let started = Instant::now();
            let result = spawn_with_small_env_pipe(&fake, &[], &env_sh, &log, &pid_file, 4096);
            let elapsed = started.elapsed();
            let ok = result.is_ok();
            drop(result);
            let _ = tx.send((ok, elapsed));
        });
        let (ok, elapsed) = rx
            .recv_timeout(Duration::from_secs(2))
            .expect("spawn waited for the env writer");
        assert!(ok, "spawn failed");
        assert!(elapsed < Duration::from_secs(2));
    }

    #[test]
    fn a_large_env_over_a_4k_pipe_still_reaches_a_reader() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let fake = dir.path().join("fake-bwrap");
        let out = dir.path().join("env.out");
        fs::write(
            &fake,
            format!(
                "#!/bin/sh\nprintf '{{\"child-pid\": %d}}\\n' \"$$\" >&3\ncat <&4 > '{}'\n",
                out.display()
            ),
        )
        .unwrap();
        fs::set_permissions(&fake, fs::Permissions::from_mode(0o755)).unwrap();
        let env_sh = format!("export A='{}'\n", "y".repeat(30_000));
        let log = dir.path().join("runtime.log");
        let pid_file = dir.path().join("runtime.pid");
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let result = (|| -> Result<(), String> {
                let mut handle =
                    spawn_with_small_env_pipe(&fake, &[], &env_sh, &log, &pid_file, 4096)
                        .map_err(|e| format!("spawn failed: {}", e.detail))?;
                let deadline = Instant::now() + Duration::from_secs(5);
                loop {
                    if fs::read_to_string(&out).ok().as_deref() == Some(env_sh.as_str()) {
                        break;
                    }
                    if Instant::now() >= deadline {
                        return Err("env never reached the reader".to_string());
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
                let _ = handle.stop(Duration::from_secs(2));
                Ok(())
            })();
            let _ = tx.send(result);
        });
        rx.recv_timeout(Duration::from_secs(8))
            .expect("spawn or env reader blocked")
            .unwrap();
    }
}
