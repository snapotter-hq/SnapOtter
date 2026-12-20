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
//! - Nothing installs without the user saying so, and if the runtime is busy
//!   when the download is ready, the user is asked again before the restart.
//! - A `.deb` install can't replace itself without root, so it only links to
//!   the download page; a dev build (no install format) installs nothing.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use tauri::{AppHandle, Manager, Url};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::app::ShellLog;
use crate::backend::InstallFormat;
use crate::commands::{AppState, UpdateStrings};
use crate::manifest;
use crate::menu::Menus;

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

/// What this install can do with a newer version.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HowToApply {
    /// Download, install and restart (dmg's .app, NSIS, AppImage).
    Install,
    /// Say it's there and link to the download page (.deb).
    Link,
    /// A dev build: nothing to replace.
    NotInThisBuild,
}

pub fn how_to_apply(format: Option<InstallFormat>) -> HowToApply {
    match format {
        Some(InstallFormat::Dmg | InstallFormat::ExeNsis | InstallFormat::AppImage) => {
            HowToApply::Install
        }
        Some(InstallFormat::Deb) => HowToApply::Link,
        None => HowToApply::NotInThisBuild,
    }
}

/// Where to look and which keys to trust.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UpdateSource {
    pub endpoint: String,
    /// Baked release current and next keys, then any test key from a debug
    /// override; empty in a test build without one.
    pub keys: Vec<String>,
}

