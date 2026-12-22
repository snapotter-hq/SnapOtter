//! Installs, boots and stops the macOS VM (spec 4.3). The order is A2's
//! host/vm.sh, which booted the 2.3.0 runtime, with Plan 2's guest contract and
//! the decisions in plan 4. `MacVm` installs, removes and launches; the
//! `RunningVm` it returns watches vfkit, carries control commands, keeps the
//! guest clock right and stops the VM in order.
use super::console::ConsolePump;
use super::control;
use super::disks::{self, DATA_IMG_BYTES};
use super::gvproxy;
use super::layout::{ensure_private_dir, rotate_log, VmLayout};
use super::sizing;
use super::stale;
use super::stop::{self, StopMethod, StopTimings, Stopped};
use super::timemachine;
use super::unix_http;
use super::vfkit::{self, BootFlags, VmSize};
use crate::backend::VerifiedArtifact;
use crate::extract::{remove_tree, ExtractError};
use anyhow::{bail, Context, Result};
use std::collections::BTreeMap;
use std::ffi::{CString, OsString};
use std::fs;
use std::io::{self, Write};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime};

/// How long gvproxy gets to open its two sockets.
const SOCKET_WAIT: Duration = Duration::from_secs(5);
/// How often the guest clock is corrected (plan decision 11).
const CLOCK_EVERY: Duration = Duration::from_secs(60);
/// From HardStop to SIGKILL. A2's HardStop ended vfkit within 1.1 s of the
/// request reaching it; 10 s is room to spare.
const HARDSTOP_GRACE: Duration = Duration::from_secs(10);
/// From SIGTERM to SIGKILL for gvproxy, which holds no data.
const GVPROXY_GRACE: Duration = Duration::from_secs(2);

/// Fleet-test builds only (Plan 3's cargo feature). Release builds always get
/// the default, so the test commands and the ignored stop can't be switched on.
#[derive(Debug, Default, Clone, Copy)]
pub struct TestOptions {
    pub test_control: bool,
    pub ignore_stop: bool,
    pub memory_mib: Option<u64>,
    /// Let vfkit write `console_log` directly instead of through the console
    /// pump. vmctl exits once the VM is up, so a pump in its process would die
    /// with it and drop everything the guest prints afterwards (shutdown
    /// included). The app keeps the pump for its log cap.
    pub console_direct: bool,
}

impl TestOptions {
    #[cfg(feature = "fleet-test")]
    pub fn from_env() -> Self {
        let on = |key: &str| std::env::var(key).as_deref() == Ok("1");
        Self {
            test_control: on("SNAPOTTER_TEST_VM_CONTROL"),
            ignore_stop: on("SNAPOTTER_TEST_VM_IGNORE_STOP"),
            memory_mib: std::env::var("SNAPOTTER_TEST_VM_MEMORY_MIB")
                .ok()
                .and_then(|v| v.parse().ok()),
            console_direct: false,
        }
    }

    #[cfg(not(feature = "fleet-test"))]
    pub fn from_env() -> Self {
        Self::default()
    }
}

/// A runtime version becomes a folder name under vm/runtimes, so it must be
/// one plain path component. Plan 2's versions look like "2.3.0-r1".
pub fn valid_version(version: &str) -> bool {
    version.len() <= 64
        && version.starts_with(|c: char| c.is_ascii_alphanumeric())
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '+'))
        && !version.ends_with(".partial")
}

fn invalid_version(version: &str) -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidInput,
        format!("{version:?} isn't a runtime version"),
    )
}

