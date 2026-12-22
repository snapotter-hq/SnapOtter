//! Crash and error reports from the shell itself, for the failures that
//! happen while the engine isn't there to report them.
//!
//! A report is written to `reports/` first and sent by a worker thread, so a
//! crash, a missing network or a quit never loses it and never slows startup
//! or quit. Nothing is written or sent unless the analytics choice is on (see
//! `consent`), and a build without a Sentry address (every dev, test and dry
//! run build) installs nothing at all.
//!
//! What may go in a report: fixed words, codes, version numbers and
//! addresses. Never paths, file names, messages from the OS or log text.

pub mod consent;
pub mod crash;
pub mod event;
pub mod facts;
pub mod window;

use std::collections::{BTreeMap, VecDeque};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, TryLockError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::app::ShellLog;
use crate::config::{ConfigError, ShellConfig};
use crate::paths::Layout;
use crate::state::FailedStage;
use crate::telemetry::Direct;
use consent::Consent;
use event::{Context, Crumb, Failure, Image};
use facts::Facts;

const MAX_PER_LAUNCH: usize = 10;
const MAX_FILES: usize = 20;
const MAX_AGE_DAYS: u64 = 14;
const MAX_CRUMBS: usize = 64;
const DAY_MS: u64 = 24 * 60 * 60 * 1000;
const POLL: Duration = Duration::from_secs(10);
const FIRST_RETRY: Duration = Duration::from_secs(30);
const LONGEST_RETRY: Duration = Duration::from_secs(15 * 60);
const SEND_TIMEOUT: Duration = Duration::from_secs(15);
/// A restart moves the boot time by more than a clock correction does.
const BOOT_TOLERANCE_SECS: i64 = 120;
/// Libraries loaded with the window and the page are only there later.
const SECOND_LOOK: Duration = Duration::from_secs(30);

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

pub fn write_atomic(path: &Path, body: &[u8]) -> io::Result<()> {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    fs::write(&tmp, body)?;
    fs::rename(&tmp, path)
}

/// Where Sentry takes reports, from `https://<key>@<host>/<project>`.
#[derive(Clone, Debug, PartialEq)]
pub struct Dsn {
    url: String,
    key: String,
}

impl Dsn {
    pub fn parse(dsn: &str) -> Option<Self> {
        let (scheme, rest) = dsn.trim().split_once("://")?;
        let (key, rest) = rest.split_once('@')?;
        let (host, project) = rest.trim_end_matches('/').rsplit_once('/')?;
        let ok = matches!(scheme, "http" | "https")
            && !key.is_empty()
            && key.bytes().all(|b| b.is_ascii_alphanumeric())
            && !host.is_empty()
            && !project.is_empty()
            && project.bytes().all(|b| b.is_ascii_digit());
        ok.then(|| Self {
            url: format!("{scheme}://{host}/api/{project}/envelope/"),
            key: key.to_string(),
        })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct PostHog {
    pub host: String,
    pub key: String,
}

/// Where this build may send to. Empty in every build but a real release.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Sinks {
    pub sentry: Option<Dsn>,
    pub posthog: Option<PostHog>,
    pub environment: &'static str,
}

/// How the launch before this one ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PreviousExit {
    /// No earlier launch left a note, or the choice wasn't known to be on.
    None,
    Clean,
    Crash,
    /// Ended without a word: killed, or a crash nothing could record.
    Killed,
    Reboot,
    Update,
}

impl PreviousExit {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Clean => "clean",
            Self::Crash => "crash",
            Self::Killed => "killed",
            Self::Reboot => "reboot",
            Self::Update => "update",
        }
    }
}

/// Left on disk while the app runs, so the next launch can tell how this one
/// ended and what it was doing.
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Marker {
    clean: bool,
    boot_time: Option<i64>,
    facts: Facts,
    crumbs: Vec<Crumb>,
}

struct State {
    facts: Facts,
    crumbs: VecDeque<Crumb>,
    images: Vec<Image>,
    marker_dirty: bool,
    reported: usize,
    /// Reports to send, or an endpoint to ask.
    nudged: bool,
    exiting: bool,
    phase: &'static str,
    shutdown: bool,
}

struct Files {
    dir: PathBuf,
}

impl Files {
    fn marker(&self) -> PathBuf {
        self.dir.join("marker.json")
    }
    fn images(&self) -> PathBuf {
        self.dir.join("images.json")
    }
    fn crash(&self) -> PathBuf {
        self.dir.join("crash.bin")
    }
    fn panicked(&self) -> PathBuf {
        self.dir.join("panicked")
    }
    fn seen(&self) -> PathBuf {
        self.dir.join("seen.json")
    }

    fn reports(&self) -> Vec<PathBuf> {
        let Ok(entries) = fs::read_dir(&self.dir) else {
            return Vec::new();
        };
        let mut out: Vec<PathBuf> = entries
            .filter_map(|e| Some(e.ok()?.path()))
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("report-") && n.ends_with(".json"))
            })
            .collect();
        // The name starts with the time, so this is oldest first.
        out.sort();
        out
    }

    /// Everything but the open crash file, which is emptied instead.
    fn purge(&self) {
        for path in self.reports().into_iter().chain([
            self.marker(),
            self.images(),
            self.panicked(),
            self.seen(),
        ]) {
            let _ = fs::remove_file(path);
        }
        if fs::metadata(self.crash()).is_ok_and(|m| m.len() > 0) {
            crash::clear(&self.crash());
        }
    }
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

pub struct Start<'a> {
    pub dir: PathBuf,
    pub consent: Arc<Consent>,
    pub sinks: &'a Sinks,
    pub facts: Facts,
    /// An update was being installed when the last launch ended.
    pub update_pending: bool,
    pub log: Arc<ShellLog>,
}

