//! The Windows backend (spec 4.2), behind Plan 3's Backend trait. The
//! supervisor calls every method from its one thread; the sparse retry
//! thread is the only other user of the distro, and `distro_lock` keeps the
//! two apart. The wsl_memory_decline command reaches the same state through
//! the `Arc` that `create` hands the app.

use super::{elevate, host, lifetime, memory, resume, stream};
use crate::backend::windows::cli::{RealWsl, WslCli};
use crate::backend::windows::distro::{
    self, sparse_with_retry, Distro, DistroError, LauncherStatus, ALREADY_INSTALLED,
    DISK_NOT_ATTACHED, NOT_A_RUNTIME,
};
use crate::backend::windows::errors::WslErrorKind;
use crate::backend::windows::prereq_flow;
use crate::backend::windows::probe::{probe_host, to_prereq, HostFacts, HostStatus};
use crate::backend::windows::runtime_life::{self, Timing};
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
        let resources = ctx.resource_dir.clone().unwrap_or_default();
        Self::with_cli(ctx.root, &resources, Arc::new(RealWsl))
    }

    fn with_cli(root: PathBuf, resources: &Path, cli: Arc<dyn WslCli>) -> Self {
        let state_path = root.join("wsl-setup.json");
        Self {
            cli,
            install_dir: distro::install_dir(&root),
            launcher_tar: distro::launcher_tar(resources),
            state: Arc::new(Mutex::new(WslSetupState::load(&state_path))),
            state_path,
            root,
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

    /// The status of a launcher that is this shell's: an old, damaged or
    /// missing one is replaced first, and the bool says so. The distro has to
    /// exist already.
    fn current_launcher(&self, d: &Distro<'_>) -> Result<(LauncherStatus, bool), BackendError> {
        let (status, replaced) = d
            .ready_launcher(LAUNCHER_VERSION, &mut || {
                let mut tar = std::fs::File::open(&self.launcher_tar).map_err(|e| {
                    DistroError::Call(format!("{}: {e}", self.launcher_tar.display()))
                })?;
                stream::unpack_launcher(DISTRO, &mut tar)
                    .map_err(|e| DistroError::Call(e.to_string()))
            })
            .map_err(distro_err("wsl_launcher_failed"))?;
        if replaced {
            self.with_state(|s| s.launcher_version = Some(LAUNCHER_VERSION.into()));
        }
        Ok((status, replaced))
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
        let (status, replaced) = self.current_launcher(&d)?;
        changed |= replaced;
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
        let status = self.host_status();
        self.prereq_status_after_probe(&status)
    }

    fn check_prereqs_with_host_status(
        &self,
    ) -> (Option<&'static str>, Result<PrereqStatus, BackendError>) {
        let _ = resume::disarm();
        let status = self.host_status();
        let label = status.wsl_status();
        (Some(label), self.prereq_status_after_probe(&status))
    }

    fn prereq_status_after_probe(
        &self,
        host_status: &HostStatus,
    ) -> Result<PrereqStatus, BackendError> {
        let status = to_prereq(host_status)?;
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

    /// Detach and delete a runtime disk without holding `distro_lock`, for
    /// callers that are not already serialized with the sparse-retry thread.
    fn discard_disk(&self, version: &str) -> Result<(), String> {
        let _guard = lock(&self.distro_lock);
        vhd::discard(self.cli.as_ref(), &self.root, version)
    }

    /// remove.sh first, which unmounts a disk runtime, then the disk itself.
    /// Caller holds `distro_lock`.
    fn remove_runtime_locked(&self, version: &str) -> Result<(), BackendError> {
        if self.distro().exists().unwrap_or(false) {
            self.distro()
                .remove_runtime(version)
                .map_err(distro_err("remove_failed"))?;
        }
        vhd::discard(self.cli.as_ref(), &self.root, version)
            .map_err(|e| BackendError::new("remove_failed", e))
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
    fn disk_unusable(&self, code: &str) -> BackendError {
        self.with_state(|s| {
            s.disk = DiskState::Unusable {
                code: code.to_string(),
            }
        });
        BackendError::new(
            ARTIFACT_UNUSABLE,
            format!("the runtime disk is not usable ({code}); using the tar from now on"),
        )
    }

    /// The launcher's list, less disk runtimes whose file is gone or that
    /// can no longer be attached: those need installing again. An error means
    /// WSL or the launcher couldn't answer, never that nothing is installed.
    fn installed_runtimes(&self) -> Result<Vec<String>, BackendError> {
        let _guard = lock(&self.distro_lock);
        let d = self.distro();
        if !d.is_registered().map_err(distro_err("wsl_list_failed"))? {
            return Ok(Vec::new());
        }
        let (status, replaced) = self.current_launcher(&d)?;
        // As in ensure_distro: a new wsl.conf needs a restart of the distro.
        if replaced && !status.running {
            d.terminate().map_err(distro_err("wsl_terminate_failed"))?;
        }
        let disks_usable = self.preferred_role().is_some();
        let mut installed = Vec::new();
        for v in status.installed {
            let usable = !status.disks.contains(&v)
                || (disks_usable
                    && vhd::disk_exists(&vhd::disk_path(&self.root, &v))
                        .map_err(|e| BackendError::new("runtime_list_failed", e.to_string()))?);
            if usable {
                installed.push(v);
            }
        }
        Ok(installed)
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
        // attached, and an attached file can't be replaced. A disk that
        // can't be cleaned up makes the disk path unusable here; the core
        // then installs the tar instead of failing on the leftover disk.
        if let Err(e) = self.discard_disk(version) {
            return Err(self.disk_unusable(&format!("disk_cleanup_failed: {e}")));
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
            let cleanup = self.discard_disk(version);
            if let Err(c) = cleanup {
                // Keep ARTIFACT_UNUSABLE so the core still falls back to the
                // tar; install_tar retries the cleanup under its lock and
                // fails there if the disk still can't be removed.
                if e.code == ARTIFACT_UNUSABLE {
                    return Err(BackendError::new(
                        ARTIFACT_UNUSABLE,
                        format!("{}; removing the disk failed: {c}", e.detail),
                    ));
                }
                return Err(BackendError::new(
                    "extract_failed",
                    format!("{}: {}; removing the disk failed: {c}", e.code, e.detail),
                ));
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

    /// Clear any leftover disk runtime of `version` before unpacking the
    /// tar: remove.sh unmounts it and removes its marker, then the host disk
    /// is detached and deleted. Caller holds `distro_lock`.
    fn clear_disk_before_tar(&self, version: &str) -> Result<(), BackendError> {
        let has_host_disk = vhd::disk_dir(&self.root, version).exists();
        let has_disk_marker = if self.distro().exists().unwrap_or(false) {
            let status = self
                .distro()
                .status()
                .map_err(distro_err("wsl_launcher_failed"))?;
            status.disks.iter().any(|v| v == version)
        } else {
            false
        };
        if has_disk_marker {
            self.distro().remove_runtime(version).map_err(|e| {
                BackendError::new(
                    "extract_failed",
                    format!("removing the leftover disk runtime of {version}: {e}"),
                )
            })?;
        }
        if has_host_disk {
            vhd::discard(self.cli.as_ref(), &self.root, version).map_err(|e| {
                BackendError::new(
                    "extract_failed",
                    format!("removing the leftover runtime disk of {version}: {e}"),
                )
            })?;
        }
        Ok(())
    }

    fn install_tar_with(
        &self,
        version: &str,
        total: u64,
        progress: &mut dyn FnMut(u64, u64) -> bool,
        mut extract: impl FnMut(&mut dyn FnMut(u64) -> bool) -> Result<(), stream::StreamError>,
    ) -> Result<(), BackendError> {
        let mut oversized = false;
        let _guard = lock(&self.distro_lock);
        self.clear_disk_before_tar(version)?;
        let result = extract(&mut |done| {
            // A stream that decompresses past the manifest's size stops
            // here instead of filling the VHD.
            if done > total {
                oversized = true;
                return false;
            }
            progress(done, total)
        });
        match result {
            Ok(()) | Err(stream::StreamError::AlreadyInstalled) => Ok(()),
            Err(stream::StreamError::DiskInstalled) => Err(BackendError::new(
                "extract_failed",
                format!("runtime {version} is installed from a disk, not a tar"),
            )),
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
        self.install_tar_with(version, total, progress, |on_bytes| {
            stream::extract(DISTRO, version, &mut tar, on_bytes)
        })
    }

    fn remove_runtime(&self, version: &str) -> Result<(), BackendError> {
        let _guard = lock(&self.distro_lock);
        self.remove_runtime_locked(version)
    }

    fn remove_data(&self) -> Result<(), BackendError> {
        self.stop_sparse.store(true, Ordering::SeqCst);
        let _guard = lock(&self.distro_lock);
        let result = distro::remove_data(self.cli.as_ref(), &self.root);
        *self.state.lock().unwrap_or_else(|e| e.into_inner()) = WslSetupState::default();
        *self
            .status_mem_kib
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = None;
        *self.listening.lock().unwrap_or_else(|e| e.into_inner()) = None;
        result.map_err(|e| BackendError::new("remove_data_failed", e.to_string()))
    }

    /// A runtime a crashed shell left behind (spec 4.2 Lifetime): stop it,
    /// then stop the distro. Nothing to do when WSL or the distro is missing.
    /// It is the first thing a launch asks of the distro, so it also replaces
    /// a launcher that can't answer.
    fn cleanup_stale(&self) -> Result<(), BackendError> {
        let _guard = lock(&self.distro_lock);
        let d = self.distro();
        if !d.is_registered().map_err(distro_err("wsl_list_failed"))? {
            return Ok(());
        }
        let (status, replaced) = self.current_launcher(&d)?;
        runtime_life::clear_stale(
            self.cli.as_ref(),
            DISTRO,
            &status,
            replaced,
            &Timing::default(),
            &std::thread::sleep,
        )
        .map_err(distro_err("wsl_cleanup_failed"))
    }

    fn installed_from_disk(&self, version: &str) -> Result<bool, BackendError> {
        let status = self
            .distro()
            .status()
            .map_err(distro_err("wsl_launcher_failed"))?;
        Ok(status.disks.iter().any(|v| v == version))
    }

    /// Attach the version's disk before boot, only when the launcher says
    /// that version is installed from a disk. A runtime.vhdx left behind by
    /// a failed disk install must not be attached for a tar-installed runtime.
    fn attach_installed_disk(&self, version: &str) -> Result<(), BackendError> {
        let disk = vhd::disk_path(&self.root, version);
        if !disk.is_file() {
            return Ok(());
        }
        let _guard = lock(&self.distro_lock);
        if !self.installed_from_disk(version)? {
            // An unmarked runtime.vhdx is leftover from a failed disk
            // install, not this runtime's disk: try to remove it and never
            // attach it over a tar-installed runtime.
            let _ = vhd::discard(self.cli.as_ref(), &self.root, version);
            return Ok(());
        }
        match vhd::attach(self.cli.as_ref(), &disk) {
            Ok(()) => Ok(()),
            // This account can't attach disks (any more): the runtime goes,
            // and the core installs it again from the tar. If removing it
            // fails, surface the cleanup failure instead of falling through
            // to a tar install with the leftover disk still in the way.
            Err(AttachError::Denied(code)) => {
                let disk_err = self.disk_unusable(&code);
                if let Err(e) = self.remove_runtime_locked(version) {
                    return Err(BackendError::new(
                        "remove_failed",
                        format!(
                            "{}; removing the runtime failed: {}",
                            disk_err.detail, e.detail
                        ),
                    ));
                }
                Err(disk_err)
            }
            Err(AttachError::Failed(code)) => Err(BackendError::new("wsl_attach_failed", code)),
        }
    }

    fn start(&self, req: &BootRequest<'_>) -> Result<Box<dyn RuntimeHandle>, BackendError> {
        self.stop_sparse.store(true, Ordering::SeqCst);
        // A restart of the WSL VM (Windows, or wsl --shutdown) detaches the
        // disk, so a disk runtime is attached again on every start; boot.sh
        // mounts it. Only a version actually installed from a disk is
        // attached: a leftover runtime.vhdx must not attach over a tar.
        self.attach_installed_disk(req.runtime_version)?;
        // Goes to boot.sh over stdin only (env_protocol), never on argv.
        let env: Vec<(String, String)> = req
            .env
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        let _guard = lock(&self.distro_lock);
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

    fn check_prereqs_with_host_status(
        &self,
    ) -> (Option<&'static str>, Result<PrereqStatus, BackendError>) {
        self.0.check_prereqs_with_host_status()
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
    use crate::backend::windows::cli::WslOutput;
    use crate::manifest::{artifact_file, Artifact, Platform, Role};
    use sha2::{Digest, Sha256};
    use std::fs;

    const V: &str = "2.4.0-r1";
    const UUID: &str = "4b0c7a52-1f3e-5d6a-9b8c-0d1e2f3a4b5c";

    fn sha(data: &[u8]) -> String {
        hex::encode(Sha256::digest(data))
    }

    fn status_call() -> Vec<&'static str> {
        vec![
            "-d",
            "SnapOtter",
            "-u",
            "root",
            "--",
            "/opt/launcher/status.sh",
        ]
    }

    fn backend(root: &Path, fake: Arc<FakeWsl>) -> WindowsBackend {
        WindowsBackend::with_cli(root.to_path_buf(), Path::new(""), fake)
    }

    fn statuses(installed: &str, disks: &str) -> FakeResponse {
        FakeWsl::ok(&format!(
            "launcher={LAUNCHER_VERSION}\nrunning=no\ninstalled={installed}\ndisks={disks}\n"
        ))
    }

    fn artifact_for(path: &Path, data: &[u8]) -> Artifact {
        Artifact {
            platform: Platform::LinuxAmd64,
            role: Role::RootfsVhdx,
            file: artifact_file(V, Platform::LinuxAmd64, Role::RootfsVhdx),
            size: fs::metadata(path).unwrap().len(),
            sha256: String::new(),
            unpacked_size: data.len() as u64,
            installed_bytes: data.len() as u64,
            image_digest: String::new(),
            fs_uuid: Some(UUID.into()),
            unpacked_sha256: Some(sha(data)),
        }
    }

    fn zstd_file(dir: &Path, data: &[u8]) -> PathBuf {
        let path = dir.join("disk.vhdx.zst");
        fs::write(&path, zstd::encode_all(data, 3).unwrap()).unwrap();
        path
    }

    fn disk_reply(code: i32, stderr: &str) -> FakeResponse {
        FakeResponse::Out(WslOutput {
            exit_code: Some(code),
            stdout: String::new(),
            stderr: stderr.into(),
        })
    }

    #[test]
    fn broken_launcher_scripts_go_to_the_refresh_and_not_straight_to_an_error() {
        let root = tempfile::tempdir().unwrap();
        let fake = Arc::new(FakeWsl::new(vec![
            (vec!["--list", "--quiet"], FakeWsl::ok("SnapOtter\r\n")),
            (
                status_call(),
                disk_reply(2, "lib.sh: line 19: syntax error: unexpected end of file\n"),
            ),
            (
                vec![
                    "-d",
                    "SnapOtter",
                    "-u",
                    "root",
                    "--",
                    "rm",
                    "-rf",
                    "/opt/.launcher-new",
                ],
                FakeWsl::ok(""),
            ),
        ]));
        // No bundled tar here, so the refresh stops at its unpack.
        let backend = backend(root.path(), fake.clone());
        let err = backend.ensure_distro().unwrap_err();
        assert_eq!(err.code, "wsl_launcher_failed", "{err:?}");
        assert!(err.detail.contains("launcher-rootfs.tar"), "{err:?}");
        assert_eq!(backend.state.lock().unwrap().launcher_version, None);
        fake.assert_done();
    }

    fn root_call(cmd: &[&'static str]) -> Vec<&'static str> {
        [&["-d", "SnapOtter", "-u", "root", "--"], cmd].concat()
    }

    fn listed() -> (Vec<&'static str>, FakeResponse) {
        (vec!["--list", "--quiet"], FakeWsl::ok("SnapOtter\r\n"))
    }

    #[test]
    fn a_launch_sends_every_bad_launcher_to_the_refresh() {
        let states: [fn() -> FakeResponse; 4] = [
            || disk_reply(127, "sh: /opt/launcher/status.sh: not found\n"),
            || disk_reply(2, "lib.sh: line 19: syntax error: unexpected end of file\n"),
            || FakeWsl::ok(""),
            || FakeWsl::ok("launcher=7\nrunning=no\ninstalled=2.4.0-r1\n"),
        ];
        for state in states {
            // Both calls a launch makes: the cleanup, then the list.
            for list in [false, true] {
                let root = tempfile::tempdir().unwrap();
                let fake = Arc::new(FakeWsl::new(vec![
                    listed(),
                    (status_call(), state()),
                    (
                        root_call(&["rm", "-rf", "/opt/.launcher-new"]),
                        FakeWsl::ok(""),
                    ),
                ]));
                let backend = backend(root.path(), fake.clone());
                let err = if list {
                    backend.installed_runtimes().unwrap_err()
                } else {
                    backend.cleanup_stale().unwrap_err()
                };
                // No bundled tar here, so the refresh stops at its unpack.
                assert_eq!(err.code, "wsl_launcher_failed", "{err:?}");
                assert!(err.detail.contains("launcher-rootfs.tar"), "{err:?}");
                fake.assert_done();
            }
        }
    }

    #[test]
    fn a_current_launcher_costs_a_launch_no_refresh() {
        let root = tempfile::tempdir().unwrap();
        let status = format!(
            "launcher={LAUNCHER_VERSION}\nrunning=no\ninstalled=2.4.0-r1\nboot_lock=free\n"
        );
        let fake = Arc::new(FakeWsl::new(vec![
            listed(),
            (status_call(), FakeWsl::ok(&status)),
            listed(),
            (status_call(), FakeWsl::ok(&status)),
        ]));
        let backend = backend(root.path(), fake.clone());
        backend.cleanup_stale().unwrap();
        assert_eq!(backend.installed_runtimes().unwrap(), ["2.4.0-r1"]);
        fake.assert_done();
    }

    #[test]
    fn a_pc_without_wsl_or_the_distro_has_nothing_to_clean_or_list() {
        let none: [fn() -> FakeResponse; 2] =
            [|| FakeResponse::NotInstalled, || FakeWsl::ok("Ubuntu\r\n")];
        for answer in none {
            let root = tempfile::tempdir().unwrap();
            let fake = Arc::new(FakeWsl::new(vec![
                (vec!["--list", "--quiet"], answer()),
                (vec!["--list", "--quiet"], answer()),
            ]));
            let backend = backend(root.path(), fake.clone());
            backend.cleanup_stale().unwrap();
            assert!(backend.installed_runtimes().unwrap().is_empty());
            fake.assert_done();
        }
    }

    #[test]
    fn a_wsl_that_times_out_is_an_error_and_not_an_empty_list() {
        let root = tempfile::tempdir().unwrap();
        let fake = Arc::new(FakeWsl::new(vec![
            (vec!["--list", "--quiet"], FakeResponse::TimedOut),
            (vec!["--list", "--quiet"], FakeResponse::TimedOut),
            listed(),
            (status_call(), FakeResponse::TimedOut),
        ]));
        let backend = backend(root.path(), fake.clone());
        assert_eq!(backend.cleanup_stale().unwrap_err().code, "wsl_list_failed");
        assert_eq!(
            backend.installed_runtimes().unwrap_err().code,
            "wsl_list_failed"
        );
        assert_eq!(
            backend.installed_runtimes().unwrap_err().code,
            "wsl_launcher_failed"
        );
        fake.assert_done();
    }

    #[test]
    fn a_tar_install_does_not_attach_a_leftover_disk() {
        let root = tempfile::tempdir().unwrap();
        let disk = vhd::disk_path(root.path(), V);
        fs::create_dir_all(disk.parent().unwrap()).unwrap();
        fs::write(&disk, b"leftover").unwrap();
        let path = disk.to_string_lossy().into_owned();
        let fake = Arc::new(FakeWsl::new(vec![
            (status_call(), statuses("2.4.0-r1", "")),
            (vec!["--unmount", path.as_str()], FakeWsl::ok("")),
        ]));
        let backend = backend(root.path(), fake.clone());
        backend.attach_installed_disk(V).unwrap();
        fake.assert_done();
        assert!(!vhd::disk_dir(root.path(), V).exists());
    }

    #[test]
    fn a_denied_start_attach_requires_runtime_removal_before_fallback() {
        let root = tempfile::tempdir().unwrap();
        let disk = vhd::disk_path(root.path(), V);
        fs::create_dir_all(disk.parent().unwrap()).unwrap();
        fs::write(&disk, b"disk").unwrap();
        let path = disk.to_string_lossy().into_owned();
        let fake = Arc::new(FakeWsl::new(vec![
            (status_call(), statuses("2.4.0-r1", "2.4.0-r1")),
            (
                vec!["--mount", "--vhd", path.as_str(), "--bare"],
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
                    V,
                ],
                disk_reply(
                    1,
                    "remove.sh: cannot unmount the disk of runtime 2.4.0-r1\n",
                ),
            ),
        ]));
        let backend = backend(root.path(), fake.clone());
        let err = backend.attach_installed_disk(V).unwrap_err();
        assert_eq!(err.code, "remove_failed", "{err:?}");
        assert!(
            err.detail.contains("removing the runtime failed"),
            "{err:?}"
        );
        assert_eq!(backend.preferred_role(), None);
        assert!(disk.exists());
        fake.assert_done();
    }

    #[test]
    fn a_disk_install_is_attached_before_boot() {
        let root = tempfile::tempdir().unwrap();
        let disk = vhd::disk_path(root.path(), V);
        fs::create_dir_all(disk.parent().unwrap()).unwrap();
        fs::write(&disk, b"disk").unwrap();
        let path = disk.to_string_lossy().into_owned();
        let fake = Arc::new(FakeWsl::new(vec![
            (status_call(), statuses("2.4.0-r1", "2.4.0-r1")),
            (
                vec!["--mount", "--vhd", path.as_str(), "--bare"],
                FakeWsl::ok(""),
            ),
        ]));
        let backend = backend(root.path(), fake.clone());
        backend.attach_installed_disk(V).unwrap();
        fake.assert_done();
    }

    #[test]
    fn a_pre_decode_cleanup_failure_falls_back_to_the_tar() {
        let root = tempfile::tempdir().unwrap();
        let disk = vhd::disk_path(root.path(), V);
        fs::create_dir_all(disk.parent().unwrap()).unwrap();
        fs::write(&disk, b"stuck").unwrap();
        let path = disk.to_string_lossy().into_owned();
        let dir = tempfile::tempdir().unwrap();
        let data = b"not decoded";
        let src = zstd_file(dir.path(), data);
        let artifact = artifact_for(&src, data);
        let fake = Arc::new(FakeWsl::new(vec![(
            vec!["--unmount", path.as_str()],
            FakeWsl::fail("Error code: Wsl/Service/DetachDisk/ERROR_SHARING_VIOLATION"),
        )]));
        let backend = backend(root.path(), fake.clone());
        let err = backend
            .install_disk(
                V,
                &VerifiedArtifact {
                    artifact: &artifact,
                    path: &src,
                },
                &mut |_, _| true,
            )
            .unwrap_err();
        assert_eq!(err.code, ARTIFACT_UNUSABLE, "{err:?}");
        assert_eq!(backend.preferred_role(), None);
        assert!(matches!(
            *backend.state.lock().unwrap(),
            WslSetupState {
                disk: DiskState::Unusable { .. },
                ..
            }
        ));
        assert!(disk.exists());
        fake.assert_done();
    }

    #[test]
    fn a_post_error_cleanup_failure_is_surfaced() {
        let root = tempfile::tempdir().unwrap();
        let disk = vhd::disk_path(root.path(), V);
        let dir = tempfile::tempdir().unwrap();
        let data = b"vhdx bytes";
        let src = zstd_file(dir.path(), data);
        let artifact = artifact_for(&src, data);
        let path = disk.to_string_lossy().into_owned();
        let fake = Arc::new(FakeWsl::new(vec![
            (
                vec!["--mount", "--vhd", path.as_str(), "--bare"],
                FakeWsl::fail("Error code: Wsl/Service/AttachDisk/HCS/E_ACCESSDENIED"),
            ),
            (
                vec!["--unmount", path.as_str()],
                FakeWsl::fail("Error code: Wsl/Service/DetachDisk/ERROR_SHARING_VIOLATION"),
            ),
        ]));
        let backend = backend(root.path(), fake.clone());
        let err = backend
            .install_disk(
                V,
                &VerifiedArtifact {
                    artifact: &artifact,
                    path: &src,
                },
                &mut |_, _| true,
            )
            .unwrap_err();
        assert_eq!(err.code, ARTIFACT_UNUSABLE, "{err:?}");
        assert!(err.detail.contains("removing the disk failed"), "{err:?}");
        assert!(err.detail.contains("ERROR_SHARING_VIOLATION"), "{err:?}");
        assert!(disk.exists());
        fake.assert_done();
    }

    #[test]
    fn an_already_unpacked_copy_keeps_when_disk_cleanup_works_but_fails_loudly_otherwise() {
        let root = tempfile::tempdir().unwrap();
        let disk = vhd::disk_path(root.path(), V);
        let path = disk.to_string_lossy().into_owned();
        let dir = tempfile::tempdir().unwrap();
        let data = b"vhdx bytes";
        let src = zstd_file(dir.path(), data);
        let artifact = artifact_for(&src, data);
        let mount_call = vec![
            "-d",
            "SnapOtter",
            "-u",
            "root",
            "--",
            "/opt/launcher/mount.sh",
            V,
            UUID,
        ];
        let fake = Arc::new(FakeWsl::new(vec![
            (
                vec!["--mount", "--vhd", path.as_str(), "--bare"],
                FakeWsl::ok(""),
            ),
            (
                mount_call,
                disk_reply(73, "mount.sh: runtime 2.4.0-r1 is already installed\n"),
            ),
            (
                vec!["--unmount", path.as_str()],
                FakeWsl::fail("Error code: Wsl/Service/DetachDisk/ERROR_SHARING_VIOLATION"),
            ),
        ]));
        let backend = backend(root.path(), fake.clone());
        let err = backend
            .install_disk(
                V,
                &VerifiedArtifact {
                    artifact: &artifact,
                    path: &src,
                },
                &mut |_, _| true,
            )
            .unwrap_err();
        assert_eq!(err.code, "extract_failed", "{err:?}");
        assert!(err.detail.contains("removing the disk failed"), "{err:?}");
        fake.assert_done();
    }

    #[test]
    fn a_tar_install_removes_a_leftover_disk_and_its_marker() {
        let root = tempfile::tempdir().unwrap();
        let disk = vhd::disk_path(root.path(), V);
        fs::create_dir_all(disk.parent().unwrap()).unwrap();
        fs::write(&disk, b"leftover").unwrap();
        let path = disk.to_string_lossy().into_owned();
        let fake = Arc::new(FakeWsl::new(vec![
            (
                vec!["--list", "--quiet"],
                FakeWsl::ok("Ubuntu\r\nSnapOtter\r\n"),
            ),
            (status_call(), statuses("2.4.0-r1", "2.4.0-r1")),
            (
                vec![
                    "-d",
                    "SnapOtter",
                    "-u",
                    "root",
                    "--",
                    "/opt/launcher/remove.sh",
                    V,
                ],
                FakeWsl::ok(""),
            ),
            (vec!["--unmount", path.as_str()], FakeWsl::ok("")),
        ]));
        let backend = backend(root.path(), fake.clone());
        backend.clear_disk_before_tar(V).unwrap();
        fake.assert_done();
        assert!(!vhd::disk_dir(root.path(), V).exists());
    }

    #[test]
    fn a_tar_install_surfaces_a_leftover_disk_cleanup_failure() {
        let root = tempfile::tempdir().unwrap();
        let disk = vhd::disk_path(root.path(), V);
        fs::create_dir_all(disk.parent().unwrap()).unwrap();
        fs::write(&disk, b"stuck").unwrap();
        let fake = Arc::new(FakeWsl::new(vec![
            (vec!["--list", "--quiet"], FakeWsl::ok("SnapOtter\r\n")),
            (status_call(), statuses("2.4.0-r1", "2.4.0-r1")),
            (
                vec![
                    "-d",
                    "SnapOtter",
                    "-u",
                    "root",
                    "--",
                    "/opt/launcher/remove.sh",
                    V,
                ],
                disk_reply(
                    1,
                    "remove.sh: cannot unmount the disk of runtime 2.4.0-r1\n",
                ),
            ),
        ]));
        let backend = backend(root.path(), fake.clone());
        let err = backend.clear_disk_before_tar(V).unwrap_err();
        assert_eq!(err.code, "extract_failed", "{err:?}");
        assert!(err.detail.contains("leftover disk runtime"), "{err:?}");
        assert!(disk.exists());
        fake.assert_done();
    }

    #[test]
    fn a_tar_install_clears_a_leftover_disk_before_extracting() {
        let root = tempfile::tempdir().unwrap();
        let disk = vhd::disk_path(root.path(), V);
        fs::create_dir_all(disk.parent().unwrap()).unwrap();
        fs::write(&disk, b"leftover").unwrap();
        let path = disk.to_string_lossy().into_owned();
        let fake = Arc::new(FakeWsl::new(vec![
            (vec!["--list", "--quiet"], FakeWsl::ok("SnapOtter\r\n")),
            (status_call(), statuses("2.4.0-r1", "2.4.0-r1")),
            (
                vec![
                    "-d",
                    "SnapOtter",
                    "-u",
                    "root",
                    "--",
                    "/opt/launcher/remove.sh",
                    V,
                ],
                FakeWsl::ok(""),
            ),
            (vec!["--unmount", path.as_str()], FakeWsl::ok("")),
        ]));
        let backend = backend(root.path(), fake.clone());
        let mut extracted = false;
        backend
            .install_tar_with(V, 0, &mut |_, _| true, |_| {
                extracted = true;
                Ok(())
            })
            .unwrap();
        assert!(extracted);
        fake.assert_done();
        assert!(!vhd::disk_dir(root.path(), V).exists());
    }

    #[test]
    fn a_tar_install_does_not_treat_a_disk_marker_as_an_installed_tar() {
        let root = tempfile::tempdir().unwrap();
        let fake = Arc::new(FakeWsl::new(vec![
            (vec!["--list", "--quiet"], FakeWsl::ok("SnapOtter\r\n")),
            (status_call(), statuses("", "")),
        ]));
        let backend = backend(root.path(), fake.clone());
        let err = backend
            .install_tar_with(V, 0, &mut |_, _| true, |_| {
                Err(stream::StreamError::DiskInstalled)
            })
            .unwrap_err();
        assert_eq!(err.code, "extract_failed", "{err:?}");
        assert!(err.detail.contains("installed from a disk"), "{err:?}");
        fake.assert_done();
    }

    fn install_format() -> Option<InstallFormat> {
        let dir = tempfile::tempdir().unwrap();
        let (backend, _) = create(BackendContext {
            root: dir.path().to_path_buf(),
            resource_dir: None,
        });
        backend.install_format()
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
}
