//! The setup and boot state machine (plan §1.2, spec §4.5, §5.1). One
//! long-lived thread owns the backend and the runtime handle; the app talks
//! to it with `Command`s and hears back through `Hooks`. Quitting sets the
//! shared cancel flag before it sends `Quit`, so a download or a readiness
//! wait in progress ends within one poll.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::backend::{
    Backend, BackendError, BootRequest, Prereq, PrereqOutcome, PrereqStatus, RuntimeHandle,
    VerifiedArtifact, ARTIFACT_UNUSABLE,
};
use crate::config::{self, ShellConfig};
use crate::diagnostics::{tail_lines, Scrubber, DRAWER_LINES};
use crate::download::{self, artifact_url, Fetcher};
use crate::idle::{IdleClock, IdleTiming};
use crate::keys::RuntimeSource;
use crate::launch_env::{self, LaunchInputs};
use crate::manifest::{self, Artifact, Manifest, MAX_SMALL_FILE};
use crate::paths::{self, Layout, LogCap};
use crate::ports::{self, PortPlan, Ports};
use crate::preflight::{self, DiskLevel};
use crate::readiness::{self, ReadyError};
use crate::state::{FailedStage, ShellState};
use crate::telemetry::TelemetryEvent;
use crate::token;

pub const STOP_GRACE: Duration = Duration::from_secs(15);
pub const DISK_CHECK_EVERY: Duration = Duration::from_secs(60);
pub const TICK: Duration = Duration::from_millis(500);
const PROGRESS_EVERY: Duration = Duration::from_millis(200);
/// runtime.log's size cap while the runtime runs; one full copy is kept
/// aside, so the logs stay under about twice this.
pub const RUNTIME_LOG_MAX: u64 = 10 * 1024 * 1024;
/// How long the app waits for Quit to be answered: the runtime's stop grace,
/// plus room for a download, an unpack or a prereq to notice the cancel flag.
pub const QUIT_WAIT: Duration = Duration::from_secs(STOP_GRACE.as_secs() + 10);
/// How long the app waits for ResetData to be answered. Covers the Windows
/// worst case: STOP_GRACE (15), stop.sh's extra 30 s, boot.sh's 10 s exit
/// wait and a 60 s terminate backstop, then the distro list, terminate and
/// unregister timeouts (60 + 60 + 300), plus 65 s of slack (600 s total).
pub const RESET_WAIT: Duration = Duration::from_secs(600);

/// What a confirmed reset did. StopFailed deleted nothing, so the app leaves
/// its session, WebView storage and settings alone; Partial stopped the
/// runtime and ran the reset, but at least one deletion step failed. Done
/// means every deletion step succeeded, including when the post-reset setup
/// manifest could not be fetched; the setup card is shown and can retry it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ResetOutcome {
    Done,
    StopFailed(String),
    Partial(String),
}

pub enum Command {
    StartSetup {
        analytics: bool,
    },
    Retry,
    Repair,
    RunPrereq,
    UseNewPort,
    /// Navigate the window back to the app (from the diagnostics page).
    OpenApp,
    /// The window gained (true) or lost (false) focus, minimizing and hiding
    /// included. Drives the idle stop and the wake.
    Focus(bool),
    /// The menu's "Check for Updates Automatically" changed; saved here
    /// because the supervisor owns shell.json.
    SetUpdateChecks(bool),
    /// The menu's "Remove SnapOtter Data" was confirmed: stop the runtime,
    /// delete runtimes/data, write a fresh shell.json and show setup again.
    ResetData {
        done: Sender<ResetOutcome>,
    },
    Quit {
        done: Sender<()>,
    },
}

/// Quits the way every exit path should: set the cancel flag first, so a
/// download, an unpack, a prereq or a readiness wait ends within one poll,
/// then ask for the clean stop and wait at most `wait` for it. False when the
/// supervisor didn't answer in time or is already gone.
pub fn request_quit(tx: &Sender<Command>, cancel: &AtomicBool, wait: Duration) -> bool {
    cancel.store(true, Ordering::SeqCst);
    let (done_tx, done_rx) = mpsc::channel();
    if tx.send(Command::Quit { done: done_tx }).is_err() {
        return false;
    }
    done_rx.recv_timeout(wait).is_ok()
}

/// Asks the supervisor to remove all SnapOtter data. Sets the reset-only
/// interrupt flag so a download, an unpack, a prereq or a readiness wait in
/// progress ends before the reset runs. The quit flag is separate and never
/// touched here. If the supervisor isn't running the flag is restored; after
/// dispatch a timeout leaves it set because the reset may still run and
/// clear it when it starts.
pub fn request_reset(
    tx: &Sender<Command>,
    reset_cancel: &AtomicBool,
    wait: Duration,
) -> Result<ResetOutcome, String> {
    let was_reset = reset_cancel.swap(true, Ordering::SeqCst);
    let (done_tx, done_rx) = mpsc::channel();
    if tx.send(Command::ResetData { done: done_tx }).is_err() {
        reset_cancel.store(was_reset, Ordering::SeqCst);
        return Err("the supervisor isn't running".into());
    }
    match done_rx.recv_timeout(wait) {
        Ok(outcome) => Ok(outcome),
        Err(_) => Err("the reset timed out".into()),
    }
}

/// The exact URL the window opens (no trailing slash: Plan 1 Part C).
pub fn session_url(port: u16, session: &str) -> String {
    format!("http://127.0.0.1:{port}/__desktop/session?t={session}")
}

/// Every code the runtime source can fail with (download.rs, manifest.rs,
/// keys.rs, and this file's own `io`), and the failure card it lands on.
/// Only a signature or integrity failure is `verify_sig` ("couldn't be
/// verified"). A manifest that verified but can't be used (wrong version,
/// newer schema, needs a newer shell) is `download`, like any other reason
/// we couldn't get a usable runtime. `http_<status>` is matched by prefix in
/// `source_stage`. `disk_full` while downloading or unpacking becomes the
/// DiskLow card instead (see `install_and_boot`).
pub const SOURCE_STAGES: &[(&str, FailedStage)] = &[
    ("network", FailedStage::Download),
    ("network_portal", FailedStage::Download),
    ("insecure_url", FailedStage::Download),
    ("too_many_redirects", FailedStage::Download),
    ("response_too_large", FailedStage::Download),
    ("disk_full", FailedStage::Download),
    ("cancelled", FailedStage::Download),
    ("io", FailedStage::Download),
    ("fleet_env_missing", FailedStage::Download),
    ("no_runtime_source", FailedStage::Download),
    ("sig_no_keys", FailedStage::VerifySig),
    ("sig_invalid", FailedStage::VerifySig),
    ("schema_unsupported", FailedStage::Download),
    ("manifest_invalid", FailedStage::Download),
    ("version_mismatch", FailedStage::Download),
    ("shell_too_old", FailedStage::Download),
    ("size_mismatch", FailedStage::VerifySig),
    ("sha256_mismatch", FailedStage::VerifySig),
];