pub struct Reporter {
    files: Files,
    consent: Arc<Consent>,
    dsn: Option<Dsn>,
    environment: &'static str,
    client: reqwest::blocking::Client,
    log: Arc<ShellLog>,
    state: Mutex<State>,
    wake: Condvar,
}

enum Sent {
    Done,
    Later(Option<Duration>),
}

impl Reporter {
    /// Reads what the last launch left and reports its crash. The worker
    /// starts separately, so a test can look at the files first.
    pub fn open(start: Start<'_>) -> (Arc<Self>, PreviousExit) {
        let files = Files { dir: start.dir };
        let on = start.consent.is_on();
        let previous: Option<Marker> = read_json(&files.marker());
        let record = crash::read(&files.crash());
        let boot_time = facts::boot_time();
        let exit = match &previous {
            _ if !on => PreviousExit::None,
            None => PreviousExit::None,
            Some(_) if record.is_some() || files.panicked().exists() => PreviousExit::Crash,
            Some(_) if start.update_pending => PreviousExit::Update,
            Some(m) if m.clean => PreviousExit::Clean,
            Some(m) => match (m.boot_time, boot_time) {
                (Some(a), Some(b)) if (a - b).abs() > BOOT_TOLERANCE_SECS => PreviousExit::Reboot,
                _ => PreviousExit::Killed,
            },
        };
        let old_images: Vec<Image> = read_json(&files.images()).unwrap_or_default();
        let reporter = Arc::new(Self {
            dsn: start.sinks.sentry.clone(),
            environment: start.sinks.environment,
            consent: start.consent,
            client: reqwest::blocking::Client::builder()
                .timeout(SEND_TIMEOUT)
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .expect("a reqwest client builds"),
            log: start.log,
            state: Mutex::new(State {
                facts: start.facts,
                crumbs: VecDeque::new(),
                images: Vec::new(),
                marker_dirty: true,
                reported: 0,
                nudged: true,
                exiting: false,
                phase: "",
                shutdown: false,
            }),
            wake: Condvar::new(),
            files,
        });
        if on {
            let _ = fs::create_dir_all(&reporter.files.dir);
            if let (Some(record), Some(marker)) = (&record, &previous) {
                reporter.report_crash(record, marker, &old_images);
            }
            let _ = fs::remove_file(reporter.files.panicked());
        } else {
            reporter.files.purge();
        }
        crash::clear_if_present(&reporter.files.crash());
        reporter.save_marker();
        (reporter, exit)
    }

    fn report_crash(&self, record: &crash::Record, marker: &Marker, images: &[Image]) {
        let first = record.frames.first().copied().unwrap_or(0);
        let mut failure = Failure::coded("native_crash", &record.name(), &[]);
        failure.level = "fatal";
        failure.value = format!("{} in {}", record.name(), event::relative(images, first));
        failure.repeat_key = format!("native|{}", failure.value);
        // Sentry groups a native crash by its stack.
        failure.fingerprint = None;
        failure.tags = vec![("signal_code", record.code.to_string())];
        failure.frames = record.frames.clone();
        self.write(&failure, &marker.facts, &marker.crumbs, images, 0);
    }

    /// The state, or None when a panicking thread may already hold it.
    fn state_now(&self) -> Option<MutexGuard<'_, State>> {
        let until = Instant::now() + Duration::from_millis(200);
        loop {
            match self.state.try_lock() {
                Ok(s) => return Some(s),
                Err(TryLockError::Poisoned(e)) => return Some(e.into_inner()),
                Err(TryLockError::WouldBlock) if Instant::now() < until => {
                    std::thread::sleep(Duration::from_millis(5));
                }
                Err(TryLockError::WouldBlock) => return None,
            }
        }
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Saves a report for the worker to send. Returns whether it was kept.
    pub fn report(&self, failure: Failure) -> bool {
        if self.dsn.is_none() || !self.consent.is_on() {
            return false;
        }
        let snapshot = self.state_now().map(|s| {
            let crumbs: Vec<Crumb> = s.crumbs.iter().cloned().collect();
            (s.facts.clone(), crumbs, s.images.clone(), s.reported)
        });
        let (facts, crumbs, images, reported) =
            snapshot.unwrap_or_else(|| (Facts::here(""), Vec::new(), Vec::new(), 0));
        self.write(&failure, &facts, &crumbs, &images, reported)
    }

    fn write(
        &self,
        failure: &Failure,
        facts: &Facts,
        crumbs: &[Crumb],
        images: &[Image],
        reported: usize,
    ) -> bool {
        if self.dsn.is_none() || !self.consent.is_on() || reported >= MAX_PER_LAUNCH {
            return false;
        }
        let at_ms = now_ms();
        let today = at_ms / DAY_MS;
        let mut seen: BTreeMap<String, u64> = read_json(&self.files.seen()).unwrap_or_default();
        seen.retain(|_, day| *day == today);
        if seen.contains_key(&failure.repeat_key) || self.files.reports().len() >= MAX_FILES {
            return false;
        }
        let id = uuid::Uuid::new_v4().simple().to_string();
        let body = event::build(
            &id,
            failure,
            &Context {
                facts,
                crumbs,
                images,
                environment: self.environment,
                instance_id: &self.consent.instance_id(),
                at_ms,
            },
        );
        let path = self.files.dir.join(format!("report-{at_ms:013}-{id}.json"));
        let _ = fs::create_dir_all(&self.files.dir);
        if write_atomic(&path, body.to_string().as_bytes()).is_err() {
            return false;
        }
        seen.insert(failure.repeat_key.clone(), today);
        if let Ok(body) = serde_json::to_vec(&seen) {
            let _ = write_atomic(&self.files.seen(), &body);
        }
        if let Some(mut s) = self.state_now() {
            s.reported += 1;
            s.nudged = true;
        }
        self.wake.notify_all();
        true
    }

