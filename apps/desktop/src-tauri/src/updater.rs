//! Shell updates through tauri-plugin-updater (spec 5.2 steps 1 and 6).
//!
//! - The release pipeline writes `latest.json` with Tauri's `platforms`
//!   entries (scripts/desktop/desktop-release.mjs) and signs every updater
//!   bundle with the release key, bound to its version (sign-release.sh).
//!   The check is a plain GET of that file with no identifiers.
//! - Trust comes from docker/desktop/release-keys.json, which build.rs bakes
//!   into RELEASE_KEYS only for a release build (SNAPOTTER_RELEASE_BUILD=1),
//!   and the endpoint it bakes alongside it. The plugin verifies with one key,
//!   so the shell reads the key id the update's signature names and hands the
//!   plugin that key, current or next. Any other signer is refused.
//!   tauri.conf.json's `plugins.updater.pubkey` is empty on purpose: nothing
//!   uses it, and an empty key verifies nothing. `requireSignedVersion` is on
//!   there.
//! - A test build has no release keys or endpoint baked in, so it never
//!   checks: there would be nothing to verify against. A manual check says
//!   updates are off. Debug builds can point at a local endpoint and add a
//!   test key through SNAPOTTER_DEV_UPDATE_ENDPOINT and
//!   SNAPOTTER_DEV_UPDATE_PUBKEY.
//! - Automatic checks are their own setting (shell.json `check_updates`), on
//!   by default and independent of analytics: a minute after launch, then
//!   once a day. Their failures are only logged.
//! - A new version shows as a card over the page (update_pill.rs), not as a
//!   dialog: update, then the download's progress, then restart. Later puts
//!   the card away until the next launch or the next version, and the menu's
//!   check item brings it back. During a download it only puts the card away:
//!   the download goes on and the card returns when it is done. Only answers to a manual check and the
//!   questions around a restart are dialogs.
//! - Nothing downloads or installs without a press of the card's button, and
//!   if the runtime is busy the user is asked again before the restart. The
//!   running app and its runtime aren't touched until then.
//! - A `.deb` install needs root, so the system asks for the password and apt
//!   installs the verified package (backend::linux::deb_update) before anything
//!   stops. If that fails the card links to the download page instead. A dev
//!   build (no install format) installs nothing.
//! - Test builds point the updater at a local `latest.json` signed with a
//!   throwaway key: `SNAPOTTER_TEST_UPDATE_ENDPOINT` and
//!   `SNAPOTTER_TEST_UPDATE_PUBKEY` in a `fleet-test` build (debug or release
//!   profile), `SNAPOTTER_DEV_UPDATE_*` in another debug build. A
//!   `fleet-test` build also takes `SNAPOTTER_TEST_UPDATE_ACCEPT=1`, which
//!   presses the card's button by itself. Release builds read none of them.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use tauri::{AppHandle, Manager, Url};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::app::ShellLog;
use crate::backend::InstallFormat;
use crate::commands::{AppState, NativeStrings, UpdateStrings};
use crate::manifest;
use crate::menu::Menus;
use crate::quit_flow::UpdateRestart;
use crate::telemetry::{Telemetry, TelemetryEvent};
use crate::update_pill::{Action, Card, Click, Progress, Source, UpdatePill};

/// The pending-update marker the next launch reads to confirm whether the
/// previous process's install attempt changed the shell version.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PendingUpdate {
    Missing,
    Empty,
    Corrupt,
    Version(String),
}

/// Classify the marker file read. Any byte content that is not a usable
/// version is corrupt, and a read error other than NotFound is corrupt too, so
/// the marker is always removed and reported once instead of retrying forever.
pub fn parse_pending_update(read: Result<Vec<u8>, std::io::Error>) -> PendingUpdate {
    match read {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => PendingUpdate::Missing,
        Err(_) => PendingUpdate::Corrupt,
        Ok(bytes) => match String::from_utf8(bytes) {
            Ok(text) => {
                let trimmed = text.trim();
                if trimmed.is_empty() {
                    PendingUpdate::Empty
                } else {
                    PendingUpdate::Version(trimmed.to_string())
                }
            }
            Err(_) => PendingUpdate::Corrupt,
        },
    }
}

/// The launch-time telemetry event for a pending-update marker, if any.
pub fn pending_update_event(
    update: &PendingUpdate,
    current_version: &str,
) -> Option<TelemetryEvent> {
    match update {
        PendingUpdate::Missing => None,
        PendingUpdate::Empty | PendingUpdate::Corrupt => {
            Some(TelemetryEvent::update_action("install_failed", None))
        }
        PendingUpdate::Version(version) => {
            let action = if version == current_version {
                "install_completed"
            } else {
                "install_failed"
            };
            Some(TelemetryEvent::update_action(action, Some(version)))
        }
    }
}

fn record_download_result(ok: bool, version: &str, report: &dyn Fn(TelemetryEvent)) {
    report(TelemetryEvent::update_action(
        if ok {
            "download_completed"
        } else {
            "download_failed"
        },
        Some(version),
    ));
}

fn record_install_started(
    version: &str,
    mark: &dyn Fn(Option<&str>),
    report: &dyn Fn(TelemetryEvent),
) {
    mark(Some(version));
    report(TelemetryEvent::update_action(
        "install_started",
        Some(version),
    ));
}

fn record_install_result(
    ok: bool,
    version: &str,
    mark: &dyn Fn(Option<&str>),
    report: &dyn Fn(TelemetryEvent),
) {
    if !ok {
        mark(None);
        report(TelemetryEvent::update_action(
            "install_failed",
            Some(version),
        ));
    }
}

/// The release endpoint build.rs bakes into a release build; empty in a test
/// build. `release_rules::RELEASE_UPDATE_ENDPOINT` is the release value.
pub const ENDPOINT: &str = crate::keys::RELEASE_UPDATE_ENDPOINT;
/// Where a `.deb` user gets the new version.
pub const DOWNLOAD_PAGE: &str = "https://snapotter.com/download";
/// Long enough after launch not to compete with the runtime's start.
pub const FIRST_CHECK_AFTER: Duration = Duration::from_secs(60);
pub const CHECK_EVERY: Duration = Duration::from_secs(24 * 60 * 60);
/// The longest the thread sleeps between looks at the clock, so a laptop
/// that slept through the due time checks soon after it wakes.
const MAX_SLEEP: Duration = Duration::from_secs(60 * 60);
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// A download that stalls this long fails instead of hanging the thread.
const READ_TIMEOUT: Duration = Duration::from_secs(60);
/// How often a download redraws its progress.
const PROGRESS_EVERY: Duration = Duration::from_millis(250);

/// What this install can do with a newer version.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HowToApply {
    /// Download, install and restart (dmg's .app, NSIS, AppImage).
    Install,
    /// The same, but the system asks for a password and apt installs it (.deb).
    InstallDeb,
    /// Say it's there and link to the download page: a .deb whose install
    /// already failed in this run.
    Link,
    /// A dev build: nothing to replace.
    NotInThisBuild,
}

pub fn how_to_apply(format: Option<InstallFormat>) -> HowToApply {
    match format {
        Some(InstallFormat::Dmg | InstallFormat::ExeNsis | InstallFormat::AppImage) => {
            HowToApply::Install
        }
        Some(InstallFormat::Deb) => HowToApply::InstallDeb,
        None => HowToApply::NotInThisBuild,
    }
}

/// Where to look and which keys to trust.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UpdateSource {
    pub endpoint: String,
    /// Baked release current and next keys, then any test key from the
    /// build's allowed override; empty in a test build without one.
    pub keys: Vec<String>,
}

/// Environment variable names for a local update endpoint and an extra
/// trusted key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct OverrideVars {
    pub endpoint: &'static str,
    pub pubkey: &'static str,
}

/// Fleet-test builds, debug or release profile, read these. The code that
/// names them exists only with the `fleet-test` feature, which release builds
/// refuse.
#[cfg(feature = "fleet-test")]
pub const TEST_UPDATE_OVERRIDES: OverrideVars = OverrideVars {
    endpoint: "SNAPOTTER_TEST_UPDATE_ENDPOINT",
    pubkey: "SNAPOTTER_TEST_UPDATE_PUBKEY",
};

