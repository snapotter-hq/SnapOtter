//! A scripted backend for the supervisor's tests.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use super::{
    Backend, BackendError, BackendKind, BootRequest, ExitStatus, HostArch, HostFacts, HostOs,
    InstallFormat, Prereq, PrereqOutcome, PrereqStatus, RuntimeHandle, StopOutcome,
    VerifiedArtifact,
};
use crate::launch_env::LaunchEnv;
use crate::manifest::{Platform, Role};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StartBehavior {
    Healthy,
    ExitsEarly(i32),
    Refuses,
}

#[derive(Default)]
pub struct Calls {
    pub log: Vec<String>,
    pub last_env: Option<LaunchEnv>,
    pub stops: u32,
}

pub struct FakeBackend {
    pub root: PathBuf,
    pub calls: Arc<Mutex<Calls>>,
    pub installed: Arc<Mutex<Vec<String>>>,
    pub prereq: Arc<Mutex<PrereqStatus>>,
    pub prereq_outcome: PrereqOutcome,
    pub free_disk: Arc<Mutex<u64>>,
    pub start: StartBehavior,
    pub boot_timeout: Duration,
    pub busy_ports: Arc<Mutex<Vec<u16>>>,
    /// Set it to make a running handle report that the runtime died.
    pub die: Arc<Mutex<Option<ExitStatus>>>,
    /// `install_runtime` writes a partial tree and keeps reporting progress
    /// until told to stop, then removes the tree.
    pub install_hangs: bool,
    /// When set, `install_runtime` fails with this error code after progress.
    pub install_error: Arc<Mutex<Option<&'static str>>>,
    /// `run_prereq` waits until cancelled, like an unanswered password prompt.
    pub prereq_hangs: bool,
    /// Handles say their own writer caps runtime.log, like Windows'.
    pub caps_its_own_log: bool,
    /// `wsl_status` the combined prerequisite probe reports; None off Windows.
    pub host_status: Option<&'static str>,
    /// What `preferred_role` answers until an install or start turns it
    /// down, like Windows asking for its disk until one fails to attach.
    pub prefer: Arc<Mutex<Option<Role>>>,
    /// `install_runtime` refuses the preferred artifact with ARTIFACT_UNUSABLE.
    pub preferred_unusable: bool,
    /// `start` of a runtime installed from the preferred artifact refuses
    /// with ARTIFACT_UNUSABLE.
    pub preferred_wont_start: bool,
    /// `start` always refuses with ARTIFACT_UNUSABLE, even after fallback.
    pub start_always_unusable: bool,
    /// The versions installed from the preferred artifact.
    pub from_preferred: Arc<Mutex<Vec<String>>>,
    /// `remove_data` fails, leaving the fake's runtimes and data behind.
    pub remove_data_fails: bool,
    /// `remove_data` waits until cleared, so a reset can time out mid-delete.
    pub remove_data_hangs: Arc<AtomicBool>,
    /// Stop attempts fail while true, like a runtime that won't exit.
    pub stop_fails: Arc<Mutex<bool>>,
    /// How a given version starts, in place of `start`.
    pub start_of: Arc<Mutex<HashMap<String, StartBehavior>>>,
    pub backup_size: u64,
    pub backup_error: Arc<Mutex<Option<&'static str>>>,
    pub backup_hangs: bool,
    pub restore_fails: Arc<AtomicBool>,
}

impl FakeBackend {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            calls: Arc::default(),
            installed: Arc::default(),
            prereq: Arc::new(Mutex::new(PrereqStatus::Ready)),
            prereq_outcome: PrereqOutcome::Completed,
            free_disk: Arc::new(Mutex::new(100_000_000_000)),
            start: StartBehavior::Healthy,
            boot_timeout: Duration::from_secs(300),
            busy_ports: Arc::default(),
            die: Arc::default(),
            install_hangs: false,
            install_error: Arc::new(Mutex::new(None)),
            prereq_hangs: false,
            caps_its_own_log: false,
            host_status: None,
            prefer: Arc::default(),
            preferred_unusable: false,
            preferred_wont_start: false,
            start_always_unusable: false,
            from_preferred: Arc::default(),
            remove_data_fails: false,
            remove_data_hangs: Arc::new(AtomicBool::new(false)),
            stop_fails: Arc::new(Mutex::new(false)),
            start_of: Arc::default(),
            backup_size: 0,
            backup_error: Arc::default(),
            backup_hangs: false,
            restore_fails: Arc::default(),
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// The user's data: every runtime that starts appends its version, the
    /// way a new one migrates the database.
    pub fn data(root: &Path) -> PathBuf {
        root.join("data").join("db")
    }

    pub fn backup(root: &Path) -> PathBuf {
        root.join("data-backup")
    }

    fn note(&self, line: String) {
        self.calls.lock().unwrap().log.push(line);
    }
}