    /// Adds a step to the trail that goes with every report. Fixed words and
    /// codes only.
    pub fn note(&self, category: &str, message: &str) {
        let Some(mut s) = self.state_now() else {
            return;
        };
        if s.crumbs.len() >= MAX_CRUMBS {
            s.crumbs.pop_front();
        }
        s.crumbs.push_back(Crumb {
            at: now_ms() as f64 / 1000.0,
            category: category.into(),
            message: message.into(),
        });
        s.marker_dirty = true;
        self.wake.notify_all();
    }

    pub fn with_facts(&self, change: impl FnOnce(&mut Facts)) {
        let mut s = self.lock();
        change(&mut s.facts);
        s.marker_dirty = true;
        self.wake.notify_all();
    }

    pub fn facts(&self) -> Facts {
        self.lock().facts.clone()
    }

    /// The engine came up or went away, or the choice changed.
    pub fn nudge(&self) {
        self.lock().nudged = true;
        self.wake.notify_all();
    }

    fn save_marker(&self) {
        let mut s = self.lock();
        s.marker_dirty = false;
        if s.exiting || !self.consent.is_on() {
            return;
        }
        let marker = Marker {
            clean: false,
            boot_time: facts::boot_time(),
            facts: s.facts.clone(),
            crumbs: s.crumbs.iter().cloned().collect(),
        };
        // Written under the lock, so a clean exit can't be overwritten.
        if let Ok(body) = serde_json::to_vec(&marker) {
            let _ = write_atomic(&self.files.marker(), &body);
        }
    }

    pub fn clean_exit(&self) {
        crash::set_enabled(false);
        let Some(mut s) = self.state_now() else {
            return;
        };
        s.exiting = true;
        if self.consent.is_on() {
            let _ = write_atomic(&self.files.marker(), br#"{"clean":true}"#);
        }
    }

    /// Remove SnapOtter Data finished: forget everything about before.
    pub fn reset(&self, instance_id: &str) {
        let mut s = self.lock();
        s.crumbs.clear();
        s.marker_dirty = true;
        s.nudged = true;
        self.files.purge();
        self.consent.after_reset(instance_id);
        drop(s);
        self.wake.notify_all();
    }

    /// Applies the current choice at once: an opt-out empties the folder.
    pub fn apply_choice(&self) {
        let on = self.consent.is_on();
        crash::set_enabled(on && self.dsn.is_some());
        if !on {
            self.files.purge();
        }
    }

    fn send(&self, dsn: &Dsn, path: &Path) -> Sent {
        let Ok(body) = fs::read(path) else {
            return Sent::Done;
        };
        let Some(id) = serde_json::from_slice::<serde_json::Value>(&body)
            .ok()
            .and_then(|v| v.get("event_id")?.as_str().map(str::to_string))
        else {
            return Sent::Done;
        };
        let mut envelope = format!(
            "{{\"event_id\":\"{id}\"}}\n{{\"type\":\"event\",\"length\":{}}}\n",
            body.len()
        )
        .into_bytes();
        envelope.extend_from_slice(&body);
        envelope.push(b'\n');
        let version = env!("CARGO_PKG_VERSION");
        let response = self
            .client
            .post(&dsn.url)
            .header(
                "X-Sentry-Auth",
                format!(
                    "Sentry sentry_version=7, sentry_key={}, sentry_client=snapotter-desktop/{version}",
                    dsn.key
                ),
            )
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-sentry-envelope",
            )
            .body(envelope)
            .send();
        match response {
            Ok(r) if r.status().is_success() || matches!(r.status().as_u16(), 400 | 413) => {
                Sent::Done
            }
            Ok(r) => Sent::Later(
                r.headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|v| v.to_str().ok()?.parse().ok())
                    .map(Duration::from_secs),
            ),
            Err(_) => Sent::Later(None),
        }
    }

    pub fn spawn(self: &Arc<Self>) {
        let worker = self.clone();
        let started = std::thread::Builder::new()
            .name("reports".into())
            .spawn(move || worker.run());
        if let Err(e) = started {
            self.log
                .line(&format!("starting the report worker failed: {e}"));
        }
    }

    fn run(&self) {
        let started = Instant::now();
        let mut looked = 0;
        let mut poll_at = Instant::now();
        let mut send_at = Instant::now();
        let mut backoff = FIRST_RETRY;
        loop {
            {
                let mut s = self.lock();
                if s.shutdown {
                    return;
                }
                if s.nudged {
                    s.nudged = false;
                    poll_at = Instant::now();
                }
            }
            let now = Instant::now();
            let mut current = true;
            if now >= poll_at {
                current = self.consent.refresh();
                poll_at = Instant::now() + POLL;
            }
            self.apply_choice();
            if self.consent.is_on() {
                if self.dsn.is_some()
                    && (looked == 0 || (looked == 1 && started.elapsed() >= SECOND_LOOK))
                {
                    looked += 1;
                    let images = crash::images();
                    if let Ok(body) = serde_json::to_vec(&images) {
                        let _ = write_atomic(&self.files.images(), &body);
                    }
                    self.lock().images = images;
                }
                if current && Instant::now() >= send_at {
                    match self.send_one() {
                        None => {}
                        Some(Sent::Done) => {
                            backoff = FIRST_RETRY;
                            continue;
                        }
                        Some(Sent::Later(wait)) => {
                            send_at = Instant::now() + wait.unwrap_or(backoff).min(LONGEST_RETRY);
                            backoff = (backoff * 2).min(LONGEST_RETRY);
                        }
                    }
                }
            }
            // Also clears the flag while the choice is off, when it writes
            // nothing.
            self.save_marker();
            let _ = self.wake.wait_timeout_while(self.lock(), POLL, |s| {
                !s.nudged && !s.shutdown && !s.marker_dirty
            });
        }
    }

    /// Sends the oldest report after asking the engine once more. None when
    /// there is nothing to send, or nothing may be sent now.
    fn send_one(&self) -> Option<Sent> {
        let dsn = self.dsn.as_ref()?;
        let path = self.files.reports().into_iter().next()?;
        let written_ms: u64 = path
            .file_name()?
            .to_str()?
            .split('-')
            .nth(1)?
            .parse()
            .unwrap_or(0);
        if now_ms().saturating_sub(written_ms) > MAX_AGE_DAYS * DAY_MS {
            let _ = fs::remove_file(&path);
            return Some(Sent::Done);
        }
        if !self.consent.refresh() {
            return None;
        }
        if !self.consent.is_on() {
            self.apply_choice();
            return None;
        }
        let sent = self.send(dsn, &path);
        if matches!(sent, Sent::Done) {
            let _ = fs::remove_file(&path);
        }
        Some(sent)
    }

    #[cfg(test)]
    fn stop(&self) {
        self.lock().shutdown = true;
        self.wake.notify_all();
    }
}