/// The release values, plus in a debug build the local overrides for an
/// end-to-end test: SNAPOTTER_DEV_UPDATE_ENDPOINT replaces the endpoint and
/// SNAPOTTER_DEV_UPDATE_PUBKEY adds a trusted key. Only debug builds read
/// them (`allow_overrides` is `cfg!(debug_assertions)`). A test build starts
/// with no endpoint and no keys, so nothing is trusted until an override
/// supplies them.
pub fn source_from(
    get: &dyn Fn(&str) -> Option<String>,
    release_endpoint: &str,
    release_keys: &[&str],
    allow_overrides: bool,
) -> UpdateSource {
    let mut src = UpdateSource {
        endpoint: release_endpoint.to_string(),
        keys: release_keys.iter().map(|k| k.to_string()).collect(),
    };
    if allow_overrides {
        let value = |name: &str| {
            get(name)
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        if let Some(endpoint) = value("SNAPOTTER_DEV_UPDATE_ENDPOINT") {
            src.endpoint = endpoint;
        }
        if let Some(key) = value("SNAPOTTER_DEV_UPDATE_PUBKEY") {
            src.keys.push(key);
        }
    }
    src
}

pub fn update_source() -> UpdateSource {
    source_from(
        &|name| std::env::var(name).ok(),
        ENDPOINT,
        crate::keys::RELEASE_KEYS,
        cfg!(debug_assertions),
    )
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

pub enum Request {
    Check {
        manual: bool,
    },
    /// "Check for Updates Automatically" changed: look at the schedule again.
    SettingChanged,
}

/// What the updater needs from the rest of the app (app.rs).
pub struct Host {
    /// Whether the runtime is doing anything a restart would cut short.
    pub busy: Box<dyn Fn() -> Result<bool, String> + Send>,
    /// Stops the runtime the way Quit does, without exiting. False when a
    /// quit is already under way, so there's nothing left to update.
    pub stop_runtime: Box<dyn Fn() -> bool + Send>,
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
}

enum Answer {
    Yes,
    No,
}

impl Worker {
    fn log(&self, line: &str) {
        self.host.log.line(line);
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

    fn strings(&self) -> UpdateStrings {
        self.app
            .try_state::<AppState>()
            .map(|s| s.native.lock().unwrap().update.clone())
            .unwrap_or_else(UpdateStrings::english)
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

    fn tell(&self, title: &str, body: &str, kind: MessageDialogKind) {
        self.app
            .dialog()
            .message(body)
            .title(title)
            .kind(kind)
            .blocking_show();
    }

    fn ask(&self, title: &str, body: &str, yes: &str, no: &str) -> Answer {
        let ok = self
            .app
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

    fn current(&self) -> String {
        self.app.package_info().version.to_string()
    }

    fn check(&mut self, manual: bool) {
        let t = self.strings();
        if self.source.keys.is_empty() {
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
        self.menu_activity(true, false);
        match self.find() {
            Err(e) => {
                // Offline is normal; never more than a log line unless asked.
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
                self.log("updates: up to date");
                if manual {
                    let body = UpdateStrings::fill(&t.current_body, "", &self.current());
                    self.tell(&t.current_title, &body, MessageDialogKind::Info);
                }
            }
            Ok(Some(update)) => self.offer(update, manual, &t),
        }
        self.menu_activity(false, false);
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
        if !should_offer(manual, &version, self.put_off.as_deref()) {
            return;
        }
        match self.how {
            HowToApply::NotInThisBuild => {
                if manual {
                    self.tell(
                        &t.unavailable_title,
                        &t.unavailable_body,
                        MessageDialogKind::Info,
                    );
                }
            }
            HowToApply::Link => {
                let body = UpdateStrings::fill(&t.deb_body, &version, &current);
                match self.ask(&t.available_title, &body, &t.open_downloads, &t.later) {
                    Answer::Yes => crate::app::open_link(&self.app, DOWNLOAD_PAGE),
                    Answer::No => self.put_off = Some(version),
                }
            }
            HowToApply::Install => {
                let body = UpdateStrings::fill(&t.available_body, &version, &current);
                match self.ask(&t.available_title, &body, &t.install, &t.later) {
                    Answer::Yes => self.install(update, t),
                    Answer::No => {
                        self.log(&format!("updates: {version} put off"));
                        self.put_off = Some(version);
                    }
                }
            }
        }
    }

    fn install(&mut self, update: Update, t: &UpdateStrings) {
        self.menu_activity(true, true);
        let bytes = tauri::async_runtime::block_on(update.download(|_, _| {}, || {}));
        self.menu_activity(true, false);
        let bytes = match bytes {
            Ok(b) => b,
            Err(e) => {
                self.log(&format!("updates: download failed: {e}"));
                self.tell(
                    &t.failed_title,
                    &t.download_failed_body,
                    MessageDialogKind::Warning,
                );
                return;
            }
        };
        self.log(&format!(
            "updates: downloaded and verified {}",
            update.version
        ));
        let busy = (self.host.busy)();
        if let Err(e) = &busy {
            self.log(&format!(
                "updates: couldn't tell whether the runtime is busy: {e}"
            ));
        }
        if ask_before_restart(&busy) {
            if let Answer::No = self.ask(&t.busy_title, &t.busy_body, &t.restart_anyway, &t.later) {
                self.log("updates: restart put off while the runtime was busy");
                self.put_off = Some(update.version.clone());
                return;
            }
        }
        if !(self.host.stop_runtime)() {
            self.log("updates: a quit is already under way, not installing");
            return;
        }
        // Windows: install() starts the installer and exits this process;
        // the installer restarts the app once this process is gone, so that
        // relaunch can't race the root lock.
        match update.install(&bytes) {
            Ok(()) => self.log(&format!(
                "updates: installed {}, restarting",
                update.version
            )),
            Err(e) => {
                // The runtime is already stopped, so the way back is a
                // restart of the version that's still in place. If an Apple
                // event quit is waiting, skip the dialog so it can finish.
                self.log(&format!("updates: install failed: {e}"));
                if !crate::app::appkit_termination_pending(&self.app) {
                    self.tell(
                        &t.failed_title,
                        &t.install_failed_body,
                        MessageDialogKind::Error,
                    );
                }
            }
        }
        crate::app::restart_after_update(&self.app);
    }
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
        assert_eq!(how_to_apply(Some(InstallFormat::Deb)), HowToApply::Link);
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
        let release = source_from(&env, release_endpoint, &["cur", "next"], false);
        assert_eq!(release.endpoint, release_endpoint);
        assert_eq!(release.keys, vec!["cur", "next"]);

        let dev = source_from(&env, release_endpoint, &["cur", "next"], true);
        assert_eq!(dev.endpoint, "http://127.0.0.1:8123/latest.json");
        assert_eq!(dev.keys, vec!["cur", "next", "a2V5"]);
    }

    #[test]
    fn test_builds_have_no_release_endpoint_or_keys() {
        // cargo test builds without SNAPOTTER_RELEASE_BUILD=1.
        assert!(ENDPOINT.is_empty());
        assert!(crate::keys::RELEASE_KEYS.is_empty());
        assert!(crate::keys::RELEASE_BASE.is_empty());

        // No overrides: nothing to trust and nowhere to look.
        let test = source_from(&|_| None, ENDPOINT, crate::keys::RELEASE_KEYS, true);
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
            true,
        );
        assert_eq!(overridden.endpoint, "http://127.0.0.1:8123/latest.json");
        assert_eq!(overridden.keys, vec!["a2V5"]);

        let blank = source_from(&|_| Some("  ".into()), ENDPOINT, &[], true);
        assert!(blank.endpoint.is_empty());
        assert!(blank.keys.is_empty());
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
    fn the_restart_asks_first_unless_the_runtime_is_known_to_be_idle() {
        assert!(!ask_before_restart(&Ok(false)));
        assert!(ask_before_restart(&Ok(true)));
        assert!(ask_before_restart(
            &Err("the health check timed out".into())
        ));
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

    #[test]
    fn no_page_may_call_the_updater_plugin() {
        let cap = include_str!("../capabilities/default.json");
        assert!(!cap.contains("updater"), "the shell drives updates itself");
    }
}
