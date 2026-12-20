//! The Windows backend (spec 4.2), behind Plan 3's Backend trait. The
//! supervisor calls every method from its one thread; the sparse retry
//! thread is the only other user of the distro, and `distro_lock` keeps the
//! two apart. The wsl_memory_decline command reaches the same state through
//! the `Arc` that `create` hands the app.

use super::{elevate, host, lifetime, memory, resume, stream};
use crate::backend::windows::cli::{RealWsl, WslCli};
use crate::backend::windows::distro::{
    self, sparse_with_retry, Distro, DistroError, ALREADY_INSTALLED, DISK_NOT_ATTACHED,
    NOT_A_RUNTIME,
};
use crate::backend::windows::errors::WslErrorKind;
use crate::backend::windows::prereq_flow;
use crate::backend::windows::probe::{probe_host, to_prereq, HostFacts, HostStatus};
use crate::backend::windows::runtime_life::{self, Recovery, Timing};
use crate::backend::windows::setup_state::{
    after_install, record_sparse_result, DiskState, SparseState, WslSetupState,
};
use crate::backend::windows::vhd::{self, AttachError};
use crate::backend::windows::{DISTRO, LAUNCHER_VERSION};
use crate::backend::{
    Backend, BackendContext, BackendError, BackendKind, BootRequest, ExitStatus, HostArch,
    HostFacts as CoreHostFacts, HostOs, InstallFormat, Prereq, PrereqOutcome, PrereqStatus,
    RuntimeHandle, StopOutcome, VerifiedArtifact, ARTIFACT_UNUSABLE,
};
use crate::manifest::{Platform, Role};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How long one listing of the distro's listening ports answers the
/// per-port questions of a start. A start asks a handful within
/// milliseconds; a retry after the user freed a port asks again later.
const PORTS_TTL: Duration = Duration::from_secs(3);

pub struct WindowsBackend {
    cli: Arc<dyn WslCli>,
    /// %LOCALAPPDATA%\SnapOtter (Plan 3's root).
    root: PathBuf,
    /// distro::install_dir: the distro's VHDX (spec 4.2 Install step 1).
    install_dir: PathBuf,
    /// distro::launcher_tar: bundled by the installer.
    launcher_tar: PathBuf,
    state_path: PathBuf,
    exe: PathBuf,
    state: Arc<Mutex<WslSetupState>>,
    /// Held around anything that starts the distro, so a sparse attempt
    /// never races it.
    distro_lock: Arc<Mutex<()>>,
    stop_sparse: Arc<AtomicBool>,
    /// The distro's MemTotal as the last status.sh reported it, so the
    /// memory check needs no wsl.exe call of its own.
    status_mem_kib: Mutex<Option<u64>>,
    /// The distro's listening ports and when they were read.
    listening: Mutex<Option<(Instant, Vec<u16>)>>,
}

/// The backend for the supervisor, and the same backend for the app's
/// Windows-only command.
pub fn create(ctx: BackendContext) -> (Box<dyn Backend>, Arc<WindowsBackend>) {
    let shared = Arc::new(WindowsBackend::new(ctx));
    (Box::new(Shared(shared.clone())), shared)
}

fn distro_err(code: &'static str) -> impl Fn(DistroError) -> BackendError {
    move |e| BackendError::new(code, e.to_string())
}