/// What the usage queue needs once the backend is known.
pub struct Launch {
    pub consent: Arc<Consent>,
    pub direct: Option<Direct>,
    pub first_run: bool,
    pub previous_exit: PreviousExit,
}

/// Works out the analytics choice and starts reporting, as early as the root
/// lock allows.
pub fn launch(
    layout: &Layout,
    cfg: &Result<ShellConfig, ConfigError>,
    engine_version: &str,
    log: &Arc<ShellLog>,
) -> Launch {
    let get = |name: &str| std::env::var(name).ok();
    let consent = Consent::open(
        layout.analytics_choice(),
        consent::kill_switch(&get),
        cfg.as_ref().ok().map(shell_says),
    );
    let sinks = crate::keys::report_sinks();
    let first_run = consent.first_run();
    let previous_exit = start(Start {
        dir: layout.reports(),
        consent: consent.clone(),
        sinks: &sinks,
        facts: Facts::here(engine_version),
        update_pending: layout.pending_update().exists(),
        log: log.clone(),
    });
    with_facts(|f| {
        f.webview_version = tauri::webview_version()
            .ok()
            .and_then(|v| facts::short(&v))
            .unwrap_or_default();
    });
    Launch {
        consent,
        direct: sinks.posthog.map(|posthog| Direct {
            posthog,
            facts: current_facts,
        }),
        first_run,
        previous_exit,
    }
}

fn shell_says(cfg: &ShellConfig) -> consent::ShellSays<'_> {
    consent::ShellSays {
        instance_id: &cfg.instance_id,
        first_boot: cfg.analytics_first_boot,
        lost: cfg.analytics_unknown || cfg.original_in_place,
        used_before: cfg.installed_runtime.is_some() || cfg.recovered.is_some(),
    }
}

pub fn current_facts() -> Facts {
    reporter().map(|r| r.facts()).unwrap_or_default()
}

static REPORTER: OnceLock<Arc<Reporter>> = OnceLock::new();

fn reporter() -> Option<&'static Arc<Reporter>> {
    REPORTER.get()
}

/// Opens the reports folder, installs the crash handlers and starts the
/// worker. Without a Sentry address it only keeps the consent copy current
/// and tells the launches apart.
pub fn start(start: Start<'_>) -> PreviousExit {
    let has_dsn = start.sinks.sentry.is_some();
    let log = start.log.clone();
    let (r, exit) = Reporter::open(start);
    if REPORTER.set(r.clone()).is_err() {
        return exit;
    }
    if has_dsn {
        let _ = fs::create_dir_all(&r.files.dir);
        if let Err(e) = crash::install(&r.files.crash()) {
            log.line(&format!("installing the crash handler failed: {e}"));
        }
        hook_panics();
    }
    r.apply_choice();
    r.spawn();
    exit
}

fn hook_panics() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if let Some(r) = reporter() {
            on_panic(r, info);
        }
        previous(info);
    }));
}

fn on_panic(r: &Reporter, info: &std::panic::PanicHookInfo<'_>) {
    let place = info.location().map_or("unknown".into(), |l| {
        format!("{}:{}", event::source_path(l.file()), l.line())
    });
    let payload = info.payload();
    let text = event::panic_text(
        payload.downcast_ref::<&'static str>().copied(),
        payload.downcast_ref::<String>().map(String::as_str),
    );
    let main = std::thread::current().name() == Some("main");
    let mut failure = Failure::coded("panic", "RustPanic", &[&place, &text]);
    failure.value = format!("{text} ({place})");
    failure.level = if main { "fatal" } else { "error" };
    failure.frames = crash::stack();
    r.report(failure);
    if main && r.consent.is_on() {
        let _ = fs::write(r.files.panicked(), b"");
    }
    // The abort that may follow is this same failure.
    crash::panic_recorded();
}

pub fn note(category: &str, message: &str) {
    if let Some(r) = reporter() {
        r.note(category, message);
    }
}

/// The shell's state changed. Progress repeats the same phase many times a
/// second, so only a change counts.
pub fn phase(name: &'static str) {
    let Some(r) = reporter() else { return };
    {
        let mut s = r.lock();
        if s.phase == name {
            return;
        }
        s.phase = name;
    }
    r.note("phase", name);
}

pub fn report(failure: Failure) {
    if let Some(r) = reporter() {
        r.report(failure);
    }
}

pub fn with_facts(change: impl FnOnce(&mut Facts)) {
    if let Some(r) = reporter() {
        r.with_facts(change);
    }
}

pub fn clean_exit() {
    if let Some(r) = reporter() {
        r.clean_exit();
    }
}