/// Other debug builds read these for a manual end-to-end test. Release builds
/// never compile this pair.
#[cfg(all(debug_assertions, not(feature = "fleet-test")))]
const DEV_UPDATE_OVERRIDES: OverrideVars = OverrideVars {
    endpoint: "SNAPOTTER_DEV_UPDATE_ENDPOINT",
    pubkey: "SNAPOTTER_DEV_UPDATE_PUBKEY",
};

/// The release values, plus optional local overrides for an end-to-end test:
/// `overrides.endpoint` replaces the endpoint and `overrides.pubkey` adds a
/// trusted key. None keeps only the baked values.
pub fn source_from(
    get: &dyn Fn(&str) -> Option<String>,
    release_endpoint: &str,
    release_keys: &[&str],
    overrides: Option<OverrideVars>,
) -> UpdateSource {
    let mut src = UpdateSource {
        endpoint: release_endpoint.to_string(),
        keys: release_keys.iter().map(|k| k.to_string()).collect(),
    };
    if let Some(vars) = overrides {
        let value = |name: &str| {
            get(name)
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        if let Some(endpoint) = value(vars.endpoint) {
            src.endpoint = endpoint;
        }
        if let Some(key) = value(vars.pubkey) {
            src.keys.push(key);
        }
    }
    src
}

/// This build's source: release values plus only the overrides it may read.
/// A fleet-test build reads SNAPOTTER_TEST_UPDATE_* in both profiles, another
/// debug build reads SNAPOTTER_DEV_UPDATE_*, and another release build reads
/// nothing.
fn update_source_from(get: &dyn Fn(&str) -> Option<String>) -> UpdateSource {
    #[cfg(feature = "fleet-test")]
    let overrides = Some(TEST_UPDATE_OVERRIDES);
    #[cfg(all(not(feature = "fleet-test"), debug_assertions))]
    let overrides = Some(DEV_UPDATE_OVERRIDES);
    #[cfg(all(not(feature = "fleet-test"), not(debug_assertions)))]
    let overrides = None;
    source_from(get, ENDPOINT, crate::keys::RELEASE_KEYS, overrides)
}

pub fn update_source() -> UpdateSource {
    update_source_from(&|name| std::env::var(name).ok())
}

/// Which trusted key made `signature` (an index into `keys`), by the key id
/// the signature names. The plugin then checks the signature with it.
pub fn key_for(signature: &str, keys: &[String]) -> Result<usize, String> {
    let id = manifest::signature_key_id(signature).map_err(|e| e.detail)?;
    for (i, key) in keys.iter().enumerate() {
        // A malformed trusted key fails closed, as the runtime manifest does.
        let kid =
            manifest::public_key_id(key).map_err(|e| format!("trusted key {i}: {}", e.detail))?;
        if kid == id {
            return Ok(i);
        }
    }
    Err(format!(
        "the update is signed by unknown key {}",
        hex::encode(id)
    ))
}

/// When the automatic checks run: FIRST_CHECK_AFTER after launch, then
/// CHECK_EVERY after the last check of either kind. Wall-clock time, so a
/// computer that slept counts the night.
pub struct Schedule {
    started: SystemTime,
    last: Option<SystemTime>,
}

impl Schedule {
    pub fn new(started: SystemTime) -> Self {
        Self {
            started,
            last: None,
        }
    }

    pub fn checked(&mut self, at: SystemTime) {
        self.last = Some(at);
    }

    fn due_at(&self) -> SystemTime {
        match self.last {
            None => self.started + FIRST_CHECK_AFTER,
            Some(last) => last + CHECK_EVERY,
        }
    }

    /// How long to sleep before looking again; zero when a check is due.
    pub fn wait(&mut self, now: SystemTime) -> Duration {
        // A clock set back would otherwise push the next check out by as
        // much as it moved.
        if self.last.is_some_and(|l| l > now) {
            self.last = Some(now);
        }
        self.due_at()
            .duration_since(now)
            .unwrap_or(Duration::ZERO)
            .min(MAX_SLEEP)
    }
}

/// Whether to show the offer for `version`. An automatic check doesn't ask
/// again about a version the user already put off this session; a manual
/// one always asks.
pub fn should_offer(manual: bool, version: &str, put_off: Option<&str>) -> bool {
    manual || put_off != Some(version)
}

/// Whether the restart needs the user's say-so first: the runtime is doing
/// something, or the shell couldn't tell.
pub fn ask_before_restart(busy: &Result<bool, String>) -> bool {
    !matches!(busy, Ok(false))
}

/// Whether the install-failure error dialog runs. A waiting Apple event quit
/// skips it so the queued AppKit reply is not held up by a modal dialog.
fn show_install_failure_dialog(outcome: UpdateRestart) -> bool {
    matches!(outcome, UpdateRestart::Relaunch)
}

/// The cards this updater shows. The names are also what the page's card
/// carries in `data-kind`.
const OFFERED: &str = "offered";
const DOWNLOADING: &str = "downloading";
const READY: &str = "ready";
const INSTALLING: &str = "installing";
const FAILED: &str = "failed";

/// What a press of the card's button does next.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Step {
    Download,
    /// Ask again for the newest version, then download that.
    FindAndDownload,
    Restart,
    OpenDownloadPage,
    PutOff,
}

/// `current` is the card the updater is on now. A press meant for an earlier
/// card (a double click, or one made while a download ran) does nothing.
fn step_for(click: Click, current: Option<&str>, how: HowToApply) -> Option<Step> {
    if current != Some(click.kind) {
        return None;
    }
    match (click.action, click.kind) {
        (Action::Later, _) => Some(Step::PutOff),
        (Action::Primary, OFFERED) => match how {
            HowToApply::Install | HowToApply::InstallDeb => Some(Step::Download),
            HowToApply::Link => Some(Step::OpenDownloadPage),
            HowToApply::NotInThisBuild => None,
        },
        (Action::Primary, READY) => Some(Step::Restart),
        (Action::Primary, FAILED) => Some(Step::FindAndDownload),
        (Action::Primary, _) => None,
    }
}

/// How big the download is, from the additions desktop-release.mjs makes to
/// `latest.json`: the bundle's own `size`, and the runtime that release
/// needs. Neither is signed, so they are only ever shown.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Sizes {
    shell: Option<u64>,
    /// Set only when the new version has to fetch another runtime.
    runtime: Option<u64>,
}

fn sizes(latest: &serde_json::Value, url: &str, os: &str, runtime_now: &str) -> Sizes {
    let shell = latest["platforms"]
        .as_object()
        .into_iter()
        .flat_map(|p| p.values())
        .find(|p| p["url"] == url)
        .and_then(|p| p["size"].as_u64())
        .filter(|n| *n > 0);
    let runtime = &latest["runtime"];
    let runtime = runtime["version"]
        .as_str()
        .filter(|v| *v != runtime_now)
        .and_then(|_| runtime["sizes"][os].as_u64())
        .filter(|n| *n > 0);
    Sizes { shell, runtime }
}

/// A size inside a card's sentence. In a right-to-left sentence "96 MB" would
/// read "MB 96" without the Unicode isolate marks around it.
pub(crate) fn card_size(n: &NativeStrings, bytes: u64) -> String {
    let size = n.format_size(bytes);
    if n.dir == "rtl" {
        format!("\u{2068}{size}\u{2069}")
    } else {
        size
    }
}

fn offer_card(
    n: &NativeStrings,
    how: HowToApply,
    version: &str,
    current: &str,
    sizes: Sizes,
) -> Card {
    let t = &n.update;
    let (detail, primary) = if how == HowToApply::Link {
        (
            Some(UpdateStrings::fill(&t.deb_body, version, current)),
            t.open_downloads.clone(),
        )
    } else {
        let detail = sizes.shell.map(|shell| {
            let template = match sizes.runtime {
                Some(_) => &t.download_size_runtime,
                None => &t.download_size,
            };
            template
                .replace("{size}", &card_size(n, shell))
                .replace("{runtime}", &card_size(n, sizes.runtime.unwrap_or(0)))
        });
        (detail, UpdateStrings::fill(&t.update_to, version, current))
    };
    Card {
        // The link only takes over once an install here has failed.
        title: match how {
            HowToApply::Link => t.failed_title.clone(),
            _ => t.available_title.clone(),
        },
        detail,
        progress: Progress::None,
        primary: Some(primary),
        later: Some(t.later.clone()),
    }
}