fn lock(m: &Mutex<()>) -> std::sync::MutexGuard<'_, ()> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl WindowsBackend {
    pub fn new(ctx: BackendContext) -> Self {
        let state_path = ctx.root.join("wsl-setup.json");
        let resources = ctx.resource_dir.clone().unwrap_or_default();
        Self {
            cli: Arc::new(RealWsl),
            install_dir: distro::install_dir(&ctx.root),
            launcher_tar: distro::launcher_tar(&resources),
            state: Arc::new(Mutex::new(WslSetupState::load(&state_path))),
            state_path,
            root: ctx.root,
            exe: std::env::current_exe().unwrap_or_default(),
            distro_lock: Arc::new(Mutex::new(())),
            stop_sparse: Arc::new(AtomicBool::new(false)),
            status_mem_kib: Mutex::new(None),
            listening: Mutex::new(None),
        }
    }

    fn with_state<T>(&self, f: impl FnOnce(&mut WslSetupState) -> T) -> T {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let out = f(&mut state);
        let _ = state.save(&self.state_path);
        out
    }

    fn now_boot_epoch() -> u64 {
        #[cfg(feature = "fleet-test")]
        if let Some(e) = crate::backend::windows::test_hooks::boot_epoch_override() {
            return e;
        }
        host::boot_epoch()
    }

    fn raw_status(&self) -> HostStatus {
        #[cfg(feature = "fleet-test")]
        if let Some((_, fake)) = crate::backend::windows::test_hooks::fake_prereq() {
            if let Some(status) =
                crate::backend::windows::test_hooks::status_from_fake(&fake, Self::now_boot_epoch())
            {
                return status;
            }
        }
        let facts = HostFacts {
            is_arm64: host::native_is_arm64(),
            windows_build: host::windows_build(),
        };
        probe_host(self.cli.as_ref(), &facts)
    }

    /// The probe, the reboot logic and the .wslconfig check together. Public
    /// for Plan 6: `wsl_status()` of this feeds `desktop_setup_started`.
    pub fn host_status(&self) -> HostStatus {
        let raw = self.raw_status();
        let status = {
            let state = self.state.lock().unwrap_or_else(|e| e.into_inner());
            after_install(&state, Self::now_boot_epoch(), raw)
        };
        let wslconfig = std::fs::read_to_string(memory::wslconfig_path()).unwrap_or_default();
        let status = prereq_flow::with_forwarding(status, &wslconfig);
        self.with_state(|s| s.note_status(&status));
        status
    }

    fn installer_command(&self, update: bool) -> (PathBuf, String) {
        #[cfg(feature = "fleet-test")]
        if let Ok(path) = std::env::var(crate::backend::windows::test_hooks::FAKE_PREREQ) {
            return (
                self.exe.clone(),
                format!(
                    "{} \"{path}\"",
                    crate::backend::windows::test_hooks::STUB_INSTALL_ARG
                ),
            );
        }
        let params = if update {
            "--update"
        } else {
            "--install --no-distribution"
        };
        (RealWsl::exe(), params.to_string())
    }

    /// "Install WSL" or "Update WSL": elevated through UAC, then a fresh probe.
    fn install_wsl(&self, update: bool, cancelled: &dyn Fn() -> bool) -> PrereqOutcome {
        let now = Self::now_boot_epoch();
        self.with_state(|s| s.install_boot_epoch = Some(now));
        let (exe, params) = self.installer_command(update);
        let forget = |outcome: PrereqOutcome| {
            // Nothing (known to have) installed: no restart to wait for.
            self.with_state(|s| s.install_boot_epoch = None);
            outcome
        };
        let code = match elevate::run_elevated(&exe, &params, cancelled) {
            elevate::Elevated::Exited(code) => code,
            elevate::Elevated::Declined => return forget(PrereqOutcome::Declined),
            elevate::Elevated::Cancelled => {
                return forget(PrereqOutcome::Failed {
                    error_code: "cancelled".into(),
                })
            }
            elevate::Elevated::Failed(err) => {
                return forget(PrereqOutcome::Failed {
                    error_code: format!("shell_execute_{err}"),
                })
            }
        };
        let outcome = prereq_flow::after_installer(code, &self.host_status());
        if outcome == PrereqOutcome::RebootRequired {
            // Windows runs this once at the next sign-in (spec 4.2).
            let _ = resume::arm(&self.exe);
        }
        outcome
    }

    fn restart_windows(&self) -> PrereqOutcome {
        #[cfg(feature = "fleet-test")]
        {
            // Never on the fleet laptop.
            crate::backend::windows::test_hooks::write_marker(
                &self.root,
                crate::backend::windows::test_hooks::RESTART_MARKER,
            );
            PrereqOutcome::RebootRequired
        }
        #[cfg(not(feature = "fleet-test"))]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
            let started = std::process::Command::new(
                PathBuf::from(root).join("System32").join("shutdown.exe"),
            )
            .args(["/r", "/t", "5"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn();
            match started {
                Ok(_) => PrereqOutcome::RebootRequired,
                Err(e) => PrereqOutcome::Failed {
                    error_code: format!("restart_{}", e.raw_os_error().unwrap_or(0)),
                },
            }
        }
    }

    fn distro(&self) -> Distro<'_> {
        Distro::new(self.cli.as_ref())
    }

    /// Import the launcher on first use, refresh its scripts when the shell
    /// brings a newer layout, and leave the distro stopped.
    fn ensure_distro(&self) -> Result<Option<PrereqStatus>, BackendError> {
        let _guard = lock(&self.distro_lock);
        let d = self.distro();
        let mut changed = false;
        if !d.exists().map_err(distro_err("wsl_list_failed"))? {
            if !self.launcher_tar.is_file() {
                return Err(BackendError::new(
                    "wsl_launcher_missing",
                    self.launcher_tar.display().to_string(),
                ));
            }
            std::fs::create_dir_all(&self.install_dir)
                .map_err(|e| BackendError::new("wsl_dir_failed", e.to_string()))?;
            match d.import(&self.install_dir, &self.launcher_tar) {
                Ok(()) => {}
                Err(DistroError::Wsl(WslErrorKind::VirtualizationDisabled)) => {
                    return Ok(Some(PrereqStatus::Needs(Prereq::Blocked {
                        code: "missing_virt".into(),
                    })));
                }
                Err(e) => return Err(BackendError::new("wsl_import_failed", e.to_string())),
            }
            self.with_state(|s| {
                s.sparse = SparseState::Pending;
                s.launcher_version = Some(LAUNCHER_VERSION.into());
            });
            changed = true;
        }
        let status = d.status().map_err(distro_err("wsl_launcher_failed"))?;
        if status.launcher != LAUNCHER_VERSION {
            let mut tar = std::fs::File::open(&self.launcher_tar)
                .map_err(|e| BackendError::new("wsl_launcher_missing", e.to_string()))?;
            stream::update_launcher(DISTRO, &mut tar)
                .map_err(|e| BackendError::new("wsl_launcher_failed", e.to_string()))?;
            self.with_state(|s| s.launcher_version = Some(LAUNCHER_VERSION.into()));
            changed = true;
        }
        *self
            .status_mem_kib
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = status.mem_total_kib;
        // wsl.conf changes apply on the next start, and an idle distro is
        // what --set-sparse needs. A runtime still up from an earlier session
        // is cleanup_stale's, which ran before this. With neither pending,
        // stopping the distro only makes the next call start it again.
        let sparse_pending = self
            .state
            .lock()
            .map(|s| s.sparse == SparseState::Pending)
            .unwrap_or(false);
        if !status.running && (changed || sparse_pending) {
            d.terminate().map_err(distro_err("wsl_terminate_failed"))?;
        }
        Ok(None)
    }

    /// Sparse VHD, best effort and in the background (Plan 5 spec change 2).
    fn spawn_sparse_retry(&self) {
        if self
            .state
            .lock()
            .map(|s| s.sparse != SparseState::Pending)
            .unwrap_or(true)
        {
            return;
        }
        self.stop_sparse.store(false, Ordering::SeqCst);
        let (cli, distro_lock, stop, state, path) = (
            self.cli.clone(),
            self.distro_lock.clone(),
            self.stop_sparse.clone(),
            self.state.clone(),
            self.state_path.clone(),
        );
        std::thread::spawn(move || {
            let d = Distro::new(cli.as_ref());
            let result = sparse_with_retry(
                &d,
                18,
                Duration::from_secs(10),
                &std::thread::sleep,
                &distro_lock,
                &|| stop.load(Ordering::SeqCst),
            );
            // A reset sets stop before taking distro_lock and deleting the
            // state file, so checking under that lock means a late save can't
            // recreate wsl-setup.json after the deletion.
            let _guard = lock(&distro_lock);
            record_sparse_result(&state, &path, &stop, result);
        });
    }

    fn mem_total_kib(&self) -> Option<u64> {
        #[cfg(feature = "fleet-test")]
        if let Some(kib) =
            crate::backend::windows::test_hooks::fake_prereq().and_then(|(_, f)| f.mem_total_kib)
        {
            return Some(kib);
        }
        // The status read in ensure_distro had it, unless the launcher was
        // older than layout 5 and ensure_distro has just replaced it.
        if let Some(kib) = self
            .status_mem_kib
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
        {
            return Some(kib);
        }
        let _guard = lock(&self.distro_lock);
        let kib = self.distro().mem_total_kib().ok().flatten();
        let _ = self.distro().terminate();
        kib
    }

    /// Called by the memory card's "Continue without OCR and AI".
    pub fn decline_memory(&self) {
        self.with_state(|s| s.memory_declined = true);
    }

    /// The ports something in the distro listens on, one wsl.exe call for
    /// all of a start's questions.
    fn listening_in_distro(&self) -> Option<Vec<u16>> {
        let _guard = lock(&self.distro_lock);
        let mut cached = self.listening.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((at, ports)) = cached.as_ref() {
            if at.elapsed() < PORTS_TTL {
                return Some(ports.clone());
            }
        }
        let ports = self.distro().ports_listening().ok()?;
        *cached = Some((Instant::now(), ports.clone()));
        Some(ports)
    }

    fn check_prereqs(&self) -> Result<PrereqStatus, BackendError> {
        // Any launch resumes setup, so the RunOnce entry has done its job.
        let _ = resume::disarm();
        let status = to_prereq(&self.host_status())?;
        if status != PrereqStatus::Ready {
            return Ok(status);
        }
        if let Some(blocked) = self.ensure_distro()? {
            return Ok(blocked);
        }
        self.spawn_sparse_retry();
        if self
            .state
            .lock()
            .map(|s| s.memory_declined)
            .unwrap_or(false)
        {
            return Ok(PrereqStatus::Ready);
        }
        Ok(match self.mem_total_kib() {
            Some(kib) => prereq_flow::memory_prereq(kib, host::ram_bytes()),
            None => PrereqStatus::Ready,
        })
    }

    fn run_prereq(
        &self,
        prereq: &Prereq,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<PrereqOutcome, BackendError> {
        Ok(match prereq {
            Prereq::WslInstall => self.install_wsl(false, cancelled),
            Prereq::WslUpdate => self.install_wsl(true, cancelled),
            Prereq::WslReboot => {
                // Opening SnapOtter again before the restart ran
                // check_prereqs, which disarmed the entry install_wsl armed.
                let _ = resume::arm(&self.exe);
                self.restart_windows()
            }
            Prereq::WslMemory { wanted_bytes, .. } => match prereq_flow::memory_gb(*wanted_bytes) {
                Some(gb) => match memory::apply(gb) {
                    Ok(_) => PrereqOutcome::Completed,
                    Err(code) => PrereqOutcome::Failed {
                        error_code: format!("wslconfig_{code}"),
                    },
                },
                None => {
                    return Err(BackendError::new(
                        "prereq_unsupported",
                        "the memory card offered no size",
                    ))
                }
            },
            _ => {
                return Err(BackendError::new(
                    "prereq_unsupported",
                    format!("{prereq:?}"),
                ))
            }
        })
    }

    /// The prebuilt disk, until attaching one has failed here.
    fn preferred_role(&self) -> Option<Role> {
        let state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        match state.disk {
            DiskState::Unusable { .. } => None,
            DiskState::Untried | DiskState::Works => Some(Role::RootfsVhdx),
        }
    }

    /// Remember that disks don't attach here and say so in the core's terms:
    /// the core then installs the tar instead.
    fn mark_disk_unusable(&self, code: &str, detail: String) -> BackendError {
        self.with_state(|s| {
            s.disk = DiskState::Unusable {
                code: code.to_string(),
            }
        });
        BackendError::new(ARTIFACT_UNUSABLE, detail)
    }

    fn disk_unusable(&self, code: &str) -> BackendError {
        self.mark_disk_unusable(
            code,
            format!("the runtime disk did not attach ({code}); using the tar from now on"),
        )
    }

    fn disk_cleanup_failed(&self, detail: impl Into<String>) -> BackendError {
        let detail = detail.into();
        self.mark_disk_unusable(
            "disk_cleanup_failed",
            format!("cleaning up the runtime disk failed ({detail}); using the tar from now on"),
        )
    }

    /// The launcher's list, less disk runtimes whose file is gone or that
    /// can no longer be attached: those need installing again.
    fn installed_runtimes(&self) -> Result<Vec<String>, BackendError> {
        let _guard = lock(&self.distro_lock);
        if !self.distro().exists().unwrap_or(false) {
            return Ok(Vec::new());
        }
        let status = self
            .distro()
            .status()
            .map_err(distro_err("wsl_launcher_failed"))?;
        let disks_usable = self.preferred_role().is_some();
        Ok(status
            .installed
            .into_iter()
            .filter(|v| {
                !status.disks.contains(v)
                    || (disks_usable && vhd::disk_path(&self.root, v).is_file())
            })
            .collect())
    }

    fn install_runtime(
        &self,
        version: &str,
        files: &[VerifiedArtifact<'_>],
        progress: &mut dyn FnMut(u64, u64) -> bool,
    ) -> Result<(), BackendError> {
        self.stop_sparse.store(true, Ordering::SeqCst);
        let [file] = files else {
            return Err(BackendError::new(
                "manifest_invalid",
                format!("{} artifacts for linux-amd64", files.len()),
            ));
        };
        match file.artifact.role {
            Role::RootfsTar => self.install_tar(version, file, progress),
            Role::RootfsVhdx => self.install_disk(version, file, progress),
            other => Err(BackendError::new(
                "manifest_invalid",
                format!("windows installs a rootfs-tar or a rootfs-vhdx, not {other:?}"),
            )),
        }
    }

    /// Decode the disk next to the distro, attach it and let the launcher
    /// mount it (mount.sh). Nothing is unpacked into the distro.
    fn install_disk(
        &self,
        version: &str,
        file: &VerifiedArtifact<'_>,
        progress: &mut dyn FnMut(u64, u64) -> bool,
    ) -> Result<(), BackendError> {
        let a = file.artifact;
        let (Some(uuid), Some(sha)) = (a.fs_uuid.as_deref(), a.unpacked_sha256.as_deref()) else {
            return Err(BackendError::new(
                "manifest_invalid",
                "the rootfs-vhdx has no fs_uuid or unpacked_sha256",
            ));
        };
        // What an install cut short left of this version may still be
        // attached, and an attached file can't be replaced. If it can't be
        // cleared, stop asking for disks and let the tar path take over.
        {
            let _guard = lock(&self.distro_lock);
            if let Err(e) = vhd::discard(self.cli.as_ref(), &self.root, version) {
                return Err(self.disk_cleanup_failed(e));
            }
        }
        let disk = vhd::disk_path(&self.root, version);
        std::fs::create_dir_all(vhd::disk_dir(&self.root, version))
            .map_err(|e| BackendError::new("extract_failed", e.to_string()))?;
        let total = a.unpacked_size;
        let decoded = crate::decode::decode_to_file(file.path, &disk, total, sha, &mut |done| {
            progress(done, total)
        });
        let result = decoded
            .map_err(|e| BackendError::new(e.code, e.detail))
            .and_then(|()| self.attach_and_mount(version, &disk, uuid));
        if let Err(e) = result {
            let cleanup = {
                let _guard = lock(&self.distro_lock);
                vhd::discard(self.cli.as_ref(), &self.root, version)
            };
            if let Err(cleanup) = cleanup {
                return Err(self
                    .disk_cleanup_failed(format!("{}; discarding the disk: {cleanup}", e.detail)));
            }
            // The unpacked copy serves, as the tar path treats it too.
            return if e.code == "already_installed" {
                Ok(())
            } else {
                Err(e)
            };
        }
        self.with_state(|s| s.disk = DiskState::Works);
        Ok(())
    }

    /// An account that may not attach disks gets the tar from now on.
    /// Any other attach failure is an install failure Retry can clear, and
    /// keeps the download for it.
    fn attach_and_mount(&self, version: &str, disk: &Path, uuid: &str) -> Result<(), BackendError> {
        let _guard = lock(&self.distro_lock);
        match vhd::attach(self.cli.as_ref(), disk) {
            Ok(()) => {}
            Err(AttachError::Denied(code)) => return Err(self.disk_unusable(&code)),
            Err(AttachError::Failed(code)) => {
                return Err(BackendError::new("wsl_attach_failed", code))
            }
        }
        match self.distro().mount_runtime(version, uuid) {
            Ok(()) => Ok(()),
            // An unpacked copy of this version is already there; it stays,
            // and install_disk discards the disk.
            Err(DistroError::Launcher {
                status: Some(ALREADY_INSTALLED),
                ..
            }) => Err(BackendError::new(
                "already_installed",
                format!("runtime {version} is already unpacked in the distro"),
            )),
            // Attached, yet the distro can't see it.
            Err(DistroError::Launcher {
                status: Some(DISK_NOT_ATTACHED),
                ..
            }) => Err(self.disk_unusable("disk_not_visible")),
            Err(DistroError::Launcher {
                status: Some(NOT_A_RUNTIME),
                message,
            }) => Err(BackendError::new("not_a_runtime", message)),
            Err(e) => Err(BackendError::new("extract_failed", e.to_string())),
        }
    }

    /// Clears a version's distro markers and host disk before installing the
    /// tar, so a leftover `.disk` marker or attached vhdx cannot make
    /// extract.sh report it already installed (73 or 76) or sit beside the
    /// tar runtime.
    fn prepare_tar_target(&self, version: &str) -> Result<(), BackendError> {
        let d = self.distro();
        if d.exists().unwrap_or(false) {
            d.remove_runtime(version)
                .map_err(|e| BackendError::new("extract_failed", e.to_string()))?;
        }
        if let Err(e) = vhd::discard(self.cli.as_ref(), &self.root, version) {
            return Err(self.disk_cleanup_failed(format!("leftover runtime disk: {e}")));
        }
        Ok(())
    }

    fn install_tar(
        &self,
        version: &str,
        file: &VerifiedArtifact<'_>,
        progress: &mut dyn FnMut(u64, u64) -> bool,
    ) -> Result<(), BackendError> {
        let total = file.artifact.unpacked_size;
        let compressed = std::fs::File::open(file.path)
            .map_err(|e| BackendError::new("extract_failed", e.to_string()))?;
        let mut tar = crate::extract::zstd_reader(compressed)
            .map_err(|e| BackendError::new("extract_failed", e.to_string()))?;
        let mut oversized = false;
        let _guard = lock(&self.distro_lock);
        self.prepare_tar_target(version)?;
        let result = stream::extract(DISTRO, version, &mut tar, &mut |done| {
            // A stream that decompresses past the manifest's size stops
            // here instead of filling the VHD.
            if done > total {
                oversized = true;
                return false;
            }
            progress(done, total)
        });
        match result {
            Ok(()) => Ok(()),
            Err(stream::StreamError::AlreadyInstalled) => {
                // extract.sh exits 73 for a `.complete` marker and 76 for a
                // `.disk` marker. Only the former is a tar runtime; a disk
                // runtime must not be mistaken for a finished tar install.
                let status = self
                    .distro()
                    .status()
                    .map_err(distro_err("wsl_launcher_failed"))?;
                if status.runs_from_tar(version) {
                    Ok(())
                } else if status.runs_from_disk(version) {
                    Err(self.disk_cleanup_failed(format!(
                        "runtime {version} is installed from a disk, not the tar"
                    )))
                } else {
                    Err(BackendError::new(
                        "extract_failed",
                        format!("runtime {version} was reported installed but is not listed"),
                    ))
                }
            }
            Err(stream::StreamError::InstalledFromDisk) => Err(self.disk_cleanup_failed(format!(
                "runtime {version} is installed from a disk, not the tar"
            ))),
            Err(stream::StreamError::Cancelled { cleanup }) if oversized => Err(BackendError::new(
                "extract_failed",
                format!("decompressed past the manifest's {total} bytes; cleanup: {cleanup:?}"),
            )),
            Err(e @ stream::StreamError::Cancelled { .. }) => {
                Err(BackendError::new("cancelled", e.to_string()))
            }
            Err(stream::StreamError::NotARuntime(m)) => Err(BackendError::new("not_a_runtime", m)),
            Err(e) => Err(BackendError::new("extract_failed", e.to_string())),
        }
    }

    /// remove.sh first, which unmounts a disk runtime, then the disk itself.
    fn remove_runtime_locked(&self, version: &str) -> Result<(), BackendError> {
        if self.distro().exists().unwrap_or(false) {
            self.distro()
                .remove_runtime(version)
                .map_err(distro_err("remove_failed"))?;
        }
        vhd::discard(self.cli.as_ref(), &self.root, version)
            .map_err(|e| BackendError::new("remove_failed", e))
    }

    fn remove_runtime(&self, version: &str) -> Result<(), BackendError> {
        let _guard = lock(&self.distro_lock);
        self.remove_runtime_locked(version)
    }

    fn remove_data(&self) -> Result<(), BackendError> {
        self.stop_sparse.store(true, Ordering::SeqCst);
        let _guard = lock(&self.distro_lock);
        let kept = self
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .kept_for_reset();
        let result = distro::remove_data(self.cli.as_ref(), &self.root);
        // Remove Data deletes wsl-setup.json; save the disk preference back
        // so a host that already knows disks don't attach, or that already
        // attached one, does not have to discover that again on every reset.
        let saved = if kept.disk == DiskState::Untried {
            Ok(())
        } else {
            kept.save(&self.state_path)
        };
        *self.state.lock().unwrap_or_else(|e| e.into_inner()) = kept;
        *self
            .status_mem_kib
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = None;
        *self.listening.lock().unwrap_or_else(|e| e.into_inner()) = None;
        match (result, saved) {
            (Err(e), _) => Err(BackendError::new("remove_data_failed", e.to_string())),
            (Ok(()), Err(e)) => Err(BackendError::new(
                "remove_data_failed",
                format!("saving the disk setup state: {e}"),
            )),
            (Ok(()), Ok(())) => Ok(()),
        }
    }

    /// Whether an installed runtime runs from an attached disk. A leftover
    /// runtime.vhdx beside a tar runtime must not be attached: boot.sh won't
    /// mount it, and a failed attach would send the tar fallback in circles.
    fn disk_attach_needed(&self, version: &str) -> Result<bool, BackendError> {
        let disk = vhd::disk_path(&self.root, version);
        if !disk.is_file() {
            return Ok(false);
        }
        let status = self
            .distro()
            .status()
            .map_err(distro_err("wsl_launcher_failed"))?;
        Ok(status.runs_from_disk(version))
    }

    /// A runtime a crashed shell left behind (spec 4.2 Lifetime): stop it,
    /// then stop the distro. Nothing to do when WSL or the distro is missing.
    fn cleanup_stale(&self) -> Result<(), BackendError> {
        let _guard = lock(&self.distro_lock);
        let d = self.distro();
        if !d.exists().unwrap_or(false) {
            return Ok(());
        }
        let status = d.status().map_err(distro_err("wsl_launcher_failed"))?;
        let recovery = runtime_life::recover_stale(
            self.cli.as_ref(),
            DISTRO,
            &status,
            &Timing::default(),
            &std::thread::sleep,
        )
        .map_err(distro_err("wsl_cleanup_failed"))?;
        // A distro that held nothing stale has nothing to shut down, and the
        // start that follows would only boot it again.
        if recovery == Recovery::Nothing {
            return Ok(());
        }
        d.terminate().map_err(distro_err("wsl_terminate_failed"))
    }

    fn start(&self, req: &BootRequest<'_>) -> Result<Box<dyn RuntimeHandle>, BackendError> {
        self.stop_sparse.store(true, Ordering::SeqCst);
        // Goes to boot.sh over stdin only (env_protocol), never on argv.
        let env: Vec<(String, String)> = req
            .env
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        let _guard = lock(&self.distro_lock);
        // A restart of the WSL VM (Windows, or wsl --shutdown) detaches the
        // disk, so it's attached on every start of a disk runtime; boot.sh
        // mounts it. A tar runtime ignores leftover disk files.
        if self.disk_attach_needed(req.runtime_version)? {
            let disk = vhd::disk_path(&self.root, req.runtime_version);
            match vhd::attach(self.cli.as_ref(), &disk) {
                Ok(()) => {}
                // This account can't attach disks (any more): remove every
                // trace of the disk runtime before handing over to the tar
                // path, so a leftover `.disk` marker cannot fake an install.
                Err(AttachError::Denied(code)) => {
                    if let Err(cleanup) = self.remove_runtime_locked(req.runtime_version) {
                        return Err(BackendError::new(
                            "wsl_attach_failed",
                            format!(
                                "the runtime disk was denied ({code}) and could not be removed: {}",
                                cleanup.detail
                            ),
                        ));
                    }
                    return Err(self.disk_unusable(&code));
                }
                Err(AttachError::Failed(code)) => {
                    return Err(BackendError::new("wsl_attach_failed", code));
                }
            }
        }
        let inner = lifetime::start(
            DISTRO,
            req.runtime_version,
            &env,
            req.log_path,
            crate::supervisor::RUNTIME_LOG_MAX,
        )
        .map_err(|e| BackendError::new("wsl_start_failed", e))?;
        Ok(Box::new(Handle {
            inner: Some(inner),
            cli: self.cli.clone(),
        }))
    }
}

struct Handle {
    inner: Option<lifetime::WslRuntime>,
    cli: Arc<dyn WslCli>,
}

impl RuntimeHandle for Handle {
    fn caps_its_own_log(&self) -> bool {
        true
    }

    fn try_wait(&mut self) -> Result<Option<ExitStatus>, BackendError> {
        Ok(match self.inner.as_mut() {
            None => Some(ExitStatus::Unknown),
            Some(rt) => rt.exited().map(ExitStatus::Code),
        })
    }

    fn stop(&mut self, grace: Duration) -> Result<StopOutcome, BackendError> {
        match self.inner.take() {
            None => Ok(StopOutcome {
                clean: true,
                took: Duration::ZERO,
            }),
            Some(rt) => {
                let outcome = rt.stop(self.cli.as_ref(), grace);
                Ok(StopOutcome {
                    clean: outcome.clean_exit,
                    took: outcome.duration,
                })
            }
        }
    }
}

/// The supervisor's `Box<dyn Backend>`, forwarding to the shared backend.
struct Shared(Arc<WindowsBackend>);

impl Backend for Shared {
    fn kind(&self) -> BackendKind {
        BackendKind::Wsl2
    }

    fn install_format(&self) -> Option<InstallFormat> {
        // Like Plan 3's dev builds elsewhere: no format in a plain debug
        // build. NSIS is the only Windows format, and a fleet-test build
        // (debug or release profile) must be able to install updates.
        if cfg!(debug_assertions) && !cfg!(feature = "fleet-test") {
            None
        } else {
            Some(InstallFormat::ExeNsis)
        }
    }

    fn platform(&self) -> Platform {
        Platform::LinuxAmd64
    }

    fn preferred_role(&self) -> Option<Role> {
        self.0.preferred_role()
    }

    fn bind_loopback(&self) -> bool {
        true
    }

    fn host_facts(&self) -> CoreHostFacts {
        CoreHostFacts {
            os: HostOs::Win32,
            arch: if host::native_is_arm64() {
                HostArch::Arm64
            } else {
                HostArch::Amd64
            },
            ram_bytes: host::ram_bytes(),
            cpus: std::thread::available_parallelism()
                .map(|n| n.get() as u32)
                .unwrap_or(1),
        }
    }

    fn free_disk_bytes(&self) -> Result<u64, BackendError> {
        host::free_disk_bytes(&self.0.root)
            .map_err(|e| BackendError::new("disk_query_failed", e.to_string()))
    }

    fn storage_root(&self) -> &Path {
        &self.0.root
    }

    /// Free on the host's loopback and inside WSL's shared network namespace
    /// (spec 3.2 control 4): another distro's Postgres on 5432 counts.
    fn port_available(&self, port: u16) -> bool {
        if !crate::ports::loopback_port_free(port) {
            return false;
        }
        match self.0.listening_in_distro() {
            Some(busy) => !busy.contains(&port),
            // No distro yet, or WSL can't answer: the host check stands.
            None => true,
        }
    }

    fn check_prereqs(&self) -> Result<PrereqStatus, BackendError> {
        self.0.check_prereqs()
    }

    fn run_prereq(
        &self,
        prereq: &Prereq,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<PrereqOutcome, BackendError> {
        self.0.run_prereq(prereq, cancelled)
    }

    fn installed_runtimes(&self) -> Result<Vec<String>, BackendError> {
        self.0.installed_runtimes()
    }

    fn install_runtime(
        &self,
        version: &str,
        files: &[VerifiedArtifact<'_>],
        progress: &mut dyn FnMut(u64, u64) -> bool,
    ) -> Result<(), BackendError> {
        self.0.install_runtime(version, files, progress)
    }

    fn remove_runtime(&self, version: &str) -> Result<(), BackendError> {
        self.0.remove_runtime(version)
    }

    fn remove_data(&self) -> Result<(), BackendError> {
        self.0.remove_data()
    }

    fn cleanup_stale(&self) -> Result<(), BackendError> {
        self.0.cleanup_stale()
    }

    fn start(&self, req: &BootRequest<'_>) -> Result<Box<dyn RuntimeHandle>, BackendError> {
        self.0.start(req)
    }

    fn setup_notes(&self) -> Vec<&'static str> {
        vec!["wslDistro"]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::windows::cli::fake::{FakeResponse, FakeWsl};
    use crate::launch_env::LaunchEnv;
    use std::fs;

    fn install_format() -> Option<InstallFormat> {
        let dir = tempfile::tempdir().unwrap();
        let (backend, _) = create(BackendContext {
            root: dir.path().to_path_buf(),
            resource_dir: None,
        });
        backend.install_format()
    }

    fn test_backend(root: &Path, cli: Arc<dyn WslCli>, state: WslSetupState) -> WindowsBackend {
        let state_path = root.join("wsl-setup.json");
        WindowsBackend {
            cli,
            root: root.to_path_buf(),
            install_dir: distro::install_dir(root),
            launcher_tar: root.join("launcher.tar"),
            state_path,
            exe: PathBuf::new(),
            state: Arc::new(Mutex::new(state)),
            distro_lock: Arc::new(Mutex::new(())),
            stop_sparse: Arc::new(AtomicBool::new(false)),
            status_mem_kib: Mutex::new(None),
            listening: Mutex::new(None),
        }
    }

    fn status_call(disk: bool) -> (Vec<&'static str>, FakeResponse) {
        let output = if disk {
            "launcher=7\nrunning=no\ninstalled=2.4.0-r1\ndisks=2.4.0-r1\nboot_lock=free\n"
        } else {
            "launcher=7\nrunning=no\ninstalled=2.4.0-r1\nboot_lock=free\n"
        };
        (
            vec![
                "-d",
                "SnapOtter",
                "-u",
                "root",
                "--",
                "/opt/launcher/status.sh",
            ],
            FakeWsl::ok(output),
        )
    }

    #[cfg(all(feature = "fleet-test", debug_assertions))]
    #[test]
    fn a_fleet_test_debug_build_can_install_updates() {
        assert_eq!(install_format(), Some(InstallFormat::ExeNsis));
    }

    #[cfg(all(feature = "fleet-test", not(debug_assertions)))]
    #[test]
    fn a_fleet_test_release_build_can_install_updates() {
        assert_eq!(install_format(), Some(InstallFormat::ExeNsis));
    }

    #[cfg(all(not(feature = "fleet-test"), debug_assertions))]
    #[test]
    fn a_plain_debug_build_has_no_install_format() {
        assert_eq!(install_format(), None);
    }

    #[cfg(all(not(feature = "fleet-test"), not(debug_assertions)))]
    #[test]
    fn a_release_build_can_install_nsis_updates() {
        assert_eq!(install_format(), Some(InstallFormat::ExeNsis));
    }

    #[test]
    fn remove_data_preserves_an_unusable_disk_choice() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("SnapOtter");
        fs::create_dir_all(&root).unwrap();
        let disk = DiskState::Unusable {
            code: "WSL_E_ELEVATION_NEEDED_TO_MOUNT_DISK".into(),
        };
        let initial = WslSetupState {
            sparse: SparseState::Done,
            memory_declined: true,
            disk: disk.clone(),
            ..Default::default()
        };
        initial.save(&root.join("wsl-setup.json")).unwrap();
        let fake = FakeWsl::new(vec![(vec!["--list", "--quiet"], FakeWsl::ok("Ubuntu\r\n"))]);
        let backend = test_backend(&root, Arc::new(fake), initial);
        backend.remove_data().unwrap();
        assert_eq!(backend.preferred_role(), None);
        let saved = WslSetupState::load(&backend.state_path);
        assert_eq!(
            saved,
            WslSetupState {
                disk,
                ..Default::default()
            }
        );
        assert_eq!(*backend.state.lock().unwrap(), saved);
    }

    #[test]
    fn tar_cleanup_removes_the_disk_marker_and_leftover_disk() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("SnapOtter");
        let disk = vhd::disk_path(&root, "2.4.0-r1");
        fs::create_dir_all(disk.parent().unwrap()).unwrap();
        fs::write(&disk, b"vhdx").unwrap();
        let disk_arg = disk.to_string_lossy().to_string();
        let fake = FakeWsl::new(vec![
            (vec!["--list", "--quiet"], FakeWsl::ok("SnapOtter\r\n")),
            (
                vec![
                    "-d",
                    "SnapOtter",
                    "-u",
                    "root",
                    "--",
                    "/opt/launcher/remove.sh",
                    "2.4.0-r1",
                ],
                FakeWsl::ok(""),
            ),
            (vec!["--unmount", &disk_arg], FakeWsl::ok("")),
        ]);
        let backend = test_backend(&root, Arc::new(fake), WslSetupState::default());
        backend.prepare_tar_target("2.4.0-r1").unwrap();
        assert!(!disk.exists());
        assert_eq!(backend.preferred_role(), Some(Role::RootfsVhdx));
    }

    #[test]
    fn tar_cleanup_surfaces_a_detach_failure_as_artifact_unusable() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("SnapOtter");
        let disk = vhd::disk_path(&root, "2.4.0-r1");
        fs::create_dir_all(disk.parent().unwrap()).unwrap();
        fs::write(&disk, b"vhdx").unwrap();
        let disk_arg = disk.to_string_lossy().to_string();
        let fake = FakeWsl::new(vec![
            (vec!["--list", "--quiet"], FakeWsl::ok("SnapOtter\r\n")),
            (
                vec![
                    "-d",
                    "SnapOtter",
                    "-u",
                    "root",
                    "--",
                    "/opt/launcher/remove.sh",
                    "2.4.0-r1",
                ],
                FakeWsl::ok(""),
            ),
            (
                vec!["--unmount", &disk_arg],
                FakeWsl::fail("Error code: Wsl/Service/DetachDisk/ERROR_SHARING_VIOLATION"),
            ),
        ]);
        let backend = test_backend(&root, Arc::new(fake), WslSetupState::default());
        let err = backend.prepare_tar_target("2.4.0-r1").unwrap_err();
        assert_eq!(err.code, ARTIFACT_UNUSABLE, "{}", err.detail);
        assert_eq!(backend.preferred_role(), None);
        assert!(disk.exists());
    }

    #[test]
    fn disk_attach_is_only_needed_for_a_disk_backed_runtime() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("SnapOtter");
        let disk = vhd::disk_path(&root, "2.4.0-r1");
        fs::create_dir_all(disk.parent().unwrap()).unwrap();
        fs::write(&disk, b"vhdx").unwrap();

        let fake = FakeWsl::new(vec![status_call(false)]);
        let backend = test_backend(&root, Arc::new(fake), WslSetupState::default());
        assert!(!backend.disk_attach_needed("2.4.0-r1").unwrap());

        let fake = FakeWsl::new(vec![status_call(true)]);
        let backend = test_backend(&root, Arc::new(fake), WslSetupState::default());
        assert!(backend.disk_attach_needed("2.4.0-r1").unwrap());

        // Without a host disk file, status.sh is not even called.
        let root2 = dir.path().join("SnapOtter2");
        let fake = FakeWsl::new(vec![]);
        let backend = test_backend(&root2, Arc::new(fake), WslSetupState::default());
        assert!(!backend.disk_attach_needed("2.4.0-r1").unwrap());
    }

    fn start_request<'a>(env: &'a LaunchEnv, log: &'a Path) -> BootRequest<'a> {
        BootRequest {
            runtime_version: "2.4.0-r1",
            port: 1349,
            env,
            log_path: log,
            gpu: crate::config::GpuMode::Auto,
        }
    }

    #[test]
    fn a_denied_disk_start_removes_the_runtime_before_falling_back() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("SnapOtter");
        let disk = vhd::disk_path(&root, "2.4.0-r1");
        fs::create_dir_all(disk.parent().unwrap()).unwrap();
        fs::write(&disk, b"vhdx").unwrap();
        let disk_arg = disk.to_string_lossy().to_string();
        let mount = vec!["--mount", "--vhd", disk_arg.as_str(), "--bare"];
        let fake = FakeWsl::new(vec![
            status_call(true),
            (
                mount,
                FakeWsl::fail("Error code: Wsl/Service/AttachDisk/HCS/E_ACCESSDENIED"),
            ),
            (vec!["--list", "--quiet"], FakeWsl::ok("SnapOtter\r\n")),
            (
                vec![
                    "-d",
                    "SnapOtter",
                    "-u",
                    "root",
                    "--",
                    "/opt/launcher/remove.sh",
                    "2.4.0-r1",
                ],
                FakeWsl::ok(""),
            ),
            (vec!["--unmount", &disk_arg], FakeWsl::ok("")),
        ]);
        let backend = test_backend(&root, Arc::new(fake), WslSetupState::default());
        let env = LaunchEnv::default();
        let log = root.join("runtime.log");
        let err = backend.start(&start_request(&env, &log)).unwrap_err();
        assert_eq!(err.code, ARTIFACT_UNUSABLE, "{}", err.detail);
        assert_eq!(backend.preferred_role(), None);
        assert!(!disk.exists());
    }

    #[test]
    fn a_denied_disk_start_with_a_failed_removal_does_not_fall_back() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("SnapOtter");
        let disk = vhd::disk_path(&root, "2.4.0-r1");
        fs::create_dir_all(disk.parent().unwrap()).unwrap();
        fs::write(&disk, b"vhdx").unwrap();
        let disk_arg = disk.to_string_lossy().to_string();
        let mount = vec!["--mount", "--vhd", disk_arg.as_str(), "--bare"];
        let fake = FakeWsl::new(vec![
            status_call(true),
            (
                mount,
                FakeWsl::fail("Error code: Wsl/Service/AttachDisk/HCS/E_ACCESSDENIED"),
            ),
            (vec!["--list", "--quiet"], FakeWsl::ok("SnapOtter\r\n")),
            (
                vec![
                    "-d",
                    "SnapOtter",
                    "-u",
                    "root",
                    "--",
                    "/opt/launcher/remove.sh",
                    "2.4.0-r1",
                ],
                FakeWsl::fail("Error code: Wsl/Service/WSL_E_SOMETHING"),
            ),
        ]);
        let backend = test_backend(&root, Arc::new(fake), WslSetupState::default());
        let env = LaunchEnv::default();
        let log = root.join("runtime.log");
        let err = backend.start(&start_request(&env, &log)).unwrap_err();
        assert_eq!(err.code, "wsl_attach_failed", "{}", err.detail);
        assert_eq!(backend.preferred_role(), Some(Role::RootfsVhdx));
        assert!(disk.exists());
    }
}