/// Remove SnapOtter Data finished and wrote a fresh shell.json.
pub fn reset(layout: &Layout) {
    let Some(r) = reporter() else { return };
    let id = read_json::<serde_json::Value>(&layout.shell_config())
        .and_then(|v| v.get("instance_id")?.as_str().map(str::to_string))
        .unwrap_or_default();
    r.reset(&id);
}

pub fn setup_answered(on: bool) {
    if let Some(r) = reporter() {
        r.consent.setup_answered(on);
        r.apply_choice();
    }
}

/// The engine came up: ask it for the setting now.
pub fn nudge() {
    if let Some(r) = reporter() {
        r.nudge();
    }
}

/// What to pass the engine: analytics off for its first start, and off for
/// good by the kill switch.
pub fn engine_analytics() -> (bool, bool) {
    reporter().map_or((false, false), |r| {
        (
            r.consent.choice() == consent::Choice::Off,
            r.consent.killed(),
        )
    })
}

/// Failures of the user's network, disk or their own choice, not of the app.
/// PostHog still counts them.
fn expected(code: &str) -> bool {
    matches!(
        code,
        "network"
            | "network_portal"
            | "cancelled"
            | "disk_full"
            | "disk_low"
            | "fleet_env_missing"
            | "no_runtime_source"
    )
}

/// Phrases worth a tag when the engine's log ends with one. Only the short
/// name on the right is ever sent.
const LOG_MARKERS: &[(&str, &str)] = &[
    ("JavaScript heap out of memory", "js_heap_oom"),
    ("Out of memory", "oom_killer"),
    ("Cannot allocate memory", "no_memory"),
    ("No space left on device", "disk_full"),
    ("ENOSPC", "disk_full"),
    ("EADDRINUSE", "port_in_use"),
    ("Address already in use", "port_in_use"),
    (
        "database files are incompatible",
        "postgres_version_mismatch",
    ),
    ("invalid checkpoint record", "postgres_damaged"),
    ("PANIC:", "postgres_panic"),
    (
        "Bad file format reading the append only file",
        "redis_damaged",
    ),
    ("Operation not permitted", "not_permitted"),
    ("ermission denied", "permission_denied"),
    ("ERR_MODULE_NOT_FOUND", "module_missing"),
    ("error while loading shared libraries", "library_missing"),
    ("Killed", "killed"),
];

fn log_marker(tail: &str) -> Option<&'static str> {
    LOG_MARKERS
        .iter()
        .find(|(text, _)| tail.contains(text))
        .map(|(_, name)| *name)
}

/// Setup or the engine failed. `detail` is only searched for numbers.
pub fn failure(stage: FailedStage, code: &str, detail: &str, runtime_log: &Path) {
    let Some(r) = reporter() else { return };
    r.report_failure(stage, code, detail, runtime_log);
}

impl Reporter {
    fn report_failure(&self, stage: FailedStage, code: &str, detail: &str, runtime_log: &Path) {
        let engine = matches!(stage, FailedStage::VmBoot | FailedStage::HealthTimeout);
        let stage = stage.as_str();
        let code = crate::telemetry::safe_code(code);
        self.note("failure", &format!("{stage} {code}"));
        if expected(&code) {
            return;
        }
        let (kind, title) = if engine {
            ("engine_failure", "EngineFailure")
        } else {
            ("setup_failure", "SetupFailure")
        };
        let host_os = Facts::here("").host_os;
        let mut failure = Failure::coded(kind, title, &[stage, &code, &host_os]);
        failure.value = format!("{stage}: {code}");
        failure.tags = vec![("stage", stage.into()), ("code", code)];
        failure.tags.extend(event::numbers_in(detail));
        if engine {
            let tail = crate::diagnostics::tail_lines(runtime_log, 200).join("\n");
            if let Some(name) = log_marker(&tail) {
                failure.tags.push(("log_marker", name.into()));
            }
        }
        self.report(failure);
    }
}

pub fn startup_failed(error: &dyn std::fmt::Display) {
    let mut failure = Failure::coded("startup", "StartupFailure", &["setup"]);
    failure.level = "fatal";
    failure.tags = event::numbers_in(&error.to_string());
    report(failure);
}

pub fn update_failed(action: &str) {
    report(Failure::coded("update_failure", "UpdateFailure", &[action]));
}

/// A process that draws the page died. `reason` is one of the caller's fixed
/// words.
pub fn webview_crashed(reason: &str) {
    note("webview", reason);
    report(Failure::coded("webview_crash", "WebViewCrash", &[reason]));
}

const PAGE_ERRORS: &[&str] = &[
    "Error",
    "TypeError",
    "RangeError",
    "ReferenceError",
    "SyntaxError",
    "UnhandledRejection",
];

/// An uncaught error on the shell's own pages (setup and problems).
pub fn page_error(name: &str, line: u32, column: u32) {
    let name = PAGE_ERRORS
        .iter()
        .find(|n| **n == name)
        .copied()
        .unwrap_or("Error");
    let place = format!("{line}:{column}");
    report(Failure::coded(
        "page_error",
        "ShellPageError",
        &[name, &place],
    ));
}

const HANG_LOOKS: u32 = 6;
const HANG_EVERY: Duration = Duration::from_secs(10);

/// Reports once when the window stops answering for about a minute.
/// `answers` checks once, waiting at most the time it's given.
pub fn watch_hangs(answers: impl Fn(Duration) -> bool + Send + 'static) {
    if reporter().is_none_or(|r| r.dsn.is_none()) {
        return;
    }
    let _ = std::thread::Builder::new()
        .name("hang-watch".into())
        .spawn(move || {
            let mut missed = 0;
            loop {
                let began = SystemTime::now();
                std::thread::sleep(HANG_EVERY);
                let ok = answers(HANG_EVERY);
                // The computer slept, so the time away says nothing.
                let slept = began.elapsed().map_or(true, |d| d > HANG_EVERY * 4);
                missed = if ok || slept { 0 } else { missed + 1 };
                if missed >= HANG_LOOKS {
                    report(Failure::coded("hang", "WindowHang", &["main_thread"]));
                    return;
                }
            }
        });
}