fn download_card(n: &NativeStrings, done: u64, total: Option<u64>) -> Card {
    let total = total.filter(|t| *t > 0);
    Card {
        title: n.update.downloading.clone(),
        detail: total.map(|total| {
            n.update
                .progress
                .replace("{done}", &card_size(n, done.min(total)))
                .replace("{total}", &card_size(n, total))
        }),
        progress: total.map_or(Progress::Busy, |total| {
            Progress::Value((done as f64 / total as f64).min(1.0))
        }),
        // Puts the card away; the download goes on (update_pill.rs).
        later: Some(n.update.later.clone()),
        ..Card::default()
    }
}

fn ready_card(n: &NativeStrings, version: &str) -> Card {
    Card {
        title: UpdateStrings::fill(&n.update.ready_title, version, ""),
        primary: Some(n.update.restart_to_update.clone()),
        later: Some(n.update.later.clone()),
        ..Card::default()
    }
}

fn installing_card(n: &NativeStrings) -> Card {
    Card {
        title: n.update.installing.clone(),
        progress: Progress::Busy,
        ..Card::default()
    }
}

fn failed_card(n: &NativeStrings) -> Card {
    Card {
        title: n.update.failed_title.clone(),
        detail: Some(n.update.download_failed_body.clone()),
        primary: Some(n.update.retry.clone()),
        later: Some(n.update.later.clone()),
        ..Card::default()
    }
}

/// Whether this run presses the card's button by itself, for update tests
/// that have no one to click. Only the presses are automatic: what was found
/// is still verified the same way.
#[cfg(feature = "fleet-test")]
fn accepts_by_itself() -> bool {
    std::env::var("SNAPOTTER_TEST_UPDATE_ACCEPT").is_ok_and(|v| v == "1")
}
#[cfg(not(feature = "fleet-test"))]
fn accepts_by_itself() -> bool {
    false
}

pub enum Request {
    Check {
        manual: bool,
    },
    /// A press of the update card's button.
    Click(Click),
    /// "Check for Updates Automatically" changed: look at the schedule again.
    SettingChanged,
}

/// Writes or clears the pending-update marker the next launch reads to report
/// install_completed vs install_failed.
pub type MarkUpdatePending = Box<dyn Fn(Option<&str>) + Send>;

/// What the updater needs from the rest of the app (app.rs).
pub struct Host {
    /// Whether the runtime is doing anything a restart would cut short.
    pub busy: Box<dyn Fn() -> Result<bool, String> + Send>,
    /// Stops the runtime the way Quit does, without exiting. False when a
    /// quit is already under way, so there's nothing left to update.
    pub stop_runtime: Box<dyn Fn() -> bool + Send>,
    pub telemetry: Arc<Telemetry>,
    pub mark_update_pending: MarkUpdatePending,
    pub log: Arc<ShellLog>,
}

/// The app's handle on the updater thread, kept in Tauri's state.
pub struct Updates {
    tx: Mutex<Sender<Request>>,
    pub auto: Arc<AtomicBool>,
}

impl Updates {
    pub fn request(&self, r: Request) {
        let _ = self.tx.lock().unwrap().send(r);
    }
}

/// Automatic checks run only when the setting is on and there is at least one
/// key to verify with.
pub fn automatic_checks_active(setting: bool, has_keys: bool) -> bool {
    setting && has_keys
}

/// Starts the updater thread and returns its handle.
pub fn start(
    app: AppHandle,
    source: UpdateSource,
    how: HowToApply,
    auto: bool,
    host: Host,
) -> std::io::Result<Updates> {
    let (tx, rx) = mpsc::channel();
    let auto = Arc::new(AtomicBool::new(auto));
    let clicks = Mutex::new(tx.clone());
    app.state::<UpdatePill>()
        .on_click(Source::Shell, move |click| {
            let _ = clicks.lock().unwrap().send(Request::Click(click));
        });
    host.log.line(&format!(
        "updates: {} keys, {:?}, automatic checks {}",
        source.keys.len(),
        how,
        if automatic_checks_active(auto.load(Ordering::SeqCst), !source.keys.is_empty()) {
            "on"
        } else {
            "off"
        }
    ));
    let worker = Worker {
        app,
        source,
        how,
        auto: auto.clone(),
        host,
        put_off: None,
        stage: Stage::Idle,
    };
    std::thread::Builder::new()
        .name("updater".into())
        .spawn(move || worker.run(rx))?;
    Ok(Updates {
        tx: Mutex::new(tx),
        auto,
    })
}

struct Worker {
    app: AppHandle,
    source: UpdateSource,
    how: HowToApply,
    auto: Arc<AtomicBool>,
    host: Host,
    put_off: Option<String>,
    stage: Stage,
}

/// How far this run got with a newer version.
enum Stage {
    Idle,
    Offered(Box<Update>),
    /// Downloaded and verified. Kept after Later, so coming back to it
    /// doesn't download again.
    Ready(Box<Update>, Vec<u8>),
    /// The download failed; trying again asks for the newest version first.
    Failed(String),
}

impl Stage {
    fn kind(&self) -> Option<&'static str> {
        match self {
            Stage::Idle => None,
            Stage::Offered(_) => Some(OFFERED),
            Stage::Ready(..) => Some(READY),
            Stage::Failed(_) => Some(FAILED),
        }
    }

    fn version(&self) -> Option<&str> {
        match self {
            Stage::Idle => None,
            Stage::Offered(u) | Stage::Ready(u, _) => Some(&u.version),
            Stage::Failed(v) => Some(v),
        }
    }
}

enum Answer {
    Yes,
    No,
}

/// Asks a native yes or no question. Not for the main thread.
fn ask(app: &AppHandle, title: &str, body: &str, yes: &str, no: &str) -> Answer {
    let ok = app
        .dialog()
        .message(body)
        .title(title)
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom(yes.into(), no.into()))
        .blocking_show();
    if ok {
        Answer::Yes
    } else {
        Answer::No
    }
}

/// Whether a restart may go ahead: yes when the runtime is idle, otherwise
/// (busy, or the shell couldn't tell) only if the user agrees. Not for the
/// main thread.
pub(crate) fn confirm_restart(app: &AppHandle, busy: &Result<bool, String>) -> bool {
    if !ask_before_restart(busy) || accepts_by_itself() {
        return true;
    }
    let t = strings(app).update;
    matches!(
        ask(
            app,
            &t.busy_title,
            &t.busy_body,
            &t.restart_anyway,
            &t.later
        ),
        Answer::Yes
    )
}

fn strings(app: &AppHandle) -> NativeStrings {
    app.try_state::<AppState>()
        .map(|s| s.native.lock().unwrap().clone())
        .unwrap_or_else(NativeStrings::english)
}

impl Worker {
    fn log(&self, line: &str) {
        self.host.log.line(line);
    }

    fn report(&self, event: TelemetryEvent) {
        self.host.telemetry.report(event);
    }