/// The stage for a source error code. A code nobody listed is still a
/// failure to fetch, so it lands on the download card with its code shown.
pub fn source_stage(code: &str) -> FailedStage {
    if code.starts_with("http_") {
        return FailedStage::Download;
    }
    SOURCE_STAGES
        .iter()
        .find(|(c, _)| *c == code)
        .map(|(_, stage)| *stage)
        .unwrap_or(FailedStage::Download)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceError {
    pub stage: FailedStage,
    pub code: String,
    pub detail: String,
}

impl SourceError {
    pub fn new(code: impl Into<String>, detail: impl Into<String>) -> Self {
        let code = code.into();
        Self {
            stage: source_stage(&code),
            code,
            detail: detail.into(),
        }
    }
}

/// Where the runtime's manifest and artifacts come from.
pub trait Source: Send {
    fn manifest(&self) -> Result<Manifest, SourceError>;
    /// Downloads (or resumes) one artifact into `dir`; returns the file to
    /// verify. `progress(done)` returns false to cancel.
    fn download(
        &self,
        a: &Artifact,
        dir: &Path,
        progress: &mut dyn FnMut(u64) -> bool,
    ) -> Result<PathBuf, SourceError>;
    /// Checks size and sha256, deleting the file on a mismatch, and returns
    /// the verified file under its final name.
    fn verify(&self, a: &Artifact, file: &Path, dir: &Path) -> Result<PathBuf, SourceError>;
}

/// `a.file` is always the name rebuilt from the artifact's version, platform
/// and role (manifest::parse refuses any other), so joining it is safe.
pub fn part_path(dir: &Path, a: &Artifact) -> PathBuf {
    dir.join(format!("{}.part", a.file))
}

pub fn final_path(dir: &Path, a: &Artifact) -> PathBuf {
    dir.join(&a.file)
}

/// Bytes already on disk for these artifacts, partial or complete.
pub fn partial_bytes(dir: &Path, artifacts: &[&Artifact]) -> u64 {
    let len = |p: PathBuf| fs::metadata(p).map(|m| m.len()).unwrap_or(0);
    artifacts
        .iter()
        .map(|a| len(part_path(dir, a)).max(len(final_path(dir, a))))
        .sum()
}

pub struct RemoteSource {
    src: RuntimeSource,
    fetcher: Fetcher,
    /// The part `download` just finished and the sha256 it hashed while
    /// writing it, for `verify` to use instead of reading the file again.
    hashed: Mutex<Option<(PathBuf, String)>>,
}

impl RemoteSource {
    pub fn new(src: RuntimeSource) -> Self {
        let fetcher = Fetcher::new(src.allow_http);
        Self {
            src,
            fetcher,
            hashed: Mutex::new(None),
        }
    }
}

fn download_error(e: download::DownloadError) -> SourceError {
    SourceError::new(e.code, e.detail)
}

fn io_error(e: std::io::Error) -> SourceError {
    SourceError::new("io", e.to_string())
}

impl Source for RemoteSource {
    fn manifest(&self) -> Result<Manifest, SourceError> {
        let url = artifact_url(&self.src.base, &self.src.version, "runtime-manifest.json");
        let data = self
            .fetcher
            .get_small(&url, MAX_SMALL_FILE)
            .map_err(download_error)?;
        if let Some(what) = manifest::intercepted_response(&data, None) {
            return Err(SourceError::new(
                "network_portal",
                format!("the server returned {what} (captive portal or proxy?)"),
            ));
        }
        let sig_bytes = self
            .fetcher
            .get_small(&format!("{url}.sig"), MAX_SMALL_FILE)
            .map_err(download_error)?;
        if let Some(what) = manifest::intercepted_response(&data, Some(&sig_bytes)) {
            return Err(SourceError::new(
                "network_portal",
                format!("the server returned {what} (captive portal or proxy?)"),
            ));
        }
        let sig = String::from_utf8(sig_bytes)
            .map_err(|_| SourceError::new("sig_invalid", "the signature is not UTF-8"))?;
        manifest::verify_and_parse(
            &data,
            &sig,
            &self.src.pubkeys,
            &self.src.version,
            env!("CARGO_PKG_VERSION"),
        )
        .map_err(|e| SourceError::new(e.code, e.detail))
    }

    fn download(
        &self,
        a: &Artifact,
        dir: &Path,
        progress: &mut dyn FnMut(u64) -> bool,
    ) -> Result<PathBuf, SourceError> {
        *self.hashed.lock().unwrap() = None;
        fs::create_dir_all(dir).map_err(io_error)?;
        // A file under its final name passed `verify` before (a crash between
        // the rename and the install); `verify` checks it again.
        let done = final_path(dir, a);
        if fs::metadata(&done)
            .map(|m| m.len() == a.size)
            .unwrap_or(false)
        {
            return Ok(done);
        }
        let part = part_path(dir, a);
        let url = artifact_url(&self.src.base, &self.src.version, &a.file);
        let stats = self
            .fetcher
            .get_resumable(&url, &part, a.size, progress)
            .map_err(download_error)?;
        *self.hashed.lock().unwrap() = stats.sha256.map(|h| (part.clone(), h));
        Ok(part)
    }

    fn verify(&self, a: &Artifact, file: &Path, dir: &Path) -> Result<PathBuf, SourceError> {
        // Only the digest of this very file counts; any other file (one found
        // complete on disk) is read in full.
        let hashed = self
            .hashed
            .lock()
            .unwrap()
            .take()
            .filter(|(p, _)| p == file)
            .map(|(_, h)| h);
        // verify_downloaded deletes the file on either mismatch.
        download::verify_downloaded(file, a.size, &a.sha256, hashed.as_deref())
            .map_err(download_error)?;
        let done = final_path(dir, a);
        if file != done {
            fs::rename(file, &done).map_err(io_error)?;
        }
        Ok(done)
    }
}

/// `(port, session token)`.
pub type OpenApp = dyn Fn(u16, &str) + Send;

/// `(port, session token)` to whether the runtime has work.
pub type Activity = dyn Fn(u16, &str) -> Result<bool, String> + Send;

pub struct Hooks {
    pub emit: Box<dyn Fn(&ShellState) + Send>,
    /// Readiness passed: point the window at `session_url(port, session)`.
    pub open_app: Box<OpenApp>,
    /// Free space fell under 5 GB (once, until it recovers).
    pub disk_warning: Box<dyn Fn(u64) + Send>,
    /// One readiness check (readiness::ReadyProbe in the app).
    pub probe: Box<dyn Fn(u16) -> bool + Send>,
    pub log: Box<dyn Fn(&str) + Send>,
    /// One activity check (idle::ActivityProbe in the app): whether the
    /// runtime on `(port, session token)` has work. An error counts as busy.
    pub activity: Box<Activity>,
    /// Before an idle stop: remember the window's page and take the window
    /// off the app, so nothing new starts. Returns once the window has left
    /// or gave up trying; the next open_app goes back to that page.
    pub leave_app: Box<dyn Fn() + Send>,
    /// The window's real focus, asked on every tick, on a platform whose
    /// focus events can't be trusted (Windows: WebView2 takes focus into
    /// its own child window, and coming back to the window often sends no
    /// Focused(true)). None where the Focused events are the source.
    pub focus_now: Box<dyn Fn() -> Option<bool> + Send>,
    /// Desktop lifecycle telemetry sink (telemetry.rs). Never panics and
    /// never blocks the state machine for long: an unreachable runtime keeps
    /// events queued for the next boot.
    pub telemetry: Box<dyn Fn(TelemetryEvent) + Send>,
}

pub struct Parts {
    pub backend: Box<dyn Backend>,
    pub source: Box<dyn Source>,
    pub layout: Layout,
    pub cfg: ShellConfig,
    pub target_version: String,
    pub hooks: Hooks,
    pub rx: Receiver<Command>,
    /// Set by the app before it sends Quit, so long waits end early. Never
    /// cleared after startup: a quit under way stays under way.
    pub cancel: Arc<AtomicBool>,
    /// Set by the app before it sends ResetData, so long setup work ends
    /// before the reset runs. Cleared only when the reset starts.
    pub reset_cancel: Arc<AtomicBool>,
    /// Set by the supervisor once stopping succeeded and deletion is about
    /// to start. The app uses it to decide whether a timed-out reset still
    /// needs its session, WebView and setting cleanup.
    pub reset_started: Arc<AtomicBool>,
    pub tick: Duration,
    pub disk_check_every: Duration,
    pub idle: IdleTiming,
    /// Whether the window had focus when the shell started.
    pub focused: bool,
    pub random: Box<dyn FnMut() -> u16 + Send>,
}

/// How often, and for how long at most, a failed installed check is asked
/// again. One wsl.exe call can take a minute to time out.
const LIST_ATTEMPTS: u32 = 5;
const LIST_RETRY_FOR: Duration = Duration::from_secs(10);

pub struct Supervisor {
    backend: Box<dyn Backend>,
    source: Box<dyn Source>,
    layout: Layout,
    cfg: ShellConfig,
    target: String,
    hooks: Hooks,
    rx: Receiver<Command>,
    cancel: Arc<AtomicBool>,
    reset_cancel: Arc<AtomicBool>,
    reset_started: Arc<AtomicBool>,
    tick: Duration,
    disk_check_every: Duration,
    random: Box<dyn FnMut() -> u16 + Send>,
    state: ShellState,
    /// When `state` entered its current phase.
    phase_since: Instant,
    manifest: Option<Manifest>,
    handle: Option<Box<dyn RuntimeHandle>>,
    ports: Option<Ports>,
    session: Option<String>,
    /// The token of the most recent boot, kept after the runtime stops so
    /// its log lines can still be scrubbed of it.
    last_session: Option<String>,
    last_disk_check: Instant,
    disk_warned: bool,
    log_cap: LogCap,
    idle: IdleClock,
    /// Whether the last activity check failed, so a failure logs once.
    idle_check_failing: bool,
    /// When the current setup/boot attempt started, for its completion or
    /// failure event; None outside an attempt (and after Ready).
    attempt_started: Option<Instant>,
    attempt_trigger: Option<&'static str>,
    /// Set while a start failure is reinstalling the usual artifacts, so a
    /// second ARTIFACT_UNUSABLE shows the failure card instead of recursing.
    disk_fallback_active: bool,
    /// The last `cleanup_stale` failed, so a crashed session's runtime may
    /// still be up and holding its port.
    cleanup_due: bool,
}

impl Supervisor {
    pub fn new(p: Parts) -> Self {
        Self {
            backend: p.backend,
            source: p.source,
            layout: p.layout,
            cfg: p.cfg,
            target: p.target_version,
            hooks: p.hooks,
            rx: p.rx,
            cancel: p.cancel,
            reset_cancel: p.reset_cancel,
            reset_started: p.reset_started,
            tick: p.tick,
            disk_check_every: p.disk_check_every,
            random: p.random,
            state: ShellState::Checking,
            phase_since: Instant::now(),
            manifest: None,
            handle: None,
            ports: None,
            session: None,
            last_session: None,
            last_disk_check: Instant::now(),
            disk_warned: false,
            log_cap: LogCap::new(RUNTIME_LOG_MAX),
            idle: IdleClock::new(p.idle, p.focused),
            idle_check_failing: false,
            attempt_started: None,
            attempt_trigger: None,
            disk_fallback_active: false,
            cleanup_due: false,
        }
    }

    /// Runs until `Quit` (or until every sender is gone), and stops the
    /// runtime on the way out. Call it on the thread that should own the
    /// runtime for its whole life (backend/mod.rs explains why).
    pub fn run(mut self) {
        self.cleanup_stale();
        match self.runtime_installed("launch") {
            Some(true) => self.boot(false, "launch"),
            Some(false) => self.check_manifest(false),
            None => {}
        }
        loop {
            match self.rx.recv_timeout(self.tick) {
                Ok(Command::Quit { done }) => {
                    let _ = self.stop_runtime();
                    let _ = done.send(());
                    return;
                }
                Ok(cmd) => self.handle(cmd),
                Err(RecvTimeoutError::Timeout) => {
                    self.poll_focus();
                    self.watch();
                }
                Err(RecvTimeoutError::Disconnected) => {
                    let _ = self.stop_runtime();
                    return;
                }
            }
        }
    }

    /// Logs each change of phase with how long the one just left lasted,
    /// so a user's shell log shows where a first run spent its time.
    /// Progress updates within a phase go straight to `emit` and log nothing.
    fn set(&mut self, s: ShellState) {
        let (from, to) = (self.state.phase(), s.phase());
        if from != to {
            let took = self.phase_since.elapsed();
            self.phase_since = Instant::now();
            self.log(&format!(
                "phase {from} took {} ms, now {to}",
                took.as_millis()
            ));
        }
        (self.hooks.emit)(&s);
        self.state = s;
    }

    fn log(&self, line: &str) {
        (self.hooks.log)(line);
    }

    fn save_cfg(&self) {
        if let Err(e) = config::save(&self.layout.shell_config(), &self.cfg) {
            self.log(&format!("saving shell.json failed: {e}"));
        }
    }

    /// True while a Quit or a ResetData has asked long work to stop.
    fn stopping(&self) -> bool {
        self.cancel.load(Ordering::SeqCst) || self.reset_cancel.load(Ordering::SeqCst)
    }

    /// What every log tail shown to the user goes through: home, user name,
    /// and the last session token.
    fn scrubber(&self) -> Scrubber {
        let s = Scrubber::from_env();
        match &self.last_session {
            Some(t) => s.with_secret(t),
            None => s,
        }
    }

    /// A failure while quitting is the quit's doing, so it shows nothing.
    fn fail(&mut self, stage: FailedStage, code: &str, detail: &str) {
        if self.stopping() {
            return;
        }
        self.report_failure(stage, code);
        self.log(&format!("failed {} {code}: {detail}", stage.as_str()));
        let scrubber = self.scrubber();
        let log_tail = tail_lines(&self.layout.runtime_log(), DRAWER_LINES)
            .iter()
            .map(|l| scrubber.scrub(l))
            .collect();
        self.set(ShellState::Failed {
            stage,
            code: code.to_string(),
            log_tail,
            relaunch: false,
        });
    }

    fn fail_source(&mut self, e: SourceError) {
        self.fail(e.stage, &e.code, &e.detail);
    }

    fn start_attempt(&mut self, trigger: &'static str, wsl_status: Option<&'static str>) {
        // A prereq or port-busy card pauses one attempt; resuming keeps its
        // start time and trigger and does not emit a second started event.
        if self.attempt_started.is_some() {
            return;
        }
        self.attempt_started = Some(Instant::now());
        self.attempt_trigger = Some(trigger);
        (self.hooks.telemetry)(TelemetryEvent::setup_started(trigger, wsl_status));
    }

    fn finish_attempt(&mut self, took: Duration) {
        let duration = self.attempt_started.map(|t| t.elapsed()).unwrap_or(took);
        let trigger = self.attempt_trigger.take();
        self.attempt_started = None;
        (self.hooks.telemetry)(TelemetryEvent::setup_completed(trigger, duration));
    }

    fn report_failure(&mut self, stage: FailedStage, code: &str) {
        let duration = self.attempt_started.map(|t| t.elapsed());
        let trigger = self.attempt_trigger.take();
        self.attempt_started = None;
        (self.hooks.telemetry)(TelemetryEvent::setup_failed(stage, code, trigger, duration));
    }

    fn report_prereq(&self, prereq: &str, outcome: &str, error_code: Option<&str>) {
        (self.hooks.telemetry)(TelemetryEvent::prereq_action(prereq, outcome, error_code));
    }

    /// The disk filled up mid-download or mid-unpack: the same card as the
    /// preflight. A download keeps its `.part`, and an unpack keeps the
    /// verified archive in downloads, so Retry resumes once space is freed.
    fn disk_full(&mut self, refs: &[&Artifact], doing: &str, detail: &str) {
        if self.stopping() {
            return;
        }
        self.report_failure(FailedStage::DiskLow, "disk_low");
        self.log(&format!("{doing} stopped, disk full: {detail}"));
        let need = preflight::needed_bytes(refs, partial_bytes(&self.layout.downloads(), refs));
        let free = self.backend.free_disk_bytes().unwrap_or(0);
        self.set(ShellState::DiskLow {
            free_bytes: free,
            needed_bytes: need,
            stopped: false,
        });
    }

    fn cleanup_stale(&mut self) {
        let result = self.backend.cleanup_stale();
        self.cleanup_due = result.is_err();
        if let Err(e) = result {
            self.log(&format!("cleanup_stale: {e}"));
        }
    }

    /// Whether shell.json says the target was installed. Only the backend
    /// knows if it still is.
    fn target_recorded(&self) -> bool {
        self.cfg.installed_runtime.as_deref() == Some(self.target.as_str())
    }

    fn target_listed(&self) -> Result<bool, BackendError> {
        Ok(self.backend.installed_runtimes()?.contains(&self.target))
    }

    /// Whether the target is installed, or None when a card is up instead.
    /// A backend that can't tell is asked again for a few seconds. If it
    /// still can't, the card is a missing prerequisite's or a failure with
    /// Retry, never setup: that would download a runtime that is most likely
    /// still there.
    fn runtime_installed(&mut self, trigger: &'static str) -> Option<bool> {
        if !self.target_recorded() {
            return Some(false);
        }
        self.set(ShellState::Checking);
        let since = Instant::now();
        let mut attempt = 0;
        loop {
            // It also repairs a launcher the list needs. With a handle, the
            // runtime is this session's and `boot` stops it.
            if self.cleanup_due && self.handle.is_none() {
                self.cleanup_stale();
            }
            let e = match self.target_listed() {
                Ok(installed) => return Some(installed),
                Err(e) => e,
            };
            self.log(&format!("installed_runtimes: {e}"));
            // Whatever broke the list (a launcher damaged since the launch,
            // say), cleanup_stale is also what repairs it.
            self.cleanup_due = true;
            attempt += 1;
            if attempt >= LIST_ATTEMPTS || since.elapsed() >= LIST_RETRY_FOR {
                break;
            }
            let until = Instant::now() + self.tick * attempt;
            while Instant::now() < until && !self.stopping() {
                std::thread::sleep(self.tick.min(Duration::from_millis(50)));
            }
            if self.stopping() {
                return None;
            }
        }
        // Something the user can fix (WSL out of date, virtualization off)
        // has a card of its own.
        let (wsl_status, prereq_result) = self.backend.check_prereqs_with_host_status();
        self.start_attempt(trigger, wsl_status);
        let listed = match prereq_result {
            Ok(PrereqStatus::Ready) => self.target_listed(),
            Err(e) => Err(e),
            needs => {
                self.handle_prereq_result(needs);
                return None;
            }
        };
        match listed {
            Ok(installed) => Some(installed),
            Err(e) => {
                self.fail_check(&e);
                None
            }
        }
    }

    /// The UI knows this code and leaves out Repair, which downloads the
    /// runtime again.
    fn fail_check(&mut self, e: &BackendError) {
        self.fail(
            FailedStage::VmBoot,
            "runtime_check_failed",
            &format!("cannot tell whether the runtime is installed: {e}"),
        );
    }

    fn handle(&mut self, cmd: Command) {
        match cmd {
            Command::StartSetup { analytics } => {
                if matches!(self.state, ShellState::NeedsSetup { .. }) {
                    if self.cfg.analytics_first_boot.is_none() {
                        self.cfg.analytics_first_boot = Some(analytics);
                        self.save_cfg();
                    }
                    self.install_and_boot();
                }
            }
            Command::Retry => {
                if self.state == ShellState::Paused {
                    self.wake("the paused card's button");
                } else if matches!(
                    self.state,
                    ShellState::Failed { .. }
                        | ShellState::DiskLow { .. }
                        | ShellState::PortBusy { .. }
                        | ShellState::NeedsPrereq { .. }
                ) {
                    self.resume();
                }
            }
            Command::Repair => {
                if let Err(e) = self.stop_runtime() {
                    self.fail(FailedStage::VmBoot, "runtime_stop_failed", &e.to_string());
                    return;
                }
                if let Err(e) = self.backend.remove_runtime(&self.target) {
                    self.log(&format!("remove_runtime: {e}"));
                }
                self.cfg.installed_runtime = None;
                self.save_cfg();
                let _ = fs::remove_dir_all(self.layout.downloads());
                let _ = fs::create_dir_all(self.layout.downloads());
                // A fresh install still needs the setup card's analytics
                // choice; only a root that already made one skips it.
                self.check_manifest(self.cfg.analytics_first_boot.is_some());
            }
            Command::RunPrereq => {
                let ShellState::NeedsPrereq { prereq, .. } = self.state.clone() else {
                    return;
                };
                self.set(ShellState::PrereqRunning {
                    prereq: prereq.clone(),
                });
                let outcome = {
                    let quit = &self.cancel;
                    let reset = &self.reset_cancel;
                    let cancelled = || quit.load(Ordering::SeqCst) || reset.load(Ordering::SeqCst);
                    self.backend.run_prereq(&prereq, &cancelled)
                };
                if self.stopping() {
                    return;
                }
                let prereq_kind = prereq_label(&prereq);
                match outcome {
                    // Back to wherever the launch was: a warm one boots,
                    // a first run carries on installing.
                    Ok(PrereqOutcome::Completed) => {
                        self.report_prereq(prereq_kind, "completed", None);
                        self.resume();
                    }
                    Ok(PrereqOutcome::Declined) => {
                        self.report_prereq(prereq_kind, "declined", None);
                        self.set(ShellState::NeedsPrereq {
                            prereq,
                            declined: true,
                        });
                    }
                    Ok(PrereqOutcome::RebootRequired) => {
                        self.report_prereq(prereq_kind, "reboot_required", None);
                        self.set(after_reboot_required(prereq));
                    }
                    Ok(PrereqOutcome::Failed { error_code }) => {
                        self.report_prereq(prereq_kind, "failed", Some(&error_code));
                        self.fail(FailedStage::Prereq, &error_code, "");
                    }
                    Err(e) => {
                        self.report_prereq(prereq_kind, "failed", Some(e.code));
                        self.fail(FailedStage::Prereq, e.code, &e.detail);
                    }
                }
            }
            Command::UseNewPort => {
                if matches!(self.state, ShellState::PortBusy { .. }) {
                    self.cfg.port = None;
                    self.save_cfg();
                    self.boot(false, "retry");
                }
            }
            Command::OpenApp => {
                if let (ShellState::Ready, Some(p), Some(s)) =
                    (&self.state, self.ports, &self.session)
                {
                    (self.hooks.open_app)(p.app, s);
                }
            }
            // Where the OS can say (focus_now), an event only prompts a
            // fresh look: WebView2 sends Focused(true) when the page takes
            // focus inside a window that is still behind another one.
            Command::Focus(focused) => match (self.hooks.focus_now)() {
                Some(real) if real != self.idle.focused() => self.focus_changed(real),
                Some(_) => {}
                None => self.focus_changed(focused),
            },
            Command::SetUpdateChecks(on) => {
                if self.cfg.check_updates != on {
                    self.cfg.check_updates = on;
                    self.save_cfg();
                }
            }
            Command::ResetData { done } => {
                let outcome = self.reset_data();
                let _ = done.send(outcome);
            }
            Command::Quit { .. } => {}
        }
    }

    /// Stops the runtime, removes every runtime and all of SnapOtter's data,
    /// writes a fresh shell.json (new instance id) and shows the setup card.
    /// If stopping fails nothing is deleted; those failures and any later
    /// deletion failure come back to the caller while the shell stays usable.
    /// A failure to fetch the setup manifest after deletion is only a setup
    /// warning: the data is gone, the outcome is Done, and setup retries the
    /// manifest when the user starts it.
    fn reset_data(&mut self) -> ResetOutcome {
        // The reset-only interrupt flag stopped setup work. Clearing it here
        // leaves any concurrent Quit set and lets a later setup run.
        self.reset_cancel.store(false, Ordering::SeqCst);
        self.reset_started.store(false, Ordering::SeqCst);
        self.log("remove data: confirmed");
        if let Err(e) = self.stop_runtime() {
            self.fail(FailedStage::VmBoot, "reset_stop_failed", &e.to_string());
            return ResetOutcome::StopFailed(format!("stopping the runtime: {e}"));
        }
        // Deletion may outlive RESET_WAIT; tell the app so it still clears
        // its session, WebView and update state on a timeout.
        self.reset_started.store(true, Ordering::SeqCst);
        self.handle = None;
        self.ports = None;
        self.session = None;
        self.last_session = None;
        // A reset can interrupt an open setup attempt; the next setup starts
        // a fresh lifecycle event instead of resuming the interrupted one.
        self.attempt_started = None;
        self.attempt_trigger = None;
        let known_sizes = self
            .manifest
            .as_ref()
            .and_then(|m| self.setup_sizes(m))
            .or_else(|| self.cached_setup_sizes());
        let mut errors = Vec::new();
        if let Err(e) = self.backend.remove_data() {
            errors.push(format!("removing runtimes and data: {e}"));
        }
        if let Err(e) = self.layout.clear_data() {
            errors.push(format!("removing logs and downloads: {e}"));
        }
        let mut cfg = ShellConfig::fresh();
        if let Some((download_bytes, disk_bytes)) = known_sizes {
            cfg.setup_download_bytes = Some(download_bytes);
            cfg.setup_disk_bytes = Some(disk_bytes);
        }
        if let Err(e) = config::save(&self.layout.shell_config(), &cfg) {
            errors.push(format!("writing shell.json: {e}"));
        }
        self.cfg = cfg;
        self.disk_warned = false;
        self.last_disk_check = Instant::now();
        self.idle.restart(Instant::now());
        self.idle_check_failing = false;
        self.log_cap = LogCap::new(RUNTIME_LOG_MAX);
        let mut setup_warning = None;
        if let Some((download_bytes, disk_bytes)) = known_sizes {
            self.show_setup_sizes(download_bytes, disk_bytes);
        } else if let Some(m) = self.manifest.clone() {
            if self.setup_sizes(&m).is_none() {
                setup_warning = Some("runtime manifest has no artifacts for this platform".into());
            }
            self.show_setup(m);
        } else {
            // No manifest was fetched on this warm launch and no sizes were
            // saved. Try once so the setup card can show them, but keep a
            // failed fetch out of the deletion result: all data is gone.
            match self.source.manifest() {
                Ok(m) => {
                    self.manifest = Some(m.clone());
                    self.show_setup(m);
                }
                Err(e) => {
                    setup_warning = Some(format!(
                        "fetching runtime manifest: {}: {}",
                        e.code, e.detail
                    ));
                    self.show_setup_sizes(0, 0);
                }
            }
        }
        if let Some(warning) = setup_warning {
            self.log(&format!("remove data: setup: {warning}"));
        }
        for line in &errors {
            self.log(&format!("remove data: {line}"));
        }
        if errors.is_empty() {
            self.log("remove data: done");
            ResetOutcome::Done
        } else {
            let message = errors.join("; ");
            self.log(&format!("remove data: failed: {message}"));
            ResetOutcome::Partial(message)
        }
    }

    fn focus_changed(&mut self, focused: bool) {
        self.idle.set_focused(focused, Instant::now());
        if focused && self.state == ShellState::Paused {
            self.wake("the window is back");
        }
    }

    /// Feeds a change in the window's real focus to the idle clock, where
    /// the platform can say (Hooks::focus_now). It runs while paused too,
    /// so coming back to the window wakes the runtime.
    fn poll_focus(&mut self) {
        if let Some(focused) = (self.hooks.focus_now)() {
            if focused != self.idle.focused() {
                self.focus_changed(focused);
            }
        }
    }

    /// Starts a paused runtime through the normal warm start. The window
    /// shows the starting card, then open_app takes it back to the page it
    /// was on.
    fn wake(&mut self, why: &str) {
        self.log(&format!("idle: waking the runtime ({why})"));
        self.boot(false, "wake");
    }

    /// A saved analytics choice means the user already pressed Start (now or
    /// on an earlier launch), so Retry carries on with it instead of showing
    /// the setup card again, also when the manifest never arrived.
    fn resume(&mut self) {
        let Some(installed) = self.runtime_installed("retry") else {
            return;
        };
        if installed {
            self.boot(false, "retry");
        } else if self.cfg.analytics_first_boot.is_none() {
            self.check_manifest(false);
        } else if self.manifest.is_some() {
            self.install_and_boot();
        } else {
            self.check_manifest(true);
        }
    }

    fn check_manifest(&mut self, auto_install: bool) {
        self.set(ShellState::Checking);
        let m = match self.source.manifest() {
            Ok(m) => m,
            Err(e) => return self.fail_source(e),
        };
        let Some((download_bytes, disk_bytes)) = self.setup_sizes(&m) else {
            return self.fail(
                FailedStage::Download,
                "manifest_invalid",
                "no artifacts for this platform",
            );
        };
        self.remember_setup_sizes(download_bytes, disk_bytes);
        self.manifest = Some(m);
        if auto_install {
            self.install_and_boot();
        } else {
            self.show_setup_sizes(download_bytes, disk_bytes);
        }
    }

    /// The setup card's figures for a manifest, or None when it has no
    /// artifacts for this platform.
    fn setup_sizes(&self, m: &Manifest) -> Option<(u64, u64)> {
        let arts = m.install_set(self.backend.platform(), self.backend.preferred_role());
        if arts.is_empty() {
            return None;
        }
        Some((
            preflight::download_bytes(&arts),
            preflight::needed_bytes(&arts, 0),
        ))
    }

    fn cached_setup_sizes(&self) -> Option<(u64, u64)> {
        self.cfg.setup_download_bytes.zip(self.cfg.setup_disk_bytes)
    }

    /// Saves the setup card figures so a warm launch can show setup after a
    /// reset without the network. Only writes shell.json when they change.
    fn remember_setup_sizes(&mut self, download_bytes: u64, disk_bytes: u64) {
        if self.cfg.setup_download_bytes != Some(download_bytes)
            || self.cfg.setup_disk_bytes != Some(disk_bytes)
        {
            self.cfg.setup_download_bytes = Some(download_bytes);
            self.cfg.setup_disk_bytes = Some(disk_bytes);
            self.save_cfg();
        }
    }

    /// The setup card for a fetched manifest.
    fn show_setup(&mut self, m: Manifest) {
        let Some((download_bytes, disk_bytes)) = self.setup_sizes(&m) else {
            return self.fail(
                FailedStage::Download,
                "manifest_invalid",
                "no artifacts for this platform",
            );
        };
        self.remember_setup_sizes(download_bytes, disk_bytes);
        self.show_setup_sizes(download_bytes, disk_bytes);
    }

    /// The setup card with sizes already known (from a manifest or the
    /// persisted figures), without fetching anything.
    fn show_setup_sizes(&mut self, download_bytes: u64, disk_bytes: u64) {
        let needs = ShellState::NeedsSetup {
            download_bytes,
            disk_bytes,
            ram_short: preflight::ram_short(self.backend.host_facts().ram_bytes),
            is_upgrade: self.cfg.installed_runtime.is_some(),
            notes: self
                .backend
                .setup_notes()
                .into_iter()
                .map(String::from)
                .collect(),
            analytics_saved: self.cfg.analytics_first_boot,
        };
        self.set(needs);
    }

    fn install_and_boot(&mut self) {
        if self.stopping() {
            return;
        }
        let Some(m) = self.manifest.clone() else {
            return self.check_manifest(true);
        };
        let prefer = self.backend.preferred_role();
        // Persist the setup figures for a later warm launch, including one
        // installing from a manifest a reset kept in memory.
        if let Some((download_bytes, disk_bytes)) = self.setup_sizes(&m) {
            self.remember_setup_sizes(download_bytes, disk_bytes);
        }
        let arts: Vec<Artifact> = m
            .install_set(self.backend.platform(), prefer)
            .into_iter()
            .cloned()
            .collect();
        let refs: Vec<&Artifact> = arts.iter().collect();
        let dir = self.layout.downloads();
        let trigger = if self.cfg.installed_runtime.is_some() {
            "upgrade"
        } else {
            "setup"
        };
        self.set(ShellState::Checking);
        let (wsl_status, prereq_result) = self.backend.check_prereqs_with_host_status();
        self.start_attempt(trigger, wsl_status);
        if !self.handle_prereq_result(prereq_result) {
            return;
        }
        // A runtime that is there after all needs no download, and no room
        // for one. Repair clears the record first, so it always installs.
        if self.target_recorded() {
            match self.target_listed() {
                Ok(true) => return self.boot(true, trigger),
                Ok(false) => {}
                Err(e) => return self.fail_check(&e),
            }
        }
        let need = preflight::needed_bytes(&refs, partial_bytes(&dir, &refs));
        match self.backend.free_disk_bytes() {
            Ok(free) if free < need => {
                self.report_failure(FailedStage::DiskLow, "disk_low");
                return self.set(ShellState::DiskLow {
                    free_bytes: free,
                    needed_bytes: need,
                    stopped: false,
                });
            }
            Ok(_) => {}
            Err(e) => self.log(&format!("free disk unknown: {e}")),
        }
        let total: u64 = refs.iter().map(|a| a.size).sum();
        let mut files: Vec<PathBuf> = Vec::new();
        let mut before = 0u64;
        for a in &refs {
            let start_bytes = fs::metadata(part_path(&dir, a))
                .map(|m| m.len())
                .unwrap_or(0);
            // Through `set`, unlike the progress updates, so the download is a
            // phase of its own in the log rather than part of "checking".
            self.set(ShellState::Downloading {
                done: before + start_bytes,
                total,
                bytes_per_sec: 0,
            });
            let started = Instant::now();
            let mut last: Option<Instant> = None;
            let emit = &self.hooks.emit;
            let quit = &self.cancel;
            let reset = &self.reset_cancel;
            let mut progress = |done: u64| -> bool {
                if last.is_none_or(|t| t.elapsed() >= PROGRESS_EVERY) {
                    last = Some(Instant::now());
                    let secs = started.elapsed().as_secs_f64().max(0.001);
                    let rate = (done.saturating_sub(start_bytes) as f64 / secs) as u64;
                    emit(&ShellState::Downloading {
                        done: before + done,
                        total,
                        bytes_per_sec: rate,
                    });
                }
                !quit.load(Ordering::SeqCst) && !reset.load(Ordering::SeqCst)
            };
            let file = match self.source.download(a, &dir, &mut progress) {
                Ok(f) => f,
                Err(e) if e.code == "disk_full" => {
                    return self.disk_full(&refs, "download", &e.detail)
                }
                Err(e) => return self.fail_source(e),
            };
            self.set(ShellState::Verifying);
            match self.source.verify(a, &file, &dir) {
                Ok(f) => files.push(f),
                Err(e) => return self.fail_source(e),
            }
            before += a.size;
        }

        let unpacked: u64 = refs.iter().map(|a| a.unpacked_size).sum();
        self.set(ShellState::Unpacking {
            done: 0,
            total: unpacked,
        });
        let verified: Vec<VerifiedArtifact<'_>> = refs
            .iter()
            .zip(&files)
            .map(|(a, p)| VerifiedArtifact {
                artifact: a,
                path: p.as_path(),
            })
            .collect();
        let result = {
            let emit = &self.hooks.emit;
            let quit = &self.cancel;
            let reset = &self.reset_cancel;
            let mut last: Option<Instant> = None;
            let mut progress = |done: u64, total: u64| -> bool {
                if last.is_none_or(|t| t.elapsed() >= PROGRESS_EVERY) {
                    last = Some(Instant::now());
                    emit(&ShellState::Unpacking { done, total });
                }
                !quit.load(Ordering::SeqCst) && !reset.load(Ordering::SeqCst)
            };
            self.backend
                .install_runtime(&self.target, &verified, &mut progress)
        };
        if let Err(e) = result {
            // The backend gave up on what it asked for (Windows: a disk it
            // can't attach). Its download is no use; fetch the usual set.
            if e.code == ARTIFACT_UNUSABLE && self.backend.preferred_role() != prefer {
                self.log(&format!(
                    "install: {}; installing the usual artifacts",
                    e.detail
                ));
                for f in &files {
                    let _ = fs::remove_file(f);
                }
                return self.install_and_boot();
            }
            if e.code == "disk_full" {
                return self.disk_full(&refs, "unpacking", &e.detail);
            }
            return self.fail(FailedStage::Extract, e.code, &e.detail);
        }
        self.cfg.installed_runtime = Some(self.target.clone());
        self.save_cfg();
        for f in &files {
            let _ = fs::remove_file(f);
        }
        if self.stopping() {
            return;
        }
        self.boot(true, "setup");
    }

    /// Asked on every launch, warm ones included, and before the disk check:
    /// a sandbox helper can go missing after the runtime was installed (a
    /// .deb user moving to the AppImage, or --remove-sandbox-helper), and
    /// only the permission card can put it back.
    fn handle_prereq_result(&mut self, result: Result<PrereqStatus, BackendError>) -> bool {
        match result {
            Ok(PrereqStatus::Ready) => true,
            Ok(PrereqStatus::Needs(prereq)) => {
                self.set(ShellState::NeedsPrereq {
                    prereq,
                    declined: false,
                });
                false
            }
            Err(e) => {
                self.fail(FailedStage::Prereq, e.code, &e.detail);
                false
            }
        }
    }

    fn boot(&mut self, cold: bool, trigger: &'static str) {
        if let Err(e) = self.stop_runtime() {
            self.fail(FailedStage::VmBoot, "runtime_stop_failed", &e.to_string());
            return;
        }
        // A cold boot comes straight from install_and_boot, which already
        // started this attempt and checked prerequisites. Asking twice costs
        // Windows two more starts of its distro.
        if !cold {
            let (wsl_status, prereq_result) = self.backend.check_prereqs_with_host_status();
            self.start_attempt(trigger, wsl_status);
            if !self.handle_prereq_result(prereq_result) {
                return;
            }
        }
        // Every boot comes through here, and no runtime of this session is up.
        if self.cleanup_due {
            self.cleanup_stale();
        }
        if let Ok(free) = self.backend.free_disk_bytes() {
            if preflight::disk_level(free) == DiskLevel::Stop {
                self.report_failure(FailedStage::DiskLow, "disk_low");
                return self.set(ShellState::DiskLow {
                    free_bytes: free,
                    needed_bytes: preflight::WARN_BELOW_BYTES,
                    stopped: false,
                });
            }
        }
        let plan = {
            let backend = &self.backend;
            ports::plan(
                (self.cfg.port, self.cfg.pg_port, self.cfg.redis_port),
                &|p| backend.port_available(p),
                &mut *self.random,
            )
        };
        let ports = match plan {
            PortPlan::Ready(p) => p,
            PortPlan::AppPortBusy(port) => return self.set(ShellState::PortBusy { port }),
            PortPlan::Exhausted => return self.fail(FailedStage::VmBoot, "no_free_port", ""),
        };
        if (self.cfg.port, self.cfg.pg_port, self.cfg.redis_port)
            != (Some(ports.app), Some(ports.pg), Some(ports.redis))
        {
            self.cfg.port = Some(ports.app);
            self.cfg.pg_port = Some(ports.pg);
            self.cfg.redis_port = Some(ports.redis);
            self.save_cfg();
        }

        let session = token::new_session_token();
        self.last_session = Some(session.clone());
        let env = launch_env::build(&LaunchInputs {
            ports: &ports,
            token: &session,
            instance_id: &self.cfg.instance_id,
            analytics_off: self.cfg.analytics_first_boot == Some(false),
            bind_loopback: self.backend.bind_loopback(),
            facts: self.backend.host_facts(),
            free_disk_bytes: self.backend.free_disk_bytes().unwrap_or(0),
            kind: self.backend.kind(),
            format: self.backend.install_format(),
        });
        self.set(ShellState::Starting { cold });
        let log_path = self.layout.runtime_log();
        if let Err(e) = paths::rotate_log(&log_path) {
            self.log(&format!("rotating runtime.log failed: {e}"));
        }
        self.log_cap = LogCap::new(RUNTIME_LOG_MAX);
        let started = self.backend.start(&BootRequest {
            runtime_version: &self.target,
            port: ports.app,
            env: &env,
            log_path: &log_path,
            gpu: self.cfg.gpu,
        });
        let mut handle = match started {
            Ok(h) => h,
            // The installed runtime can't run here any more (Windows: its
            // disk won't attach); the backend has removed it, so install the
            // usual set and boot that.
            Err(e)
                if e.code == ARTIFACT_UNUSABLE
                    && self.backend.preferred_role().is_none()
                    && !self.disk_fallback_active =>
            {
                self.log(&format!(
                    "start: {}; installing the runtime again",
                    e.detail
                ));
                self.cfg.installed_runtime = None;
                self.save_cfg();
                self.disk_fallback_active = true;
                self.check_manifest(true);
                self.disk_fallback_active = false;
                return;
            }
            Err(e) => return self.fail(FailedStage::VmBoot, e.code, &e.detail),
        };
        let deadline = self.backend.boot_timeout();
        let result = {
            let probe = &self.hooks.probe;
            let quit = &self.cancel;
            let reset = &self.reset_cancel;
            let cancelled = || quit.load(Ordering::SeqCst) || reset.load(Ordering::SeqCst);
            readiness::wait_ready(
                &|| probe(ports.app),
                &mut || handle.try_wait().ok().flatten(),
                &cancelled,
                deadline,
            )
        };
        match result {
            Ok(took) => {
                self.log(&format!("runtime ready in {} ms", took.as_millis()));
                self.finish_attempt(took);
                (self.hooks.open_app)(ports.app, &session);
                self.handle = Some(handle);
                self.ports = Some(ports);
                self.session = Some(session);
                self.disk_warned = false;
                self.last_disk_check = Instant::now();
                self.idle.restart(Instant::now());
                self.set(ShellState::Ready);
            }
            Err(ReadyError::Exited(status)) => self.fail(
                FailedStage::VmBoot,
                "runtime_exited",
                &format!("{status:?}"),
            ),
            Err(ReadyError::Timeout) => {
                let _ = handle.stop(STOP_GRACE);
                self.fail(FailedStage::HealthTimeout, "readyz_timeout", "");
            }
            Err(ReadyError::Cancelled) => {
                let _ = handle.stop(STOP_GRACE);
            }
        }
    }

    /// While Ready: notice a runtime that died, and guard the host's disk.
    fn watch(&mut self) {
        let Some(handle) = self.handle.as_mut() else {
            return;
        };
        match handle.try_wait() {
            Ok(Some(status)) => {
                self.handle = None;
                self.session = None;
                // Its own code: the card says it stopped, not that it
                // couldn't start.
                return self.fail(
                    FailedStage::VmBoot,
                    "runtime_crashed",
                    &format!("{status:?}"),
                );
            }
            Ok(None) => {}
            Err(e) => self.log(&format!("try_wait: {e}")),
        }
        let capped_by_backend = self.handle.as_ref().is_some_and(|h| h.caps_its_own_log());
        if !capped_by_backend {
            match self.log_cap.check(&self.layout.runtime_log()) {
                Ok(true) => self.log("runtime.log reached its cap; moved to runtime.log.earlier"),
                Ok(false) => {}
                Err(e) => self.log(&format!("capping runtime.log failed: {e}")),
            }
        }
        if self.watch_idle() {
            return;
        }
        if self.last_disk_check.elapsed() < self.disk_check_every {
            return;
        }
        self.last_disk_check = Instant::now();
        let Ok(free) = self.backend.free_disk_bytes() else {
            return;
        };
        match preflight::disk_level(free) {
            DiskLevel::Ok => self.disk_warned = false,
            DiskLevel::Warn => {
                if !self.disk_warned {
                    self.disk_warned = true;
                    (self.hooks.disk_warning)(free);
                }
            }
            DiskLevel::Stop => {
                if let Err(e) = self.stop_runtime() {
                    self.fail(FailedStage::VmBoot, "runtime_stop_failed", &e.to_string());
                    return;
                }
                self.report_failure(FailedStage::DiskLow, "disk_low");
                self.set(ShellState::DiskLow {
                    free_bytes: free,
                    needed_bytes: preflight::WARN_BELOW_BYTES,
                    stopped: true,
                });
            }
        }
    }

    /// Whether the runtime has work. A check that fails counts as busy, and
    /// logs once until one succeeds again.
    fn runtime_busy(&mut self) -> bool {
        let (Some(ports), Some(session)) = (self.ports, self.session.as_deref()) else {
            return true;
        };
        match (self.hooks.activity)(ports.app, session) {
            Ok(busy) => {
                self.idle_check_failing = false;
                busy
            }
            Err(e) => {
                if !self.idle_check_failing {
                    self.idle_check_failing = true;
                    self.log(&format!("idle: activity check failed, staying up: {e}"));
                }
                true
            }
        }
    }

    /// While Ready: check for activity when the idle clock says so, and
    /// pause once the window has been away and the runtime quiet for the
    /// whole delay. True when it paused.
    fn watch_idle(&mut self) -> bool {
        if !self.idle.poll_due(Instant::now()) {
            return false;
        }
        let busy = self.runtime_busy();
        if !self.idle.record(busy, Instant::now()) {
            return false;
        }
        self.log("idle: nothing running and the window away; leaving the app page");
        (self.hooks.leave_app)();
        // A job or an upload that started just before the window left
        // calls the stop off, and the window goes back to the app.
        if self.runtime_busy() {
            self.log("idle: the runtime got busy as the window left; staying up");
            self.idle.restart(Instant::now());
            if let (Some(ports), Some(session)) = (self.ports, self.session.as_deref()) {
                (self.hooks.open_app)(ports.app, session);
            }
            return false;
        }
        if let Err(e) = self.stop_runtime() {
            self.fail(FailedStage::VmBoot, "runtime_stop_failed", &e.to_string());
            return false;
        }
        self.log("idle: runtime stopped; paused until the window is back");
        self.set(ShellState::Paused);
        true
    }

    /// Stops the runtime through its handle. Err when stop failed and the
    /// handle is still held: the process may still be running, so deletion
    /// must wait for a later stop that succeeds.
    fn stop_runtime(&mut self) -> Result<(), BackendError> {
        let Some(mut handle) = self.handle.take() else {
            return Ok(());
        };
        self.session = None;
        self.set(ShellState::Stopping);
        match handle.stop(STOP_GRACE) {
            Ok(o) => {
                self.log(&format!(
                    "runtime stopped in {} ms, clean={}",
                    o.took.as_millis(),
                    o.clean
                ));
                Ok(())
            }
            Err(e) => {
                self.log(&format!("stopping the runtime failed: {e}"));
                self.handle = Some(handle);
                Err(e)
            }
        }
    }
}

/// A WSL install or update that needs a restart shows Windows' restart card
/// (with its "Restart now" button) straight away; any other prerequisite
/// that wants a restart gets the generic restart screen.
fn after_reboot_required(prereq: Prereq) -> ShellState {
    match prereq {
        Prereq::WslInstall | Prereq::WslUpdate => ShellState::NeedsPrereq {
            prereq: Prereq::WslReboot,
            declined: false,
        },
        _ => ShellState::RebootRequired,
    }
}

fn prereq_label(prereq: &Prereq) -> &'static str {
    match prereq {
        Prereq::ApparmorPolicy => "apparmor_policy",
        Prereq::WslInstall => "wsl_install",
        Prereq::WslMemory { .. } => "wsl_memory",
        Prereq::WslUpdate => "wsl_update",
        Prereq::WslReboot => "wsl_reboot",
        Prereq::Blocked { .. } => "blocked",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::fake::{Calls, FakeBackend, StartBehavior};
    use crate::backend::{ExitStatus, Prereq, PrereqOutcome, PrereqStatus};
    use std::sync::mpsc::channel;
    use std::sync::Mutex;

    const V: &str = "2.3.0-r1";

    struct FakeSource {
        manifest: Manifest,
        /// While set, fetching the manifest fails as a network error.
        manifest_down: Arc<AtomicBool>,
        /// When set, `download` writes part of the file and fails with it.
        download_error: Arc<Mutex<Option<String>>>,
        /// When set, `verify` deletes the file and fails with it.
        verify_error: Arc<Mutex<Option<String>>>,
        /// `download` keeps reporting progress until told to stop.
        download_hangs: Arc<AtomicBool>,
        downloads: Arc<Mutex<u32>>,
    }

    impl Source for FakeSource {
        fn manifest(&self) -> Result<Manifest, SourceError> {
            if self.manifest_down.load(Ordering::SeqCst) {
                return Err(SourceError::new("network", "fake"));
            }
            Ok(self.manifest.clone())
        }
        fn download(
            &self,
            a: &Artifact,
            dir: &Path,
            progress: &mut dyn FnMut(u64) -> bool,
        ) -> Result<PathBuf, SourceError> {
            std::fs::create_dir_all(dir).unwrap();
            *self.downloads.lock().unwrap() += 1;
            let p = part_path(dir, a);
            std::fs::write(&p, b"x").unwrap();
            if let Some(code) = self.download_error.lock().unwrap().clone() {
                return Err(SourceError::new(code, "fake"));
            }
            if self.download_hangs.load(Ordering::SeqCst) {
                while progress(1) {
                    std::thread::sleep(Duration::from_millis(5));
                }
                return Err(SourceError::new("cancelled", ""));
            }
            if !progress(a.size) {
                return Err(SourceError::new("cancelled", ""));
            }
            Ok(p)
        }
        fn verify(&self, a: &Artifact, part: &Path, dir: &Path) -> Result<PathBuf, SourceError> {
            if let Some(code) = self.verify_error.lock().unwrap().clone() {
                std::fs::remove_file(part).unwrap();
                return Err(SourceError::new(code, "fake"));
            }
            let f = final_path(dir, a);
            std::fs::rename(part, &f).unwrap();
            Ok(f)
        }
    }

    struct Rig {
        tx: Sender<Command>,
        states: Arc<Mutex<Vec<ShellState>>>,
        opened: Arc<Mutex<Vec<(u16, String)>>>,
        calls: Arc<Mutex<Calls>>,
        die: Arc<Mutex<Option<ExitStatus>>>,
        free_disk: Arc<Mutex<u64>>,
        prereq: Arc<Mutex<PrereqStatus>>,
        warned: Arc<Mutex<Vec<u64>>>,
        download_error: Arc<Mutex<Option<String>>>,
        verify_error: Arc<Mutex<Option<String>>>,
        download_hangs: Arc<AtomicBool>,
        download_count: Arc<Mutex<u32>>,
        install_error: Arc<Mutex<Option<&'static str>>>,
        manifest_down: Arc<AtomicBool>,
        ready: Arc<AtomicBool>,
        /// What every activity check answers.
        activity_after: Arc<Mutex<Result<bool, String>>>,
        checks: Arc<Mutex<u32>>,
        left: Arc<Mutex<u32>>,
        /// Once the window has left the app, every check answers busy.
        busy_once_left: Arc<AtomicBool>,
        /// What the focus_now hook answers on every tick.
        window_focus: Arc<Mutex<Option<bool>>>,
        events: Arc<Mutex<Vec<TelemetryEvent>>>,
        stop_fails: Arc<Mutex<bool>>,
        installed: Arc<Mutex<Vec<String>>>,
        list_errors: Arc<Mutex<u32>>,
        cleanup_errors: Arc<Mutex<u32>>,
        downloads: PathBuf,
        cfg_path: PathBuf,
        cancel: Arc<AtomicBool>,
        /// Every line the supervisor sent to the shell log.
        shell_log: Arc<Mutex<Vec<String>>>,
        reset_cancel: Arc<AtomicBool>,
        reset_started: Arc<AtomicBool>,
        dir: tempfile::TempDir,
    }

    fn rig(
        edit_backend: impl FnOnce(&mut FakeBackend),
        edit_cfg: impl FnOnce(&mut ShellConfig),
        manifest_ok: bool,
    ) -> Rig {
        rig_focused(edit_backend, edit_cfg, manifest_ok, true)
    }

    fn rig_focused(
        edit_backend: impl FnOnce(&mut FakeBackend),
        edit_cfg: impl FnOnce(&mut ShellConfig),
        manifest_ok: bool,
        focused: bool,
    ) -> Rig {
        rig_with_disk(edit_backend, edit_cfg, manifest_ok, focused, true)
    }

    /// `with_disk = false` builds the manifest as an older runtime has it,
    /// with only the platform's required artifacts.
    fn rig_with_disk(
        edit_backend: impl FnOnce(&mut FakeBackend),
        edit_cfg: impl FnOnce(&mut ShellConfig),
        manifest_ok: bool,
        focused: bool,
        with_disk: bool,
    ) -> Rig {
        let dir = tempfile::tempdir().unwrap();
        let layout = Layout::new(dir.path().to_path_buf());
        layout.ensure().unwrap();
        let mut backend = FakeBackend::new(dir.path().to_path_buf());
        edit_backend(&mut backend);
        let mut cfg = ShellConfig::fresh();
        edit_cfg(&mut cfg);
        if cfg.installed_runtime.is_some() && backend.installed.lock().unwrap().is_empty() {
            backend.installed.lock().unwrap().push(V.to_string());
        }
        let mut manifest =
            manifest::parse(crate::manifest::tests::sample(V).as_bytes(), V, "0.1.0").unwrap();
        if with_disk {
            // A Windows disk beside the tar, which only a backend that prefers
            // it installs.
            let mut disk = manifest.artifacts_for(manifest::Platform::LinuxAmd64)[0].clone();
            disk.role = manifest::Role::RootfsVhdx;
            disk.file = manifest::artifact_file(V, disk.platform, disk.role);
            disk.size = 2_000_000_000;
            disk.fs_uuid = Some("4b0c7a52-1f3e-5d6a-9b8c-0d1e2f3a4b5c".into());
            disk.unpacked_sha256 = Some("a".repeat(64));
            manifest.artifacts.insert(1, disk);
        }
        let manifest_down = Arc::new(AtomicBool::new(!manifest_ok));
        let (tx, rx) = channel();
        let states = Arc::new(Mutex::new(Vec::new()));
        let opened = Arc::new(Mutex::new(Vec::new()));
        let warned = Arc::new(Mutex::new(Vec::new()));
        let events = Arc::new(Mutex::new(Vec::new()));
        let (s, o, w) = (states.clone(), opened.clone(), warned.clone());
        let ev = events.clone();
        let download_error = Arc::new(Mutex::new(None));
        let cancel = Arc::new(AtomicBool::new(false));
        let reset_cancel = Arc::new(AtomicBool::new(false));
        let reset_started = Arc::new(AtomicBool::new(false));
        let verify_error = Arc::new(Mutex::new(None));
        let download_hangs = Arc::new(AtomicBool::new(false));
        let download_count = Arc::new(Mutex::new(0));
        let ready = Arc::new(AtomicBool::new(true));
        let activity_after = Arc::new(Mutex::new(Ok(false)));
        let checks = Arc::new(Mutex::new(0u32));
        let left = Arc::new(Mutex::new(0u32));
        let busy_once_left = Arc::new(AtomicBool::new(false));
        let window_focus = Arc::new(Mutex::new(None));
        let wf = window_focus.clone();
        let shell_log = Arc::new(Mutex::new(Vec::new()));
        let sl = shell_log.clone();
        let (act_after, ch, lf, lf2, bol) = (
            activity_after.clone(),
            checks.clone(),
            left.clone(),
            left.clone(),
            busy_once_left.clone(),
        );
        let install_error = backend.install_error.clone();
        let rig = Rig {
            tx,
            states,
            opened,
            calls: backend.calls.clone(),
            die: backend.die.clone(),
            free_disk: backend.free_disk.clone(),
            prereq: backend.prereq.clone(),
            warned,
            download_error: download_error.clone(),
            verify_error: verify_error.clone(),
            download_hangs: download_hangs.clone(),
            download_count: download_count.clone(),
            install_error: install_error.clone(),
            manifest_down: manifest_down.clone(),
            ready: ready.clone(),
            activity_after,
            checks,
            left,
            busy_once_left,
            window_focus,
            events,
            stop_fails: backend.stop_fails.clone(),
            installed: backend.installed.clone(),
            list_errors: backend.list_errors.clone(),
            cleanup_errors: backend.cleanup_errors.clone(),
            downloads: layout.downloads(),
            cfg_path: layout.shell_config(),
            cancel: cancel.clone(),
            shell_log,
            reset_cancel: reset_cancel.clone(),
            reset_started: reset_started.clone(),
            dir,
        };
        let mut n = 0u16;
        let sup = Supervisor::new(Parts {
            backend: Box::new(backend),
            source: Box::new(FakeSource {
                manifest,
                manifest_down,
                download_error,
                verify_error,
                download_hangs,
                downloads: download_count,
            }),
            layout,
            cfg,
            target_version: V.to_string(),
            hooks: Hooks {
                emit: Box::new(move |st| s.lock().unwrap().push(st.clone())),
                open_app: Box::new(move |port, t| o.lock().unwrap().push((port, t.to_string()))),
                disk_warning: Box::new(move |free| w.lock().unwrap().push(free)),
                probe: Box::new(move |_| ready.load(Ordering::SeqCst)),
                log: Box::new(move |l| sl.lock().unwrap().push(l.to_string())),
                activity: Box::new(move |_, _| {
                    *ch.lock().unwrap() += 1;
                    if bol.load(Ordering::SeqCst) && *lf2.lock().unwrap() > 0 {
                        return Ok(true);
                    }
                    act_after.lock().unwrap().clone()
                }),
                leave_app: Box::new(move || *lf.lock().unwrap() += 1),
                focus_now: Box::new(move || *wf.lock().unwrap()),
                telemetry: Box::new(move |event| ev.lock().unwrap().push(event)),
            },
            rx,
            cancel,
            reset_cancel,
            reset_started,
            tick: Duration::from_millis(20),
            disk_check_every: Duration::from_millis(40),
            idle: IdleTiming {
                stop_after: Duration::from_millis(60),
                poll_every: Duration::from_millis(10),
            },
            focused,
            random: Box::new(move || {
                n = n.wrapping_add(1);
                n
            }),
        });
        std::thread::spawn(move || sup.run());
        rig
    }

    fn wait_for(r: &Rig, what: &str, pred: impl Fn(&ShellState) -> bool) -> ShellState {
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if let Some(s) = r.states.lock().unwrap().iter().rev().find(|s| pred(s)) {
                return s.clone();
            }
            assert!(
                Instant::now() < deadline,
                "never reached {what}: {:?}",
                r.states.lock().unwrap()
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// Quits the way the app does. Returns how long the supervisor took.
    fn quit(r: &Rig) -> Duration {
        let started = Instant::now();
        assert!(
            request_quit(&r.tx, &r.cancel, Duration::from_secs(10)),
            "the supervisor never answered Quit"
        );
        started.elapsed()
    }

    #[test]
    fn the_update_checks_setting_is_saved_in_any_state_and_keeps_the_rest() {
        let r = rig(|_| {}, |c| c.port = Some(1349), true);
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::SetUpdateChecks(false)).unwrap();
        // Read only: load_or_create would write a fresh file while the
        // supervisor saves.
        let saved = || {
            std::fs::read_to_string(&r.cfg_path)
                .ok()
                .and_then(|t| serde_json::from_str::<ShellConfig>(&t).ok())
        };
        let deadline = Instant::now() + Duration::from_secs(10);
        while saved().is_none_or(|c| c.check_updates) {
            assert!(Instant::now() < deadline, "the setting was never saved");
            std::thread::sleep(Duration::from_millis(5));
        }
        let saved = saved().unwrap();
        assert_eq!(saved.port, Some(1349));
        r.tx.send(Command::SetUpdateChecks(true)).unwrap();
        quit(&r);
        assert!(config::load_or_create(&r.cfg_path).unwrap().check_updates);
    }

    #[test]
    fn a_checksum_mismatch_lands_on_the_verify_card_and_retry_downloads_again() {
        let r = rig(|_| {}, |_| {}, true);
        *r.verify_error.lock().unwrap() = Some("sha256_mismatch".into());
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        let f = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        assert!(
            matches!(f, ShellState::Failed { stage: FailedStage::VerifySig, ref code, .. } if code == "sha256_mismatch"),
            "{f:?}"
        );
        assert!(!r
            .calls
            .lock()
            .unwrap()
            .log
            .iter()
            .any(|l| l.starts_with("install ")));
        assert_eq!(*r.download_count.lock().unwrap(), 1);
        *r.verify_error.lock().unwrap() = None;
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        assert!(
            *r.download_count.lock().unwrap() > 1,
            "retry downloads again"
        );
        quit(&r);
    }

    #[test]
    fn quit_mid_download_answers_in_time_and_installs_nothing() {
        let r = rig(|_| {}, |_| {}, true);
        r.download_hangs.store(true, Ordering::SeqCst);
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "downloading", |s| {
            matches!(s, ShellState::Downloading { .. })
        });
        assert!(quit(&r) < Duration::from_secs(2));
        let log = r.calls.lock().unwrap().log.clone();
        assert!(!log.iter().any(|l| l.starts_with("install ")), "{log:?}");
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::Failed { .. } | ShellState::Verifying)));
    }

    #[test]
    fn quit_mid_readiness_stops_the_runtime_and_never_opens_the_app() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), true);
        r.ready.store(false, Ordering::SeqCst);
        wait_for(&r, "starting", |s| matches!(s, ShellState::Starting { .. }));
        assert!(quit(&r) < Duration::from_secs(2));
        assert_eq!(r.calls.lock().unwrap().stops, 1);
        assert!(r.opened.lock().unwrap().is_empty());
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::Failed { .. } | ShellState::Ready)));
    }

    #[test]
    fn quit_while_unpacking_stops_the_install_in_time_and_never_boots() {
        let r = rig(|b| b.install_hangs = true, |_| {}, true);
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "unpacking", |s| {
            matches!(s, ShellState::Unpacking { .. })
        });
        assert!(quit(&r) < Duration::from_secs(2));
        let log = r.calls.lock().unwrap().log.clone();
        assert!(log.iter().any(|l| l == "install cancelled"), "{log:?}");
        assert!(!log.iter().any(|l| l.starts_with("start ")), "{log:?}");
        assert!(!r.dir.path().join("runtimes").join(V).exists());
        assert_eq!(
            config::load_or_create(&r.cfg_path)
                .unwrap()
                .installed_runtime,
            None
        );
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::Failed { .. })));
    }

    #[test]
    fn quit_during_an_unanswered_password_prompt_answers_in_time() {
        let r = rig(
            |b| {
                *b.prereq.lock().unwrap() = PrereqStatus::Needs(Prereq::ApparmorPolicy);
                b.prereq_hangs = true;
            },
            |_| {},
            true,
        );
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "prereq", |s| {
            matches!(s, ShellState::NeedsPrereq { .. })
        });
        r.tx.send(Command::RunPrereq).unwrap();
        wait_for(&r, "prereq running", |s| {
            matches!(s, ShellState::PrereqRunning { .. })
        });
        assert!(quit(&r) < Duration::from_secs(2));
        let log = r.calls.lock().unwrap().log.clone();
        assert!(log.iter().any(|l| l == "run_prereq cancelled"), "{log:?}");
        assert!(!r.states.lock().unwrap().iter().any(|s| matches!(
            s,
            ShellState::Failed { .. } | ShellState::Downloading { .. }
        )));
    }

    #[test]
    fn a_first_run_goes_from_setup_to_the_session() {
        let r = rig(|_| {}, |_| {}, true);
        let setup = wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        let ShellState::NeedsSetup {
            download_bytes,
            disk_bytes,
            is_upgrade,
            ..
        } = setup
        else {
            unreachable!()
        };
        assert_eq!(download_bytes, 2_072_341_264);
        assert_eq!(disk_bytes, 14_118_284_560);
        assert!(!is_upgrade);
        r.tx.send(Command::StartSetup { analytics: false }).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let phases: Vec<String> = r
            .states
            .lock()
            .unwrap()
            .iter()
            .map(ShellState::summary)
            .collect();
        for p in ["downloading", "verifying", "unpacking", "starting"] {
            assert!(phases.iter().any(|x| x == p), "{p} missing from {phases:?}");
        }
        // One timed line per phase change, in order, so a user's log shows
        // where the first run spent its time.
        let timed: Vec<(String, String)> = r
            .shell_log
            .lock()
            .unwrap()
            .iter()
            .filter_map(|l| {
                let rest = l.strip_prefix("phase ")?;
                let (from, rest) = rest.split_once(" took ")?;
                let (ms, to) = rest.split_once(" ms, now ")?;
                ms.parse::<u128>().ok()?;
                Some((from.to_string(), to.to_string()))
            })
            .collect();
        let tail: Vec<(&str, &str)> = timed
            .iter()
            .map(|(f, t)| (f.as_str(), t.as_str()))
            .skip_while(|(_, t)| *t != "downloading")
            .collect();
        assert_eq!(
            tail,
            [
                ("checking", "downloading"),
                ("downloading", "verifying"),
                ("verifying", "unpacking"),
                ("unpacking", "starting"),
                ("starting", "ready"),
            ],
            "{timed:?}"
        );
        let (port, session) = r.opened.lock().unwrap()[0].clone();
        assert_eq!(port, 1349);
        assert_eq!(
            session_url(port, &session),
            format!("http://127.0.0.1:1349/__desktop/session?t={session}")
        );
        let env = r.calls.lock().unwrap().last_env.clone().unwrap();
        assert_eq!(env.get("SNAPOTTER_ANALYTICS_DEFAULT"), Some("off"));
        assert_eq!(env.get("SNAPOTTER_DESKTOP_TOKEN"), Some(session.as_str()));
        let saved = config::load_or_create(&r.cfg_path).unwrap();
        assert_eq!(saved.installed_runtime.as_deref(), Some(V));
        assert_eq!(saved.analytics_first_boot, Some(false));
        assert_eq!(saved.port, Some(1349));
        quit(&r);
    }

    fn installs(r: &Rig) -> Vec<String> {
        let calls = r.calls.lock().unwrap();
        calls
            .log
            .iter()
            .filter(|l| l.starts_with("install "))
            .cloned()
            .collect()
    }

    #[test]
    fn a_backend_that_prefers_the_disk_downloads_only_the_disk() {
        let r = rig(
            |b| *b.prefer.lock().unwrap() = Some(manifest::Role::RootfsVhdx),
            |_| {},
            true,
        );
        let setup = wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        assert!(
            matches!(
                setup,
                ShellState::NeedsSetup {
                    download_bytes: 2_000_000_000,
                    ..
                }
            ),
            "{setup:?}"
        );
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        assert_eq!(
            installs(&r),
            [format!("install {V} files=1 roles=RootfsVhdx")]
        );
        assert_eq!(*r.download_count.lock().unwrap(), 1);
        quit(&r);
    }

    #[test]
    fn a_manifest_without_the_disk_installs_the_tar_for_a_backend_that_prefers_it() {
        // Older runtimes (r8) carry no rootfs-vhdx; the disk preference must
        // fall back to the tar the manifest has.
        let r = rig_with_disk(
            |b| *b.prefer.lock().unwrap() = Some(manifest::Role::RootfsVhdx),
            |_| {},
            true,
            true,
            false,
        );
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        assert_eq!(
            installs(&r),
            [format!("install {V} files=1 roles=RootfsTar")]
        );
        assert_eq!(*r.download_count.lock().unwrap(), 1);
        quit(&r);
    }

    #[test]
    fn a_disk_the_backend_cannot_use_is_replaced_by_the_tar_without_a_failure_card() {
        let r = rig(
            |b| {
                *b.prefer.lock().unwrap() = Some(manifest::Role::RootfsVhdx);
                b.preferred_unusable = true;
            },
            |_| {},
            true,
        );
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        assert_eq!(
            installs(&r),
            [
                format!("install {V} files=1 roles=RootfsVhdx"),
                format!("install {V} files=1 roles=RootfsTar"),
            ]
        );
        assert_eq!(*r.download_count.lock().unwrap(), 2);
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::Failed { .. })));
        // The disk's download goes once it's no use.
        assert_eq!(fs::read_dir(&r.downloads).unwrap().count(), 0);
        quit(&r);
    }

    #[test]
    fn an_installed_disk_that_wont_start_any_more_is_reinstalled_from_the_tar() {
        let r = rig(
            |b| {
                *b.prefer.lock().unwrap() = Some(manifest::Role::RootfsVhdx);
                b.preferred_wont_start = true;
                b.from_preferred.lock().unwrap().push(V.into());
            },
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        assert_eq!(
            installs(&r),
            [format!("install {V} files=1 roles=RootfsTar")]
        );
        let saved = config::load_or_create(&r.cfg_path).unwrap();
        assert_eq!(saved.installed_runtime.as_deref(), Some(V));
        quit(&r);
    }

    #[test]
    fn a_second_unusable_start_shows_a_failure_card_without_recursing() {
        let r = rig(
            |b| b.start_always_unusable = true,
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        let f = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        assert!(
            matches!(f, ShellState::Failed { stage: FailedStage::VmBoot, ref code, .. } if code == ARTIFACT_UNUSABLE),
            "{f:?}"
        );
        let calls = r.calls.lock().unwrap().log.clone();
        assert_eq!(
            calls.iter().filter(|l| l.starts_with("start ")).count(),
            2,
            "{calls:?}"
        );
        assert_eq!(
            calls.iter().filter(|l| l.starts_with("install ")).count(),
            1,
            "{calls:?}"
        );
        quit(&r);
    }

    #[test]
    fn a_runtime_log_past_its_cap_is_moved_aside_while_ready() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), false);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let log = Layout::new(r.dir.path().to_path_buf()).runtime_log();
        let mut f = fs::OpenOptions::new().append(true).open(&log).unwrap();
        std::io::Write::write_all(&mut f, &vec![b'x'; RUNTIME_LOG_MAX as usize + 1]).unwrap();
        let old = log.with_file_name("runtime.log.earlier");
        let deadline = Instant::now() + Duration::from_secs(10);
        while fs::metadata(&old).map(|m| m.len()).unwrap_or(0) < RUNTIME_LOG_MAX {
            assert!(Instant::now() < deadline, "the log was never capped");
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(fs::metadata(&log).unwrap().len() < RUNTIME_LOG_MAX);
        quit(&r);
    }

    #[test]
    fn a_backend_that_caps_its_own_log_is_left_to_it() {
        let r = rig(
            |b| b.caps_its_own_log = true,
            |c| c.installed_runtime = Some(V.into()),
            false,
        );
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let log = Layout::new(r.dir.path().to_path_buf()).runtime_log();
        let mut f = fs::OpenOptions::new().append(true).open(&log).unwrap();
        std::io::Write::write_all(&mut f, &vec![b'x'; RUNTIME_LOG_MAX as usize + 1]).unwrap();
        // A disk warning comes from a watch pass after the cap's turn in it.
        *r.free_disk.lock().unwrap() = 4_000_000_000;
        let deadline = Instant::now() + Duration::from_secs(5);
        while r.warned.lock().unwrap().is_empty() {
            assert!(Instant::now() < deadline, "no watch pass ran");
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(!log.with_file_name("runtime.log.earlier").exists());
        assert!(fs::metadata(&log).unwrap().len() > RUNTIME_LOG_MAX);
        quit(&r);
    }

    #[test]
    fn the_setup_card_carries_the_saved_analytics_choice() {
        let fresh = rig(|_| {}, |_| {}, true);
        let setup = wait_for(&fresh, "setup", |s| {
            matches!(s, ShellState::NeedsSetup { .. })
        });
        assert!(
            matches!(
                setup,
                ShellState::NeedsSetup {
                    analytics_saved: None,
                    ..
                }
            ),
            "{setup:?}"
        );
        quit(&fresh);
        // A launch after a download that failed: the choice is on disk but
        // nothing is installed, so the card comes back and must show it.
        let again = rig(|_| {}, |c| c.analytics_first_boot = Some(false), true);
        let setup = wait_for(&again, "setup", |s| {
            matches!(s, ShellState::NeedsSetup { .. })
        });
        assert!(
            matches!(
                setup,
                ShellState::NeedsSetup {
                    analytics_saved: Some(false),
                    ..
                }
            ),
            "{setup:?}"
        );
        quit(&again);
    }

    #[test]
    fn a_warm_launch_boots_without_the_network() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), false);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::NeedsSetup { .. })));
        quit(&r);
    }

    /// Room for a start, which wants 5 GB, but not for an install.
    const START_ONLY: u64 = 6_000_000_000;

    fn failing(times: u32) -> Arc<Mutex<u32>> {
        Arc::new(Mutex::new(times))
    }

    /// Nothing a runtime that is already there should ever cause.
    fn assert_never_set_up(r: &Rig) {
        let states = r.states.lock().unwrap().clone();
        assert!(
            !states.iter().any(|s| matches!(
                s,
                ShellState::NeedsSetup { .. }
                    | ShellState::Downloading { .. }
                    | ShellState::DiskLow { .. }
            )),
            "{states:?}"
        );
        assert_eq!(*r.download_count.lock().unwrap(), 0);
    }

    fn is_check_failure(s: &ShellState) -> bool {
        matches!(s, ShellState::Failed { stage: FailedStage::VmBoot, code, .. }
            if code == "runtime_check_failed")
    }

    #[test]
    fn a_launch_asks_again_when_the_installed_check_fails_and_boots() {
        let r = rig(
            |b| {
                b.list_errors = failing(2);
                b.cleanup_errors = failing(1);
                *b.free_disk.lock().unwrap() = START_ONLY;
            },
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        assert_never_set_up(&r);
        // The failed cleanup ran again before the boot.
        let log = r.calls.lock().unwrap().log.clone();
        let start = log.iter().position(|l| l.starts_with("start ")).unwrap();
        assert!(
            log[..start]
                .iter()
                .filter(|l| *l == "cleanup_stale")
                .count()
                >= 2,
            "{log:?}"
        );
        assert_eq!(*r.cleanup_errors.lock().unwrap(), 0);
        quit(&r);
    }

    #[test]
    fn a_failed_cleanup_runs_again_before_the_boot() {
        let r = rig(
            |b| b.cleanup_errors = failing(1),
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let log = r.calls.lock().unwrap().log.clone();
        let start = log.iter().position(|l| l.starts_with("start ")).unwrap();
        assert_eq!(
            log[..start]
                .iter()
                .filter(|l| *l == "cleanup_stale")
                .count(),
            2,
            "{log:?}"
        );
        quit(&r);
    }

    /// The last cleanup came after the last failure to list, so the boot
    /// found no leftover runtime.
    fn assert_cleaned_up_before_the_start(r: &Rig) {
        let log = r.calls.lock().unwrap().log.clone();
        let checked = log.iter().position(|l| l == "check_prereqs").unwrap();
        let cleaned = log.iter().rposition(|l| l == "cleanup_stale").unwrap();
        let start = log.iter().position(|l| l.starts_with("start ")).unwrap();
        assert!(checked < cleaned && cleaned < start, "{log:?}");
    }

    #[test]
    fn a_check_that_only_clears_at_the_last_try_cleans_up_before_the_boot() {
        let r = rig(
            |b| b.list_errors = failing(LIST_ATTEMPTS),
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        assert_cleaned_up_before_the_start(&r);
        quit(&r);
    }

    #[test]
    fn setup_that_finds_the_runtime_cleans_up_before_the_boot() {
        let r = rig(
            |b| {
                b.list_errors = failing(LIST_ATTEMPTS);
                b.installed.lock().unwrap().push("2.2.0-r1".into());
            },
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.installed.lock().unwrap().push(V.into());
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        assert_cleaned_up_before_the_start(&r);
        quit(&r);
    }

    #[test]
    fn an_install_after_a_failed_cleanup_cleans_up_before_the_boot() {
        let r = rig(|b| b.cleanup_errors = failing(1), |_| {}, true);
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        assert_cleaned_up_before_the_start(&r);
        quit(&r);
    }

    #[test]
    fn an_installed_check_that_keeps_failing_shows_an_error_whose_retry_boots() {
        let r = rig(
            |b| {
                b.list_errors = failing(u32::MAX);
                b.cleanup_errors = failing(u32::MAX);
                *b.free_disk.lock().unwrap() = START_ONLY;
            },
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "the error", is_check_failure);
        // Retry goes the same way while it lasts.
        r.states.lock().unwrap().clear();
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "the error again", is_check_failure);
        assert_never_set_up(&r);
        assert!(r
            .shell_log
            .lock()
            .unwrap()
            .iter()
            .any(|l| l.contains("wsl_launcher_failed")));

        *r.list_errors.lock().unwrap() = 0;
        *r.cleanup_errors.lock().unwrap() = 0;
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        assert_never_set_up(&r);
        quit(&r);
    }

    #[test]
    fn a_retry_asks_again_when_the_installed_check_fails_and_boots() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), true);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        *r.die.lock().unwrap() = Some(ExitStatus::Code(1));
        wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        *r.die.lock().unwrap() = None;
        *r.list_errors.lock().unwrap() = 2;
        *r.free_disk.lock().unwrap() = START_ONLY;
        r.states.lock().unwrap().clear();
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "ready again", |s| *s == ShellState::Ready);
        assert_never_set_up(&r);
        quit(&r);
    }

    #[test]
    fn a_runtime_that_is_really_gone_goes_to_setup() {
        // From the launch.
        let r = rig(
            |b| b.installed.lock().unwrap().push("2.2.0-r1".into()),
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        quit(&r);

        // From Retry: shell.json still says it's installed.
        let r = rig(
            |b| b.list_errors = failing(u32::MAX),
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "the error", is_check_failure);
        r.installed.lock().unwrap().clear();
        *r.list_errors.lock().unwrap() = 0;
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        quit(&r);
    }

    #[test]
    fn a_missing_prerequisite_behind_a_failed_check_keeps_its_own_card() {
        let r = rig(
            |b| {
                b.list_errors = failing(u32::MAX);
                *b.prereq.lock().unwrap() = PrereqStatus::Needs(Prereq::Blocked {
                    code: "missing_virt".into(),
                });
            },
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "the prerequisite", |s| {
            matches!(s, ShellState::NeedsPrereq { .. })
        });
        assert_never_set_up(&r);
        quit(&r);
    }

    #[test]
    fn quit_answers_while_the_installed_check_is_failing() {
        let r = rig(
            |b| b.list_errors = failing(u32::MAX),
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "checking", |s| *s == ShellState::Checking);
        assert!(quit(&r) < Duration::from_secs(2));
        assert_never_set_up(&r);
    }

    #[test]
    fn setup_needs_no_disk_space_for_a_runtime_that_is_already_there() {
        let r = rig(
            |b| *b.free_disk.lock().unwrap() = START_ONLY,
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        // The launch finds it gone, and setup finds it again.
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        *r.die.lock().unwrap() = Some(ExitStatus::Code(1));
        wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        *r.die.lock().unwrap() = None;
        r.installed.lock().unwrap().clear();
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.installed.lock().unwrap().push(V.into());
        r.states.lock().unwrap().clear();
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        assert_never_set_up(&r);
        quit(&r);
    }

    #[test]
    fn a_manifest_that_cant_be_fetched_is_a_download_failure() {
        let r = rig(|_| {}, |_| {}, false);
        let f = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        assert!(
            matches!(f, ShellState::Failed { stage: FailedStage::Download, ref code, .. } if code == "network")
        );
        quit(&r);
    }

    #[test]
    fn retry_after_a_failed_manifest_fetch_installs_with_the_saved_choice() {
        let r = rig(|_| {}, |c| c.analytics_first_boot = Some(false), false);
        wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        r.manifest_down.store(false, Ordering::SeqCst);
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::NeedsSetup { .. })));
        assert_eq!(
            config::load_or_create(&r.cfg_path)
                .unwrap()
                .analytics_first_boot,
            Some(false)
        );
        quit(&r);
    }

    #[test]
    fn retry_before_any_choice_still_asks_on_the_setup_card() {
        let r = rig(|_| {}, |_| {}, false);
        wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        r.manifest_down.store(false, Ordering::SeqCst);
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        assert_eq!(*r.download_count.lock().unwrap(), 0);
        quit(&r);
    }

    #[test]
    fn a_busy_saved_port_waits_for_the_user() {
        let r = rig(
            |b| b.busy_ports.lock().unwrap().push(1349),
            |c| {
                c.installed_runtime = Some(V.into());
                c.port = Some(1349);
            },
            true,
        );
        assert_eq!(
            wait_for(&r, "port busy", |s| matches!(
                s,
                ShellState::PortBusy { .. }
            )),
            ShellState::PortBusy { port: 1349 }
        );
        r.tx.send(Command::UseNewPort).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        {
            let events = r.events.lock().unwrap();
            assert_eq!(
                events
                    .iter()
                    .filter(|e| e.event == "desktop_setup_started")
                    .count(),
                1,
                "a port-busy pause stays one attempt: {events:?}"
            );
            assert_eq!(
                events
                    .iter()
                    .filter(|e| e.event == "desktop_setup_completed")
                    .count(),
                1,
                "{events:?}"
            );
        }
        let new_port = r.opened.lock().unwrap()[0].0;
        assert_ne!(new_port, 1349);
        assert_eq!(
            config::load_or_create(&r.cfg_path).unwrap().port,
            Some(new_port)
        );
        quit(&r);
    }

    #[test]
    fn a_runtime_that_exits_during_boot_is_a_vm_boot_failure() {
        let r = rig(
            |b| b.start = StartBehavior::ExitsEarly(1),
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        let f = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        assert!(
            matches!(f, ShellState::Failed { stage: FailedStage::VmBoot, ref code, .. } if code == "runtime_exited")
        );
        quit(&r);
    }

    #[test]
    fn a_failure_card_never_shows_the_session_token() {
        let r = rig(
            |b| b.start = StartBehavior::ExitsEarly(1),
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        let f = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        let ShellState::Failed { log_tail, .. } = f else {
            unreachable!()
        };
        let token = r.calls.lock().unwrap().last_env.clone().unwrap();
        let token = token.get("SNAPOTTER_DESKTOP_TOKEN").unwrap().to_string();
        assert!(
            log_tail.iter().any(|l| l == "boot with token <secret>"),
            "{log_tail:?}"
        );
        assert!(!log_tail.iter().any(|l| l.contains(&token)));
        quit(&r);
    }

    #[test]
    fn a_runtime_that_dies_later_keeps_its_token_off_the_card() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), true);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        *r.die.lock().unwrap() = Some(ExitStatus::Code(137));
        let f = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        let ShellState::Failed { log_tail, .. } = f else {
            unreachable!()
        };
        let token = r.opened.lock().unwrap()[0].1.clone();
        assert!(!log_tail.is_empty());
        assert!(!log_tail.iter().any(|l| l.contains(&token)), "{log_tail:?}");
        quit(&r);
    }

    #[test]
    fn a_backend_that_cant_start_reports_its_own_code() {
        let r = rig(
            |b| b.start = StartBehavior::Refuses,
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        let f = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        assert!(
            matches!(f, ShellState::Failed { stage: FailedStage::VmBoot, ref code, .. } if code == "sandbox_unavailable")
        );
        quit(&r);
    }

    #[test]
    fn a_prerequisite_runs_only_on_consent() {
        let r = rig(
            |b| *b.prereq.lock().unwrap() = PrereqStatus::Needs(Prereq::ApparmorPolicy),
            |_| {},
            true,
        );
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "prereq", |s| {
            matches!(
                s,
                ShellState::NeedsPrereq {
                    declined: false,
                    ..
                }
            )
        });
        assert!(!r
            .calls
            .lock()
            .unwrap()
            .log
            .iter()
            .any(|l| l.starts_with("run_prereq")));
        r.tx.send(Command::RunPrereq).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        quit(&r);
    }

    #[test]
    fn a_first_run_checks_its_prerequisites_once() {
        let r = rig(|_| {}, |_| {}, true);
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: false }).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let log = r.calls.lock().unwrap().log.clone();
        let checks = log.iter().filter(|l| *l == "check_prereqs").count();
        assert_eq!(checks, 1, "{log:?}");
        quit(&r);
    }

    #[test]
    fn a_warm_launch_checks_its_prerequisites_once() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), false);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let log = r.calls.lock().unwrap().log.clone();
        let checks = log.iter().filter(|l| *l == "check_prereqs").count();
        assert_eq!(checks, 1, "{log:?}");
        quit(&r);
    }

    /// A .deb user moving to the AppImage, or one who ran
    /// --remove-sandbox-helper: the runtime is there, the helper isn't.
    #[test]
    fn a_warm_launch_without_its_prerequisite_asks_before_starting() {
        let r = rig(
            |b| *b.prereq.lock().unwrap() = PrereqStatus::Needs(Prereq::ApparmorPolicy),
            |c| c.installed_runtime = Some(V.into()),
            false,
        );
        wait_for(&r, "prereq", |s| {
            matches!(
                s,
                ShellState::NeedsPrereq {
                    declined: false,
                    ..
                }
            )
        });
        assert!(!r
            .calls
            .lock()
            .unwrap()
            .log
            .iter()
            .any(|l| l.starts_with("start")));
        r.tx.send(Command::RunPrereq).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let states = r.states.lock().unwrap().clone();
        assert!(
            !states.iter().any(|s| matches!(
                s,
                ShellState::NeedsSetup { .. } | ShellState::Downloading { .. }
            )),
            "{states:?}"
        );
        quit(&r);
    }

    #[test]
    fn a_warm_launch_retry_on_the_prerequisite_card_checks_again() {
        let r = rig(
            |b| *b.prereq.lock().unwrap() = PrereqStatus::Needs(Prereq::ApparmorPolicy),
            |c| c.installed_runtime = Some(V.into()),
            false,
        );
        wait_for(&r, "prereq", |s| {
            matches!(s, ShellState::NeedsPrereq { .. })
        });
        let prereq = r.prereq.clone();
        *prereq.lock().unwrap() = PrereqStatus::Ready;
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        quit(&r);
    }

    #[test]
    fn a_missing_prerequisite_shows_before_a_low_disk() {
        let r = rig(
            |b| {
                *b.prereq.lock().unwrap() = PrereqStatus::Needs(Prereq::ApparmorPolicy);
                *b.free_disk.lock().unwrap() = 1_000_000_000;
            },
            |_| {},
            true,
        );
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "prereq", |s| {
            matches!(s, ShellState::NeedsPrereq { .. })
        });
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::DiskLow { .. })));
        quit(&r);
    }

    #[test]
    fn a_wsl_install_that_needs_a_restart_shows_the_restart_card() {
        for first in [Prereq::WslInstall, Prereq::WslUpdate] {
            let r = rig(
                |b| {
                    *b.prereq.lock().unwrap() = PrereqStatus::Needs(first.clone());
                    b.prereq_outcome = PrereqOutcome::RebootRequired;
                },
                |_| {},
                true,
            );
            wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
            r.tx.send(Command::StartSetup { analytics: true }).unwrap();
            wait_for(&r, "prereq", |s| {
                matches!(s, ShellState::NeedsPrereq { .. })
            });
            r.tx.send(Command::RunPrereq).unwrap();
            wait_for(&r, "restart card", |s| {
                *s == ShellState::NeedsPrereq {
                    prereq: Prereq::WslReboot,
                    declined: false,
                }
            });
            assert!(!r
                .states
                .lock()
                .unwrap()
                .contains(&ShellState::RebootRequired));
            quit(&r);
        }
    }

    #[test]
    fn other_restarts_get_the_generic_screen() {
        assert_eq!(
            after_reboot_required(Prereq::WslReboot),
            ShellState::RebootRequired
        );
        assert_eq!(
            after_reboot_required(Prereq::ApparmorPolicy),
            ShellState::RebootRequired
        );
    }

    #[test]
    fn a_declined_prerequisite_asks_again() {
        let r = rig(
            |b| {
                *b.prereq.lock().unwrap() = PrereqStatus::Needs(Prereq::ApparmorPolicy);
                b.prereq_outcome = PrereqOutcome::Declined;
            },
            |_| {},
            true,
        );
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "prereq", |s| {
            matches!(s, ShellState::NeedsPrereq { .. })
        });
        r.tx.send(Command::RunPrereq).unwrap();
        wait_for(&r, "declined", |s| {
            matches!(s, ShellState::NeedsPrereq { declined: true, .. })
        });
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::Downloading { .. })));
        quit(&r);
    }

    #[test]
    fn too_little_disk_stops_before_any_download() {
        let r = rig(
            |b| *b.free_disk.lock().unwrap() = 1_000_000_000,
            |_| {},
            true,
        );
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "disk low", |s| {
            matches!(s, ShellState::DiskLow { stopped: false, .. })
        });
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::Downloading { .. })));
        quit(&r);
    }

    #[test]
    fn a_full_disk_mid_download_shows_disk_low_and_resumes_on_retry() {
        let r = rig(|_| {}, |_| {}, true);
        *r.download_error.lock().unwrap() = Some("disk_full".into());
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        let low = wait_for(&r, "disk low", |s| matches!(s, ShellState::DiskLow { .. }));
        // The one byte already written counts against what is still needed.
        assert_eq!(
            low,
            ShellState::DiskLow {
                free_bytes: 100_000_000_000,
                needed_bytes: 14_118_284_560 - 1,
                stopped: false
            }
        );
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::Failed { .. })));
        let m = manifest::parse(crate::manifest::tests::sample(V).as_bytes(), V, "0.1.0").unwrap();
        let a = m.artifacts_for(crate::manifest::Platform::LinuxAmd64)[0].clone();
        assert!(part_path(&r.downloads, &a).exists(), "the part is kept");
        *r.download_error.lock().unwrap() = None;
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        quit(&r);
    }

    #[test]
    fn a_full_disk_while_unpacking_shows_disk_low_and_retry_unpacks_again() {
        let r = rig(
            |b| *b.install_error.lock().unwrap() = Some("disk_full"),
            |_| {},
            true,
        );
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        let low = wait_for(&r, "disk low", |s| matches!(s, ShellState::DiskLow { .. }));
        // The verified archive is still in downloads, so only what is left
        // of the download plus the unpacked runtime and headroom is needed.
        let m = manifest::parse(crate::manifest::tests::sample(V).as_bytes(), V, "0.1.0").unwrap();
        let a = m.artifacts_for(crate::manifest::Platform::LinuxAmd64)[0].clone();
        assert!(final_path(&r.downloads, &a).exists(), "the archive is kept");
        assert_eq!(
            low,
            ShellState::DiskLow {
                free_bytes: 100_000_000_000,
                needed_bytes: 14_118_284_560 - 1,
                stopped: false
            }
        );
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::Failed { .. })));
        *r.install_error.lock().unwrap() = None;
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let installs = r
            .calls
            .lock()
            .unwrap()
            .log
            .iter()
            .filter(|l| l.starts_with("install "))
            .count();
        assert_eq!(installs, 2, "Retry unpacks again");
        quit(&r);
    }

    #[test]
    fn a_runtime_that_dies_later_is_noticed() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), true);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        *r.die.lock().unwrap() = Some(ExitStatus::Code(137));
        let f = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        assert!(
            matches!(f, ShellState::Failed { stage: FailedStage::VmBoot, ref code, .. } if code == "runtime_crashed"),
            "{f:?}"
        );
        quit(&r);
    }

    #[test]
    fn the_host_guard_warns_once_then_stops_the_runtime() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), true);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        *r.free_disk.lock().unwrap() = 4_000_000_000;
        let deadline = Instant::now() + Duration::from_secs(5);
        while r.warned.lock().unwrap().is_empty() {
            assert!(Instant::now() < deadline, "no disk warning");
            std::thread::sleep(Duration::from_millis(10));
        }
        *r.free_disk.lock().unwrap() = 1_000_000_000;
        wait_for(&r, "disk low", |s| {
            matches!(s, ShellState::DiskLow { stopped: true, .. })
        });
        assert_eq!(r.warned.lock().unwrap().len(), 1);
        assert_eq!(r.calls.lock().unwrap().stops, 1);
        quit(&r);
    }

    #[test]
    fn repair_removes_the_runtime_and_installs_it_again() {
        let r = rig(
            |_| {},
            |c| {
                c.installed_runtime = Some(V.into());
                c.analytics_first_boot = Some(false);
            },
            true,
        );
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        r.states.lock().unwrap().clear();
        r.tx.send(Command::Repair).unwrap();
        wait_for(&r, "ready again", |s| *s == ShellState::Ready);
        let log = r.calls.lock().unwrap().log.clone();
        let removed = log
            .iter()
            .position(|l| l == &format!("remove {V}"))
            .unwrap();
        let installed = log.iter().position(|l| l.starts_with("install ")).unwrap();
        assert!(removed < installed, "{log:?}");
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::NeedsSetup { .. })));
        quit(&r);
    }

    #[test]
    fn a_reset_without_a_supervisor_restores_the_reset_flag() {
        let (tx, rx) = channel::<Command>();
        drop(rx);
        let reset = AtomicBool::new(false);
        assert!(request_reset(&tx, &reset, Duration::ZERO).is_err());
        assert!(!reset.load(Ordering::SeqCst));
        let reset = AtomicBool::new(true);
        assert!(request_reset(&tx, &reset, Duration::ZERO).is_err());
        assert!(reset.load(Ordering::SeqCst));
    }

    #[test]
    fn reset_while_ready_stops_the_runtime_removes_data_and_shows_setup() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), true);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        r.tx.send(Command::SetUpdateChecks(false)).unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        let old = loop {
            let saved = std::fs::read_to_string(&r.cfg_path)
                .ok()
                .and_then(|t| serde_json::from_str::<ShellConfig>(&t).ok());
            if let Some(c) = saved.filter(|c| !c.check_updates) {
                break c;
            }
            assert!(Instant::now() < deadline, "the old config was never saved");
            std::thread::sleep(Duration::from_millis(5));
        };
        let layout = Layout::new(r.dir.path().to_path_buf());
        std::fs::create_dir_all(layout.root().join("runtimes").join(V)).unwrap();
        std::fs::write(layout.root().join("runtimes").join(V).join("file"), b"x").unwrap();
        std::fs::create_dir_all(layout.root().join("data")).unwrap();
        std::fs::write(layout.root().join("data").join("library.db"), b"x").unwrap();
        std::fs::create_dir_all(layout.downloads()).unwrap();
        std::fs::write(layout.downloads().join("partial"), b"x").unwrap();
        std::fs::create_dir_all(layout.logs()).unwrap();
        std::fs::write(layout.runtime_log(), b"old runtime log").unwrap();
        let result = request_reset(&r.tx, &r.reset_cancel, Duration::from_secs(10));
        assert_eq!(result, Ok(ResetOutcome::Done));
        assert_eq!(r.calls.lock().unwrap().stops, 1, "stopped the runtime once");
        assert!(r
            .calls
            .lock()
            .unwrap()
            .log
            .iter()
            .any(|l| l == "remove_data"));
        assert!(!layout.root().join("runtimes").exists());
        assert!(!layout.root().join("data").exists());
        assert!(!layout.downloads().exists());
        assert!(!layout.logs().exists());
        let saved = config::load_or_create(&r.cfg_path).unwrap();
        assert_ne!(saved.instance_id, old.instance_id, "a new instance id");
        assert!(config::valid_instance_id(&saved.instance_id));
        assert_eq!(saved.installed_runtime, None);
        assert_eq!(saved.port, None);
        assert_eq!(saved.analytics_first_boot, None);
        assert!(saved.check_updates, "the fresh config defaults are back");
        assert_eq!(saved.setup_download_bytes, Some(2_072_341_264));
        assert_eq!(saved.setup_disk_bytes, Some(14_118_284_560));
        let setup = wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        assert!(matches!(
            setup,
            ShellState::NeedsSetup {
                analytics_saved: None,
                ..
            }
        ));
        // The shell is still usable after the reset, and the next install
        // saves the setup figures again for another warm-launch reset.
        r.tx.send(Command::StartSetup { analytics: false }).unwrap();
        wait_for(&r, "ready again", |s| *s == ShellState::Ready);
        let saved = config::load_or_create(&r.cfg_path).unwrap();
        assert_eq!(saved.setup_download_bytes, Some(2_072_341_264));
        assert_eq!(saved.setup_disk_bytes, Some(14_118_284_560));
        quit(&r);
    }

    #[test]
    fn the_reset_wait_covers_the_windows_worst_case() {
        // stop grace 15 + stop.sh slack 30 + exit wait 10 + terminate
        // backstop 60 + distro list 60 + terminate 60 + unregister 300.
        assert!(RESET_WAIT >= Duration::from_secs(535), "{RESET_WAIT:?}");
    }

    #[test]
    fn a_timed_out_reset_keeps_its_interrupt_flag_set() {
        let (tx, _rx) = channel::<Command>();
        let reset = AtomicBool::new(false);
        let err = request_reset(&tx, &reset, Duration::from_millis(10)).unwrap_err();
        assert!(err.contains("timed out"), "{err}");
        // The ResetData command was dispatched and may still run; clearing
        // the reset-only flag now could let interrupted setup work resume.
        assert!(reset.load(Ordering::SeqCst));
        let reset = AtomicBool::new(true);
        let err = request_reset(&tx, &reset, Duration::from_millis(10)).unwrap_err();
        assert!(err.contains("timed out"), "{err}");
        assert!(reset.load(Ordering::SeqCst));
    }

    #[test]
    fn a_timed_out_reset_that_started_deleting_sets_the_explicit_signal() {
        let hangs = Arc::new(AtomicBool::new(true));
        let backend_hangs = hangs.clone();
        let r = rig(
            move |b| b.remove_data_hangs = backend_hangs,
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let result = request_reset(&r.tx, &r.reset_cancel, Duration::from_millis(50));
        assert!(
            matches!(&result, Err(e) if e.contains("timed out")),
            "{result:?}"
        );
        assert!(
            r.reset_started.load(Ordering::SeqCst),
            "the supervisor signals deletion started before it can time out"
        );
        assert!(r
            .calls
            .lock()
            .unwrap()
            .log
            .iter()
            .any(|l| l == "remove_data"));
        hangs.store(false, Ordering::SeqCst);
        wait_for(&r, "setup after the delayed reset", |s| {
            matches!(s, ShellState::NeedsSetup { .. })
        });
        quit(&r);
    }

    #[test]
    fn reset_never_clears_the_quit_flag() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), true);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        // A Quit set just before the reset command was dispatched.
        r.cancel.store(true, Ordering::SeqCst);
        let result = request_reset(&r.tx, &r.reset_cancel, Duration::from_secs(10));
        assert_eq!(result, Ok(ResetOutcome::Done));
        assert!(
            r.cancel.load(Ordering::SeqCst),
            "reset cleared the quit flag"
        );
        quit(&r);
    }

    #[test]
    fn a_stop_failure_during_quit_keeps_the_quit_flag_and_hides_the_card() {
        let r = rig(
            |b| b.stop_fails = Arc::new(Mutex::new(true)),
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        r.cancel.store(true, Ordering::SeqCst);
        let result = request_reset(&r.tx, &r.reset_cancel, Duration::from_secs(10));
        assert!(
            matches!(result, Ok(ResetOutcome::StopFailed(ref e)) if e.contains("stopping the runtime")),
            "{result:?}"
        );
        assert!(r.cancel.load(Ordering::SeqCst));
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::Failed { .. })));
        *r.stop_fails.lock().unwrap() = false;
        quit(&r);
    }

    #[test]
    fn reset_from_warm_ready_offline_uses_the_saved_setup_sizes() {
        let r = rig(
            |_| {},
            |c| {
                c.installed_runtime = Some(V.into());
                c.setup_download_bytes = Some(2_072_341_264);
                c.setup_disk_bytes = Some(14_118_284_560);
            },
            false,
        );
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let old = config::load_or_create(&r.cfg_path).unwrap();
        assert_eq!(old.setup_download_bytes, Some(2_072_341_264));
        let result = request_reset(&r.tx, &r.reset_cancel, Duration::from_secs(10));
        assert_eq!(result, Ok(ResetOutcome::Done));
        let setup = wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        assert_eq!(
            setup,
            ShellState::NeedsSetup {
                download_bytes: 2_072_341_264,
                disk_bytes: 14_118_284_560,
                ram_short: false,
                is_upgrade: false,
                notes: vec![],
                analytics_saved: None,
            }
        );
        let saved = config::load_or_create(&r.cfg_path).unwrap();
        assert_ne!(saved.instance_id, old.instance_id);
        assert_eq!(saved.setup_download_bytes, Some(2_072_341_264));
        assert_eq!(saved.setup_disk_bytes, Some(14_118_284_560));
        quit(&r);
    }

    #[test]
    fn reset_offline_without_saved_sizes_shows_setup_instead_of_failing_deletion() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), false);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let old = config::load_or_create(&r.cfg_path).unwrap();
        let result = request_reset(&r.tx, &r.reset_cancel, Duration::from_secs(10));
        assert_eq!(result, Ok(ResetOutcome::Done), "{result:?}");
        let setup = wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        assert_eq!(
            setup,
            ShellState::NeedsSetup {
                download_bytes: 0,
                disk_bytes: 0,
                ram_short: false,
                is_upgrade: false,
                notes: vec![],
                analytics_saved: None,
            }
        );
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::Failed { .. })));
        let saved = config::load_or_create(&r.cfg_path).unwrap();
        assert_ne!(saved.instance_id, old.instance_id);
        assert_eq!(saved.installed_runtime, None);
        assert_eq!(saved.setup_download_bytes, None);
        assert_eq!(saved.setup_disk_bytes, None);
        assert!(r
            .calls
            .lock()
            .unwrap()
            .log
            .iter()
            .any(|l| l == "remove_data"));
        assert!(r
            .shell_log
            .lock()
            .unwrap()
            .iter()
            .any(|l| l.contains("remove data: setup: fetching runtime manifest")));
        assert!(!r
            .shell_log
            .lock()
            .unwrap()
            .iter()
            .any(|l| l.contains("remove data: failed")));
        quit(&r);
    }

    #[test]
    fn a_failed_stop_aborts_the_reset_without_deleting_data() {
        let r = rig(
            |b| b.stop_fails = Arc::new(Mutex::new(true)),
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let old = config::load_or_create(&r.cfg_path).unwrap();
        let layout = Layout::new(r.dir.path().to_path_buf());
        std::fs::create_dir_all(layout.root().join("runtimes").join(V)).unwrap();
        std::fs::write(layout.root().join("runtimes").join(V).join("file"), b"x").unwrap();
        std::fs::create_dir_all(layout.root().join("data")).unwrap();
        std::fs::write(layout.root().join("data").join("library.db"), b"x").unwrap();
        std::fs::create_dir_all(layout.downloads()).unwrap();
        std::fs::write(layout.downloads().join("partial"), b"x").unwrap();
        let result = request_reset(&r.tx, &r.reset_cancel, Duration::from_secs(10));
        assert!(
            matches!(result, Ok(ResetOutcome::StopFailed(ref e)) if e.contains("stopping the runtime")),
            "{result:?}"
        );
        assert_eq!(r.calls.lock().unwrap().stops, 1);
        assert!(
            !r.reset_started.load(Ordering::SeqCst),
            "a failed stop did not start deleting"
        );
        assert!(layout.root().join("runtimes").join(V).join("file").exists());
        assert!(layout.root().join("data").join("library.db").exists());
        assert!(layout.downloads().join("partial").exists());
        let saved = config::load_or_create(&r.cfg_path).unwrap();
        assert_eq!(saved.instance_id, old.instance_id);
        assert_eq!(saved.installed_runtime.as_deref(), Some(V));
        let failed = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        assert!(
            matches!(failed, ShellState::Failed { ref code, .. } if code == "reset_stop_failed"),
            "{failed:?}"
        );
        // A Retry that boots must not start another runtime while stop fails.
        let starts = r
            .calls
            .lock()
            .unwrap()
            .log
            .iter()
            .filter(|l| l.starts_with("start "))
            .count();
        r.tx.send(Command::Retry).unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while r.calls.lock().unwrap().stops < 2 {
            assert!(Instant::now() < deadline, "Retry never retried the stop");
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(
            r.calls
                .lock()
                .unwrap()
                .log
                .iter()
                .filter(|l| l.starts_with("start "))
                .count(),
            starts
        );
        assert!(matches!(
            r.states.lock().unwrap().last(),
            Some(ShellState::Failed { ref code, .. }) if code == "runtime_stop_failed"
        ));
        // The handle is kept, so a later stop that works completes the reset.
        *r.stop_fails.lock().unwrap() = false;
        let result = request_reset(&r.tx, &r.reset_cancel, Duration::from_secs(10));
        assert_eq!(result, Ok(ResetOutcome::Done));
        assert_eq!(r.calls.lock().unwrap().stops, 3);
        assert!(!layout.root().join("runtimes").exists());
        assert!(!layout.root().join("data").exists());
        assert!(!layout.downloads().exists());
        let saved = config::load_or_create(&r.cfg_path).unwrap();
        assert_ne!(saved.instance_id, old.instance_id);
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        quit(&r);
    }

    #[test]
    fn reset_during_setup_cancels_the_download_and_returns_to_setup() {
        let r = rig(|_| {}, |_| {}, true);
        r.download_hangs.store(true, Ordering::SeqCst);
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "downloading", |s| {
            matches!(s, ShellState::Downloading { .. })
        });
        let result = request_reset(&r.tx, &r.reset_cancel, Duration::from_secs(10));
        assert_eq!(result, Ok(ResetOutcome::Done));
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::Failed { .. })));
        let log = r.calls.lock().unwrap().log.clone();
        assert!(!log.iter().any(|l| l.starts_with("start ")), "{log:?}");
        assert!(!r
            .calls
            .lock()
            .unwrap()
            .log
            .iter()
            .any(|l| l.starts_with("install ")));
        assert!(!r.dir.path().join("downloads").exists());
        let saved = config::load_or_create(&r.cfg_path).unwrap();
        assert_eq!(saved.analytics_first_boot, None);
        assert_eq!(saved.installed_runtime, None);
        wait_for(&r, "setup again", |s| {
            matches!(s, ShellState::NeedsSetup { .. })
        });
        quit(&r);
    }

    #[test]
    fn reset_while_paused_returns_to_setup_without_starting_the_runtime() {
        let r = paused_rig();
        let (stops, before) = {
            let calls = r.calls.lock().unwrap();
            (calls.stops, calls.log.len())
        };
        assert_eq!(stops, 1, "the idle stop already stopped it");
        let result = request_reset(&r.tx, &r.reset_cancel, Duration::from_secs(10));
        assert_eq!(result, Ok(ResetOutcome::Done));
        let calls = r.calls.lock().unwrap();
        assert_eq!(calls.stops, stops);
        assert!(
            !calls.log[before..].iter().any(|l| l.starts_with("start ")),
            "{:?}",
            &calls.log[before..]
        );
        drop(calls);
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        quit(&r);
    }

    #[test]
    fn a_failed_reset_still_resets_the_shell_and_reports_the_error() {
        let r = rig(
            |b| b.remove_data_fails = true,
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let old = config::load_or_create(&r.cfg_path).unwrap();
        let result = request_reset(&r.tx, &r.reset_cancel, Duration::from_secs(10));
        assert!(
            matches!(result, Ok(ResetOutcome::Partial(ref e)) if e.contains("remove_failed")),
            "{result:?}"
        );
        assert_eq!(r.calls.lock().unwrap().stops, 1);
        let saved = config::load_or_create(&r.cfg_path).unwrap();
        assert_ne!(saved.instance_id, old.instance_id);
        assert_eq!(saved.installed_runtime, None);
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        // A failed cleanup reports once and leaves the shell able to run setup.
        r.tx.send(Command::StartSetup { analytics: false }).unwrap();
        wait_for(&r, "ready again", |s| *s == ShellState::Ready);
        quit(&r);
    }

    #[test]
    fn repair_aborts_without_removing_the_runtime_when_stop_fails() {
        let r = rig(
            |b| b.stop_fails = Arc::new(Mutex::new(true)),
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        r.tx.send(Command::Repair).unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while r.calls.lock().unwrap().stops < 1 {
            assert!(Instant::now() < deadline, "Repair never tried to stop");
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(matches!(
            wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. })),
            ShellState::Failed { code, .. } if code == "runtime_stop_failed"
        ));
        let log = r.calls.lock().unwrap().log.clone();
        assert!(!log.iter().any(|l| l.starts_with("remove ")), "{log:?}");
        assert!(!log.iter().any(|l| l.starts_with("install ")), "{log:?}");
        *r.stop_fails.lock().unwrap() = false;
        quit(&r);
    }

    #[test]
    fn disk_low_stop_failure_reports_failure_not_stopped_true() {
        let r = rig(
            |b| b.stop_fails = Arc::new(Mutex::new(true)),
            |c| c.installed_runtime = Some(V.into()),
            true,
        );
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        *r.free_disk.lock().unwrap() = 1_000_000_000;
        let failed = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        assert!(
            matches!(failed, ShellState::Failed { ref code, .. } if code == "runtime_stop_failed"),
            "{failed:?}"
        );
        assert!(!r
            .states
            .lock()
            .unwrap()
            .iter()
            .any(|s| matches!(s, ShellState::DiskLow { stopped: true, .. })));
        *r.stop_fails.lock().unwrap() = false;
        quit(&r);
    }

    #[test]
    fn repair_before_the_first_analytics_choice_returns_to_the_setup_card() {
        let r = rig(|_| {}, |_| {}, false);
        wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        r.manifest_down.store(false, Ordering::SeqCst);
        r.tx.send(Command::Repair).unwrap();
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        assert_eq!(*r.download_count.lock().unwrap(), 0);
        r.tx.send(Command::StartSetup { analytics: false }).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        assert_eq!(
            config::load_or_create(&r.cfg_path)
                .unwrap()
                .analytics_first_boot,
            Some(false)
        );
        quit(&r);
    }

    #[test]
    fn quit_stops_a_running_runtime_and_answers() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), true);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        quit(&r);
        assert_eq!(r.calls.lock().unwrap().stops, 1);
        assert!(r.states.lock().unwrap().contains(&ShellState::Stopping));
    }

    /// Waits until the activity hook has been asked `n` times.
    fn wait_checks(r: &Rig, n: u32) {
        let deadline = Instant::now() + Duration::from_secs(10);
        while *r.checks.lock().unwrap() < n {
            assert!(
                Instant::now() < deadline,
                "only {} checks",
                r.checks.lock().unwrap()
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn paused_rig() -> Rig {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), true);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        r.tx.send(Command::Focus(false)).unwrap();
        wait_for(&r, "paused", |s| *s == ShellState::Paused);
        r
    }

    #[test]
    fn a_quiet_runtime_behind_an_unfocused_window_pauses() {
        let r = paused_rig();
        assert_eq!(r.calls.lock().unwrap().stops, 1);
        assert_eq!(*r.left.lock().unwrap(), 1, "the window left the app first");
        let states = r.states.lock().unwrap().clone();
        let stopping = states.iter().position(|s| *s == ShellState::Stopping);
        let paused = states.iter().position(|s| *s == ShellState::Paused);
        assert!(stopping < paused, "{states:?}");
        assert!(!states
            .iter()
            .any(|s| matches!(s, ShellState::Failed { .. })));
        quit(&r);
    }

    #[test]
    fn a_job_that_starts_as_the_window_leaves_calls_the_stop_off() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), true);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        // Quiet for the whole delay, then busy on the check made after the
        // window left the app page.
        r.busy_once_left.store(true, Ordering::SeqCst);
        r.tx.send(Command::Focus(false)).unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while *r.left.lock().unwrap() == 0 || r.opened.lock().unwrap().len() < 2 {
            assert!(
                Instant::now() < deadline,
                "the window never went back to the app"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
        let checks = *r.checks.lock().unwrap();
        wait_checks(&r, checks + 5);
        assert_eq!(r.calls.lock().unwrap().stops, 0);
        assert!(!r.states.lock().unwrap().contains(&ShellState::Paused));
        let opened = r.opened.lock().unwrap().clone();
        assert_eq!(opened[0], opened[1], "the same runtime and session");
        quit(&r);
    }

    #[test]
    fn a_busy_runtime_never_pauses() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), true);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        *r.activity_after.lock().unwrap() = Ok(true);
        r.tx.send(Command::Focus(false)).unwrap();
        wait_checks(&r, 12);
        assert_eq!(r.calls.lock().unwrap().stops, 0);
        assert_eq!(*r.left.lock().unwrap(), 0);
        quit(&r);
    }

    #[test]
    fn a_failed_activity_check_never_pauses() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), true);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        *r.activity_after.lock().unwrap() = Err("HTTP 401".into());
        r.tx.send(Command::Focus(false)).unwrap();
        wait_checks(&r, 12);
        assert_eq!(r.calls.lock().unwrap().stops, 0);
        assert!(!r.states.lock().unwrap().contains(&ShellState::Paused));
        quit(&r);
    }

    #[test]
    fn focus_wakes_a_paused_runtime_on_the_same_port() {
        let r = paused_rig();
        r.states.lock().unwrap().clear();
        r.tx.send(Command::Focus(true)).unwrap();
        wait_for(&r, "ready again", |s| *s == ShellState::Ready);
        let states = r.states.lock().unwrap().clone();
        assert!(
            states.contains(&ShellState::Starting { cold: false }),
            "the normal warm start: {states:?}"
        );
        let opened = r.opened.lock().unwrap().clone();
        assert_eq!(opened.len(), 2);
        // The same origin, so the page's own storage (the editor's
        // autosave, theme, language) is still there after the wake.
        assert_eq!(opened[0].0, opened[1].0);
        assert_ne!(opened[0].1, opened[1].1, "a new session token");
        quit(&r);
    }

    #[test]
    fn the_paused_card_s_button_wakes_the_runtime() {
        let r = paused_rig();
        r.states.lock().unwrap().clear();
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "ready again", |s| *s == ShellState::Ready);
        quit(&r);
    }

    #[test]
    fn quit_while_paused_answers_at_once_and_stops_nothing_more() {
        let r = paused_rig();
        assert!(quit(&r) < Duration::from_secs(1));
        assert_eq!(r.calls.lock().unwrap().stops, 1);
    }

    #[test]
    fn a_runtime_that_dies_after_a_wake_is_still_noticed() {
        let r = paused_rig();
        r.tx.send(Command::Focus(true)).unwrap();
        r.states.lock().unwrap().clear();
        wait_for(&r, "ready again", |s| *s == ShellState::Ready);
        *r.die.lock().unwrap() = Some(ExitStatus::Code(137));
        let f = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        assert!(
            matches!(f, ShellState::Failed { ref code, .. } if code == "runtime_crashed"),
            "{f:?}"
        );
        quit(&r);
    }

    #[test]
    fn a_wake_that_fails_lands_on_a_card_whose_retry_boots() {
        let r = paused_rig();
        r.ready.store(false, Ordering::SeqCst);
        *r.die.lock().unwrap() = Some(ExitStatus::Code(1));
        r.tx.send(Command::Focus(true)).unwrap();
        wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        *r.die.lock().unwrap() = None;
        r.ready.store(true, Ordering::SeqCst);
        r.states.lock().unwrap().clear();
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        quit(&r);
    }

    #[test]
    fn a_window_that_never_had_focus_still_pauses() {
        let r = rig_focused(
            |_| {},
            |c| c.installed_runtime = Some(V.into()),
            true,
            false,
        );
        wait_for(&r, "paused", |s| *s == ShellState::Paused);
        quit(&r);
    }

    #[test]
    fn polled_focus_loss_pauses_without_a_focus_event() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), true);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        *r.window_focus.lock().unwrap() = Some(false);
        wait_for(&r, "paused", |s| *s == ShellState::Paused);
        quit(&r);
    }

    #[test]
    fn polled_focus_wakes_a_paused_runtime_without_a_focus_event() {
        let r = paused_rig();
        r.states.lock().unwrap().clear();
        *r.window_focus.lock().unwrap() = Some(true);
        wait_for(&r, "ready again", |s| *s == ShellState::Ready);
        quit(&r);
    }

    #[test]
    fn a_focus_event_the_os_contradicts_does_not_wake() {
        let r = paused_rig();
        *r.window_focus.lock().unwrap() = Some(false);
        r.tx.send(Command::Focus(true)).unwrap();
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(r.states.lock().unwrap().last(), Some(&ShellState::Paused));
        assert_eq!(r.calls.lock().unwrap().stops, 1);
        quit(&r);
    }

    #[test]
    fn a_button_wake_with_the_window_in_front_stays_up() {
        let r = paused_rig();
        *r.window_focus.lock().unwrap() = Some(true);
        r.states.lock().unwrap().clear();
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "ready again", |s| *s == ShellState::Ready);
        // Many stop delays (60 ms) with the window in front.
        std::thread::sleep(Duration::from_millis(400));
        assert_eq!(
            r.calls.lock().unwrap().stops,
            1,
            "{:?}",
            r.states.lock().unwrap()
        );
        quit(&r);
    }

    /// Every code download.rs, manifest.rs and keys.rs can return, and the
    /// card it lands on.
    #[test]
    fn every_source_code_has_a_stage() {
        let download = [
            "network",
            "network_portal",
            "http_404",
            "http_503",
            "insecure_url",
            "too_many_redirects",
            "response_too_large",
            "disk_full",
            "cancelled",
            "io",
            "schema_unsupported",
            "manifest_invalid",
            "version_mismatch",
            "shell_too_old",
        ];
        let checks = [
            "sig_no_keys",
            "sig_invalid",
            "size_mismatch",
            "sha256_mismatch",
        ];
        let config = ["fleet_env_missing", "no_runtime_source"];
        for code in download.iter().chain(&config) {
            assert_eq!(source_stage(code), FailedStage::Download, "{code}");
        }
        for code in checks {
            assert_eq!(source_stage(code), FailedStage::VerifySig, "{code}");
        }
        for (code, _) in SOURCE_STAGES {
            assert!(
                download.contains(code) || checks.contains(code) || config.contains(code),
                "{code} has no test"
            );
        }
    }

    fn remote(base: &str, allow_http: bool) -> RemoteSource {
        RemoteSource::new(RuntimeSource {
            base: base.into(),
            version: V.into(),
            pubkeys: vec![],
            allow_http,
        })
    }

    #[test]
    fn setup_lifecycle_events_cover_started_failed_and_completed() {
        let r = rig(|_| {}, |_| {}, true);
        *r.verify_error.lock().unwrap() = Some("sha256_mismatch".into());
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        {
            let events = r.events.lock().unwrap();
            assert!(
                events.iter().any(|e| {
                    e.event == "desktop_setup_started" && e.properties["trigger"] == "setup"
                }),
                "{events:?}"
            );
            assert!(
                events.iter().any(|e| {
                    e.event == "desktop_setup_failed"
                        && e.properties["failed_stage"] == "verify_sig"
                        && e.properties["error_code"] == "sha256_mismatch"
                        && e.properties["trigger"] == "setup"
                        && e.properties["duration_ms"].is_u64()
                }),
                "{events:?}"
            );
        }
        *r.verify_error.lock().unwrap() = None;
        r.tx.send(Command::Retry).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        {
            let events = r.events.lock().unwrap();
            assert!(
                events.iter().any(|e| {
                    e.event == "desktop_setup_completed"
                        && e.properties["trigger"] == "setup"
                        && e.properties["duration_ms"].is_u64()
                }),
                "{events:?}"
            );
            assert_eq!(
                events
                    .iter()
                    .filter(|e| e.event == "desktop_setup_started"
                        && e.properties["trigger"] == "setup")
                    .count(),
                2,
                "the retry is its own setup attempt: {events:?}"
            );
        }
        quit(&r);
    }

    #[test]
    fn a_setup_attempt_reads_the_combined_host_status_once() {
        let r = rig(|b| b.host_status = Some("missing_wsl"), |_| {}, true);
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let log = r.calls.lock().unwrap().log.clone();
        assert_eq!(
            log.iter()
                .filter(|l| *l == "check_prereqs_with_host_status")
                .count(),
            1,
            "one probe feeds both the prereq check and the started event: {log:?}"
        );
        let events = r.events.lock().unwrap();
        assert!(
            events.iter().any(|e| {
                e.event == "desktop_setup_started" && e.properties["wsl_status"] == "missing_wsl"
            }),
            "{events:?}"
        );
        drop(events);
        quit(&r);
    }

    #[test]
    fn a_prerequisite_action_reports_its_outcome() {
        let r = rig(
            |b| *b.prereq.lock().unwrap() = PrereqStatus::Needs(Prereq::ApparmorPolicy),
            |_| {},
            true,
        );
        wait_for(&r, "setup", |s| matches!(s, ShellState::NeedsSetup { .. }));
        r.tx.send(Command::StartSetup { analytics: true }).unwrap();
        wait_for(&r, "prereq", |s| {
            matches!(s, ShellState::NeedsPrereq { .. })
        });
        r.tx.send(Command::RunPrereq).unwrap();
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        let events = r.events.lock().unwrap();
        assert!(
            events.iter().any(|e| {
                e.event == "desktop_prereq_action"
                    && e.properties["prereq"] == "apparmor_policy"
                    && e.properties["outcome"] == "completed"
            }),
            "{events:?}"
        );
        assert_eq!(
            events
                .iter()
                .filter(|e| e.event == "desktop_setup_started")
                .count(),
            1,
            "the prereq pause stays one setup attempt: {events:?}"
        );
        assert!(
            events
                .iter()
                .filter(|e| e.event == "desktop_setup_completed")
                .all(|e| e.properties["trigger"] == "setup"),
            "{events:?}"
        );
        assert_eq!(
            events
                .iter()
                .filter(|e| e.event == "desktop_setup_completed")
                .count(),
            1,
            "{events:?}"
        );
        drop(events);
        quit(&r);
    }

    #[test]
    fn a_runtime_crash_after_ready_reports_a_vm_boot_failure() {
        let r = rig(|_| {}, |c| c.installed_runtime = Some(V.into()), true);
        wait_for(&r, "ready", |s| *s == ShellState::Ready);
        *r.die.lock().unwrap() = Some(ExitStatus::Code(137));
        wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        let events = r.events.lock().unwrap();
        assert!(
            events.iter().any(|e| {
                e.event == "desktop_setup_failed"
                    && e.properties["failed_stage"] == "vm_boot"
                    && e.properties["error_code"] == "runtime_crashed"
            }),
            "{events:?}"
        );
        drop(events);
        quit(&r);
    }

    #[test]
    fn the_remote_source_refuses_plain_http_in_a_release_build() {
        let e = remote("http://127.0.0.1:9", false).manifest().unwrap_err();
        assert_eq!(
            (e.stage, e.code.as_str()),
            (FailedStage::Download, "insecure_url")
        );
    }

    #[test]
    fn the_remote_source_reports_an_unreachable_server_as_network() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        drop(l);
        let e = remote(&format!("http://127.0.0.1:{port}"), true)
            .manifest()
            .unwrap_err();
        assert_eq!(
            (e.stage, e.code.as_str()),
            (FailedStage::Download, "network")
        );
    }

    #[test]
    fn the_remote_source_reports_an_html_captive_portal_as_network_portal() {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = l.accept().unwrap();
            let mut buf = [0u8; 1024];
            let _ = stream.read(&mut buf);
            let body = "<!doctype html><html><body>Sign in to Wi-Fi</body></html>";
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        });
        let e = remote(&format!("http://127.0.0.1:{port}"), true)
            .manifest()
            .unwrap_err();
        assert_eq!(
            (e.stage, e.code.as_str()),
            (FailedStage::Download, "network_portal")
        );
        assert!(e.detail.contains("HTML page"), "{}", e.detail);
        server.join().unwrap();
    }

    #[test]
    fn a_file_that_fails_its_check_is_deleted_and_never_renamed() {
        let dir = tempfile::tempdir().unwrap();
        let m = manifest::parse(crate::manifest::tests::sample(V).as_bytes(), V, "0.1.0").unwrap();
        let a = m.artifacts_for(crate::manifest::Platform::LinuxAmd64)[0].clone();
        let part = part_path(dir.path(), &a);
        fs::write(&part, b"not the runtime").unwrap();
        let e = remote("https://example.invalid", false)
            .verify(&a, &part, dir.path())
            .unwrap_err();
        assert_eq!(
            (e.stage, e.code.as_str()),
            (FailedStage::VerifySig, "size_mismatch")
        );
        assert!(!part.exists());
        assert!(!final_path(dir.path(), &a).exists());
    }

    #[test]
    fn a_verified_part_is_renamed_to_its_final_name() {
        let dir = tempfile::tempdir().unwrap();
        let body = b"runtime";
        let sha = hex::encode(<sha2::Sha256 as sha2::Digest>::digest(body));
        let m = manifest::parse(crate::manifest::tests::sample(V).as_bytes(), V, "0.1.0").unwrap();
        let mut a = m.artifacts_for(crate::manifest::Platform::LinuxAmd64)[0].clone();
        a.size = body.len() as u64;
        a.sha256 = sha;
        let part = part_path(dir.path(), &a);
        fs::write(&part, body).unwrap();
        let done = remote("https://example.invalid", false)
            .verify(&a, &part, dir.path())
            .unwrap();
        assert_eq!(done, final_path(dir.path(), &a));
        assert!(!part.exists());
        assert_eq!(fs::read(done).unwrap(), body);
    }
    #[test]
    fn verify_uses_the_download_digest_only_for_that_file() {
        let dir = tempfile::tempdir().unwrap();
        let body = b"runtime";
        let sha = hex::encode(<sha2::Sha256 as sha2::Digest>::digest(body));
        let m = manifest::parse(crate::manifest::tests::sample(V).as_bytes(), V, "0.1.0").unwrap();
        let mut a = m.artifacts_for(crate::manifest::Platform::LinuxAmd64)[0].clone();
        a.size = body.len() as u64;
        a.sha256 = sha;
        let part = part_path(dir.path(), &a);
        let src = remote("https://example.invalid", false);

        // A digest recorded for this part is trusted over the bytes, so a
        // wrong one fails although the file itself is fine.
        fs::write(&part, body).unwrap();
        *src.hashed.lock().unwrap() = Some((part.clone(), "0".repeat(64)));
        let e = src.verify(&a, &part, dir.path()).unwrap_err();
        assert_eq!(e.code, "sha256_mismatch");
        assert!(!part.exists());
        assert!(src.hashed.lock().unwrap().is_none(), "used up");

        // One recorded for another file is ignored, and the file is read.
        fs::write(&part, body).unwrap();
        *src.hashed.lock().unwrap() = Some((dir.path().join("other"), "0".repeat(64)));
        let done = src.verify(&a, &part, dir.path()).unwrap();
        assert_eq!(fs::read(done).unwrap(), body);
    }
}
