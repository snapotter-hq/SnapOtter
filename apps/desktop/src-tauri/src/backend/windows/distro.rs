//! The SnapOtter distro, through wsl.exe. Every call that changes anything
//! names this distro and no other (the user's own distros are never touched).

use super::cli::{WslCallError, WslCli};
use super::errors::WslErrorKind;
use super::meminfo;
use super::setup_state::SparseState;
use super::DISTRO;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

/// Where the distro's VHD lives: `%LOCALAPPDATA%\SnapOtter\wsl` (Plan 5 spec
/// change 1). The uninstall hook deletes this folder by name.
pub fn install_dir(root: &Path) -> PathBuf {
    root.join("wsl")
}

/// Runtime disks sit under `runtimes\<version>\runtime.vhdx` and are attached
/// to the WSL VM with `wsl --mount --vhd --bare`, so `--terminate` and
/// `--unregister` do not detach them. An attached file stays open and cannot
/// be deleted, and `--unmount` needs the full absolute path.
const RUNTIMES_DIR: &str = "runtimes";
const DISK_FILE: &str = "runtime.vhdx";
const DETACH_TIMEOUT: Duration = Duration::from_secs(120);

fn runtime_disks(root: &Path) -> std::io::Result<Vec<PathBuf>> {
    let entries = match std::fs::read_dir(root.join(RUNTIMES_DIR)) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut disks = Vec::new();
    for entry in entries {
        let entry = entry?;
        if !entry.file_type()?.is_dir() {
            continue;
        }
        let disk = entry.path().join(DISK_FILE);
        if std::fs::symlink_metadata(&disk)
            .map(|meta| meta.is_file())
            .unwrap_or(false)
        {
            disks.push(disk);
        }
    }
    disks.sort();
    Ok(disks)
}

fn is_not_attached(code: &str) -> bool {
    let code = code.to_ascii_uppercase();
    code.contains("NOT_ATTACHED") || code.contains("NOT_MOUNTED") || code == "ERROR_FILE_NOT_FOUND"
}

/// Detaches one runtime disk from the WSL VM. A disk that is already
/// detached, or a machine without WSL, counts as success. Only ever this
/// full path: a bare `wsl --unmount` would detach the user's own disks too.
fn detach_runtime_disk(cli: &dyn WslCli, disk: &Path) -> Result<(), String> {
    let path = disk.to_string_lossy();
    let out = match cli.run(&["--unmount", &path], None, DETACH_TIMEOUT) {
        Ok(out) => out,
        Err(WslCallError::NotInstalled) => return Ok(()),
        Err(e) => return Err(e.to_string()),
    };
    if out.success() {
        return Ok(());
    }
    match out.error_kind() {
        WslErrorKind::Other(code) if is_not_attached(&code) => Ok(()),
        WslErrorKind::WslNotInstalled => Ok(()),
        kind => Err(kind.code()),
    }
}

fn clear_readonly(path: &Path) {
    if let Ok(meta) = std::fs::metadata(path) {
        let mut perms = meta.permissions();
        if perms.readonly() {
            #[allow(clippy::permissions_set_readonly_false)]
            perms.set_readonly(false);
            let _ = std::fs::set_permissions(path, perms);
        }
    }
}

/// Unregisters the SnapOtter distro, if it exists, and removes its folder
/// (the VHDX), its runtime disks plus the backend's setup state under `root`.
/// Only distros named SnapOtter are ever touched. A missing WSL or distro is
/// fine: orphaned VHDX folders and runtime disks still go.
pub fn remove_data(cli: &dyn WslCli, root: &Path) -> Result<(), DistroError> {
    let d = Distro::new(cli);
    let mut first: Option<String> = None;
    let mut note = |e: String| {
        if first.is_none() {
            first = Some(e);
        }
    };
    let mut remove_install_dir = true;
    let exists = match d.is_registered() {
        Ok(v) => v,
        Err(e) => {
            note(format!("listing distros: {e}"));
            remove_install_dir = false;
            false
        }
    };
    if exists {
        if let Err(e) = d.terminate() {
            note(format!("terminating the distro: {e}"));
        }
        if let Err(e) = d.unregister() {
            note(format!("unregistering the distro: {e}"));
            // Keep the VHDX folder while the distro is still registered;
            // deleting it would leave WSL pointing at a missing disk.
            remove_install_dir = false;
        }
    }
    // wsl-setup.json also holds the disk setup state, so deleting it resets
    // that state along with the rest of the backend's setup.
    let mut paths = vec![root.join("wsl-setup.json"), root.join("wsl-setup.json.tmp")];
    if remove_install_dir {
        paths.push(install_dir(root));
        // Keep the runtime disks as well while the distro is still
        // registered, so a failed unregister leaves the runtime intact.
        match runtime_disks(root) {
            Ok(disks) => {
                let mut all_detached = true;
                for disk in &disks {
                    match detach_runtime_disk(cli, disk) {
                        Ok(()) => clear_readonly(disk),
                        Err(e) => {
                            note(format!("detaching {}: {e}", disk.display()));
                            all_detached = false;
                        }
                    }
                }
                // If any detach failed, keep the whole runtimes tree. A busy
                // disk is still open, and deleting it would fail or lose a
                // disk whose state is unresolved.
                if all_detached {
                    paths.push(root.join(RUNTIMES_DIR));
                }
            }
            Err(e) => note(format!("listing runtime disks: {e}")),
        }
    }
    for path in paths {
        if let Err(e) = crate::extract::remove_tree(&path) {
            note(format!("removing {}: {e}", path.display()));
        }
    }
    match first {
        Some(message) => Err(DistroError::Call(message)),
        None => Ok(()),
    }
}

/// The launcher tar the NSIS installer bundles. It sits under its own
/// resource folder, not `wsl\`, so the uninstaller never touches the live
/// distro's folder when it removes resources (W13).
pub fn launcher_tar(resource_dir: &Path) -> PathBuf {
    resource_dir
        .join("wsl-launcher")
        .join("launcher-rootfs.tar")
}

/// Throwaway distros for the Windows integration tests start with this.
pub const TEST_DISTRO_PREFIX: &str = "SoPlan5";