    fn run(mut self, rx: Receiver<Request>) {
        let mut schedule = Schedule::new(SystemTime::now());
        loop {
            // With automatic checks off (or nothing to trust) only a manual
            // request wakes the thread.
            let automatic = automatic_checks_active(
                self.auto.load(Ordering::SeqCst),
                !self.source.keys.is_empty(),
            );
            let next = if automatic {
                rx.recv_timeout(schedule.wait(SystemTime::now()))
            } else {
                rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
            };
            match next {
                Ok(Request::Check { manual: true }) => {
                    self.check(true);
                    schedule.checked(SystemTime::now());
                }
                Ok(Request::Click(click)) => self.click(click),
                Ok(Request::Check { manual: false }) | Ok(Request::SettingChanged) => {}
                Err(RecvTimeoutError::Timeout) => {
                    if schedule.wait(SystemTime::now()).is_zero() {
                        self.check(false);
                        schedule.checked(SystemTime::now());
                    }
                }
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    }

    fn menu_activity(&self, busy: bool, downloading: bool) {
        let (Some(menus), Some(st)) = (
            self.app.try_state::<Menus>(),
            self.app.try_state::<AppState>(),
        ) else {
            return;
        };
        let n = st.native.lock().unwrap().clone();
        menus.set_update_activity(&n, busy, downloading);
    }

    fn menu_available(&self, version: Option<&str>) {
        if let Some(menus) = self.app.try_state::<Menus>() {
            menus.set_update_available(&strings(&self.app), version);
        }
    }

    fn show(
        &self,
        kind: &'static str,
        render: impl Fn(&NativeStrings) -> Card + Send + Sync + 'static,
    ) {
        self.app
            .state::<UpdatePill>()
            .show(&self.app, Source::Shell, kind, render);
    }

    /// Moves to `stage`, names its version on the menu item and shows its
    /// card, or takes the card away for Idle.
    fn enter(&mut self, stage: Stage) {
        self.stage = stage;
        self.menu_available(self.stage.version());
        self.show_stage();
    }

    fn show_stage(&self) {
        match &self.stage {
            Stage::Idle => self
                .app
                .state::<UpdatePill>()
                .hide(&self.app, Source::Shell),
            Stage::Offered(update) => {
                let runtime_now = self
                    .app
                    .try_state::<AppState>()
                    .map(|s| s.facts.runtime_version.clone())
                    .unwrap_or_default();
                let sizes = sizes(
                    &update.raw_json,
                    update.download_url.as_str(),
                    std::env::consts::OS,
                    &runtime_now,
                );
                let (how, version, current) = (self.how, update.version.clone(), self.current());
                self.show(OFFERED, move |n| {
                    offer_card(n, how, &version, &current, sizes)
                });
            }
            Stage::Ready(update, _) => {
                let version = update.version.clone();
                self.show(READY, move |n| ready_card(n, &version));
            }
            Stage::Failed(_) => self.show(FAILED, failed_card),
        }
    }

    fn click(&mut self, click: Click) {
        let Some(step) = step_for(click, self.stage.kind(), self.how) else {
            return;
        };
        match step {
            Step::Download => {
                if let Stage::Offered(update) = std::mem::replace(&mut self.stage, Stage::Idle) {
                    self.download(*update);
                }
            }
            Step::FindAndDownload => self.find_and_download(),
            Step::Restart => {
                if let Stage::Ready(update, bytes) = std::mem::replace(&mut self.stage, Stage::Idle)
                {
                    self.install(*update, bytes);
                }
            }
            Step::OpenDownloadPage => {
                crate::app::open_link(&self.app, DOWNLOAD_PAGE);
                // The card's button takes one press; draw it again in case
                // the browser didn't open.
                self.show_stage();
            }
            Step::PutOff => {
                let version = self.stage.version().unwrap_or_default().to_string();
                self.report(TelemetryEvent::update_action("declined", Some(&version)));
                self.log(&format!("updates: {version} put off"));
                self.put_off = Some(version);
                // The stage stays, so the menu item can bring the card back.
                self.app
                    .state::<UpdatePill>()
                    .hide(&self.app, Source::Shell);
            }
        }
    }

    fn find_and_download(&mut self) {
        self.show(DOWNLOADING, |n| download_card(n, 0, None));
        self.menu_activity(true, true);
        let found = self.find();
        self.menu_activity(false, false);
        match found {
            Ok(Some(update)) => self.download(update),
            Ok(None) => {
                self.log("updates: up to date");
                self.enter(Stage::Idle);
            }
            Err(e) => {
                self.log(&format!("updates: check failed: {e}"));
                self.show_stage();
            }
        }
    }

    fn tell(&self, title: &str, body: &str, kind: MessageDialogKind) {
        self.app
            .dialog()
            .message(body)
            .title(title)
            .kind(kind)
            .blocking_show();
    }

    fn current(&self) -> String {
        self.app.package_info().version.to_string()
    }

    fn check(&mut self, manual: bool) {
        let t = strings(&self.app).update;
        let trigger = if manual { "manual" } else { "auto" };
        if self.source.keys.is_empty() {
            self.report(TelemetryEvent::update_checked(trigger, "unavailable", None));
            self.log("updates: this build has no release keys, so it can't check");
            if manual {
                self.tell(
                    &t.unavailable_title,
                    &t.unavailable_body,
                    MessageDialogKind::Info,
                );
            }
            return;
        }
        if manual && matches!(self.stage, Stage::Ready(..)) {
            // Already here and verified: nothing to ask the server.
            self.bring_back();
            return;
        }
        self.menu_activity(true, false);
        let found = self.find();
        self.menu_activity(false, false);
        match found {
            Err(e) => {
                // Offline is normal; never more than a log line unless asked.
                self.report(TelemetryEvent::update_checked(trigger, "failed", None));
                self.log(&format!("updates: check failed: {e}"));
                if manual {
                    self.tell(
                        &t.check_failed_title,
                        &t.check_failed_body,
                        MessageDialogKind::Warning,
                    );
                }
            }
            Ok(None) => {
                self.report(TelemetryEvent::update_checked(trigger, "up_to_date", None));
                self.log("updates: up to date");
                // A version that was offered and has been withdrawn since.
                self.enter(Stage::Idle);
                if manual {
                    let body = UpdateStrings::fill(&t.current_body, "", &self.current());
                    self.tell(&t.current_title, &body, MessageDialogKind::Info);
                }
            }
            Ok(Some(update)) => {
                let version = update.version.clone();
                self.report(TelemetryEvent::update_checked(
                    trigger,
                    "available",
                    Some(&version),
                ));
                self.offer(update, manual, &t);
            }
        }
    }

    /// Shows the current card to someone who asked for it.
    fn bring_back(&mut self) {
        self.put_off = None;
        crate::app::bring_window_forward(&self.app);
        self.show_stage();
    }

    fn updater(&self, key: &str) -> Result<tauri_plugin_updater::Updater, String> {
        let endpoint: Url = self
            .source
            .endpoint
            .parse()
            .map_err(|e| format!("endpoint: {e}"))?;
        self.app
            .updater_builder()
            .pubkey(key)
            .endpoints(vec![endpoint])
            .map_err(|e| e.to_string())?
            .timeout(CHECK_TIMEOUT)
            .configure_client(|c| {
                c.connect_timeout(CONNECT_TIMEOUT)
                    .read_timeout(READ_TIMEOUT)
            })
            .build()
            .map_err(|e| e.to_string())
    }

    /// The newer version, ready to verify with the key that signed it.
    fn find(&self) -> Result<Option<Update>, String> {
        let first = self.updater(&self.source.keys[0])?;
        let found = tauri::async_runtime::block_on(first.check()).map_err(|e| e.to_string())?;
        let Some(update) = found else {
            return Ok(None);
        };
        let signer = key_for(&update.signature, &self.source.keys)?;
        if signer == 0 {
            return Ok(Some(update));
        }
        // Signed by the next key (or a dev key): rebuild around it from the
        // same answer, without fetching again. restore_update requires the
        // signed version too.
        self.updater(&self.source.keys[signer])?
            .restore_update(update.raw_json.clone())
            .map_err(|e| e.to_string())
    }

    fn offer(&mut self, update: Update, manual: bool, t: &UpdateStrings) {
        let version = update.version.clone();
        let current = self.current();
        self.log(&format!(
            "updates: {version} is available ({current} installed)"
        ));
        if self.how == HowToApply::NotInThisBuild {
            if manual {
                self.tell(
                    &t.unavailable_title,
                    &t.unavailable_body,
                    MessageDialogKind::Info,
                );
            }
            return;
        }
        if !should_offer(manual, &version, self.put_off.as_deref()) {
            return;
        }
        // The daily check found what is already downloaded.
        if !matches!(&self.stage, Stage::Ready(u, _) if u.version == version) {
            self.enter(Stage::Offered(Box::new(update)));
        }
        if manual {
            self.bring_back();
        }
        if accepts_by_itself() && self.how != HowToApply::Link {
            self.click(Click {
                action: Action::Primary,
                kind: OFFERED,
            });
        }
    }

    fn download(&mut self, update: Update) {
        let version = update.version.clone();
        self.menu_activity(true, true);
        self.report(TelemetryEvent::update_action(
            "download_started",
            Some(&version),
        ));
        let expected = sizes(&update.raw_json, update.download_url.as_str(), "", "").shell;
        self.show(DOWNLOADING, move |n| download_card(n, 0, expected));
        let mut done = 0u64;
        let mut drawn = Instant::now();
        let bytes = tauri::async_runtime::block_on(update.download(
            |chunk, total| {
                done += chunk as u64;
                let total = total.or(expected);
                if drawn.elapsed() >= PROGRESS_EVERY {
                    drawn = Instant::now();
                    self.show(DOWNLOADING, move |n| download_card(n, done, total));
                }
            },
            || {},
        ));
        self.menu_activity(false, false);
        let telemetry = self.host.telemetry.clone();
        let report = move |event| telemetry.report(event);
        record_download_result(bytes.is_ok(), &version, &report);
        match bytes {
            Ok(bytes) => {
                self.log(&format!("updates: downloaded and verified {version}"));
                self.enter(Stage::Ready(Box::new(update), bytes));
                if accepts_by_itself() {
                    self.click(Click {
                        action: Action::Primary,
                        kind: READY,
                    });
                }
            }
            Err(e) => {
                self.log(&format!("updates: download failed: {e}"));
                self.enter(Stage::Failed(version));
            }
        }
    }

    fn install(&mut self, update: Update, bytes: Vec<u8>) {
        let version = update.version.clone();
        let busy = (self.host.busy)();
        if let Err(e) = &busy {
            self.log(&format!(
                "updates: couldn't tell whether the runtime is busy: {e}"
            ));
        }
        if !confirm_restart(&self.app, &busy) {
            self.report(TelemetryEvent::update_action("declined", Some(&version)));
            self.log("updates: restart put off while the runtime was busy");
            // Still wanted, just not now: the card waits with its button.
            self.enter(Stage::Ready(Box::new(update), bytes));
            return;
        }
        self.menu_activity(true, false);
        self.show(INSTALLING, installing_card);
        if self.how == HowToApply::InstallDeb {
            self.install_deb(update, bytes);
            return;
        }
        let telemetry = self.host.telemetry.clone();
        let report = move |event| telemetry.report(event);
        if !(self.host.stop_runtime)() {
            self.log("updates: a quit is already under way, not installing");
            return;
        }
        // The marker is the next launch's evidence of whether the installer
        // changed the version; write it before the installer can exit us.
        record_install_started(&version, &|v| (self.host.mark_update_pending)(v), &report);
        // Windows: install() starts the installer and exits this process;
        // the installer restarts the app once this process is gone, so that
        // relaunch can't race the root lock.
        let installed = match update.install(&bytes) {
            Ok(()) => {
                self.log(&format!(
                    "updates: installed {}, restarting",
                    update.version
                ));
                true
            }
            Err(e) => {
                // The runtime is already stopped, so the way back is a
                // restart of the version that's still in place.
                self.log(&format!("updates: install failed: {e}"));
                false
            }
        };
        record_install_result(
            installed,
            &version,
            &|v| (self.host.mark_update_pending)(v),
            &report,
        );
        if installed {
            crate::app::restart_after_update(&self.app);
        }
        // Claim the terminal state before the dialog: a quit arriving after
        // this gets NSTerminateNow, and one that got here first skips the
        // dialog and gets the queued AppKit reply.
        let outcome = crate::app::claim_update_restart(&self.app);
        if show_install_failure_dialog(outcome) {
            let t = strings(&self.app).update;
            self.tell(
                &t.failed_title,
                &t.install_failed_body,
                MessageDialogKind::Error,
            );
        }
        crate::app::finish_update_restart(&self.app, outcome);
    }

    /// Unlike the other formats this installs before anything stops: the
    /// password prompt can be dismissed and apt can refuse, and the app keeps
    /// working either way.
    fn install_deb(&mut self, update: Update, bytes: Vec<u8>) {
        let version = update.version.clone();
        let telemetry = self.host.telemetry.clone();
        let report = move |event| telemetry.report(event);
        let mark = |v: Option<&str>| (self.host.mark_update_pending)(v);
        record_install_started(&version, &mark, &report);
        match apply_deb(&bytes, &version) {
            DebOutcome::Installed => {
                self.log(&format!("updates: installed {version}, restarting"));
                if !(self.host.stop_runtime)() {
                    self.log("updates: a quit is already under way, not restarting");
                    return;
                }
                crate::app::restart_after_update(&self.app);
            }
            DebOutcome::Declined => {
                mark(None);
                self.log("updates: the password prompt was dismissed");
                self.report(TelemetryEvent::update_action("declined", Some(&version)));
                self.menu_activity(false, false);
                self.enter(Stage::Ready(Box::new(update), bytes));
            }
            DebOutcome::Failed(why) => {
                record_install_result(false, &version, &mark, &report);
                self.log(&format!("updates: install failed: {why}"));
                self.menu_activity(false, false);
                // No password prompt on this system, or apt said no. Doing it
                // by hand is the way that's left.
                self.how = HowToApply::Link;
                self.enter(Stage::Offered(Box::new(update)));
            }
        }
    }
}

#[cfg(target_os = "linux")]
use crate::backend::linux::deb_update::{install as apply_deb, Outcome as DebOutcome};

#[cfg(not(target_os = "linux"))]
#[allow(dead_code)]
enum DebOutcome {
    Installed,
    Declined,
    Failed(String),
}

#[cfg(not(target_os = "linux"))]
fn apply_deb(_: &[u8], _: &str) -> DebOutcome {
    DebOutcome::Failed("only on Linux".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};

    fn keypair() -> (String, minisign::SecretKey) {
        let kp = minisign::KeyPair::generate_unencrypted_keypair().unwrap();
        (STANDARD.encode(kp.pk.to_box().unwrap().to_string()), kp.sk)
    }

    fn sign(sk: &minisign::SecretKey, data: &[u8]) -> String {
        let sig = minisign::sign(
            None,
            sk,
            std::io::Cursor::new(data),
            Some("timestamp:1\tfile:SnapOtter.AppImage\tversion:2.4.0"),
            None,
        )
        .unwrap();
        STANDARD.encode(sig.to_string())
    }

    #[test]
    fn only_formats_that_can_replace_themselves_install() {
        assert_eq!(how_to_apply(Some(InstallFormat::Dmg)), HowToApply::Install);
        assert_eq!(
            how_to_apply(Some(InstallFormat::ExeNsis)),
            HowToApply::Install
        );
        assert_eq!(
            how_to_apply(Some(InstallFormat::AppImage)),
            HowToApply::Install
        );
        assert_eq!(
            how_to_apply(Some(InstallFormat::Deb)),
            HowToApply::InstallDeb
        );
        assert_eq!(how_to_apply(None), HowToApply::NotInThisBuild);
    }

    #[test]
    fn the_signer_is_picked_by_key_id_current_or_next() {
        let (current, csk) = keypair();
        let (next, nsk) = keypair();
        let keys = vec![current, next];
        assert_eq!(key_for(&sign(&csk, b"x"), &keys), Ok(0));
        assert_eq!(key_for(&sign(&nsk, b"x"), &keys), Ok(1));
        let (_, stranger) = keypair();
        let e = key_for(&sign(&stranger, b"x"), &keys).unwrap_err();
        assert!(e.contains("unknown key"), "{e}");
        assert!(
            key_for(&sign(&csk, b"x"), &[]).is_err(),
            "no keys trusts nothing"
        );
        assert!(key_for("not a signature", &keys).is_err());
    }

    #[test]
    fn a_malformed_trusted_key_fails_closed() {
        let (_, sk) = keypair();
        let e = key_for(&sign(&sk, b"x"), &["bm9wZQ==".to_string()]).unwrap_err();
        assert!(e.starts_with("trusted key 0"), "{e}");
    }

    #[test]
    fn release_builds_use_the_baked_keys_and_never_read_overrides() {
        let env = |name: &str| match name {
            "SNAPOTTER_DEV_UPDATE_ENDPOINT" => Some("http://127.0.0.1:8123/latest.json".into()),
            "SNAPOTTER_DEV_UPDATE_PUBKEY" => Some(" a2V5\n".into()),
            _ => None,
        };
        let release_endpoint = crate::release_rules::RELEASE_UPDATE_ENDPOINT;
        let release = source_from(&env, release_endpoint, &["cur", "next"], None);
        assert_eq!(release.endpoint, release_endpoint);
        assert_eq!(release.keys, vec!["cur", "next"]);

        let dev_vars = OverrideVars {
            endpoint: "SNAPOTTER_DEV_UPDATE_ENDPOINT",
            pubkey: "SNAPOTTER_DEV_UPDATE_PUBKEY",
        };
        let dev = source_from(&env, release_endpoint, &["cur", "next"], Some(dev_vars));
        assert_eq!(dev.endpoint, "http://127.0.0.1:8123/latest.json");
        assert_eq!(dev.keys, vec!["cur", "next", "a2V5"]);

        // A test build with no release keys has nothing to trust.
        assert!(source_from(&|_| None, ENDPOINT, &[], Some(dev_vars))
            .keys
            .is_empty());
        assert_eq!(
            source_from(&|_| Some("  ".into()), ENDPOINT, &[], Some(dev_vars)).endpoint,
            ENDPOINT
        );
    }

    #[test]
    fn test_builds_have_no_release_endpoint_or_keys() {
        // cargo test builds without SNAPOTTER_RELEASE_BUILD=1.
        assert!(ENDPOINT.is_empty());
        assert!(crate::keys::RELEASE_KEYS.is_empty());
        assert!(crate::keys::RELEASE_BASE.is_empty());

        let dev_vars = OverrideVars {
            endpoint: "SNAPOTTER_DEV_UPDATE_ENDPOINT",
            pubkey: "SNAPOTTER_DEV_UPDATE_PUBKEY",
        };

        // No overrides: nothing to trust and nowhere to look.
        let test = source_from(
            &|_| None,
            ENDPOINT,
            crate::keys::RELEASE_KEYS,
            Some(dev_vars),
        );
        assert!(test.endpoint.is_empty());
        assert!(test.keys.is_empty());

        // A debug override is the only way a test build reaches a local
        // updater; blank values are ignored.
        let overridden = source_from(
            &|name| match name {
                "SNAPOTTER_DEV_UPDATE_ENDPOINT" => {
                    Some(" http://127.0.0.1:8123/latest.json\n".into())
                }
                "SNAPOTTER_DEV_UPDATE_PUBKEY" => Some(" a2V5\n".into()),
                _ => None,
            },
            ENDPOINT,
            crate::keys::RELEASE_KEYS,
            Some(dev_vars),
        );
        assert_eq!(overridden.endpoint, "http://127.0.0.1:8123/latest.json");
        assert_eq!(overridden.keys, vec!["a2V5"]);

        let blank = source_from(&|_| Some("  ".into()), ENDPOINT, &[], Some(dev_vars));
        assert!(blank.endpoint.is_empty());
        assert!(blank.keys.is_empty());
    }

    #[cfg(all(not(feature = "fleet-test"), debug_assertions))]
    #[test]
    fn a_non_fleet_debug_build_reads_only_the_dev_overrides() {
        let env = |name: &str| match name {
            "SNAPOTTER_DEV_UPDATE_ENDPOINT" => Some("http://127.0.0.1:8123/latest.json".into()),
            "SNAPOTTER_DEV_UPDATE_PUBKEY" => Some("a2V5".into()),
            "SNAPOTTER_TEST_UPDATE_ENDPOINT" => Some("http://127.0.0.1:9999/latest.json".into()),
            "SNAPOTTER_TEST_UPDATE_PUBKEY" => Some("dGVzdA==".into()),
            _ => None,
        };
        let src = update_source_from(&env);
        assert_eq!(src.endpoint, "http://127.0.0.1:8123/latest.json");
        assert_eq!(src.keys.last().map(String::as_str), Some("a2V5"));
        assert_eq!(src.keys.len(), crate::keys::RELEASE_KEYS.len() + 1);
    }

    #[cfg(all(not(feature = "fleet-test"), not(debug_assertions)))]
    #[test]
    fn a_non_fleet_release_build_reads_no_update_overrides() {
        let env = |name: &str| match name {
            "SNAPOTTER_DEV_UPDATE_ENDPOINT" | "SNAPOTTER_TEST_UPDATE_ENDPOINT" => {
                Some("http://127.0.0.1:8123/latest.json".into())
            }
            "SNAPOTTER_DEV_UPDATE_PUBKEY" | "SNAPOTTER_TEST_UPDATE_PUBKEY" => Some("a2V5".into()),
            _ => None,
        };
        let src = update_source_from(&env);
        assert_eq!(src.endpoint, ENDPOINT);
        assert_eq!(src.keys.len(), crate::keys::RELEASE_KEYS.len());
    }

    #[cfg(feature = "fleet-test")]
    #[test]
    fn a_fleet_test_build_reads_the_test_overrides_in_this_profile() {
        const TEST_ENDPOINT: &str = "SNAPOTTER_TEST_UPDATE_ENDPOINT";
        const TEST_PUBKEY: &str = "SNAPOTTER_TEST_UPDATE_PUBKEY";
        const DEV_ENDPOINT: &str = "SNAPOTTER_DEV_UPDATE_ENDPOINT";
        const DEV_PUBKEY: &str = "SNAPOTTER_DEV_UPDATE_PUBKEY";
        static ENV_LOCK: Mutex<()> = Mutex::new(());
        let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let names = [TEST_ENDPOINT, TEST_PUBKEY, DEV_ENDPOINT, DEV_PUBKEY];
        let saved: Vec<(&str, Option<String>)> = names
            .iter()
            .map(|name| (*name, std::env::var(name).ok()))
            .collect();
        std::env::set_var(TEST_ENDPOINT, " http://127.0.0.1:8123/latest.json\n");
        std::env::set_var(TEST_PUBKEY, " a2V5\n");
        std::env::set_var(DEV_ENDPOINT, "http://127.0.0.1:9999/latest.json");
        std::env::set_var(DEV_PUBKEY, "ZGV2");
        let src = update_source();
        for (name, value) in saved {
            match value {
                Some(v) => std::env::set_var(name, v),
                None => std::env::remove_var(name),
            }
        }
        assert_eq!(src.endpoint, "http://127.0.0.1:8123/latest.json");
        assert_eq!(src.keys.len(), crate::keys::RELEASE_KEYS.len() + 1);
        assert_eq!(src.keys.last().map(String::as_str), Some("a2V5"));
        assert!(src.keys.iter().all(|k| k != "ZGV2"));
    }

    #[cfg(feature = "fleet-test")]
    #[test]
    fn a_fleet_test_key_is_selected_and_a_tampered_or_foreign_update_is_refused() {
        let (current, _) = keypair();
        let (next, _) = keypair();
        let (pk, sk) = keypair();
        let src = source_from(
            &|name| match name {
                "SNAPOTTER_TEST_UPDATE_ENDPOINT" => {
                    Some("http://127.0.0.1:8123/latest.json".into())
                }
                "SNAPOTTER_TEST_UPDATE_PUBKEY" => Some(pk.clone()),
                _ => None,
            },
            ENDPOINT,
            &[&current, &next],
            Some(TEST_UPDATE_OVERRIDES),
        );
        assert_eq!(
            src.endpoint, "http://127.0.0.1:8123/latest.json",
            "the test endpoint replaces the release one"
        );
        assert_eq!(src.keys, vec![current, next, pk]);
        let data = b"installer bytes";
        let sig = sign(&sk, data);
        assert_eq!(key_for(&sig, &src.keys), Ok(2));
        crate::manifest::verify_signature(data, &sig, &src.keys).unwrap();
        let e = crate::manifest::verify_signature(b"tampered bytes", &sig, &src.keys).unwrap_err();
        assert!(e.detail.contains("does not match"), "{}", e.detail);
        let (_, stranger) = keypair();
        let foreign = sign(&stranger, data);
        assert!(key_for(&foreign, &src.keys)
            .unwrap_err()
            .contains("unknown key"));
        let e = crate::manifest::verify_signature(data, &foreign, &src.keys).unwrap_err();
        assert!(e.detail.contains("signed by unknown key"), "{}", e.detail);
    }

    #[test]
    fn the_endpoint_is_the_release_pipelines_latest_json() {
        // scripts/desktop/desktop-release.mjs DL_BASE plus latest.json at the
        // production root. build.rs bakes this only in a release build.
        let js = include_str!("../../../../scripts/desktop/desktop-release.mjs");
        assert!(js.contains("export const DL_BASE = \"https://dl.snapotter.com\";"));
        assert_eq!(
            crate::release_rules::RELEASE_UPDATE_ENDPOINT,
            "https://dl.snapotter.com/latest.json"
        );
    }

    #[test]
    fn automatic_checks_need_the_setting_and_a_key() {
        assert!(automatic_checks_active(true, true));
        assert!(!automatic_checks_active(true, false));
        assert!(!automatic_checks_active(false, true));
        assert!(!automatic_checks_active(false, false));
    }

    #[test]
    fn checks_run_a_minute_after_launch_then_daily() {
        let t0 = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000);
        let mut s = Schedule::new(t0);
        assert_eq!(s.wait(t0), FIRST_CHECK_AFTER);
        assert_eq!(s.wait(t0 + FIRST_CHECK_AFTER), Duration::ZERO);
        let checked = t0 + FIRST_CHECK_AFTER;
        s.checked(checked);
        // Capped, so the thread looks at the clock at least hourly.
        assert_eq!(s.wait(checked), MAX_SLEEP);
        assert_eq!(
            s.wait(checked + CHECK_EVERY - Duration::from_secs(5)),
            Duration::from_secs(5)
        );
        assert_eq!(s.wait(checked + CHECK_EVERY), Duration::ZERO);
        // Slept through the due time: check right away.
        assert_eq!(s.wait(checked + CHECK_EVERY * 3), Duration::ZERO);
    }

    #[test]
    fn a_clock_set_back_does_not_postpone_the_next_check() {
        let t0 = SystemTime::UNIX_EPOCH + Duration::from_secs(10 * 86_400);
        let mut s = Schedule::new(t0);
        s.checked(t0);
        let back = t0 - Duration::from_secs(5 * 86_400);
        assert_eq!(s.wait(back), MAX_SLEEP);
        assert_eq!(s.wait(back + CHECK_EVERY), Duration::ZERO);
    }

    #[test]
    fn a_put_off_version_is_not_offered_again_automatically() {
        assert!(should_offer(false, "2.4.0", None));
        assert!(!should_offer(false, "2.4.0", Some("2.4.0")));
        assert!(should_offer(false, "2.5.0", Some("2.4.0")));
        assert!(
            should_offer(true, "2.4.0", Some("2.4.0")),
            "a manual check always asks"
        );
    }

    #[test]
    fn a_press_moves_the_update_on_by_one_step() {
        let press = |kind| Click {
            action: Action::Primary,
            kind,
        };
        let install = |kind| step_for(press(kind), Some(kind), HowToApply::Install);
        assert_eq!(install(OFFERED), Some(Step::Download));
        assert_eq!(install(READY), Some(Step::Restart));
        assert_eq!(install(FAILED), Some(Step::FindAndDownload));
        assert_eq!(install(DOWNLOADING), None);
        // A .deb never downloads or installs by itself.
        assert_eq!(
            step_for(press(OFFERED), Some(OFFERED), HowToApply::Link),
            Some(Step::OpenDownloadPage)
        );
        assert_eq!(
            step_for(press(OFFERED), Some(OFFERED), HowToApply::NotInThisBuild),
            None
        );
        for kind in [OFFERED, READY, FAILED] {
            let later = Click {
                action: Action::Later,
                kind,
            };
            assert_eq!(
                step_for(later, Some(kind), HowToApply::Install),
                Some(Step::PutOff)
            );
        }
    }

    #[test]
    fn a_second_press_of_update_never_restarts() {
        let click = Click {
            action: Action::Primary,
            kind: OFFERED,
        };
        for now in [Some(READY), Some(FAILED), None] {
            assert_eq!(step_for(click, now, HowToApply::Install), None);
        }
    }

    #[test]
    fn the_offer_is_honest_about_what_it_downloads() {
        let n = NativeStrings::english();
        let latest = serde_json::json!({
            "platforms": {
                "linux-x86_64": { "url": "https://x/a", "signature": "s", "size": 96_000_000 },
                "darwin-aarch64": { "url": "https://x/b", "signature": "s" },
            },
            "runtime": { "version": "2.5.0-r1", "sizes": { "linux": 2_749_839_361u64 } },
        });
        let detail = |url, os, now| {
            let s = sizes(&latest, url, os, now);
            offer_card(&n, HowToApply::Install, "2.5.0", "2.4.0", s).detail
        };
        assert_eq!(
            detail("https://x/a", "linux", "2.4.0-r1").unwrap(),
            "Download size: 96 MB, then 2.7 GB more after the restart."
        );
        // The runtime it already has isn't downloaded again.
        assert_eq!(
            detail("https://x/a", "linux", "2.5.0-r1").unwrap(),
            "Download size: 96 MB."
        );
        // Sizes this shell can't read are left out, never guessed.
        assert_eq!(detail("https://x/b", "macos", "2.4.0-r1"), None);
        assert_eq!(
            sizes(
                &serde_json::json!({"platforms": [], "runtime": "?"}),
                "u",
                "linux",
                ""
            ),
            Sizes::default()
        );
        let card = offer_card(&n, HowToApply::Install, "2.5.0", "2.4.0", Sizes::default());
        assert_eq!(card.primary.as_deref(), Some("Update to 2.5.0"));
        assert_eq!(card.later.as_deref(), Some("Later"));
    }

    #[test]
    fn a_failed_deb_install_says_so_and_offers_the_download_page() {
        let n = NativeStrings::english();
        let card = offer_card(&n, HowToApply::Link, "2.5.0", "2.4.0", Sizes::default());
        assert_eq!(card.title, n.update.failed_title);
        assert_eq!(card.primary.as_deref(), Some("Open Download Page"));
        assert!(card.detail.unwrap().contains("2.5.0"));
    }

    #[test]
    fn sizes_keep_their_order_in_right_to_left_cards() {
        let mut n = NativeStrings::english();
        n.dir = "rtl".into();
        let card = download_card(&n, 24_000_000, Some(96_000_000));
        let detail = card.detail.unwrap();
        assert!(detail.contains("\u{2068}24 MB\u{2069}"), "{detail:?}");
        assert!(detail.contains("\u{2068}96 MB\u{2069}"), "{detail:?}");
    }

    #[test]
    fn the_download_card_shows_real_progress_and_can_be_put_away() {
        let n = NativeStrings::english();
        let card = download_card(&n, 24_000_000, Some(96_000_000));
        assert_eq!(card.detail.as_deref(), Some("24 MB of 96 MB"));
        assert_eq!(card.progress, Progress::Value(0.25));
        assert_eq!((card.primary, card.later.as_deref()), (None, Some("Later")));
        // A server that sends more than it said never passes 100%.
        assert_eq!(download_card(&n, 9, Some(3)).progress, Progress::Value(1.0));
        for unknown in [None, Some(0)] {
            let card = download_card(&n, 5, unknown);
            assert_eq!((card.detail, card.progress), (None, Progress::Busy));
        }
    }

    #[cfg(not(feature = "fleet-test"))]
    #[test]
    fn only_a_fleet_test_build_can_press_its_own_button() {
        assert!(!accepts_by_itself());
        // A Windows checkout has CRLF line endings.
        let source = include_str!("updater.rs").replace("\r\n", "\n");
        let hook = source.find("fn accepts_by_itself").unwrap();
        assert!(source[..hook].ends_with("#[cfg(feature = \"fleet-test\")]\n"));
    }

    #[test]
    fn the_restart_asks_first_unless_the_runtime_is_known_to_be_idle() {
        assert!(!ask_before_restart(&Ok(false)));
        assert!(ask_before_restart(&Ok(true)));
        assert!(ask_before_restart(
            &Err("the health check timed out".into())
        ));
    }

    #[test]
    fn an_install_failure_skips_the_dialog_when_an_apple_quit_owns_the_restart() {
        assert!(show_install_failure_dialog(UpdateRestart::Relaunch));
        assert!(!show_install_failure_dialog(UpdateRestart::ReplyAndWait));
    }

    #[test]
    fn the_plugin_config_trusts_nothing_by_itself_and_binds_versions() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater = &conf["plugins"]["updater"];
        assert_eq!(
            updater["pubkey"], "",
            "keys come from release-keys.json via build.rs in release builds"
        );
        assert_eq!(updater["requireSignedVersion"], true);
        assert!(
            updater.get("endpoints").is_none(),
            "the endpoint is ENDPOINT"
        );
        assert!(updater.get("dangerousInsecureTransportProtocol").is_none());
        assert!(conf["bundle"].get("createUpdaterArtifacts").is_none());
        // The update check runs in Rust, so the page's CSP stays local.
        let csp = conf["app"]["security"]["csp"].as_str().unwrap();
        assert!(!csp.contains("dl.snapotter.com"));
    }

