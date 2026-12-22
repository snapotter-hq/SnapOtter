//! The boundary between the shell core and each OS's runtime backend.
//!
//! Linux (bubblewrap) is Plan 3, macOS (vfkit) is Plan 4, Windows (WSL2) is
//! Plan 5. The supervisor (supervisor.rs) calls every method from its one
//! long-lived thread, except that a background engine update
//! (engine_update.rs) installs or removes runtimes and measures the disk from
//! a second one while a runtime runs. `start` must spawn the runtime
//! from that calling thread: Linux's `--die-with-parent` uses
//! PR_SET_PDEATHSIG, which fires when the spawning thread exits, and the
//! supervisor thread lives until shutdown has finished.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;

use crate::config::GpuMode;
use crate::launch_env::LaunchEnv;
use crate::manifest::{Artifact, Platform, Role};

/// A `BackendError` code: the backend can't use the artifact it asked for
/// (`preferred_role`), has stopped asking for it, and wants the core to
/// download and install the platform's usual set instead. From
/// `install_runtime` the core retries the install; from `start` it installs
/// the runtime again before booting.
pub const ARTIFACT_UNUSABLE: &str = "artifact_unusable";

#[cfg(target_os = "linux")]
pub mod linux;

// Not gated on Windows: its pure modules and their tests build everywhere.
pub mod windows;

#[cfg(target_os = "macos")]
pub mod macos;

#[cfg(test)]
pub mod fake;

/// `SNAPOTTER_RUNTIME_BACKEND` (apps/api/src/lib/desktop-host-info.ts).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum BackendKind {
    Bwrap,
    VzVfkit,
    Wsl2,
}

impl BackendKind {
    pub fn as_env(self) -> &'static str {
        match self {
            BackendKind::Bwrap => "bwrap",
            BackendKind::VzVfkit => "vz-vfkit",
            BackendKind::Wsl2 => "wsl2",
        }
    }
}

/// `SNAPOTTER_INSTALL_FORMAT`. A dev build (`cargo run`, `tauri dev`) has none.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum InstallFormat {
    Deb,
    AppImage,
    Dmg,
    ExeNsis,
}

impl InstallFormat {
    pub fn as_env(self) -> &'static str {
        match self {
            InstallFormat::Deb => "deb",
            InstallFormat::AppImage => "appimage",
            InstallFormat::Dmg => "dmg",
            InstallFormat::ExeNsis => "exe-nsis",
        }
    }
}

/// `SNAPOTTER_HOST_OS`, the same vocabulary as `os_platform`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HostOs {
    Linux,
    Darwin,
    Win32,
}

impl HostOs {
    pub fn as_env(self) -> &'static str {
        match self {
            HostOs::Linux => "linux",
            HostOs::Darwin => "darwin",
            HostOs::Win32 => "win32",
        }
    }
}

/// `SNAPOTTER_HOST_ARCH`, the same vocabulary as `arch`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HostArch {
    Amd64,
    Arm64,
}

impl HostArch {
    pub fn as_env(self) -> &'static str {
        match self {
            HostArch::Amd64 => "amd64",
            HostArch::Arm64 => "arm64",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct HostFacts {
    pub os: HostOs,
    pub arch: HostArch,
    /// Physical RAM of the host (not of a VM), in bytes.
    pub ram_bytes: u64,
    pub cpus: u32,
}

/// Something the backend needs before it can install or boot, which the user
/// can fix with consent (a card with a button) or only outside the app.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Prereq {
    /// Linux AppImage on a host that restricts unprivileged user namespaces:
    /// the pkexec helper installs a root-owned bwrap and its AppArmor profile.
    ApparmorPolicy,
    /// Windows without WSL (Plan 5).
    WslInstall,
    /// Windows with a WSL VM smaller than the runtime needs (Plan 5).
    WslMemory {
        current_bytes: u64,
        wanted_bytes: u64,
    },
    /// Windows with an inbox or older WSL that needs `wsl --update` (Plan 5).
    WslUpdate,
    /// WSL was installed and Windows must restart before it works (Plan 5).
    WslReboot,
    /// Only fixable outside the app. The UI shows the card for `code`:
    /// "sandbox_policy_missing" (Linux .deb), "unsupported_arch" (Linux on a
    /// non-x86_64 host), and Plan 5's "missing_virt", "unsupported_arm",
    /// "windows_too_old", "localhost_forwarding_off" and
    /// "wsl_install_incomplete".
    Blocked { code: String },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PrereqStatus {
    Ready,
    Needs(Prereq),
}

/// The `outcome` vocabulary of `desktop_prereq_action` (§6.2).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PrereqOutcome {
    Completed,
    RebootRequired,
    Declined,
    Failed { error_code: String },
}

/// One downloaded artifact whose size and sha256 the core has checked.
/// `path` is the compressed file exactly as listed in the manifest.
pub struct VerifiedArtifact<'a> {
    pub artifact: &'a Artifact,
    pub path: &'a Path,
}