/// Exit status of a launcher script that couldn't take its lock (lib.sh).
pub const LOCK_BUSY: i32 = 75;

/// Exit statuses of mount.sh and boot.sh (lib.sh's mount_disk): the disk
/// holds no runtime of that version, no attached disk has the UUID, and
/// the version is already installed from a tar.
pub const NOT_A_RUNTIME: i32 = 65;
pub const DISK_NOT_ATTACHED: i32 = 67;
pub const ALREADY_INSTALLED: i32 = 73;

#[derive(Debug)]
pub enum DistroError {
    Wsl(WslErrorKind),
    Call(String),
    /// A launcher script exited non-zero; `message` is its last stderr line.
    Launcher {
        status: Option<i32>,
        message: String,
    },
}

impl std::fmt::Display for DistroError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Wsl(kind) => write!(f, "wsl.exe: {}", kind.code()),
            Self::Call(e) => write!(f, "{e}"),
            Self::Launcher { status, message } => {
                write!(f, "launcher exited {status:?}: {message}")
            }
        }
    }
}

impl std::error::Error for DistroError {}

impl From<WslCallError> for DistroError {
    fn from(e: WslCallError) -> Self {
        match e {
            WslCallError::NotInstalled => DistroError::Wsl(WslErrorKind::WslNotInstalled),
            other => DistroError::Call(other.to_string()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LauncherStatus {
    pub launcher: String,
    pub running: bool,
    pub installed: Vec<String>,
    /// The distro's MemTotal, from launcher layout 5 on. Each wsl.exe call
    /// costs about a second, so what status.sh can answer it answers.
    pub mem_total_kib: Option<u64>,
    /// Whether some process holds boot.sh's lock, from layout 5 on.
    pub boot_lock_held: Option<bool>,
    /// The installed runtimes that run from an attached disk (rootfs-vhdx),
    /// from layout 7 on. Empty from an older launcher, which has none.
    pub disks: Vec<String>,
}

/// status.sh's `key=value` lines. The first three keys must be there; the
/// last two are missing from an older launcher.
pub fn parse_status(text: &str) -> Option<LauncherStatus> {
    let mut launcher = None;
    let mut running = None;
    let mut installed = None;
    let mut mem_total_kib = None;
    let mut boot_lock_held = None;
    let mut disks = Vec::new();
    for line in text.lines() {
        match line.split_once('=') {
            Some(("launcher", v)) => launcher = Some(v.trim().to_string()),
            Some(("running", v)) => running = Some(v.trim() == "yes"),
            Some(("installed", v)) => {
                installed = Some(v.split_whitespace().map(String::from).collect())
            }
            Some(("memtotal_kib", v)) => mem_total_kib = v.trim().parse().ok(),
            Some(("boot_lock", v)) => boot_lock_held = Some(v.trim() == "held"),
            Some(("disks", v)) => disks = v.split_whitespace().map(String::from).collect(),
            _ => {}
        }
    }
    Some(LauncherStatus {
        launcher: launcher?,
        running: running?,
        installed: installed?,
        mem_total_kib,
        boot_lock_held,
        disks,
    })
}

#[derive(Debug, PartialEq, Eq)]
pub enum SparseAttempt {
    Done,
    InUse,
    Unsupported,
}

pub struct Distro<'a> {
    cli: &'a dyn WslCli,
    name: &'a str,
}

const SHORT: Duration = Duration::from_secs(60);

/// Where a launcher refresh unpacks the new scripts: on the distro's own
/// disk, so refresh.sh can swap them with /opt/launcher in one rename.
const LAUNCHER_STAGE: &str = "/opt/.launcher-new";
const STAGED_REFRESH: &str = "/opt/.launcher-new/opt/launcher/refresh.sh";

/// The command that unpacks the bundled launcher tar, fed on stdin.
pub const LAUNCHER_UNPACK: [&str; 8] = [
    "tar",
    "-x",
    "-p",
    "-f",
    "-",
    "--one-top-level=/opt/.launcher-new",
    "opt/launcher",
    "etc/wsl.conf",
];

impl<'a> Distro<'a> {
    pub fn new(cli: &'a dyn WslCli) -> Self {
        Self { cli, name: DISTRO }
    }

    /// For the Windows integration tests, which use a throwaway name. Any
    /// other name is a bug that could unregister the user's own distro.
    pub fn named(cli: &'a dyn WslCli, name: &'a str) -> Self {
        assert!(
            name == DISTRO || name.starts_with(TEST_DISTRO_PREFIX),
            "refusing to manage the distro {name:?}"
        );
        Self { cli, name }
    }

    pub fn name(&self) -> &str {
        self.name
    }

    fn in_distro(&self, cmd: &[&str], timeout: Duration) -> Result<String, DistroError> {
        let mut args = vec!["-d", self.name, "-u", "root", "--"];
        args.extend_from_slice(cmd);
        let out = self.cli.run(&args, None, timeout)?;
        if out.success() {
            return Ok(out.stdout);
        }
        match out.error_kind() {
            WslErrorKind::Unrecognized => Err(DistroError::Launcher {
                status: out.exit_code,
                message: out.stderr.lines().last().unwrap_or("").to_string(),
            }),
            kind => Err(DistroError::Wsl(kind)),
        }
    }

    pub fn exists(&self) -> Result<bool, DistroError> {
        let out = self.cli.run(&["--list", "--quiet"], None, SHORT)?;
        if out.success() {
            return Ok(out.stdout.lines().any(|l| l.trim() == self.name));
        }
        match out.error_kind() {
            // No distros at all (W21 confirms the symbol on a clean PC).
            WslErrorKind::Other(code) if code == "WSL_E_DEFAULT_DISTRO_NOT_FOUND" => Ok(false),
            kind => Err(DistroError::Wsl(kind)),
        }
    }

    /// `exists`, with a machine that has no WSL at all counted as not having
    /// the distro. Any other error means nobody could tell.
    pub fn is_registered(&self) -> Result<bool, DistroError> {
        match self.exists() {
            Err(DistroError::Wsl(WslErrorKind::WslNotInstalled)) => Ok(false),
            answer => answer,
        }
    }

    pub fn import(&self, install_dir: &Path, launcher_tar: &Path) -> Result<(), DistroError> {
        let dir = install_dir.to_string_lossy();
        let tar = launcher_tar.to_string_lossy();
        let out = self.cli.run(
            &["--import", self.name, &dir, &tar, "--version", "2"],
            None,
            Duration::from_secs(600),
        )?;
        if out.success() {
            Ok(())
        } else {
            Err(DistroError::Wsl(out.error_kind()))
        }
    }

    pub fn try_sparse(&self) -> SparseAttempt {
        match self.cli.run(
            &["--manage", self.name, "--set-sparse", "true"],
            None,
            SHORT,
        ) {
            Ok(out) if out.success() => SparseAttempt::Done,
            Ok(out) if out.error_kind() == WslErrorKind::VhdInUse => SparseAttempt::InUse,
            Ok(_) => SparseAttempt::Unsupported,
            Err(WslCallError::TimedOut(_)) => SparseAttempt::InUse,
            Err(_) => SparseAttempt::Unsupported,
        }
    }

    pub fn terminate(&self) -> Result<(), DistroError> {
        let out = self.cli.run(&["--terminate", self.name], None, SHORT)?;
        match (out.success(), out.error_kind()) {
            (true, _) | (false, WslErrorKind::DistroNotFound) => Ok(()),
            (false, kind) => Err(DistroError::Wsl(kind)),
        }
    }

    pub fn unregister(&self) -> Result<(), DistroError> {
        let out = self
            .cli
            .run(&["--unregister", self.name], None, Duration::from_secs(300))?;
        match (out.success(), out.error_kind()) {
            (true, _) | (false, WslErrorKind::DistroNotFound) => Ok(()),
            (false, kind) => Err(DistroError::Wsl(kind)),
        }
    }

    pub fn status(&self) -> Result<LauncherStatus, DistroError> {
        let text = self.in_distro(&["/opt/launcher/status.sh"], SHORT)?;
        parse_status(&text).ok_or_else(|| DistroError::Launcher {
            status: Some(0),
            message: format!("unreadable status: {text:?}"),
        })
    }

    /// The launcher's status, with the scripts replaced first when they
    /// aren't `version` or can't answer (#6707: a refresh cut short used to
    /// leave scripts that failed before anything could replace them). Only
    /// status.sh failing counts as broken scripts; WSL itself failing or
    /// timing out is returned as it is. `unpack` streams the bundled tar into
    /// `LAUNCHER_UNPACK`. True when the scripts were replaced, which the new
    /// status has confirmed by then.
    pub fn ready_launcher(
        &self,
        version: &str,
        unpack: &mut dyn FnMut() -> Result<(), DistroError>,
    ) -> Result<(LauncherStatus, bool), DistroError> {
        match self.status() {
            Ok(status) if status.launcher == version => return Ok((status, false)),
            Ok(_) | Err(DistroError::Launcher { .. }) => {}
            Err(e) => return Err(e),
        }
        self.in_distro(&["rm", "-rf", LAUNCHER_STAGE], SHORT)?;
        unpack()?;
        self.in_distro(&["sh", STAGED_REFRESH, version], SHORT)?;
        let status = self.status()?;
        if status.launcher != version {
            return Err(DistroError::Call(format!(
                "the launcher is {:?} after a refresh to {version:?}",
                status.launcher
            )));
        }
        Ok((status, true))
    }

    pub fn ports_busy(&self, ports: &[u16]) -> Result<Vec<u16>, DistroError> {
        let owned: Vec<String> = ports.iter().map(u16::to_string).collect();
        let mut cmd = vec!["/opt/launcher/ports-busy.sh"];
        cmd.extend(owned.iter().map(String::as_str));
        let text = self.in_distro(&cmd, SHORT)?;
        Ok(text.lines().filter_map(|l| l.trim().parse().ok()).collect())
    }

    /// Every port something in WSL listens on, in one call.
    pub fn ports_listening(&self) -> Result<Vec<u16>, DistroError> {
        let text = self.in_distro(&["/opt/launcher/ports-busy.sh"], SHORT)?;
        Ok(text.lines().filter_map(|l| l.trim().parse().ok()).collect())
    }

    pub fn mem_total_kib(&self) -> Result<Option<u64>, DistroError> {
        Ok(meminfo::mem_total_kib(
            &self.in_distro(&["cat", "/proc/meminfo"], SHORT)?,
        ))
    }

    /// SIGTERM, then SIGKILL at `deadline_s`. True when it stopped on its own.
    pub fn stop_runtime(&self, deadline_s: u64) -> Result<bool, DistroError> {
        let secs = deadline_s.to_string();
        match self.in_distro(
            &["/opt/launcher/stop.sh", &secs],
            Duration::from_secs(deadline_s + 30),
        ) {
            Ok(_) => Ok(true),
            Err(DistroError::Launcher {
                status: Some(1), ..
            }) => Ok(false),
            Err(e) => Err(e),
        }
    }

    /// Install `version` from the disk the shell attached, found by its
    /// filesystem UUID (mount.sh).
    pub fn mount_runtime(&self, version: &str, fs_uuid: &str) -> Result<(), DistroError> {
        self.in_distro(&["/opt/launcher/mount.sh", version, fs_uuid], SHORT)
            .map(|_| ())
    }

    pub fn remove_runtime(&self, version: &str) -> Result<(), DistroError> {
        self.in_distro(
            &["/opt/launcher/remove.sh", version],
            Duration::from_secs(600),
        )
        .map(|_| ())
    }

    /// Deletes what a cancelled or failed install left of `version`: its
    /// partial tree, or a tree that a cut-short tar let through. remove.sh
    /// takes extract.sh's lock, so while the Linux side of an abandoned
    /// extract is still winding down it exits 75; wait for it, `tries` times.
    pub fn discard_install(
        &self,
        version: &str,
        tries: u32,
        wait: Duration,
        sleep: &dyn Fn(Duration),
    ) -> Result<(), DistroError> {
        let mut attempt = 0;
        loop {
            attempt += 1;
            match self.remove_runtime(version) {
                Err(DistroError::Launcher {
                    status: Some(LOCK_BUSY),
                    ..
                }) if attempt < tries => sleep(wait),
                other => return other,
            }
        }
    }
}

/// Set the sparse flag, waiting for WSL to let go of the VHD (measured: about
/// 60 s after an import with nothing else running). Never forces it with
/// `wsl --shutdown`, which would stop the user's other distros. `lock` keeps
/// an attempt from racing a start of the distro; `stop` ends the retries
/// early, for example when the runtime is about to be unpacked.
pub fn sparse_with_retry(
    d: &Distro,
    tries: u32,
    wait: Duration,
    sleep: &dyn Fn(Duration),
    lock: &Mutex<()>,
    stop: &dyn Fn() -> bool,
) -> SparseState {
    for attempt in 0..tries {
        if stop() {
            return SparseState::Pending;
        }
        let result = {
            let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
            d.try_sparse()
        };
        match result {
            SparseAttempt::Done => return SparseState::Done,
            SparseAttempt::Unsupported => return SparseState::Unsupported,
            SparseAttempt::InUse if attempt + 1 < tries => sleep(wait),
            SparseAttempt::InUse => {}
        }
    }
    SparseState::Pending
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::windows::cli::fake::{FakeResponse, FakeWsl};
    use crate::backend::windows::cli::WslOutput;
    use std::fs;
    use std::time::Duration;

    fn exit(code: i32, stderr: &str) -> FakeResponse {
        FakeResponse::Out(WslOutput {
            exit_code: Some(code),
            stdout: String::new(),
            stderr: stderr.into(),
        })
    }

    const SPARSE: [&str; 4] = ["--manage", "SnapOtter", "--set-sparse", "true"];

    #[test]
    fn paths_under_the_root_and_the_resources() {
        assert_eq!(
            install_dir(Path::new("/r/SnapOtter")),
            Path::new("/r/SnapOtter/wsl")
        );
        assert_eq!(
            launcher_tar(Path::new("/res")),
            Path::new("/res/wsl-launcher/launcher-rootfs.tar")
        );
    }

    #[test]
    fn exists_reads_the_quiet_list() {
        let fake = FakeWsl::new(vec![(
            vec!["--list", "--quiet"],
            FakeWsl::ok("Ubuntu\r\ndocker-desktop\r\nSnapOtter\r\n"),
        )]);
        assert!(Distro::new(&fake).exists().unwrap());
        let fake = FakeWsl::new(vec![(
            vec!["--list", "--quiet"],
            FakeWsl::ok("Ubuntu\r\nSnapOtterOld\r\n"),
        )]);
        assert!(!Distro::new(&fake).exists().unwrap());
        let none = FakeWsl::new(vec![(
            vec!["--list", "--quiet"],
            FakeWsl::fail("Error code: Wsl/WSL_E_DEFAULT_DISTRO_NOT_FOUND"),
        )]);
        assert!(!Distro::new(&none).exists().unwrap());
        let missing = FakeWsl::new(vec![(
            vec!["--list", "--quiet"],
            FakeResponse::NotInstalled,
        )]);
        assert!(matches!(
            Distro::new(&missing).exists(),
            Err(DistroError::Wsl(WslErrorKind::WslNotInstalled))
        ));
    }

    #[test]
    fn import_maps_virtualization_off() {
        let fake = FakeWsl::new(vec![(
            vec![
                "--import",
                "SnapOtter",
                r"C:\d\wsl",
                r"C:\r\launcher-rootfs.tar",
                "--version",
                "2",
            ],
            FakeWsl::fail(
                "Error code: Wsl/Service/CreateInstance/CreateVm/HCS/HCS_E_HYPERV_NOT_INSTALLED",
            ),
        )]);
        let err = Distro::new(&fake)
            .import(
                Path::new(r"C:\d\wsl"),
                Path::new(r"C:\r\launcher-rootfs.tar"),
            )
            .unwrap_err();
        assert!(matches!(
            err,
            DistroError::Wsl(WslErrorKind::VirtualizationDisabled)
        ));
    }

    #[test]
    fn sparse_retries_while_the_vhd_is_in_use() {
        let in_use = "Error code: Wsl/Service/ERROR_SHARING_VIOLATION";
        let fake = FakeWsl::new(vec![
            (SPARSE.to_vec(), FakeWsl::fail(in_use)),
            (SPARSE.to_vec(), FakeResponse::TimedOut),
            (
                SPARSE.to_vec(),
                FakeWsl::ok("wsl: Sparse VHDs are currently experimental."),
            ),
        ]);
        let lock = Mutex::new(());
        let slept = Mutex::new(0);
        let state = sparse_with_retry(
            &Distro::new(&fake),
            18,
            Duration::from_secs(10),
            &|_| *slept.lock().unwrap() += 1,
            &lock,
            &|| false,
        );
        assert_eq!(state, SparseState::Done);
        assert_eq!(*slept.lock().unwrap(), 2);
        fake.assert_done();
    }

    #[test]
    fn sparse_stays_pending_when_the_tries_run_out() {
        let in_use = "Error code: Wsl/Service/ERROR_SHARING_VIOLATION";
        let fake = FakeWsl::new(vec![
            (SPARSE.to_vec(), FakeWsl::fail(in_use)),
            (SPARSE.to_vec(), FakeWsl::fail(in_use)),
        ]);
        let lock = Mutex::new(());
        let slept = Mutex::new(0);
        let state = sparse_with_retry(
            &Distro::new(&fake),
            2,
            Duration::ZERO,
            &|_| *slept.lock().unwrap() += 1,
            &lock,
            &|| false,
        );
        assert_eq!(state, SparseState::Pending);
        // No pointless sleep after the last try.
        assert_eq!(*slept.lock().unwrap(), 1);
        fake.assert_done();
    }

    #[test]
    fn sparse_gives_up_on_an_unknown_option_and_on_stop() {
        let fake = FakeWsl::new(vec![(
            SPARSE.to_vec(),
            FakeWsl::fail("Invalid command line option: --manage"),
        )]);
        let lock = Mutex::new(());
        assert_eq!(
            sparse_with_retry(
                &Distro::new(&fake),
                18,
                Duration::ZERO,
                &|_| {},
                &lock,
                &|| false
            ),
            SparseState::Unsupported
        );
        let fake = FakeWsl::new(vec![]);
        assert_eq!(
            sparse_with_retry(
                &Distro::new(&fake),
                18,
                Duration::ZERO,
                &|_| {},
                &lock,
                &|| true
            ),
            SparseState::Pending
        );
    }

    #[test]
    fn status_and_ports() {
        let fake = FakeWsl::new(vec![
            (
                vec![
                    "-d",
                    "SnapOtter",
                    "-u",
                    "root",
                    "--",
                    "/opt/launcher/status.sh",
                ],
                FakeWsl::ok("launcher=1\nrunning=no\ninstalled=2.3.0-r1 2.3.0-r2\n"),
            ),
            (
                vec![
                    "-d",
                    "SnapOtter",
                    "-u",
                    "root",
                    "--",
                    "/opt/launcher/ports-busy.sh",
                    "1349",
                    "5432",
                ],
                FakeWsl::ok("5432\n"),
            ),
        ]);
        let d = Distro::new(&fake);
        let s = d.status().unwrap();
        assert_eq!(
            s,
            LauncherStatus {
                launcher: "1".into(),
                running: false,
                installed: vec!["2.3.0-r1".into(), "2.3.0-r2".into()],
                mem_total_kib: None,
                boot_lock_held: None,
                disks: vec![],
            }
        );
        assert_eq!(d.ports_busy(&[1349, 5432]).unwrap(), vec![5432]);
    }

    #[test]
    fn status_carries_the_memory_and_the_lock_from_layout_5() {
        let s = parse_status(
            "launcher=5\nrunning=no\ninstalled=2.3.0-r1\nmemtotal_kib=12250780\nboot_lock=free\n",
        )
        .unwrap();
        assert_eq!(s.mem_total_kib, Some(12_250_780));
        assert_eq!(s.boot_lock_held, Some(false));
        let held = parse_status("launcher=5\nrunning=yes\ninstalled=\nboot_lock=held\n").unwrap();
        assert_eq!(held.boot_lock_held, Some(true));
        assert_eq!(held.mem_total_kib, None);
        // An older launcher says nothing about either.
        let old = parse_status("launcher=4\nrunning=no\ninstalled=\n").unwrap();
        assert_eq!((old.mem_total_kib, old.boot_lock_held), (None, None));
        assert!(old.disks.is_empty());
    }

    #[test]
    fn status_names_the_runtimes_on_a_disk_from_layout_7() {
        let s = parse_status(
            "launcher=7\nrunning=no\ninstalled=2.3.0-r1 2.4.0-r1\ndisks=2.4.0-r1\nboot_lock=free\n",
        )
        .unwrap();
        assert_eq!(s.installed, ["2.3.0-r1", "2.4.0-r1"]);
        assert_eq!(s.disks, ["2.4.0-r1"]);
    }

    #[test]
    fn mount_runtime_names_the_version_and_the_uuid() {
        let uuid = "4b0c7a52-1f3e-5d6a-9b8c-0d1e2f3a4b5c";
        let call = vec![
            "-d",
            "SnapOtter",
            "-u",
            "root",
            "--",
            "/opt/launcher/mount.sh",
            "2.4.0-r1",
            uuid,
        ];
        let fake = FakeWsl::new(vec![
            (call.clone(), FakeWsl::ok("mount: installed 2.4.0-r1\n")),
            (
                call,
                FakeResponse::Out(WslOutput {
                    exit_code: Some(DISK_NOT_ATTACHED),
                    stdout: String::new(),
                    stderr: "mount.sh: no attached disk has filesystem x\n".into(),
                }),
            ),
        ]);
        let d = Distro::new(&fake);
        d.mount_runtime("2.4.0-r1", uuid).unwrap();
        assert!(matches!(
            d.mount_runtime("2.4.0-r1", uuid),
            Err(DistroError::Launcher {
                status: Some(DISK_NOT_ATTACHED),
                ..
            })
        ));
    }

    #[test]
    fn every_listening_port_comes_from_one_call() {
        let fake = FakeWsl::new(vec![(
            vec![
                "-d",
                "SnapOtter",
                "-u",
                "root",
                "--",
                "/opt/launcher/ports-busy.sh",
            ],
            FakeWsl::ok("22\n1349\n\n5432\n"),
        )]);
        assert_eq!(
            Distro::new(&fake).ports_listening().unwrap(),
            vec![22, 1349, 5432]
        );
        fake.assert_done();
    }

    #[test]
    fn status_with_nothing_installed_and_a_broken_one() {
        let s = parse_status("launcher=1\nrunning=yes\ninstalled=\n").unwrap();
        assert!(s.running);
        assert!(s.installed.is_empty());
        assert_eq!(parse_status("launcher=1\nrunning=no\n"), None);
        let fake = FakeWsl::new(vec![(
            vec![
                "-d",
                "SnapOtter",
                "-u",
                "root",
                "--",
                "/opt/launcher/status.sh",
            ],
            FakeWsl::ok("garbage"),
        )]);
        assert!(matches!(
            Distro::new(&fake).status(),
            Err(DistroError::Launcher {
                status: Some(0),
                ..
            })
        ));
    }

    fn root_call(cmd: &[&'static str]) -> Vec<&'static str> {
        let mut call = vec!["-d", "SnapOtter", "-u", "root", "--"];
        call.extend_from_slice(cmd);
        call
    }

    fn launcher_is(version: &str) -> FakeResponse {
        FakeWsl::ok(&format!("launcher={version}\nrunning=no\ninstalled=\n"))
    }

    fn refresh_calls(status: FakeResponse) -> Vec<(Vec<&'static str>, FakeResponse)> {
        vec![
            (root_call(&["/opt/launcher/status.sh"]), status),
            (
                root_call(&["rm", "-rf", "/opt/.launcher-new"]),
                FakeWsl::ok(""),
            ),
            (
                root_call(&["sh", "/opt/.launcher-new/opt/launcher/refresh.sh", "8"]),
                FakeWsl::ok(""),
            ),
        ]
    }

    #[test]
    fn a_launcher_that_is_old_damaged_or_broken_is_replaced() {
        let states = [
            launcher_is("7"),
            launcher_is("damaged"),
            FakeWsl::ok(""),
            exit(2, "lib.sh: line 19: syntax error: unexpected end of file\n"),
            exit(127, "sh: /opt/launcher/status.sh: not found\n"),
        ];
        for state in states {
            let mut script = refresh_calls(state);
            script.push((root_call(&["/opt/launcher/status.sh"]), launcher_is("8")));
            let fake = FakeWsl::new(script);
            let mut unpacked = 0;
            let (status, replaced) = Distro::new(&fake)
                .ready_launcher("8", &mut || {
                    unpacked += 1;
                    Ok(())
                })
                .unwrap();
            assert_eq!(
                (status.launcher.as_str(), replaced, unpacked),
                ("8", true, 1)
            );
            fake.assert_done();
        }
    }

    #[test]
    fn a_current_launcher_is_left_alone() {
        let fake = FakeWsl::new(vec![(
            root_call(&["/opt/launcher/status.sh"]),
            launcher_is("8"),
        )]);
        let (_, replaced) = Distro::new(&fake)
            .ready_launcher("8", &mut || panic!("unpacked"))
            .unwrap();
        assert!(!replaced);
        fake.assert_done();
    }

    #[test]
    fn wsl_failing_is_not_a_broken_launcher() {
        for answer in [
            FakeWsl::fail("Error code: Wsl/Service/WSL_E_DISTRO_NOT_FOUND"),
            FakeResponse::TimedOut,
        ] {
            let fake = FakeWsl::new(vec![(root_call(&["/opt/launcher/status.sh"]), answer)]);
            assert!(Distro::new(&fake)
                .ready_launcher("8", &mut || panic!("unpacked"))
                .is_err());
            fake.assert_done();
        }
    }

    #[test]
    fn a_missing_distro_or_wsl_is_not_registered_and_other_errors_are_kept() {
        let ask = |answer| {
            let fake = FakeWsl::new(vec![(vec!["--list", "--quiet"], answer)]);
            let got = Distro::new(&fake).is_registered();
            fake.assert_done();
            got
        };
        assert!(ask(FakeWsl::ok("Ubuntu\r\nSnapOtter\r\n")).unwrap());
        assert!(!ask(FakeWsl::ok("Ubuntu\r\n")).unwrap());
        assert!(!ask(FakeResponse::NotInstalled).unwrap());
        assert!(!ask(FakeWsl::fail(
            "Error code: Wsl/WSL_E_DEFAULT_DISTRO_NOT_FOUND"
        ))
        .unwrap());
        assert!(ask(FakeResponse::TimedOut).is_err());
        assert!(ask(FakeWsl::fail("Error code: Wsl/Service/E_UNEXPECTED")).is_err());
    }

    #[test]
    fn a_failed_unpack_never_reaches_the_swap() {
        let mut script = refresh_calls(launcher_is("7"));
        script.truncate(2);
        let fake = FakeWsl::new(script);
        assert!(Distro::new(&fake)
            .ready_launcher("8", &mut || Err(DistroError::Call("cut".into())))
            .is_err());
        fake.assert_done();
    }

    #[test]
    fn a_refresh_that_did_not_take_is_an_error() {
        let mut script = refresh_calls(launcher_is("7"));
        script.push((root_call(&["/opt/launcher/status.sh"]), launcher_is("7")));
        let fake = FakeWsl::new(script);
        assert!(Distro::new(&fake)
            .ready_launcher("8", &mut || Ok(()))
            .is_err());
        fake.assert_done();
    }

    #[test]
    fn the_staging_paths_agree() {
        assert!(STAGED_REFRESH.starts_with(&format!("{LAUNCHER_STAGE}/")));
        assert!(LAUNCHER_UNPACK.contains(&format!("--one-top-level={LAUNCHER_STAGE}").as_str()));
    }

    #[test]
    fn a_failing_script_reports_its_status_and_last_line() {
        let fake = FakeWsl::new(vec![(
            vec![
                "-d",
                "SnapOtter",
                "-u",
                "root",
                "--",
                "/opt/launcher/remove.sh",
                "2.3.0-r1",
            ],
            exit(75, "noise\nremove.sh: a runtime is running\n"),
        )]);
        match Distro::new(&fake).remove_runtime("2.3.0-r1") {
            Err(DistroError::Launcher { status, message }) => {
                assert_eq!(status, Some(75));
                assert_eq!(message, "remove.sh: a runtime is running");
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_wsl_failure_inside_the_distro_is_a_wsl_error() {
        let fake = FakeWsl::new(vec![(
            vec![
                "-d",
                "SnapOtter",
                "-u",
                "root",
                "--",
                "/opt/launcher/status.sh",
            ],
            FakeWsl::fail("Error code: Wsl/Service/WSL_E_DISTRO_NOT_FOUND"),
        )]);
        assert!(matches!(
            Distro::new(&fake).status(),
            Err(DistroError::Wsl(WslErrorKind::DistroNotFound))
        ));
    }

    #[test]
    fn terminate_and_unregister_only_name_snapotter() {
        let fake = FakeWsl::new(vec![
            (vec!["--terminate", "SnapOtter"], FakeWsl::ok("")),
            (
                vec!["--unregister", "SnapOtter"],
                FakeWsl::fail("Error code: Wsl/Service/WSL_E_DISTRO_NOT_FOUND"),
            ),
            (
                vec!["--terminate", "SnapOtter"],
                FakeWsl::fail("Error code: Wsl/Service/WSL_E_SOMETHING"),
            ),
        ]);
        let d = Distro::new(&fake);
        d.terminate().unwrap();
        d.unregister().unwrap();
        assert!(d.terminate().is_err());
        fake.assert_done();
    }

    #[test]
    fn remove_data_unregisters_only_snapotter_and_removes_its_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("SnapOtter");
        fs::create_dir_all(root.join("wsl")).unwrap();
        fs::write(root.join("wsl/ext4.vhdx"), b"disk").unwrap();
        fs::write(root.join("wsl-setup.json"), b"{}").unwrap();
        let keep = dir.path().join("keep.txt");
        fs::write(&keep, b"keep").unwrap();
        let fake = FakeWsl::new(vec![
            (
                vec!["--list", "--quiet"],
                FakeWsl::ok("Ubuntu\r\nSnapOtter\r\n"),
            ),
            (vec!["--terminate", "SnapOtter"], FakeWsl::ok("")),
            (vec!["--unregister", "SnapOtter"], FakeWsl::ok("")),
        ]);
        remove_data(&fake, &root).unwrap();
        fake.assert_done();
        assert!(!root.join("wsl").exists());
        assert!(!root.join("wsl-setup.json").exists());
        assert_eq!(fs::read(&keep).unwrap(), b"keep");
    }

    #[test]
    fn remove_data_without_the_distro_or_wsl_removes_orphaned_files() {
        let dir = tempfile::tempdir().unwrap();
        for script in [
            vec![(vec!["--list", "--quiet"], FakeWsl::ok("Ubuntu\r\n"))],
            vec![(vec!["--list", "--quiet"], FakeResponse::NotInstalled)],
        ] {
            let root = dir.path().join("SnapOtter");
            fs::create_dir_all(root.join("wsl")).unwrap();
            fs::write(root.join("wsl/ext4.vhdx"), b"orphan").unwrap();
            fs::write(root.join("wsl-setup.json"), b"{}").unwrap();
            let fake = FakeWsl::new(script);
            remove_data(&fake, &root).unwrap();
            assert!(!root.join("wsl").exists());
            assert!(!root.join("wsl-setup.json").exists());
        }
    }

    #[test]
    fn remove_data_reports_a_failed_unregister_and_keeps_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("SnapOtter");
        fs::create_dir_all(root.join("wsl")).unwrap();
        fs::write(root.join("wsl/ext4.vhdx"), b"disk").unwrap();
        fs::write(root.join("wsl-setup.json"), b"{}").unwrap();
        let fake = FakeWsl::new(vec![
            (vec!["--list", "--quiet"], FakeWsl::ok("SnapOtter\r\n")),
            (vec!["--terminate", "SnapOtter"], FakeWsl::ok("")),
            (
                vec!["--unregister", "SnapOtter"],
                FakeWsl::fail("Error code: Wsl/Service/WSL_E_SOMETHING"),
            ),
        ]);
        let err = remove_data(&fake, &root).unwrap_err();
        assert!(
            format!("{err}").contains("unregistering the distro"),
            "{err}"
        );
        assert!(
            root.join("wsl/ext4.vhdx").exists(),
            "folder stays registered"
        );
        assert!(!root.join("wsl-setup.json").exists());
        fake.assert_done();
    }

    fn runtime_disk(root: &Path, version: &str) -> PathBuf {
        root.join(RUNTIMES_DIR).join(version).join(DISK_FILE)
    }

    #[test]
    fn remove_data_unmounts_each_runtime_disk_then_removes_runtimes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("SnapOtter");
        let newer = runtime_disk(&root, "2.4.0-r1");
        let older = runtime_disk(&root, "2.3.0-r1");
        fs::create_dir_all(newer.parent().unwrap()).unwrap();
        fs::create_dir_all(older.parent().unwrap()).unwrap();
        fs::write(&newer, b"disk one").unwrap();
        fs::write(&older, b"disk two").unwrap();
        // A version folder without a disk is not unmounted, it only goes
        // with the runtimes tree.
        let other = root.join(RUNTIMES_DIR).join("other");
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("notes.txt"), b"x").unwrap();
        fs::write(root.join("wsl-setup.json"), b"{}").unwrap();
        let keep = dir.path().join("keep.txt");
        fs::write(&keep, b"keep").unwrap();
        // Disks are sorted by path, so the older version goes first.
        let older_arg = older.to_string_lossy().to_string();
        let newer_arg = newer.to_string_lossy().to_string();
        let fake = FakeWsl::new(vec![
            (vec!["--list", "--quiet"], FakeWsl::ok("SnapOtter\r\n")),
            (vec!["--terminate", "SnapOtter"], FakeWsl::ok("")),
            (vec!["--unregister", "SnapOtter"], FakeWsl::ok("")),
            (vec!["--unmount", &older_arg], FakeWsl::ok("")),
            (vec!["--unmount", &newer_arg], FakeWsl::ok("")),
        ]);
        remove_data(&fake, &root).unwrap();
        fake.assert_done();
        assert!(!root.join("runtimes").exists());
        assert!(!root.join("wsl-setup.json").exists());
        assert_eq!(fs::read(&keep).unwrap(), b"keep");
    }

    #[test]
    fn remove_data_without_wsl_removes_orphaned_runtime_disks() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("SnapOtter");
        let disk = runtime_disk(&root, "2.4.0-r1");
        fs::create_dir_all(disk.parent().unwrap()).unwrap();
        fs::write(&disk, b"disk").unwrap();
        let disk_arg = disk.to_string_lossy().to_string();
        let fake = FakeWsl::new(vec![
            (vec!["--list", "--quiet"], FakeResponse::NotInstalled),
            (vec!["--unmount", &disk_arg], FakeResponse::NotInstalled),
        ]);
        remove_data(&fake, &root).unwrap();
        fake.assert_done();
        assert!(!root.join("runtimes").exists());
    }

    #[test]
    fn remove_data_keeps_runtime_disks_when_detach_fails() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("SnapOtter");
        let disk = runtime_disk(&root, "2.4.0-r1");
        fs::create_dir_all(disk.parent().unwrap()).unwrap();
        fs::write(&disk, b"disk").unwrap();
        fs::write(root.join("wsl-setup.json"), b"{}").unwrap();
        let disk_arg = disk.to_string_lossy().to_string();
        let fake = FakeWsl::new(vec![
            (vec!["--list", "--quiet"], FakeWsl::ok("SnapOtter\r\n")),
            (vec!["--terminate", "SnapOtter"], FakeWsl::ok("")),
            (vec!["--unregister", "SnapOtter"], FakeWsl::ok("")),
            (
                vec!["--unmount", &disk_arg],
                FakeWsl::fail("Error code: Wsl/Service/DetachDisk/ERROR_SHARING_VIOLATION"),
            ),
        ]);
        let err = remove_data(&fake, &root).unwrap_err();
        let message = format!("{err}");
        assert!(message.contains("detaching"), "{message}");
        assert!(message.contains("ERROR_SHARING_VIOLATION"), "{message}");
        fake.assert_done();
        assert!(disk.exists());
        assert!(root.join("runtimes").exists());
        assert!(!root.join("wsl-setup.json").exists());
    }

    #[test]
    fn detach_accepts_a_disk_that_is_already_detached_or_has_no_wsl() {
        let disk = Path::new("/r/SnapOtter/runtimes/2.4.0-r1/runtime.vhdx");
        for out in [
            "The system cannot find the file specified. Error code: Wsl/Service/DetachDisk/ERROR_FILE_NOT_FOUND",
            "Error code: Wsl/Service/DetachDisk/WSL_E_DISK_NOT_ATTACHED",
            "Error code: Wsl/Service/DetachDisk/WSL_E_DISK_NOT_MOUNTED",
            "Error code: Wsl/Service/WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED",
        ] {
            let path = disk.to_string_lossy();
            let fake = FakeWsl::new(vec![(vec!["--unmount", &path], FakeWsl::fail(out))]);
            assert_eq!(detach_runtime_disk(&fake, disk), Ok(()), "{out}");
            fake.assert_done();
        }
        let path = disk.to_string_lossy();
        let fake = FakeWsl::new(vec![(vec!["--unmount", &path], FakeResponse::NotInstalled)]);
        assert_eq!(detach_runtime_disk(&fake, disk), Ok(()));
        fake.assert_done();
    }

    #[test]
    fn remove_data_keeps_the_folder_when_the_distro_list_fails() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("SnapOtter");
        fs::create_dir_all(root.join("wsl")).unwrap();
        fs::write(root.join("wsl/ext4.vhdx"), b"disk").unwrap();
        let fake = FakeWsl::new(vec![(
            vec!["--list", "--quiet"],
            FakeWsl::fail("Error code: Wsl/Service/WSL_E_SOMETHING"),
        )]);
        let err = remove_data(&fake, &root).unwrap_err();
        assert!(format!("{err}").contains("listing distros"), "{err}");
        assert!(root.join("wsl/ext4.vhdx").exists());
        fake.assert_done();
    }

    #[test]
    #[should_panic(expected = "refusing to manage")]
    fn named_refuses_a_user_distro() {
        let fake = FakeWsl::new(vec![]);
        let _ = Distro::named(&fake, "Ubuntu");
    }

    #[test]
    fn named_takes_test_distros() {
        let fake = FakeWsl::new(vec![(vec!["--terminate", "SoPlan5It"], FakeWsl::ok(""))]);
        let d = Distro::named(&fake, "SoPlan5It");
        assert_eq!(d.name(), "SoPlan5It");
        d.terminate().unwrap();
    }

    #[test]
    fn meminfo_through_the_distro() {
        let fake = FakeWsl::new(vec![(
            vec![
                "-d",
                "SnapOtter",
                "-u",
                "root",
                "--",
                "cat",
                "/proc/meminfo",
            ],
            FakeWsl::ok("MemTotal:       12250780 kB\n"),
        )]);
        assert_eq!(
            Distro::new(&fake).mem_total_kib().unwrap(),
            Some(12_250_780)
        );
    }

    #[test]
    fn stop_runtime_tells_clean_from_killed() {
        let stop = vec![
            "-d",
            "SnapOtter",
            "-u",
            "root",
            "--",
            "/opt/launcher/stop.sh",
            "15",
        ];
        let fake = FakeWsl::new(vec![
            (stop.clone(), FakeWsl::ok("")),
            (
                stop.clone(),
                exit(1, "stop: runtime still up after 15s, killing it\n"),
            ),
            (stop, exit(64, "stop.sh: bad deadline\n")),
        ]);
        let d = Distro::new(&fake);
        assert!(d.stop_runtime(15).unwrap());
        assert!(!d.stop_runtime(15).unwrap());
        assert!(d.stop_runtime(15).is_err());
    }

    fn remove_call() -> Vec<&'static str> {
        vec![
            "-d",
            "SnapOtter",
            "-u",
            "root",
            "--",
            "/opt/launcher/remove.sh",
            "2.3.0-r1",
        ]
    }