    /// Lines inside the shell `if ...; then` branch at `marker`, up to the
    /// matching `else`, `elif` or `fi` at the same indentation.
    fn shell_fleet_branch(script: &str, marker: &str) -> String {
        let lines: Vec<&str> = script.lines().collect();
        let start = lines
            .iter()
            .position(|l| l.trim() == marker)
            .unwrap_or_else(|| panic!("missing branch {marker}"));
        let indent_len = lines[start].len() - lines[start].trim_start().len();
        let indent = &lines[start][..indent_len];
        let mut branch = String::new();
        for line in &lines[start + 1..] {
            let trimmed = line.trim_start();
            let lead = &line[..line.len() - trimmed.len()];
            if lead == indent
                && (trimmed == "else" || trimmed == "fi" || trimmed.starts_with("elif "))
            {
                break;
            }
            branch.push_str(line);
            branch.push('\n');
        }
        branch
    }

    /// Body of every `if ($Fleet) { ... }` block in a PowerShell script.
    fn ps_fleet_blocks(script: &str) -> Vec<String> {
        let lines: Vec<&str> = script.lines().collect();
        let mut blocks = Vec::new();
        let mut i = 0;
        while i < lines.len() {
            if lines[i].trim() == "if ($Fleet) {" {
                let indent_len = lines[i].len() - lines[i].trim_start().len();
                let indent = &lines[i][..indent_len];
                let mut block = String::new();
                i += 1;
                while i < lines.len() {
                    let trimmed = lines[i].trim_start();
                    let lead = &lines[i][..lines[i].len() - trimmed.len()];
                    if lead == indent && trimmed.starts_with('}') {
                        break;
                    }
                    block.push_str(lines[i]);
                    block.push('\n');
                    i += 1;
                }
                blocks.push(block);
            }
            i += 1;
        }
        blocks
    }