#[cfg(test)]
pub mod testing {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    /// A local HTTP server that answers every request the same way and keeps
    /// what it was sent.
    pub struct Stub {
        pub port: u16,
        seen: Arc<Mutex<Vec<String>>>,
    }

    impl Stub {
        pub fn start(status: u16, body: &str) -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            let seen = Arc::new(Mutex::new(Vec::new()));
            let (log, body) = (seen.clone(), body.to_string());
            std::thread::spawn(move || {
                for stream in listener.incoming() {
                    let Ok(mut stream) = stream else { return };
                    let mut buf = Vec::new();
                    let mut chunk = [0u8; 8192];
                    loop {
                        let Ok(n) = stream.read(&mut chunk) else {
                            break;
                        };
                        if n == 0 {
                            break;
                        }
                        buf.extend_from_slice(&chunk[..n]);
                        let text = String::from_utf8_lossy(&buf).to_string();
                        let Some(head) = text.find("\r\n\r\n") else {
                            continue;
                        };
                        let len = text[..head]
                            .lines()
                            .find_map(|l| {
                                l.to_ascii_lowercase()
                                    .strip_prefix("content-length:")
                                    .and_then(|v| v.trim().parse::<usize>().ok())
                            })
                            .unwrap_or(0);
                        if buf.len() >= head + 4 + len {
                            break;
                        }
                    }
                    log.lock()
                        .unwrap()
                        .push(String::from_utf8_lossy(&buf).to_string());
                    let _ = write!(
                        stream,
                        "HTTP/1.1 {status} X\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
                        body.len()
                    );
                }
            });
            Self { port, seen }
        }