pub struct FakeHandle {
    exit: Option<ExitStatus>,
    die: Arc<Mutex<Option<ExitStatus>>>,
    calls: Arc<Mutex<Calls>>,
    caps_its_own_log: bool,
    stop_fails: Arc<Mutex<bool>>,
}

impl RuntimeHandle for FakeHandle {
    fn try_wait(&mut self) -> Result<Option<ExitStatus>, BackendError> {
        Ok(self.exit.or(*self.die.lock().unwrap()))
    }

    fn stop(&mut self, _grace: Duration) -> Result<StopOutcome, BackendError> {
        self.calls.lock().unwrap().stops += 1;
        if *self.stop_fails.lock().unwrap() {
            return Err(BackendError::new("stop_failed", "fake"));
        }
        self.exit = Some(ExitStatus::Code(0));
        Ok(StopOutcome {
            clean: true,
            took: Duration::ZERO,
        })
    }

    fn caps_its_own_log(&self) -> bool {
        self.caps_its_own_log
    }
}

impl Backend for FakeBackend {
    fn kind(&self) -> BackendKind {
        BackendKind::Bwrap
    }
    fn install_format(&self) -> Option<InstallFormat> {
        Some(InstallFormat::Deb)
    }
    fn platform(&self) -> Platform {
        Platform::LinuxAmd64
    }
    fn preferred_role(&self) -> Option<Role> {
        *self.prefer.lock().unwrap()
    }
    fn bind_loopback(&self) -> bool {
        true
    }
    fn host_facts(&self) -> HostFacts {
        HostFacts {
            os: HostOs::Linux,
            arch: HostArch::Amd64,
            ram_bytes: 16_000_000_000,
            cpus: 8,
        }
    }
    fn free_disk_bytes(&self) -> Result<u64, BackendError> {
        Ok(*self.free_disk.lock().unwrap())
    }
    fn storage_root(&self) -> &Path {
        &self.root
    }
    fn port_available(&self, port: u16) -> bool {
        !self.busy_ports.lock().unwrap().contains(&port)
    }
    fn check_prereqs(&self) -> Result<PrereqStatus, BackendError> {
        self.note("check_prereqs".into());
        Ok(self.prereq.lock().unwrap().clone())
    }
    fn check_prereqs_with_host_status(
        &self,
    ) -> (Option<&'static str>, Result<PrereqStatus, BackendError>) {
        self.note("check_prereqs_with_host_status".into());
        (self.host_status, self.check_prereqs())
    }
    fn run_prereq(
        &self,
        prereq: &Prereq,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<PrereqOutcome, BackendError> {
        self.note(format!("run_prereq {prereq:?}"));
        if self.prereq_hangs {
            while !cancelled() {
                std::thread::sleep(Duration::from_millis(5));
            }
            self.note("run_prereq cancelled".into());
            return Ok(PrereqOutcome::Failed {
                error_code: "cancelled".into(),
            });
        }
        if self.prereq_outcome == PrereqOutcome::Completed {
            *self.prereq.lock().unwrap() = PrereqStatus::Ready;
        }
        Ok(self.prereq_outcome.clone())
    }
    fn installed_runtimes(&self) -> Result<Vec<String>, BackendError> {
        Ok(self.installed.lock().unwrap().clone())
    }
    fn install_runtime(
        &self,
        version: &str,
        files: &[VerifiedArtifact<'_>],
        progress: &mut dyn FnMut(u64, u64) -> bool,
    ) -> Result<(), BackendError> {
        for f in files {
            assert!(f.path.exists(), "the core hands over files that exist");
        }
        let roles: Vec<String> = files
            .iter()
            .map(|f| format!("{:?}", f.artifact.role))
            .collect();
        self.note(format!(
            "install {version} files={} roles={}",
            files.len(),
            roles.join(",")
        ));
        let preferred = self.preferred_role();
        let from_preferred =
            preferred.is_some() && files.iter().any(|f| Some(f.artifact.role) == preferred);
        if from_preferred && self.preferred_unusable {
            *self.prefer.lock().unwrap() = None;
            return Err(BackendError::new(super::ARTIFACT_UNUSABLE, "fake disk"));
        }
        if self.install_hangs {
            let tree = self.root.join("runtimes").join(version);
            std::fs::create_dir_all(&tree).unwrap();
            std::fs::write(tree.join("partial"), b"half").unwrap();
            while progress(0, 1) {
                std::thread::sleep(Duration::from_millis(5));
            }
            std::fs::remove_dir_all(&tree).unwrap();
            self.note("install cancelled".into());
            return Err(BackendError::new("cancelled", "the shell is quitting"));
        }
        if !progress(1, 1) {
            return Err(BackendError::new("cancelled", "the shell is quitting"));
        }
        if let Some(code) = *self.install_error.lock().unwrap() {
            return Err(BackendError::new(code, "fake"));
        }
        self.installed.lock().unwrap().push(version.to_string());
        if from_preferred {
            self.from_preferred
                .lock()
                .unwrap()
                .push(version.to_string());
        }
        Ok(())
    }
    fn remove_runtime(&self, version: &str) -> Result<(), BackendError> {
        self.note(format!("remove {version}"));
        self.installed.lock().unwrap().retain(|v| v != version);
        self.from_preferred.lock().unwrap().retain(|v| v != version);
        Ok(())
    }
    fn boot_timeout(&self) -> Duration {
        self.boot_timeout
    }
    fn backup_bytes(&self) -> Result<u64, BackendError> {
        Ok(self.backup_size)
    }
    fn backup_data(&self, cancelled: &dyn Fn() -> bool) -> Result<(), BackendError> {
        self.note("backup".into());
        let _ = std::fs::remove_file(Self::backup(&self.root));
        if self.backup_hangs {
            while !cancelled() {
                std::thread::sleep(Duration::from_millis(5));
            }
            return Err(BackendError::new("cancelled", "fake"));
        }
        if let Some(code) = *self.backup_error.lock().unwrap() {
            return Err(BackendError::new(code, "fake"));
        }
        let data = std::fs::read(Self::data(&self.root)).unwrap_or_default();
        std::fs::write(Self::backup(&self.root), data).unwrap();
        Ok(())
    }
    fn restore_data(&self) -> Result<(), BackendError> {
        self.note("restore".into());
        if self.restore_fails.load(Ordering::SeqCst) {
            return Err(BackendError::new("restore_failed", "fake"));
        }
        let backup = Self::backup(&self.root);
        if backup.exists() {
            std::fs::create_dir_all(self.root.join("data")).unwrap();
            std::fs::rename(backup, Self::data(&self.root)).unwrap();
        }
        Ok(())
    }
    fn discard_backup(&self) -> Result<(), BackendError> {
        self.note("discard_backup".into());
        let _ = std::fs::remove_file(Self::backup(&self.root));
        Ok(())
    }
    fn remove_data(&self) -> Result<(), BackendError> {
        self.note("remove_data".into());
        while self.remove_data_hangs.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(5));
        }
        if self.remove_data_fails {
            return Err(BackendError::new("remove_failed", "fake"));
        }
        for name in ["runtimes", "data"] {
            let _ = crate::extract::remove_tree(&self.root.join(name));
        }
        self.installed.lock().unwrap().clear();
        Ok(())
    }
    fn cleanup_stale(&self) -> Result<(), BackendError> {
        self.note("cleanup_stale".into());
        Ok(())
    }
    fn start(&self, req: &BootRequest<'_>) -> Result<Box<dyn RuntimeHandle>, BackendError> {
        self.note(format!("start {} port={}", req.runtime_version, req.port));
        self.calls.lock().unwrap().last_env = Some(req.env.clone());
        // A runtime that echoes its token, so tests can prove it's scrubbed.
        if let Some(token) = req.env.get("SNAPOTTER_DESKTOP_TOKEN") {
            use std::io::Write;
            let mut log = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(req.log_path)
                .unwrap();
            writeln!(log, "boot with token {token}").unwrap();
        }
        if self.start_always_unusable {
            return Err(BackendError::new(super::ARTIFACT_UNUSABLE, "fake disk"));
        }
        if self.preferred_wont_start
            && self
                .from_preferred
                .lock()
                .unwrap()
                .iter()
                .any(|v| v == req.runtime_version)
        {
            *self.prefer.lock().unwrap() = None;
            self.installed
                .lock()
                .unwrap()
                .retain(|v| v != req.runtime_version);
            self.from_preferred.lock().unwrap().clear();
            return Err(BackendError::new(super::ARTIFACT_UNUSABLE, "fake disk"));
        }
        {
            use std::io::Write;
            let data = Self::data(&self.root);
            std::fs::create_dir_all(data.parent().unwrap()).unwrap();
            let mut f = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(data)
                .unwrap();
            writeln!(f, "{}", req.runtime_version).unwrap();
        }
        let start = self
            .start_of
            .lock()
            .unwrap()
            .get(req.runtime_version)
            .copied();
        let exit = match start.unwrap_or(self.start) {
            StartBehavior::Refuses => return Err(BackendError::new("sandbox_unavailable", "fake")),
            StartBehavior::Healthy => None,
            StartBehavior::ExitsEarly(code) => Some(ExitStatus::Code(code)),
        };
        Ok(Box::new(FakeHandle {
            exit,
            die: self.die.clone(),
            calls: self.calls.clone(),
            caps_its_own_log: self.caps_its_own_log,
            stop_fails: self.stop_fails.clone(),
        }))
    }
}