    #[test]
    fn plain_http_update_endpoints_are_allowed_only_in_fleet_builds() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert!(conf["plugins"]["updater"]
            .get("dangerousInsecureTransportProtocol")
            .is_none());

        for (script, marker, fleet_config) in [
            (
                include_str!("../../scripts/build-linux.sh"),
                r#"if [ "${1:-}" = "--fleet" ]; then"#,
                r#"--config "$fleet_config""#,
            ),
            (
                include_str!("../../scripts/build-macos.sh"),
                r#"if [ "$FLEET" = 1 ]; then"#,
                r#"--config "$STAMP""#,
            ),
        ] {
            assert!(script.contains("--config src-tauri/tauri.release.conf.json"));
            let branch = shell_fleet_branch(script, marker);
            assert!(branch.contains("--features fleet-test"), "{marker}");
            assert!(
                branch.contains(fleet_config),
                "{marker} lacks {fleet_config}"
            );
            assert_eq!(
                script.matches(fleet_config).count(),
                branch.matches(fleet_config).count(),
                "{fleet_config} must stay inside {marker}"
            );
            let flag = "dangerousInsecureTransportProtocol";
            assert!(branch.contains(flag), "{marker} lacks {flag}");
            assert_eq!(
                script.matches(flag).count(),
                branch.matches(flag).count(),
                "{flag} must stay inside {marker}"
            );
        }