fn clone_file(from: &Path, to: &Path) -> io::Result<()> {
    let from = CString::new(from.as_os_str().as_bytes())?;
    let to = CString::new(to.as_os_str().as_bytes())?;
    // SAFETY: two NUL-terminated paths that outlive the call.
    if unsafe { libc::clonefile(from.as_ptr(), to.as_ptr(), 0) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

pub struct MacVm {
    layout: VmLayout,
    sidecars: PathBuf,
    uid: u32,
}

impl MacVm {
    /// `sidecars` holds vfkit and gvproxy: Contents/MacOS in the app.
    pub fn new(data_root: &Path, sidecars: PathBuf) -> Self {
        // SAFETY: getuid has no preconditions and can't fail.
        let uid = unsafe { libc::getuid() };
        Self {
            layout: VmLayout::new(data_root, uid),
            sidecars,
            uid,
        }
    }

    pub fn layout(&self) -> &VmLayout {
        &self.layout
    }

    /// Versions whose folder is complete (disks::INSTALLED_MARKER), sorted.
    pub fn installed_runtimes(&self) -> io::Result<Vec<String>> {
        let entries = match fs::read_dir(self.layout.root.join("runtimes")) {
            Ok(entries) => entries,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        let mut out = Vec::new();
        for entry in entries {
            let name = entry?.file_name().to_string_lossy().into_owned();
            if valid_version(&name) && self.layout.installed_marker(&name).exists() {
                out.push(name);
            }
        }
        out.sort();
        Ok(out)
    }

    /// Unpacks the three verified macOS artifacts into runtimes/<version>/
    /// (disks::install_images): the folder appears whole or not at all.
    /// `progress(done, total)` is in decompressed bytes, and returning false
    /// stops with `cancelled`, leaving nothing behind (Plan 3's contract).
    pub fn install(
        &self,
        version: &str,
        files: &[VerifiedArtifact<'_>],
        progress: &mut dyn FnMut(u64, u64) -> bool,
    ) -> Result<(), ExtractError> {
        if !valid_version(version) {
            return Err(ExtractError {
                code: "manifest_invalid",
                detail: invalid_version(version).to_string(),
            });
        }
        fs::create_dir_all(&self.layout.root).map_err(|e| ExtractError {
            code: "extract_failed",
            detail: format!("creating the VM folder: {e}"),
        })?;
        // Before the first byte lands, so a backup never copies a half install.
        self.exclude_from_time_machine();
        disks::install_images(&self.layout.runtime_dir(version), files, progress)
    }

    pub fn remove(&self, version: &str) -> io::Result<()> {
        if !valid_version(version) {
            return Err(invalid_version(version));
        }
        remove_tree(&self.layout.runtime_dir(version))
    }

    /// Clones data.img. APFS shares the blocks until one side writes, so this
    /// takes no time and no space whatever the library holds. The lock makes
    /// sure no VM has the disk open.
    pub fn backup_data(&self) -> Result<()> {
        let l = &self.layout;
        fs::create_dir_all(&l.root)?;
        let _lock = stale::lock(l)?;
        self.discard_backup()?;
        if !l.data_img().exists() {
            return Ok(());
        }
        let partial = l.data_backup().with_extension("partial");
        clone_file(&l.data_img(), &partial).context("cloning the data disk")?;
        // F_FULLFSYNC: the clone is on the drive before its name says so.
        fs::File::open(&partial)?.sync_all()?;
        fs::rename(&partial, l.data_backup())?;
        fs::File::open(&l.root)?.sync_all()?;
        Ok(())
    }

    /// One rename, so a restore either happened or can be run again.
    pub fn restore_data(&self) -> Result<()> {
        let l = &self.layout;
        if !l.data_backup().exists() {
            return Ok(());
        }
        let _lock = stale::lock(l)?;
        fs::rename(l.data_backup(), l.data_img())?;
        fs::File::open(&l.root)?.sync_all()?;
        Ok(())
    }

    pub fn discard_backup(&self) -> io::Result<()> {
        let backup = self.layout.data_backup();
        for file in [backup.with_extension("partial"), backup] {
            match fs::remove_file(file) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
        }
        Ok(())
    }

    /// Removes every runtime, the VM disks and logs under `vm/`, and the
    /// per-root run directory when it lives outside `vm/` (in the user's
    /// temp dir or /tmp). The caller has stopped the VM first.
    pub fn remove_data(&self) -> io::Result<()> {
        let l = &self.layout;
        remove_tree(&l.root)?;
        if !l.run.starts_with(&l.root) {
            stale::remove_run_files(l);
            // remove_dir fails when a file we didn't put there remains, which
            // is the safe outcome: the directory stays.
            let _ = fs::remove_dir(&l.run);
        }
        Ok(())
    }

    /// What a crashed shell left running. Plan 3's core calls this first while
    /// holding shell.lock; the data-disk lock is taken too, so a VM another
    /// process still owns is never touched.
    pub fn cleanup_stale(&self) -> Result<Vec<String>> {
        if !self.layout.run.exists() {
            return Ok(Vec::new());
        }
        fs::create_dir_all(self.layout.logs())?;
        let _lock = stale::lock(&self.layout)?;
        let lines = stale::cleanup(&self.layout)?;
        for line in &lines {
            backend_log(&self.layout, line);
        }
        Ok(lines)
    }

    /// Boots `version` with the final launch environment, which travels only
    /// on env.img (never an argv). The guest console goes to `console_log`
    /// (the core's runtime log). Returns once vfkit is running; readiness is
    /// the core's job.
    pub fn launch(
        &self,
        version: &str,
        port: u16,
        shell_env: &BTreeMap<String, String>,
        console_log: &Path,
        test: TestOptions,
    ) -> Result<RunningVm> {
        let l = &self.layout;
        if !valid_version(version) {
            return Err(invalid_version(version).into());
        }
        if !l.installed_marker(version).exists() {
            bail!("runtime {version} isn't installed");
        }
        l.check_vfkit_safe()?;
        let env = control::guest_env(shell_env, port)?;
        fs::create_dir_all(l.logs())?;
        ensure_private_dir(&l.run, self.uid)?;
        let lock = stale::lock(l)?;
        for line in stale::cleanup(l)? {
            backend_log(l, &line);
        }
        match self.boot(version, port, &env, console_log, test) {
            Ok((vfkit, gvproxy, size, console)) => {
                let (clock_quit, quit) = mpsc::channel();
                let socket = l.socket("control.sock");
                let clock = thread::spawn(move || clock_loop(&socket, CLOCK_EVERY, &quit));
                Ok(RunningVm {
                    layout: l.clone(),
                    vfkit,
                    gvproxy,
                    lock: Some(lock),
                    clock: Some((clock_quit, clock)),
                    console,
                    stopped: false,
                    size,
                })
            }
            Err(e) => {
                // env.img holds the session token: it never outlives a failed boot.
                stale::remove_run_files(l);
                backend_log(l, &format!("boot failed: {e:#}"));
                Err(e)
            }
        }
    }

    /// Everything after the lock. On an error gvproxy is already ended; the
    /// caller removes the run files.
    fn boot(
        &self,
        version: &str,
        port: u16,
        env: &BTreeMap<String, String>,
        console_log: &Path,
        test: TestOptions,
    ) -> Result<(Child, Child, VmSize, Option<ConsolePump>)> {
        let l = &self.layout;
        self.exclude_from_time_machine();
        for log in [l.vfkit_log(), l.gvproxy_log(), l.logs().join("gvproxy.out")] {
            rotate_log(&log)?;
        }
        disks::ensure_sparse_file(&l.data_img(), DATA_IMG_BYTES).context("creating data.img")?;
        disks::ensure_swap_file(&l.swap_img()).context("creating swap.img")?;

        let host_cpus = thread::available_parallelism()
            .map(|n| n.get() as u32)
            .unwrap_or(4);
        let size = VmSize {
            memory_mib: match test.memory_mib {
                Some(mib) => mib,
                None => sizing::memory_mib(sizing::host_memory_bytes()?),
            },
            cpus: sizing::cpus(host_cpus),
        };
        let flags = BootFlags {
            // Plan decision 6: read from the disk, so no marker file can drift.
            format_data: disks::needs_format(&l.data_img())?,
            test_control: test.test_control,
            test_ignore_stop: test.ignore_stop,
        };
        backend_log(
            l,
            &format!(
                "booting {version}: {} MiB, {} vCPUs, port {port}, format_data={}",
                size.memory_mib, size.cpus, flags.format_data
            ),
        );

        gvproxy::write_private(&l.gvproxy_token(), gvproxy::new_token()?.as_bytes())?;
        gvproxy::write_private(&l.gvproxy_config(), gvproxy::CONFIG_YAML.as_bytes())?;
        disks::write_env_disk(&l.env_img(), env)
            .map_err(|e| anyhow::anyhow!("{}: {}", e.code, e.detail))?;

        let mut gv = spawn(
            &self.sidecars.join("gvproxy"),
            gvproxy::args(l),
            &l.logs().join("gvproxy.out"),
        )?;
        let forwarded = wait_for_gvproxy(&mut gv, l).and_then(|()| expose(l, port));
        if let Err(e) = forwarded {
            end_child(&mut gv);
            return Err(e);
        }
        // vfkit would open a serial log file without O_APPEND and write holes
        // after the cap truncates it, so it gets a FIFO the pump appends from.
        // A short-lived test CLI turns the pump off: its process exits while
        // the VM keeps running, which would take the pump with it.
        let pump = if test.console_direct {
            None
        } else {
            match ConsolePump::start(&l.console_fifo(), console_log) {
                Ok(p) => Some(p),
                Err(e) => {
                    end_child(&mut gv);
                    return Err(e).context("creating the console pipe");
                }
            }
        };
        let console_path: &Path = pump.as_ref().map_or(console_log, |p| p.path());
        match spawn(
            &self.sidecars.join("vfkit"),
            vfkit::args(l, version, size, flags, console_path),
            &l.vfkit_log(),
        ) {
            Ok(vf) => Ok((vf, gv, size, pump)),
            Err(e) => {
                end_child(&mut gv);
                Err(e)
            }
        }
    }

    /// Not worth failing an install or a boot over: the VM works either way,
    /// and the backend log shows it.
    fn exclude_from_time_machine(&self) {
        if let Err(e) = timemachine::exclude(&self.layout.root) {
            backend_log(
                &self.layout,
                &format!("couldn't exclude the VM folder from Time Machine: {e}"),
            );
        }
    }
}

#[derive(Debug)]
pub struct RunningVm {
    layout: VmLayout,
    vfkit: Child,
    gvproxy: Child,
    /// The data-disk lock, held until the VM has stopped.
    lock: Option<fs::File>,
    /// Dropping the sender ends the clock thread at once.
    clock: Option<(Sender<()>, JoinHandle<()>)>,
    /// Copies the guest console into the runtime log until the VM has stopped.
    console: Option<ConsolePump>,
    stopped: bool,
    pub size: VmSize,
}

impl RunningVm {
    pub fn layout(&self) -> &VmLayout {
        &self.layout
    }

    /// Non-blocking. `Some` once vfkit has exited: the VM powered off, or crashed.
    pub fn try_wait(&mut self) -> io::Result<Option<ExitStatus>> {
        self.vfkit.try_wait()
    }

    pub fn control(&self, line: &str) -> io::Result<String> {
        control::send(
            &self.layout.socket("control.sock"),
            line,
            Duration::from_secs(10),
        )
    }

    /// Stop over vsock, HardStop `grace` after the request, SIGKILL 10 s
    /// later; then gvproxy, the run files and the lock. A second call, or one
    /// after vfkit exited by itself, only tidies up.
    pub fn stop(&mut self, grace: Duration) -> Stopped {
        if self.stopped {
            return Stopped {
                method: StopMethod::Clean,
                seconds: 0.0,
            };
        }
        let clock = self.clock.take().map(|(quit, handle)| {
            drop(quit);
            handle
        });
        let timings = StopTimings {
            stop: grace,
            grace: HARDSTOP_GRACE,
        };
        let stopped = stop::stop_sequence(&self.layout, timings, &mut self.vfkit);
        let _ = self.vfkit.wait();
        end_child(&mut self.gvproxy);
        if let Some(handle) = clock {
            let _ = handle.join();
        }
        // After vfkit exited, so its last console bytes are copied first.
        self.console = None;
        stale::remove_run_files(&self.layout);
        self.lock = None;
        backend_log(
            &self.layout,
            &format!(
                "stopped: {:?} after {:.1} s",
                stopped.method, stopped.seconds
            ),
        );
        self.stopped = true;
        stopped
    }
}

/// Plan 3: dropping a handle that is still running must end it.
impl Drop for RunningVm {
    fn drop(&mut self) {
        if !self.stopped {
            self.stop(stop::PRODUCTION.stop);
        }
    }
}

/// The guest clock stands still while the Mac sleeps, and nothing in the guest
/// corrects it (vfkit's --timesync needs a guest agent the image doesn't
/// have). The guest only changes its clock past 1 s of drift. Ends as soon as
/// `quit` gets a message or its sender is dropped.
fn clock_loop(socket: &Path, every: Duration, quit: &Receiver<()>) {
    while let Err(RecvTimeoutError::Timeout) = quit.recv_timeout(every) {
        let line = control::settime_line(SystemTime::now());
        let _ = control::send(socket, &line, Duration::from_secs(3));
    }
}

fn expose(layout: &VmLayout, port: u16) -> Result<()> {
    let status = unix_http::request(
        &layout.socket("gvproxy.sock"),
        "POST",
        "/services/forwarder/expose",
        &gvproxy::expose_body(port),
        Duration::from_secs(3),
    );
    match status {
        Ok(200) => Ok(()),
        other => bail!("gvproxy didn't forward port {port}: {other:?}"),
    }
}

fn spawn(bin: &Path, args: Vec<OsString>, log: &Path) -> Result<Child> {
    use std::os::unix::process::CommandExt;
    let out = fs::OpenOptions::new().create(true).append(true).open(log)?;
    let err = out.try_clone()?;
    let home = std::env::var_os("HOME").unwrap_or_default();
    Command::new(bin)
        .args(args)
        // Nothing from the shell's environment reaches the sidecars.
        .env_clear()
        .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
        .env("HOME", home)
        .stdin(Stdio::null())
        .stdout(out)
        .stderr(err)
        // Its own process group: Ctrl+C in the terminal that started a dev
        // build reaches the shell, which stops the VM in order, not vfkit
        // mid-write.
        .process_group(0)
        .spawn()
        .with_context(|| format!("couldn't start {}", bin.display()))
}

/// SIGTERM, then SIGKILL after GVPROXY_GRACE, then reap.
fn end_child(child: &mut Child) {
    if matches!(child.try_wait(), Ok(Some(_))) {
        return;
    }
    // SAFETY: kill(2) on our own child, which isn't reaped yet, so its pid
    // can't have been reused.
    unsafe {
        libc::kill(child.id() as i32, libc::SIGTERM);
    }
    let deadline = Instant::now() + GVPROXY_GRACE;
    while Instant::now() < deadline {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        thread::sleep(Duration::from_millis(50));
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// gvproxy's API socket counts once it takes a connection: Go binds it before
/// it listens, and a request in between is refused. net.sock is a datagram
/// socket, ready once it exists.
fn gvproxy_ready(layout: &VmLayout) -> bool {
    layout.socket("net.sock").exists() && UnixStream::connect(layout.socket("gvproxy.sock")).is_ok()
}

fn wait_for_gvproxy(child: &mut Child, layout: &VmLayout) -> Result<()> {
    let deadline = Instant::now() + SOCKET_WAIT;
    while !gvproxy_ready(layout) {
        if let Ok(Some(status)) = child.try_wait() {
            bail!("gvproxy exited ({status}) before it was ready");
        }
        if Instant::now() >= deadline {
            bail!(
                "gvproxy didn't open its sockets within {} s",
                SOCKET_WAIT.as_secs()
            );
        }
        thread::sleep(Duration::from_millis(50));
    }
    Ok(())
}

/// Never given the environment, so the token can't reach this log.
fn backend_log(layout: &VmLayout, line: &str) {
    if let Ok(mut f) = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(layout.backend_log())
    {
        let stamp = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "{stamp} {line}");
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::backend::macos::scratch_dir;
    use crate::manifest::{Artifact, Platform, Role};
    use std::io::{BufRead, BufReader};
    use std::io::{Seek, SeekFrom};
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::net::UnixListener;

    const TOKEN: &str = "s3ss10n-t0ken-that-must-stay-off-every-argv";

    /// Stands in for gvproxy: records what it was given, opens both sockets
    /// and answers the forward request (500 when gvproxy.mode says "refuse").
    /// Everything goes beside the script: the sidecars get no environment.
    pub(crate) const FAKE_GVPROXY: &str = r#"#!/usr/bin/python3 -I
import json, os, socket, sys, urllib.parse
here = os.path.dirname(os.path.abspath(sys.argv[0]))
a = sys.argv[1:]
def opt(n): return a[a.index(n) + 1]
def upath(u): return urllib.parse.unquote(u.split("://", 1)[1])
def perm(p): return oct(os.stat(p).st_mode & 0o777)
mode_file = os.path.join(here, "gvproxy.mode")
mode = open(mode_file).read().strip() if os.path.exists(mode_file) else ""
def record(name, value):
    with open(os.path.join(here, name + ".tmp"), "w") as f: json.dump(value, f)
    os.rename(os.path.join(here, name + ".tmp"), os.path.join(here, name))
record("gvproxy.json", {"argv": a, "env": sorted(os.environ), "pid": os.getpid(),
       "token_mode": perm(opt("-api-token-file")), "config_mode": perm(opt("-config")),
       "config": open(opt("-config")).read()})
dg = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM)
dg.bind(upath(opt("-listen-vfkit")))
api = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
api.bind(upath(opt("-listen")))
api.listen(4)
while True:
    c, _ = api.accept()
    data = b""
    while b"\r\n\r\n" not in data:
        chunk = c.recv(4096)
        if not chunk: break
        data += chunk
    if not data:
        c.close()  # the Mac's readiness probe: connect, then hang up
        continue
    head, _, body = data.partition(b"\r\n\r\n")
    n = 0
    for line in head.split(b"\r\n"):
        if line.lower().startswith(b"content-length:"): n = int(line.split(b":")[1])
    while len(body) < n:
        chunk = c.recv(4096)
        if not chunk: break
        body += chunk
    with open(os.path.join(here, "expose.txt"), "ab") as f:
        f.write(head.split(b"\r\n")[0] + b" " + body + b"\n")
    status = b"500 Internal Server Error" if mode == "refuse" else b"200 OK"
    c.sendall(b"HTTP/1.1 " + status + b"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
    c.close()
"#;

    /// Stands in for vfkit: records its arguments and the env disk, answers
    /// control lines on control.sock (exiting on "stop" unless vfkit.mode says
    /// "ignore-stop"), and exits on any request to its REST socket (HardStop).
    pub(crate) const FAKE_VFKIT: &str = r#"#!/usr/bin/python3 -I
import json, os, socket, sys, threading, urllib.parse
here = os.path.dirname(os.path.abspath(sys.argv[0]))
a = sys.argv[1:]
devices = [a[i + 1] for i, x in enumerate(a) if x == "--device"]
def field(d, k): return next(p.split("=", 1)[1] for p in d.split(",") if p.startswith(k + "="))
env_img = field(next(d for d in devices if "deviceId=snapotter-env" in d), "path")
mode_file = os.path.join(here, "vfkit.mode")
mode = open(mode_file).read().strip() if os.path.exists(mode_file) else ""
def record(name, value):
    with open(os.path.join(here, name + ".tmp"), "w") as f: json.dump(value, f)
    os.rename(os.path.join(here, name + ".tmp"), os.path.join(here, name))
record("vfkit.json", {"argv": a, "env": sorted(os.environ), "pid": os.getpid(),
       "env_img_mode": oct(os.stat(env_img).st_mode & 0o777),
       "env_img": open(env_img, "rb").read().rstrip(b"\0").decode()})
def log(line):
    with open(os.path.join(here, "vfkit-commands.txt"), "a") as f: f.write(line + "\n")
def listen(path):
    # Listening before the name appears, so a test that sees the file can connect.
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.bind(path + ".new")
    s.listen(4)
    os.rename(path + ".new", path)
    return s
def rest(s):
    c, _ = s.accept()
    c.recv(4096)
    log("HardStop")
    c.sendall(b"HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\n\r\n")
    c.close()
    os._exit(0)
rest_sock = listen(urllib.parse.unquote(a[a.index("--restful-uri") + 1].split("://", 1)[1]))
threading.Thread(target=rest, args=(rest_sock,), daemon=True).start()
ctl = listen(field(next(d for d in devices if d.startswith("virtio-vsock")), "socketURL"))
while True:
    c, _ = ctl.accept()
    line = c.makefile("rb").readline().decode().strip()
    log(line)
    c.sendall(b"ok\n")
    c.close()
    if line == "stop" and mode != "ignore-stop":
        os._exit(0)
"#;

    struct Rig {
        base: PathBuf,
        sidecars: PathBuf,
        vm: MacVm,
    }

    impl Rig {
        /// A data root whose run dir stays under it (no byte that needs URL
        /// escaping, see layout::url_path_safe), and the two fake sidecars.
        fn new(name: &str) -> Rig {
            let base = scratch_dir(name);
            let sidecars = base.join("bin");
            fs::create_dir_all(&sidecars).unwrap();
            for (file, text) in [("gvproxy", FAKE_GVPROXY), ("vfkit", FAKE_VFKIT)] {
                let path = sidecars.join(file);
                fs::write(&path, text).unwrap();
                fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
            }
            let vm = MacVm::new(&base.join("A_B"), sidecars.clone());
            assert!(
                vm.layout().run.starts_with(&base),
                "the test's run dir must not fall back to the shared /tmp one"
            );
            Rig { base, sidecars, vm }
        }

        fn without_sidecars(name: &str) -> Rig {
            let rig = Rig::new(name);
            fs::remove_file(rig.sidecars.join("gvproxy")).unwrap();
            fs::remove_file(rig.sidecars.join("vfkit")).unwrap();
            rig
        }

        /// Stands in for an install: launch only needs the marker.
        fn installed(self, version: &str) -> Rig {
            let dir = self.vm.layout().runtime_dir(version);
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join(disks::INSTALLED_MARKER), b"").unwrap();
            self
        }

        fn launch(&self, test: TestOptions) -> Result<RunningVm> {
            self.vm.launch(
                "0.0.0-r2",
                41349,
                &shell_env(),
                &self.base.join("runtime.log"),
                test,
            )
        }

        fn launch_version(&self, version: &str) -> Result<RunningVm> {
            self.vm.launch(
                version,
                41349,
                &shell_env(),
                &self.base.join("runtime.log"),
                quick(),
            )
        }

        fn record(&self, name: &str) -> serde_json::Value {
            wait_for(&self.sidecars.join(name));
            let text = fs::read_to_string(self.sidecars.join(name)).unwrap();
            serde_json::from_str(&text).unwrap()
        }

        fn read(&self, name: &str) -> String {
            fs::read_to_string(self.sidecars.join(name)).unwrap_or_default()
        }
    }

    fn shell_env() -> BTreeMap<String, String> {
        [
            ("SNAPOTTER_DESKTOP", "1"),
            ("SNAPOTTER_DESKTOP_TOKEN", TOKEN),
            ("PORT", "41349"),
            ("HOST", "127.0.0.1"),
            ("WORKSPACE_PATH", "/data/workspace"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
    }

    fn wait_for(path: &Path) {
        let deadline = Instant::now() + Duration::from_secs(10);
        while !path.exists() {
            assert!(
                Instant::now() < deadline,
                "{} never appeared",
                path.display()
            );
            thread::sleep(Duration::from_millis(20));
        }
    }

    /// Whether the data-disk lock can be taken within a second. Other tests
    /// in this process spawn children all the time, and a child holds a copy
    /// of every descriptor (the lock's too) for the moment between its fork
    /// and its exec, so one failed try proves nothing.
    fn lock_comes_free(l: &VmLayout) -> bool {
        let deadline = Instant::now() + Duration::from_secs(1);
        loop {
            if stale::lock(l).is_ok() {
                return true;
            }
            if Instant::now() >= deadline {
                return false;
            }
            thread::sleep(Duration::from_millis(20));
        }
    }

    fn alive(pid: i64) -> bool {
        // SAFETY: signal 0 only checks that the process exists.
        unsafe { libc::kill(pid as i32, 0) == 0 }
    }

    fn quick() -> TestOptions {
        TestOptions {
            memory_mib: Some(4608),
            ..TestOptions::default()
        }
    }

    #[test]
    fn versions_are_one_plain_folder_name() {
        for good in ["2.3.0-r1", "0.0.0-r2", "2.3.0+build.7"] {
            assert!(valid_version(good), "{good}");
        }
        for bad in [
            "",
            ".",
            "..",
            "../x",
            "a/b",
            ".hidden",
            "2.3.0.partial",
            "a b",
            "a,b",
            "-r1",
        ] {
            assert!(!valid_version(bad), "{bad:?}");
        }
    }

    #[test]
    fn only_complete_installs_are_listed() {
        let rig = Rig::new("rt-list");
        assert!(rig.vm.installed_runtimes().unwrap().is_empty());
        let runtimes = rig.vm.layout().root.join("runtimes");
        for (name, marked) in [
            ("2.3.0-r1", true),
            ("0.0.0-r2", true),
            ("2.4.0-r1", false),
            ("2.5.0-r1.partial", true),
            (".odd", true),
        ] {
            fs::create_dir_all(runtimes.join(name)).unwrap();
            if marked {
                fs::write(runtimes.join(name).join(disks::INSTALLED_MARKER), b"").unwrap();
            }
        }
        assert_eq!(
            rig.vm.installed_runtimes().unwrap(),
            ["0.0.0-r2", "2.3.0-r1"]
        );
    }

    fn artifact(role: Role, unpacked_size: u64) -> Artifact {
        Artifact {
            platform: Platform::MacosArm64,
            role,
            file: crate::manifest::artifact_file("0.0.0-r2", Platform::MacosArm64, role),
            size: 0,
            sha256: String::new(),
            unpacked_size,
            installed_bytes: unpacked_size,
            image_digest: String::new(),
            fs_uuid: None,
            unpacked_sha256: None,
        }
    }

    /// Three small zstd artifacts, as the core hands them over after checking.
    fn downloads(dir: &Path) -> Vec<(Artifact, PathBuf, Vec<u8>)> {
        [Role::RootfsExt4, Role::Kernel, Role::Initrd]
            .into_iter()
            .map(|role| {
                let data = format!("{role:?} bytes ").repeat(200_000).into_bytes();
                let path = dir.join(format!("{role:?}.zst"));
                fs::write(&path, zstd::encode_all(&data[..], 3).unwrap()).unwrap();
                (artifact(role, data.len() as u64), path, data)
            })
            .collect()
    }

    fn verified(files: &[(Artifact, PathBuf, Vec<u8>)]) -> Vec<VerifiedArtifact<'_>> {
        files
            .iter()
            .map(|(artifact, path, _)| VerifiedArtifact { artifact, path })
            .collect()
    }

    #[test]
    fn install_unpacks_the_runtime_and_keeps_the_vm_out_of_time_machine() {
        let rig = Rig::new("rt-install");
        let files = downloads(&rig.base);
        let total: u64 = files.iter().map(|f| f.2.len() as u64).sum();
        let mut last = (0, 0);
        rig.vm
            .install("0.0.0-r2", &verified(&files), &mut |done, all| {
                last = (done, all);
                true
            })
            .unwrap();
        assert_eq!(last, (total, total));
        let l = rig.vm.layout();
        assert_eq!(fs::read(l.rootfs("0.0.0-r2")).unwrap(), files[0].2);
        assert_eq!(fs::read(l.kernel("0.0.0-r2")).unwrap(), files[1].2);
        assert_eq!(fs::read(l.initrd("0.0.0-r2")).unwrap(), files[2].2);
        assert_eq!(rig.vm.installed_runtimes().unwrap(), ["0.0.0-r2"]);
        assert!(timemachine::is_excluded(&l.root).unwrap());
    }

    #[test]
    fn a_cancelled_install_leaves_nothing_behind() {
        let rig = Rig::new("rt-cancel");
        let files = downloads(&rig.base);
        let err = rig
            .vm
            .install("0.0.0-r2", &verified(&files), &mut |_, _| false)
            .unwrap_err();
        assert_eq!(err.code, "cancelled");
        assert!(rig.vm.installed_runtimes().unwrap().is_empty());
        let runtimes = rig.vm.layout().root.join("runtimes");
        assert_eq!(fs::read_dir(runtimes).unwrap().count(), 0);
    }

    #[test]
    fn a_version_that_could_leave_the_vm_folder_is_refused() {
        let rig = Rig::new("rt-escape");
        let files = downloads(&rig.base);
        let err = rig
            .vm
            .install("../../x", &verified(&files), &mut |_, _| true)
            .unwrap_err();
        assert_eq!(err.code, "manifest_invalid");
        assert!(rig.vm.remove("..").is_err());
        assert!(rig.launch_version("../x").is_err());
    }

    #[test]
    fn remove_deletes_the_read_only_images_and_tolerates_a_missing_one() {
        let rig = Rig::new("rt-remove");
        let files = downloads(&rig.base);
        rig.vm
            .install("0.0.0-r2", &verified(&files), &mut |_, _| true)
            .unwrap();
        rig.vm.remove("0.0.0-r2").unwrap();
        assert!(!rig.vm.layout().runtime_dir("0.0.0-r2").exists());
        rig.vm.remove("0.0.0-r2").unwrap();
    }

    #[test]
    fn launch_refuses_a_runtime_that_is_not_installed() {
        let rig = Rig::new("rt-missing");
        let err = rig.launch(quick()).unwrap_err().to_string();
        assert!(err.contains("isn't installed"), "{err}");
    }

    #[test]
    fn boots_and_stops_in_order_with_the_env_only_on_its_disk() {
        let rig = Rig::new("rt-boot").installed("0.0.0-r2");
        let l = rig.vm.layout().clone();
        let mut vm = rig.launch(quick()).unwrap();
        let gv = rig.record("gvproxy.json");
        let vf = rig.record("vfkit.json");
        wait_for(&l.socket("control.sock"));
        assert!(vm.try_wait().unwrap().is_none());

        // gvproxy: private files, the harmless NAT config, the forward.
        assert_eq!(gv["token_mode"], "0o600");
        assert_eq!(gv["config_mode"], "0o600");
        assert_eq!(gv["config"], gvproxy::CONFIG_YAML);
        assert_eq!(
            rig.read("expose.txt"),
            format!(
                "POST /services/forwarder/expose HTTP/1.1 {}\n",
                gvproxy::expose_body(41349)
            )
        );

        // vfkit: the env disk carries the token and drops HOST; argv doesn't.
        assert_eq!(vf["env_img_mode"], "0o600");
        let env_img = vf["env_img"].as_str().unwrap();
        assert!(env_img.contains(&format!("SNAPOTTER_DESKTOP_TOKEN={TOKEN}\n")));
        assert!(!env_img.contains("HOST="));
        let argv = format!("{} {}", vf["argv"], gv["argv"]);
        assert!(!argv.contains(TOKEN), "the token reached an argv");
        assert!(
            argv.contains("snapotter.format_data=1"),
            "a new data.img is formatted"
        );
        assert!(argv.contains(r#""--memory","4608""#), "{argv}");

        // Nothing from this process's environment reaches the sidecars.
        for record in [&gv, &vf] {
            for key in record["env"].as_array().unwrap() {
                let key = key.as_str().unwrap();
                assert!(
                    !key.starts_with("CARGO") && !key.starts_with("RUST"),
                    "{key}"
                );
            }
        }

        assert_eq!(fs::metadata(l.data_img()).unwrap().len(), DATA_IMG_BYTES);
        assert!(l.swap_img().exists());
        assert!(timemachine::is_excluded(&l.root).unwrap());
        assert!(
            stale::lock(&l).is_err(),
            "the data disk is locked while the VM runs"
        );

        let stopped = vm.stop(Duration::from_secs(5));
        assert_eq!(stopped.method, StopMethod::Clean);
        assert_eq!(rig.read("vfkit-commands.txt"), "stop\n");
        assert!(vm.try_wait().unwrap().is_some());
        assert!(!alive(gv["pid"].as_i64().unwrap()), "gvproxy is ended");
        for gone in [
            l.env_img(),
            l.gvproxy_token(),
            l.socket("gvproxy.sock"),
            l.socket("control.sock"),
        ] {
            assert!(!gone.exists(), "{} outlived the VM", gone.display());
        }
        assert!(lock_comes_free(&l), "stop lets go of the data disk");
        assert_eq!(vm.stop(Duration::from_secs(5)).seconds, 0.0);

        let log = fs::read_to_string(l.backend_log()).unwrap();
        assert!(log.contains("booting 0.0.0-r2: 4608 MiB"), "{log}");
        assert!(log.contains("stopped: Clean"), "{log}");
        assert!(!log.contains(TOKEN));
    }

    #[test]
    fn a_formatted_data_disk_is_not_formatted_again() {
        let rig = Rig::new("rt-noformat").installed("0.0.0-r2");
        let l = rig.vm.layout().clone();
        fs::create_dir_all(&l.root).unwrap();
        disks::ensure_sparse_file(&l.data_img(), DATA_IMG_BYTES).unwrap();
        let mut f = fs::OpenOptions::new()
            .write(true)
            .open(l.data_img())
            .unwrap();
        f.seek(SeekFrom::Start(1080)).unwrap();
        f.write_all(&[0x53, 0xEF]).unwrap();
        let mut vm = rig.launch(quick()).unwrap();
        let vf = rig.record("vfkit.json");
        assert!(!vf["argv"].to_string().contains("snapotter.format_data=1"));
        wait_for(&l.socket("control.sock"));
        vm.stop(Duration::from_secs(5));
    }

    #[test]
    fn a_guest_that_ignores_the_stop_gets_hardstop() {
        let rig = Rig::new("rt-hardstop").installed("0.0.0-r2");
        fs::write(rig.sidecars.join("vfkit.mode"), "ignore-stop").unwrap();
        let mut vm = rig.launch(quick()).unwrap();
        wait_for(&rig.vm.layout().socket("control.sock"));
        wait_for(&rig.vm.layout().socket("vfkit.sock"));
        let stopped = vm.stop(Duration::from_millis(500));
        assert_eq!(stopped.method, StopMethod::HardStop);
        assert_eq!(rig.read("vfkit-commands.txt"), "stop\nHardStop\n");
    }

    #[test]
    fn dropping_a_running_vm_stops_it() {
        let rig = Rig::new("rt-drop").installed("0.0.0-r2");
        let vm = rig.launch(quick()).unwrap();
        let vf = rig.record("vfkit.json");
        let gv = rig.record("gvproxy.json");
        wait_for(&rig.vm.layout().socket("control.sock"));
        drop(vm);
        assert!(!alive(vf["pid"].as_i64().unwrap()));
        assert!(!alive(gv["pid"].as_i64().unwrap()));
        assert!(!rig.vm.layout().env_img().exists());
    }

    #[test]
    fn a_direct_console_turns_off_the_pump_and_points_vfkit_at_the_log() {
        let rig = Rig::new("rt-direct").installed("0.0.0-r2");
        let l = rig.vm.layout().clone();
        let log = rig.base.join("runtime.log");
        let mut vm = rig
            .vm
            .launch(
                "0.0.0-r2",
                41349,
                &shell_env(),
                &log,
                TestOptions {
                    console_direct: true,
                    ..quick()
                },
            )
            .unwrap();
        let vf = rig.record("vfkit.json");
        wait_for(&l.socket("control.sock"));
        let serial = vf["argv"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|a| a.as_str())
            .find(|a| a.starts_with("virtio-serial,logFilePath="))
            .expect("vfkit gets a serial log path");
        assert_eq!(
            serial,
            format!("virtio-serial,logFilePath={}", log.display())
        );
        assert!(
            !l.console_fifo().exists(),
            "a direct console starts no FIFO pump"
        );
        vm.stop(Duration::from_secs(5));
    }

    #[test]
    fn a_vm_that_exits_by_itself_is_tidied_up_by_stop() {
        let rig = Rig::new("rt-exited").installed("0.0.0-r2");
        let mut vm = rig.launch(quick()).unwrap();
        let gv = rig.record("gvproxy.json");
        wait_for(&rig.vm.layout().socket("control.sock"));
        // The guest powering off on its own, as far as the Mac can tell.
        control::send(
            &rig.vm.layout().socket("control.sock"),
            "stop",
            Duration::from_secs(2),
        )
        .unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while vm.try_wait().unwrap().is_none() {
            assert!(Instant::now() < deadline, "the fake vfkit never exited");
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(vm.stop(Duration::from_secs(5)).method, StopMethod::Clean);
        assert!(!alive(gv["pid"].as_i64().unwrap()));
        assert!(!rig.vm.layout().env_img().exists());
    }

    #[test]
    fn a_missing_sidecar_fails_the_boot_and_leaves_no_token_behind() {
        let rig = Rig::without_sidecars("rt-nobin").installed("0.0.0-r2");
        let err = format!("{:#}", rig.launch(quick()).unwrap_err());
        assert!(err.contains("couldn't start"), "{err}");
        let l = rig.vm.layout();
        assert!(!l.env_img().exists());
        assert!(!l.gvproxy_token().exists());
        assert!(lock_comes_free(l), "a failed boot lets go of the data disk");
        let log = fs::read_to_string(l.backend_log()).unwrap();
        assert!(log.contains("boot failed"), "{log}");
        assert!(!log.contains(TOKEN));
    }

    #[test]
    fn a_refused_forward_ends_gvproxy_and_never_starts_vfkit() {
        let rig = Rig::new("rt-refuse").installed("0.0.0-r2");
        fs::write(rig.sidecars.join("gvproxy.mode"), "refuse").unwrap();
        let err = format!("{:#}", rig.launch(quick()).unwrap_err());
        assert!(err.contains("didn't forward port 41349"), "{err}");
        let gv = rig.record("gvproxy.json");
        assert!(!alive(gv["pid"].as_i64().unwrap()));
        assert!(!rig.sidecars.join("vfkit.json").exists());
        assert!(!rig.vm.layout().env_img().exists());
        assert!(!rig.vm.layout().socket("net.sock").exists());
    }

    #[test]
    fn a_bad_launch_env_is_refused_before_anything_starts() {
        let rig = Rig::new("rt-badenv").installed("0.0.0-r2");
        let mut env = shell_env();
        env.insert("LD_PRELOAD".into(), "/evil.dylib".into());
        let err = rig
            .vm
            .launch(
                "0.0.0-r2",
                41349,
                &env,
                &rig.base.join("runtime.log"),
                quick(),
            )
            .unwrap_err()
            .to_string();
        assert!(err.contains("LD_PRELOAD"), "{err}");
        assert!(!rig.sidecars.join("gvproxy.json").exists());
    }

    #[test]
    fn cleanup_stale_with_nothing_left_over_is_quiet() {
        let rig = Rig::new("rt-stale");
        assert!(rig.vm.cleanup_stale().unwrap().is_empty());
        ensure_private_dir(&rig.vm.layout().run, rig.vm.uid).unwrap();
        assert!(rig.vm.cleanup_stale().unwrap().is_empty());
    }

    #[test]
    fn the_clock_sends_settime_until_told_to_quit() {
        let dir = scratch_dir("rt-clock");
        let sock = dir.join("control.sock");
        let listener = UnixListener::bind(&sock).unwrap();
        let server = thread::spawn(move || {
            let mut lines = Vec::new();
            for _ in 0..2 {
                let (mut conn, _) = listener.accept().unwrap();
                let mut line = String::new();
                BufReader::new(&conn).read_line(&mut line).unwrap();
                conn.write_all(b"ok\n").unwrap();
                lines.push(line);
            }
            lines
        });
        let (quit_tx, quit) = mpsc::channel();
        let clock = {
            let sock = sock.clone();
            thread::spawn(move || clock_loop(&sock, Duration::from_millis(50), &quit))
        };
        let lines = server.join().unwrap();
        let now_ms = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap()
            .as_millis();
        for line in &lines {
            let ms: u128 = line
                .strip_prefix("settime ")
                .and_then(|n| n.trim().parse().ok())
                .unwrap_or_else(|| panic!("not a settime line: {line:?}"));
            assert!(now_ms - ms < 5_000, "{line}");
        }
        let asked = Instant::now();
        drop(quit_tx);
        clock.join().unwrap();
        assert!(asked.elapsed() < Duration::from_millis(500));
    }
}