pub struct BootRequest<'a> {
    pub runtime_version: &'a str,
    /// The app port, the same number as `env`'s `PORT`. macOS forwards it
    /// from the host's loopback to the guest unchanged (no remap, §3.2).
    pub port: u16,
    /// Final: the backend passes it to the runtime unchanged. It holds the
    /// session token, so it never goes on a process command line: other
    /// users can read any process's argv in `ps`. That includes a guest
    /// kernel command line, which vfkit takes as an argument. Hand it over
    /// through a file descriptor, stdin or a private file instead (bwrap:
    /// `--ro-bind-data`; WSL: stdin; macOS: Plan 4's env disk).
    pub env: &'a LaunchEnv,
    /// The backend appends the runtime's stdout and stderr here. The core
    /// rotates it before each boot and shows its tail in diagnostics.
    pub log_path: &'a Path,
    pub gpu: GpuMode,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExitStatus {
    Code(i32),
    Signal(i32),
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StopOutcome {
    /// The runtime stopped by itself within the grace period with exit 0.
    pub clean: bool,
    pub took: Duration,
}

/// A running runtime. Dropping a handle that is still running must kill it.
pub trait RuntimeHandle: Send {
    /// Non-blocking. `Some` once the runtime has stopped, for any reason.
    fn try_wait(&mut self) -> Result<Option<ExitStatus>, BackendError>;
    /// Ask the runtime to stop cleanly; force it after `grace`. Blocks.
    fn stop(&mut self, grace: Duration) -> Result<StopOutcome, BackendError>;
    /// True when the backend's own writer caps runtime.log between lines, so
    /// the supervisor's copy-then-truncate (LogCap) must stay out of it.
    fn caps_its_own_log(&self) -> bool {
        false
    }
}

pub trait Backend: Send + Sync {
    fn kind(&self) -> BackendKind;
    fn install_format(&self) -> Option<InstallFormat>;
    /// Which manifest artifacts this backend installs.
    fn platform(&self) -> Platform;
    /// One optional artifact to install in place of the platform's usual set
    /// when the manifest has it (`Manifest::install_set`). Windows asks for
    /// the prebuilt disk until attaching one has failed.
    fn preferred_role(&self) -> Option<Role> {
        None
    }
    /// True where the API shares a network namespace with the host (bwrap,
    /// WSL2): the core then sets HOST=127.0.0.1. macOS keeps the default,
    /// since only gvproxy's loopback forward reaches the guest (§3.2).
    fn bind_loopback(&self) -> bool;
    fn host_facts(&self) -> HostFacts;
    /// Free bytes on the host filesystem holding `storage_root()`. This is
    /// the host guard's number (§5.1), never a guest's.
    fn free_disk_bytes(&self) -> Result<u64, BackendError>;
    /// The directory that holds runtimes and data on the host.
    fn storage_root(&self) -> &Path;
    /// Whether the runtime could bind this loopback port. Plan 5 overrides it
    /// to also check inside the WSL network namespace.
    fn port_available(&self, port: u16) -> bool {
        crate::ports::loopback_port_free(port)
    }
    fn check_prereqs(&self) -> Result<PrereqStatus, BackendError>;
    /// Prerequisite check plus a low-cardinality host readiness label for
    /// `desktop_setup_started`, captured from the same probe. Windows returns
    /// the WSL status here so one setup attempt runs `wsl --version` once.
    fn check_prereqs_with_host_status(
        &self,
    ) -> (Option<&'static str>, Result<PrereqStatus, BackendError>) {
        (None, self.check_prereqs())
    }
    /// Runs the consented fix for `prereq`. May block for a long time (a
    /// password prompt, a UAC dialog), so it polls `cancelled` (the shell is
    /// quitting) and then gives up within a second, killing what it started
    /// where it still can, with `Failed { error_code: "cancelled" }`.
    fn run_prereq(
        &self,
        prereq: &Prereq,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<PrereqOutcome, BackendError>;
    /// Runtime versions installed completely (a crashed install isn't one).
    fn installed_runtimes(&self) -> Result<Vec<String>, BackendError>;
    /// Install `version` from the verified files. `progress(done, total)` is
    /// in decompressed bytes; `total` is the sum of the artifacts'
    /// `unpacked_size`. When it returns false (the shell is quitting), stop
    /// with code `cancelled`. Must leave no half-installed version behind on
    /// any error, a cancel included.
    fn install_runtime(
        &self,
        version: &str,
        files: &[VerifiedArtifact<'_>],
        progress: &mut dyn FnMut(u64, u64) -> bool,
    ) -> Result<(), BackendError>;
    fn remove_runtime(&self, version: &str) -> Result<(), BackendError>;
    /// Bytes `backup_data` would take on the host now, as an upper bound.
    fn backup_bytes(&self) -> Result<u64, BackendError>;
    /// Copies everything a newer runtime changes in the data and an older one
    /// needs back: the database, the queue, the AI environment and what is
    /// recorded about it. Uploads, results and models stay where they are.
    /// Only called while no runtime runs. There is one backup at a time;
    /// whatever an earlier call left is removed first. On Ok the copy is
    /// complete and on disk; on Err (`cancelled` included) nothing usable is
    /// left and the data is untouched.
    fn backup_data(&self, cancelled: &dyn Fn() -> bool) -> Result<(), BackendError>;
    /// Puts the backup back and deletes it. Only called while no runtime
    /// runs. A call that was cut off is finished by the next one, and with no
    /// complete backup this does nothing.
    fn restore_data(&self) -> Result<(), BackendError>;
    /// Deletes the backup, if there is one. May run beside a runtime.
    fn discard_backup(&self) -> Result<(), BackendError>;
    /// Removes every runtime and all user data this backend owns under the
    /// root, for the app's Remove SnapOtter Data action. The caller has
    /// already stopped the runtime. Shell-owned files (shell.json, shell.lock,
    /// logs/downloads) are not this method's job.
    fn remove_data(&self) -> Result<(), BackendError>;
    /// Kill whatever a previous shell left running (a crash, a SIGKILL).
    fn cleanup_stale(&self) -> Result<(), BackendError>;
    /// Spawns the runtime from the calling thread (see the module docs). The
    /// launch env reaches it without touching any command line: see
    /// `BootRequest::env`.
    fn start(&self, req: &BootRequest<'_>) -> Result<Box<dyn RuntimeHandle>, BackendError>;
    /// How long the core waits for `readyz` after `start` before it stops the
    /// runtime and reports `health_timeout`. Plan 4 asks for 90 s.
    fn boot_timeout(&self) -> Duration {
        Duration::from_secs(300)
    }
    /// Extra lines for the first-run card, as keys under `desktop.notes` in
    /// packages/shared/src/i18n (Plan 4 adds `timeMachine`). Linux has none.
    fn setup_notes(&self) -> Vec<&'static str> {
        Vec::new()
    }
}

/// `code` is a fixed snake_case string: it becomes telemetry's `error_code`
/// (Plan 6) and the UI's error code line, so it never holds a path or a name.
/// `detail` goes only to the local shell log and Copy Diagnostics.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackendError {
    pub code: &'static str,
    pub detail: String,
}

impl BackendError {
    pub fn new(code: &'static str, detail: impl Into<String>) -> Self {
        Self {
            code,
            detail: detail.into(),
        }
    }
}

impl std::fmt::Display for BackendError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.detail)
    }
}

impl std::error::Error for BackendError {}

/// Everything a backend needs from the app at construction.
pub struct BackendContext {
    /// `paths::default_root()`: ~/.local/share/snapotter on Linux,
    /// ~/Library/Application Support/SnapOtter on macOS,
    /// %LOCALAPPDATA%\SnapOtter on Windows.
    pub root: PathBuf,
    /// Tauri's resource directory, where bundled helpers live.
    pub resource_dir: Option<PathBuf>,
}

/// The one backend for this build's OS. Plans 4 and 5 add their arm. On
/// Windows the app calls `windows::win::backend::create` itself, since its
/// Windows-only command needs a handle to the same backend.
pub fn create(ctx: BackendContext) -> Result<Box<dyn Backend>, BackendError> {
    #[cfg(target_os = "linux")]
    {
        Ok(Box::new(linux::LinuxBackend::new(ctx)))
    }
    #[cfg(windows)]
    {
        Ok(windows::win::backend::create(ctx).0)
    }
    #[cfg(target_os = "macos")]
    {
        Ok(Box::new(macos::adapter::MacBackend::new(ctx)?))
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    {
        let _ = ctx;
        Err(BackendError::new(
            "unsupported_os",
            "no desktop backend for this OS yet",
        ))
    }
}