    #[test]
    fn discard_waits_for_the_extract_lock() {
        let fake = FakeWsl::new(vec![
            (
                remove_call(),
                exit(75, "remove.sh: an install is running\n"),
            ),
            (
                remove_call(),
                exit(75, "remove.sh: an install is running\n"),
            ),
            (remove_call(), FakeWsl::ok("")),
        ]);
        let slept = Mutex::new(0);
        Distro::new(&fake)
            .discard_install("2.3.0-r1", 10, Duration::from_secs(1), &|_| {
                *slept.lock().unwrap() += 1
            })
            .unwrap();
        assert_eq!(*slept.lock().unwrap(), 2);
        fake.assert_done();
    }

    #[test]
    fn discard_gives_up_after_its_tries_and_on_other_errors() {
        let fake = FakeWsl::new(vec![
            (
                remove_call(),
                exit(75, "remove.sh: an install is running\n"),
            ),
            (
                remove_call(),
                exit(75, "remove.sh: an install is running\n"),
            ),
        ]);
        let err = Distro::new(&fake)
            .discard_install("2.3.0-r1", 2, Duration::ZERO, &|_| {})
            .unwrap_err();
        assert!(matches!(
            err,
            DistroError::Launcher {
                status: Some(75),
                ..
            }
        ));
        fake.assert_done();
        let fake = FakeWsl::new(vec![(
            remove_call(),
            exit(64, "remove.sh: bad runtime version\n"),
        )]);
        assert!(Distro::new(&fake)
            .discard_install("2.3.0-r1", 5, Duration::ZERO, &|_| panic!("no retry"))
            .is_err());
        fake.assert_done();
    }
}