        pub fn requests(&self) -> Vec<String> {
            self.seen.lock().unwrap().clone()
        }
    }

    pub fn wait_for(what: &str, pred: impl Fn() -> bool) {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
        while !pred() {
            assert!(
                std::time::Instant::now() < deadline,
                "timed out waiting for {what}"
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::testing::{wait_for, Stub};
    use super::*;
    use consent::{Choice, ShellSays};

    const ID: &str = "3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41";

    struct Rig {
        dir: tempfile::TempDir,
        sinks: Sinks,
    }

    impl Rig {
        fn new(port: u16) -> Self {
            Self {
                dir: tempfile::tempdir().unwrap(),
                sinks: Sinks {
                    sentry: Dsn::parse(&format!("http://abc123@127.0.0.1:{port}/42")),
                    posthog: None,
                    environment: "test",
                },
            }
        }

        fn choice_file(&self) -> PathBuf {
            self.dir.path().join("analytics-choice.json")
        }

        fn launch(&self) -> (Arc<Reporter>, PreviousExit) {
            let consent = Consent::open(
                self.choice_file(),
                false,
                Some(ShellSays {
                    instance_id: ID,
                    first_boot: None,
                    lost: false,
                    used_before: false,
                }),
            );
            self.launch_with(consent, false)
        }

        fn launch_with(
            &self,
            consent: Arc<Consent>,
            update_pending: bool,
        ) -> (Arc<Reporter>, PreviousExit) {
            Reporter::open(Start {
                dir: self.dir.path().join("reports"),
                consent,
                sinks: &self.sinks,
                facts: Facts::here("2.4.0-r1"),
                update_pending,
                log: Arc::new(ShellLog::open(&self.dir.path().join("shell.log"))),
            })
        }

        fn leave_crash(&self, r: &Reporter) {
            r.note("phase", "Starting");
            r.save_marker();
            let words: [u64; 5] = [0x534e_4150_4352_5348, 11, 1, 0x1010, 0x1020];
            let bytes: Vec<u8> = words.iter().flat_map(|w| w.to_ne_bytes()).collect();
            fs::write(r.files.crash(), bytes).unwrap();
        }

        fn everything_on_disk(&self) -> String {
            let mut out = String::new();
            for e in fs::read_dir(self.dir.path().join("reports"))
                .into_iter()
                .flatten()
            {
                out.push_str(&String::from_utf8_lossy(
                    &fs::read(e.unwrap().path()).unwrap_or_default(),
                ));
            }
            out
        }
    }

    fn body(request: &str) -> serde_json::Value {
        let envelope = request.split_once("\r\n\r\n").unwrap().1;
        serde_json::from_str(envelope.lines().nth(2).unwrap()).unwrap()
    }

    #[test]
    fn a_dsn_gives_the_envelope_address() {
        let d = Dsn::parse("https://abc123@o1.ingest.us.sentry.io/45").unwrap();
        assert_eq!(d.url, "https://o1.ingest.us.sentry.io/api/45/envelope/");
        assert_eq!(d.key, "abc123");
        for bad in [
            "",
            "https://o1.sentry.io/45",
            "https://a@h/x",
            "ftp://a@h/1",
        ] {
            assert_eq!(Dsn::parse(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_shell_json_that_lost_the_choice_says_so() {
        let mut cfg = ShellConfig::fresh();
        assert!(!shell_says(&cfg).lost && !shell_says(&cfg).used_before);
        cfg.analytics_unknown = true;
        assert!(shell_says(&cfg).lost);
        cfg = ShellConfig::fresh();
        cfg.original_in_place = true;
        assert!(shell_says(&cfg).lost);
        cfg = ShellConfig::fresh();
        cfg.recovered = Some("damaged".into());
        assert!(shell_says(&cfg).used_before);
    }

    #[test]
    fn a_setup_failure_with_no_engine_reaches_sentry_with_its_facts() {
        let sentry = Stub::start(200, "{}");
        let rig = Rig::new(sentry.port);
        let (r, exit) = rig.launch();
        assert_eq!(exit, PreviousExit::None);
        r.with_facts(|f| f.runtime_backend = "wsl2".into());
        r.report_failure(
            FailedStage::Extract,
            "io",
            "/home/alice/SnapOtter/rootfs: Permission denied (os error 13)",
            Path::new("/none"),
        );
        r.spawn();
        wait_for("the report", || !sentry.requests().is_empty());
        let request = &sentry.requests()[0];
        assert!(request.starts_with("POST /api/42/envelope/ "), "{request}");
        assert!(request.contains("sentry_key=abc123"));
        assert!(!request.contains("alice"), "{request}");
        let v = body(request);
        assert_eq!(v["exception"]["values"][0]["value"], "extract: io");
        assert_eq!(v["tags"]["os_error"], "13");
        assert_eq!(v["tags"]["runtime_backend"], "wsl2");
        assert_eq!(v["tags"]["engine_version"], "2.4.0-r1");
        assert_eq!(v["tags"]["instance_id"], ID);
        assert_eq!(v["environment"], "test");
        assert_eq!(v["breadcrumbs"]["values"][0]["message"], "extract io");
        wait_for("the sent file to go", || r.files.reports().is_empty());
        r.stop();
    }

    #[test]
    fn a_crash_is_reported_by_the_next_launch_with_the_old_trail() {
        let sentry = Stub::start(200, "{}");
        let rig = Rig::new(sentry.port);
        let (r, _) = rig.launch();
        rig.leave_crash(&r);
        let (r, exit) = rig.launch();
        assert_eq!(exit, PreviousExit::Crash);
        r.spawn();
        wait_for("the crash", || !sentry.requests().is_empty());
        let v = body(&sentry.requests()[0]);
        assert_eq!(v["tags"]["kind"], "native_crash");
        assert_eq!(v["level"], "fatal");
        assert_eq!(v["breadcrumbs"]["values"][0]["message"], "Starting");
        r.stop();
        // Told once.
        let (_, exit) = rig.launch();
        assert_eq!(exit, PreviousExit::Killed);
    }

    #[test]
    fn a_report_made_offline_is_sent_by_the_next_launch() {
        let rig = Rig::new(1);
        let (r, _) = rig.launch();
        r.report_failure(
            FailedStage::VmBoot,
            "runtime_exited",
            "Code(1)",
            Path::new("/none"),
        );
        assert!(matches!(r.send_one(), Some(Sent::Later(None))));
        assert_eq!(r.files.reports().len(), 1);

        let sentry = Stub::start(200, "{}");
        let again = Rig {
            sinks: Rig::new(sentry.port).sinks,
            dir: rig.dir,
        };
        let (r, _) = again.launch();
        assert!(matches!(r.send_one(), Some(Sent::Done)));
        assert_eq!(body(&sentry.requests()[0])["tags"]["exit_code"], "1");
        assert!(r.files.reports().is_empty());
    }

    #[test]
    fn an_opt_out_then_a_broken_engine_then_a_crash_sends_nothing() {
        let sentry = Stub::start(200, "{}");
        let rig = Rig::new(sentry.port);
        let (r, _) = rig.launch();
        // Something is already waiting when the user opts out.
        r.report_failure(FailedStage::Extract, "io", "", Path::new("/none"));
        assert_eq!(r.files.reports().len(), 1);
        let engine = Stub::start(200, r#"{"enabled":false,"instanceId":""}"#);
        r.consent.set_endpoint(engine.port, "tok");
        r.spawn();
        wait_for("the queue to be dropped", || r.files.reports().is_empty());
        r.stop();

        // The next engine never starts, and the app crashes twice.
        for _ in 0..2 {
            let (r, _) = rig.launch();
            assert_eq!(r.consent.choice(), Choice::Off);
            r.report_failure(
                FailedStage::VmBoot,
                "runtime_crashed",
                "",
                Path::new("/none"),
            );
            assert!(!r.report(Failure::coded("panic", "RustPanic", &["x"])));
            rig.leave_crash(&r);
            r.spawn();
            wait_for("the crash record to be dropped", || {
                crash::read(&r.files.crash()).is_none()
            });
            r.stop();
        }
        let (_, exit) = rig.launch();
        assert_eq!(exit, PreviousExit::None);
        assert!(sentry.requests().is_empty(), "{:?}", sentry.requests());
        assert_eq!(rig.everything_on_disk(), "");
    }

    #[test]
    fn nothing_is_kept_while_the_choice_is_unknown_or_killed() {
        let sentry = Stub::start(200, "{}");
        for killed in [false, true] {
            let rig = Rig::new(sentry.port);
            let consent = Consent::open(rig.choice_file(), killed, None);
            let (r, _) = rig.launch_with(consent, false);
            assert!(!r.report(Failure::coded("panic", "RustPanic", &["x"])));
            r.note("phase", "Starting");
            r.save_marker();
            assert!(r.send_one().is_none());
            assert_eq!(rig.everything_on_disk(), "");
        }
        assert!(sentry.requests().is_empty());
    }

    #[test]
    fn an_engine_that_is_up_but_silent_holds_the_report_back() {
        let sentry = Stub::start(200, "{}");
        let rig = Rig::new(sentry.port);
        let (r, _) = rig.launch();
        r.report(Failure::coded("panic", "RustPanic", &["x"]));
        r.consent.set_endpoint(1, "tok");
        assert!(r.send_one().is_none());
        assert_eq!(r.files.reports().len(), 1);
        assert!(sentry.requests().is_empty());
    }

    #[test]
    fn a_crash_loop_cannot_flood_sentry() {
        let rig = Rig::new(1);
        // The same crash on 50 launches is one report a day.
        for _ in 0..50 {
            let (r, _) = rig.launch();
            rig.leave_crash(&r);
        }
        let (r, _) = rig.launch();
        assert_eq!(r.files.reports().len(), 1);
        // A launch that fails 50 different ways stops at the limit, and many
        // such launches stop at the folder's.
        for n in 0..50 {
            r.report(Failure::coded("page_error", "E", &[&n.to_string()]));
        }
        assert!(r.files.reports().len() <= 1 + MAX_PER_LAUNCH);
        for launch in 0..5 {
            let (r, _) = rig.launch();
            for n in 0..50 {
                r.report(Failure::coded(
                    "page_error",
                    "E",
                    &[&format!("{launch}-{n}")],
                ));
            }
        }
        assert_eq!(r.files.reports().len(), MAX_FILES);
    }

    #[test]
    fn an_old_report_is_dropped_and_a_busy_sentry_is_left_alone() {
        let sentry = Stub::start(429, "{}");
        let rig = Rig::new(sentry.port);
        let (r, _) = rig.launch();
        fs::write(
            r.files.dir.join("report-1000000000000-old.json"),
            r#"{"event_id":"old"}"#,
        )
        .unwrap();
        assert!(matches!(r.send_one(), Some(Sent::Done)));
        assert!(sentry.requests().is_empty());
        r.report(Failure::coded("page_error", "E", &["x"]));
        assert!(matches!(r.send_one(), Some(Sent::Later(_))));
        assert_eq!(r.files.reports().len(), 1);
    }

    #[test]
    fn each_way_of_ending_is_told_apart() {
        let rig = Rig::new(1);
        let (r, _) = rig.launch();
        r.clean_exit();
        // A late trail write can't undo a clean exit.
        r.note("phase", "Stopped");
        r.save_marker();
        let (_, exit) = rig.launch();
        assert_eq!(exit, PreviousExit::Clean);
        let (r, exit) = rig.launch();
        assert_eq!(exit, PreviousExit::Killed);
        fs::write(r.files.marker(), r#"{"boot_time":1000}"#).unwrap();
        let (r, exit) = rig.launch();
        assert_eq!(exit, PreviousExit::Reboot);
        let (r2, exit) = rig.launch_with(r.consent.clone(), true);
        assert_eq!(exit, PreviousExit::Update);
        fs::write(r2.files.panicked(), "").unwrap();
        let (_, exit) = rig.launch();
        assert_eq!(exit, PreviousExit::Crash);
    }

    #[test]
    fn expected_failures_are_only_a_step_in_the_trail() {
        let rig = Rig::new(1);
        let (r, _) = rig.launch();
        for code in ["network", "disk_full", "cancelled"] {
            r.report_failure(FailedStage::Download, code, "", Path::new("/none"));
        }
        assert!(r.files.reports().is_empty());
        assert_eq!(r.lock().crumbs.len(), 3);
    }

    #[test]
    fn an_engine_log_gives_a_name_and_no_text() {
        let rig = Rig::new(1);
        let (r, _) = rig.launch();
        let log = rig.dir.path().join("runtime.log");
        fs::write(
            &log,
            "reading /home/alice/tax.pdf\nFATAL ERROR: JavaScript heap out of memory\n",
        )
        .unwrap();
        r.report_failure(FailedStage::VmBoot, "runtime_exited", "Code(134)", &log);
        let text = fs::read_to_string(&r.files.reports()[0]).unwrap();
        assert!(text.contains("js_heap_oom"));
        assert!(!text.contains("alice"));
        assert!(!text.contains("FATAL"));
    }

    #[test]
    fn a_panic_report_holds_no_home_directory() {
        let sentry = Stub::start(200, "{}");
        let rig = Rig::new(sentry.port);
        let (r, _) = rig.launch();
        r.lock().images = crash::images();
        let hooked = r.clone();
        // The panic hook is the process's own, so the test calls the code
        // behind it with a real panic's facts from a thread it owns.
        let _guard = PANIC_TEST.lock().unwrap_or_else(|e| e.into_inner());
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            if std::thread::current().name() == Some("panics-on-purpose") {
                on_panic(&hooked, info);
            }
        }));
        let _ = std::thread::Builder::new()
            .name("panics-on-purpose".into())
            .spawn(|| {
                let missing = fs::read("/Users/alice/Documents/tax return.pdf");
                missing.unwrap();
            })
            .unwrap()
            .join();
        std::panic::set_hook(previous);
        assert!(matches!(r.send_one(), Some(Sent::Done)));
        let request = &sentry.requests()[0];
        let v = body(request);
        let value = v["exception"]["values"][0]["value"].as_str().unwrap();
        assert!(value.contains("os error"), "{value}");
        assert!(value.contains("mod.rs:"), "{value}");
        assert!(v["exception"]["values"][0]["stacktrace"]["frames"]
            .as_array()
            .is_some_and(|f| f.len() > 2));
        for personal in ["alice", "tax return", "/Users/", "/home/", "C:\\\\"] {
            assert!(!request.contains(personal), "{personal}: {request}");
        }
        if let Some(home) = std::env::var_os("HOME") {
            let home = home.to_string_lossy().to_string();
            assert!(home.len() < 3 || !request.contains(&home));
        }
    }

    static PANIC_TEST: Mutex<()> = Mutex::new(());

    #[test]
    fn a_reset_forgets_the_reports_and_the_trail() {
        let rig = Rig::new(1);
        let (r, _) = rig.launch();
        r.report(Failure::coded("page_error", "E", &["x"]));
        r.note("phase", "Ready");
        r.reset("9a1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d99");
        assert_eq!(rig.everything_on_disk(), "");
        assert!(r.lock().crumbs.is_empty());
        assert_eq!(
            r.consent.instance_id(),
            "9a1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d99"
        );
    }
}