        let windows = include_str!("../../scripts/build-windows.ps1");
        let blocks = ps_fleet_blocks(windows);
        assert!(
            !blocks.is_empty(),
            "build-windows.ps1 has no $Fleet branches"
        );
        let gated =
            |needle: &str| -> usize { blocks.iter().map(|b| b.matches(needle).count()).sum() };
        assert_eq!(
            windows
                .matches("dangerousInsecureTransportProtocol")
                .count(),
            1
        );
        assert_eq!(gated("dangerousInsecureTransportProtocol"), 1);
        assert!(blocks.iter().any(|b| {
            b.contains("plugins")
                && b.contains("updater")
                && b.contains("dangerousInsecureTransportProtocol")
        }));
        assert!(blocks
            .iter()
            .any(|b| b.contains("--features") && b.contains("fleet-test")));
        // The shared beforeBuildCommand override always passes --config; no
        // other --config may appear outside a fleet branch.
        assert_eq!(windows.matches("--config").count() - gated("--config"), 1);
        let default_override =
            r#"$overrideJson = '{"build":{"beforeBuildCommand":"","devUrl":null}}'"#;
        assert_eq!(windows.matches(default_override).count(), 1);
        assert!(blocks.iter().all(|b| !b.contains(default_override)));
    }

    #[test]
    fn no_page_may_call_the_updater_plugin() {
        let cap = include_str!("../capabilities/default.json");
        assert!(!cap.contains("updater"), "the shell drives updates itself");
    }

    #[test]
    fn pending_update_markers_recover_every_outcome() {
        let missing = parse_pending_update(Err(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "missing",
        )));
        assert_eq!(missing, PendingUpdate::Missing);
        assert_eq!(pending_update_event(&missing, "2.5.0"), None);

        let empty = parse_pending_update(Ok(b"  \n".to_vec()));
        assert_eq!(empty, PendingUpdate::Empty);
        assert_eq!(
            pending_update_event(&empty, "2.5.0"),
            Some(TelemetryEvent::update_action("install_failed", None))
        );

        let corrupt = parse_pending_update(Ok(vec![0xff, 0xfe]));
        assert_eq!(corrupt, PendingUpdate::Corrupt);
        assert_eq!(
            pending_update_event(&corrupt, "2.5.0"),
            Some(TelemetryEvent::update_action("install_failed", None))
        );

        let unreadable = parse_pending_update(Err(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "denied",
        )));
        assert_eq!(
            unreadable,
            PendingUpdate::Corrupt,
            "a failed read must still clear the marker once"
        );

        let matching = parse_pending_update(Ok(b"2.5.0\n".to_vec()));
        assert_eq!(matching, PendingUpdate::Version("2.5.0".into()));
        assert_eq!(
            pending_update_event(&matching, "2.5.0"),
            Some(TelemetryEvent::update_action(
                "install_completed",
                Some("2.5.0")
            ))
        );

        let mismatched = parse_pending_update(Ok(b"2.5.0\n".to_vec()));
        assert_eq!(
            pending_update_event(&mismatched, "2.4.0"),
            Some(TelemetryEvent::update_action(
                "install_failed",
                Some("2.5.0")
            ))
        );
    }

    #[test]
    fn updater_outcomes_drive_fake_telemetry_and_marker_hooks() {
        use std::cell::RefCell;
        let events = RefCell::new(Vec::new());
        let marks = RefCell::new(Vec::new());
        let report = |event| events.borrow_mut().push(event);
        let mark = |version: Option<&str>| marks.borrow_mut().push(version.map(str::to_string));

        record_download_result(true, "2.5.0", &report);
        record_download_result(false, "2.5.0", &report);
        record_install_started("2.5.0", &mark, &report);
        record_install_result(true, "2.5.0", &mark, &report);
        record_install_result(false, "2.5.0", &mark, &report);

        assert_eq!(
            *events.borrow(),
            vec![
                TelemetryEvent::update_action("download_completed", Some("2.5.0")),
                TelemetryEvent::update_action("download_failed", Some("2.5.0")),
                TelemetryEvent::update_action("install_started", Some("2.5.0")),
                TelemetryEvent::update_action("install_failed", Some("2.5.0")),
            ]
        );
        assert_eq!(
            *marks.borrow(),
            vec![Some("2.5.0".to_string()), None],
            "success leaves the marker for the next launch; failure clears it"
        );
    }
}
