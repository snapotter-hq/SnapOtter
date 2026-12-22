//! Desktop shell lifecycle telemetry (spec §6.2).
//!
//! Events are queued in memory and a bounded pending list on disk until the
//! runtime's local desktop API can take them. Only fixed event names and
//! closed enum values, identifier-shaped error codes, and validated release
//! versions are ever constructed here: no paths, file names, messages, or raw
//! updater errors.
//!
//! A release sends its events straight to PostHog, because the setups worth
//! knowing about are the ones that never get an engine. Any other build has no
//! PostHog address and hands them to the engine's desktop route, which keeps
//! its own opt-out and allowlist. An event only ever takes one of the two, and
//! nothing is queued or sent while the analytics choice isn't on.

use std::collections::VecDeque;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::app::ShellLog;
use crate::reporting::consent::Consent;
use crate::reporting::facts::Facts;
use crate::reporting::{now_ms, write_atomic, PostHog};
use crate::state::FailedStage;

/// The most events kept across launches; oldest are dropped first.
pub const MAX_PENDING: usize = 64;
const SEND_TIMEOUT: Duration = Duration::from_millis(1500);
const DIRECT_TIMEOUT: Duration = Duration::from_secs(15);
pub(crate) const DESKTOP_COOKIE: &str = "snapotter-desktop";

const KNOWN_EVENTS: &[&str] = &[
    "desktop_launched",
    "desktop_setup_started",
    "desktop_setup_completed",
    "desktop_setup_failed",
    "desktop_prereq_action",
    "desktop_update_checked",
    "desktop_update_action",
];

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TelemetryEvent {
    pub event: String,
    pub properties: Value,
}

pub(crate) fn safe_code(code: &str) -> String {
    let lower = code.to_ascii_lowercase();
    let ok = lower.len() <= 64
        && lower
            .as_bytes()
            .first()
            .is_some_and(|b| b.is_ascii_lowercase())
        && lower
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
    if ok {
        lower
    } else {
        "other".to_string()
    }
}

fn safe_version(version: &str) -> Option<String> {
    let ok = !version.is_empty()
        && version.len() <= 40
        && version
            .as_bytes()
            .first()
            .is_some_and(|b| b.is_ascii_alphanumeric())
        && version
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'));
    ok.then(|| version.to_string())
}

fn millis(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}

impl TelemetryEvent {
    fn new(event: &str, properties: Value) -> Self {
        Self {
            event: event.to_string(),
            properties,
        }
    }

    /// The words in it, for the trail that goes with a crash report.
    fn trail(&self) -> String {
        let words = self.properties.as_object().into_iter().flat_map(|p| {
            p.values()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect::<Vec<_>>()
        });
        std::iter::once(self.event.clone())
            .chain(words)
            .collect::<Vec<_>>()
            .join(" ")
    }

    /// The app opened. `previous_exit` is one of `PreviousExit`'s words.
    pub fn launched(first_run: bool, previous_exit: &str) -> Self {
        Self::new(
            "desktop_launched",
            json!({ "first_run": first_run, "previous_exit": previous_exit }),
        )
    }

    pub fn setup_started(trigger: &str, wsl_status: Option<&str>) -> Self {
        let mut props = json!({ "trigger": trigger });
        if let Some(status) = wsl_status {
            props["wsl_status"] = json!(status);
        }
        Self::new("desktop_setup_started", props)
    }

    pub fn setup_completed(trigger: Option<&str>, duration: Duration) -> Self {
        let mut props = json!({ "duration_ms": millis(duration) });
        if let Some(trigger) = trigger {
            props["trigger"] = json!(trigger);
        }
        Self::new("desktop_setup_completed", props)
    }

    pub fn setup_failed(
        stage: FailedStage,
        error_code: &str,
        trigger: Option<&str>,
        duration: Option<Duration>,
    ) -> Self {
        let mut props = json!({
            "failed_stage": stage.as_str(),
            "error_code": safe_code(error_code),
        });
        if let Some(trigger) = trigger {
            props["trigger"] = json!(trigger);
        }
        if let Some(duration) = duration {
            props["duration_ms"] = json!(millis(duration));
        }
        Self::new("desktop_setup_failed", props)
    }

    pub fn prereq_action(prereq: &str, outcome: &str, error_code: Option<&str>) -> Self {
        let mut props = json!({ "prereq": prereq, "outcome": outcome });
        if let Some(code) = error_code {
            props["error_code"] = json!(safe_code(code));
        }
        Self::new("desktop_prereq_action", props)
    }

    pub fn update_checked(trigger: &str, result: &str, target_version: Option<&str>) -> Self {
        let mut props = json!({ "trigger": trigger, "result": result });
        if let Some(version) = target_version.and_then(safe_version) {
            props["target_version"] = json!(version);
        }
        Self::new("desktop_update_checked", props)
    }

    pub fn update_action(action: &str, target_version: Option<&str>) -> Self {
        let mut props = json!({ "action": action });
        if let Some(version) = target_version.and_then(safe_version) {
            props["target_version"] = json!(version);
        }
        Self::new("desktop_update_action", props)
    }
}

enum Delivery {
    Sent,
    Drop,
    Retry,
}

fn classify_status(status: u16) -> Delivery {
    if (200..300).contains(&status) {
        Delivery::Sent
    } else if matches!(status, 400 | 404 | 413 | 422) {
        // The event is malformed or no longer accepted; dropping avoids a
        // poison entry blocking every later event.
        Delivery::Drop
    } else {
        Delivery::Retry
    }
}

/// An event waiting to go out. The id, time and install it belongs to are
/// fixed when it is queued, so a send that is repeated after a crash is the
/// same event to PostHog, which counts it once.
#[derive(Clone, Serialize, Deserialize)]
struct Queued {
    #[serde(flatten)]
    event: TelemetryEvent,
    #[serde(default)]
    uuid: String,
    /// Unix milliseconds.
    #[serde(default)]
    at: u64,
    #[serde(default)]
    instance_id: String,
    #[serde(default)]
    facts: Facts,
}

/// Where a release sends its events itself, so a setup that never gets an
/// engine still counts. Every other build hands them to the engine.
#[derive(Clone)]
pub struct Direct {
    pub posthog: PostHog,
    pub facts: fn() -> Facts,
}

struct Inner {
    queue: VecDeque<Queued>,
    endpoint: Option<(u16, String)>,
    /// Don't try before this. A new endpoint clears it.
    not_before: Option<Instant>,
    dirty: bool,
    shutdown: bool,
}

/// State shared with the dedicated telemetry worker thread. The worker owns
/// all HTTP and file I/O; callers only enqueue or change the endpoint under a
/// short mutex, so `open_app` and the supervisor never wait on the queue,
/// disk, or a stalled request.
struct Shared {
    inner: Mutex<Inner>,
    wake: Condvar,
    path: PathBuf,
    log: Arc<ShellLog>,
    consent: Arc<Consent>,
    direct: Option<Direct>,
    client: reqwest::blocking::Client,
}

const ENGINE_BACKOFF: Duration = Duration::from_millis(500);
const DIRECT_BACKOFF: Duration = Duration::from_secs(5);
const LONGEST_BACKOFF: Duration = Duration::from_secs(15 * 60);
/// How often a waiting queue looks at the analytics choice again.
const CHOICE_CHECK: Duration = Duration::from_secs(10);

pub struct Telemetry {
    shared: Arc<Shared>,
}

impl Drop for Telemetry {
    fn drop(&mut self) {
        let mut inner = self.shared.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.shutdown = true;
        self.shared.wake.notify_all();
    }
}

/// `2026-12-22T09:30:00.123Z`.
fn iso_time(ms: u64) -> String {
    let (days, rest) = (ms / 86_400_000, ms % 86_400_000);
    // Days to a calendar date, counting years from March so a leap day is
    // the last day of its year.
    let z = days + 719_468;
    let era = z / 146_097;
    let doe = z % 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + u64::from(month <= 2);
    let secs = rest / 1000;
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        secs / 3600,
        secs / 60 % 60,
        secs % 60,
        rest % 1000
    )
}

/// The same shape and IP rules as the engine's own PostHog client: no person
/// profile, no IP and no location lookup.
fn direct_body(key: &str, q: &Queued) -> Value {
    let mut properties = q.event.properties.clone();
    for (name, value) in q.facts.pairs() {
        properties[name] = json!(value);
    }
    properties["deploy_mode"] = json!("desktop");
    properties["instance_id"] = json!(q.instance_id);
    properties["$ip"] = json!("0.0.0.0");
    properties["$geoip_disable"] = json!(true);
    properties["$process_person_profile"] = json!(false);
    properties["$lib"] = json!("snapotter-desktop");
    json!({
        "api_key": key,
        "sent_at": iso_time(now_ms()),
        "batch": [{
            "type": "capture",
            "event": q.event.event,
            "distinct_id": q.instance_id,
            "uuid": q.uuid,
            "timestamp": iso_time(q.at),
            "properties": properties,
        }],
    })
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn send(&self, endpoint: Option<(u16, String)>, q: &Queued) -> Delivery {
        let request = if let Some(direct) = &self.direct {
            // An engine that is up but silent may hold a fresh opt-out.
            if !self.consent.refresh() || !self.consent.is_on() {
                return Delivery::Retry;
            }
            let Ok(body) = serde_json::to_vec(&direct_body(&direct.posthog.key, q)) else {
                return Delivery::Drop;
            };
            self.client
                .post(format!("{}/batch/", direct.posthog.host))
                .body(body)
        } else {
            let Some((port, token)) = endpoint else {
                return Delivery::Retry;
            };
            let Ok(body) = serde_json::to_vec(&q.event) else {
                return Delivery::Drop;
            };
            self.client
                .post(format!("http://127.0.0.1:{port}/api/v1/desktop/events"))
                .header(reqwest::header::COOKIE, format!("{DESKTOP_COOKIE}={token}"))
                .body(body)
        };
        match request
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .send()
        {
            Ok(r) => classify_status(r.status().as_u16()),
            Err(_) => Delivery::Retry,
        }
    }

    fn persist_locked(&self, inner: &mut Inner) {
        if !std::mem::take(&mut inner.dirty) {
            return;
        }
        let body = serde_json::to_vec(&inner.queue).unwrap_or_else(|_| b"[]".to_vec());
        if let Err(e) = write_atomic(&self.path, &body) {
            self.log
                .line(&format!("saving pending telemetry failed: {e}"));
        }
    }

    fn flush_loop(self: Arc<Self>) {
        let first_backoff = if self.direct.is_some() {
            DIRECT_BACKOFF
        } else {
            ENGINE_BACKOFF
        };
        let mut backoff = first_backoff;
        let mut inner = self.lock();
        loop {
            if inner.shutdown {
                return;
            }
            if !inner.queue.is_empty() && !self.consent.is_on() {
                inner.queue.clear();
                inner.dirty = true;
            }
            self.persist_locked(&mut inner);
            let wait = inner
                .not_before
                .and_then(|t| t.checked_duration_since(Instant::now()));
            let reachable = self.direct.is_some() || inner.endpoint.is_some();
            let next = inner.queue.front().cloned();
            let Some(next) = next.filter(|_| reachable && wait.is_none()) else {
                let wait = wait.unwrap_or(CHOICE_CHECK).min(CHOICE_CHECK);
                inner = if inner.queue.is_empty() {
                    self.wake.wait(inner).unwrap_or_else(|e| e.into_inner())
                } else {
                    let waited = self.wake.wait_timeout(inner, wait);
                    waited.unwrap_or_else(|e| e.into_inner()).0
                };
                continue;
            };
            let endpoint = inner.endpoint.clone();
            drop(inner);
            let delivery = self.send(endpoint, &next);
            inner = self.lock();
            if matches!(delivery, Delivery::Retry) {
                inner.not_before = Some(Instant::now() + backoff);
                if self.direct.is_some() {
                    backoff = (backoff * 2).min(LONGEST_BACKOFF);
                }
                continue;
            }
            backoff = first_backoff;
            // By id: a full queue may have dropped this one meanwhile.
            inner.queue.retain(|q| q.uuid != next.uuid);
            inner.dirty = true;
        }
    }
}

impl Telemetry {
    pub fn load(
        path: PathBuf,
        log: Arc<ShellLog>,
        consent: Arc<Consent>,
        direct: Option<Direct>,
    ) -> Arc<Self> {
        let mut queue: VecDeque<Queued> = fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<Vec<Queued>>(&text).ok())
            .unwrap_or_default()
            .into();
        queue.retain(|q| {
            KNOWN_EVENTS.contains(&q.event.event.as_str()) && q.event.properties.is_object()
        });
        while queue.len() > MAX_PENDING {
            queue.pop_front();
        }
        for q in queue.iter_mut().filter(|q| q.uuid.is_empty()) {
            q.uuid = uuid::Uuid::new_v4().to_string();
            q.at = now_ms();
            q.instance_id = consent.instance_id();
        }
        let client = reqwest::blocking::Client::builder();
        let client = if direct.is_some() {
            client
                .timeout(DIRECT_TIMEOUT)
                .redirect(reqwest::redirect::Policy::none())
        } else {
            client.timeout(SEND_TIMEOUT).no_proxy()
        };
        let client = client.build().expect("a reqwest client builds");
        let shared = Arc::new(Shared {
            inner: Mutex::new(Inner {
                queue,
                endpoint: None,
                not_before: None,
                dirty: false,
                shutdown: false,
            }),
            wake: Condvar::new(),
            path,
            log: log.clone(),
            consent,
            direct,
            client,
        });
        let worker = shared.clone();
        if let Err(e) = std::thread::Builder::new()
            .name("telemetry".into())
            .spawn(move || worker.flush_loop())
        {
            log.line(&format!("starting the telemetry worker failed: {e}"));
        }
        Arc::new(Self { shared })
    }

    /// Queues the event, or forgets it when the analytics choice isn't on.
    pub fn report(&self, event: TelemetryEvent) {
        if !self.shared.consent.is_on() {
            return;
        }
        crate::reporting::note("event", &event.trail());
        if event.properties["action"] == "install_failed" {
            crate::reporting::update_failed("install_failed");
        }
        let facts = self.shared.direct.as_ref().map(|d| (d.facts)());
        let queued = Queued {
            event,
            uuid: uuid::Uuid::new_v4().to_string(),
            at: now_ms(),
            instance_id: self.shared.consent.instance_id(),
            facts: facts.unwrap_or_default(),
        };
        let mut inner = self.shared.lock();
        if inner.queue.len() >= MAX_PENDING {
            inner.queue.pop_front();
        }
        inner.queue.push_back(queued);
        inner.dirty = true;
        self.shared.wake.notify_one();
    }

    /// Point the queue at the running runtime. Returns at once; the worker
    /// drains the queue off the supervisor thread.
    pub fn set_endpoint(&self, port: u16, token: &str) {
        self.shared.consent.set_endpoint(port, token);
        crate::reporting::nudge();
        let mut inner = self.shared.lock();
        inner.endpoint = Some((port, token.to_string()));
        inner.not_before = None;
        self.shared.wake.notify_one();
    }

    /// The runtime is gone; keep events queued for the next ready runtime.
    pub fn clear_endpoint(&self) {
        self.shared.consent.clear_endpoint();
        self.shared.lock().endpoint = None;
    }

    #[cfg(test)]
    fn pending(&self) -> usize {
        self.shared.inner.lock().unwrap().queue.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reporting::consent::ShellSays;
    use crate::reporting::testing::Stub;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;

    fn log_for(dir: &tempfile::TempDir) -> Arc<ShellLog> {
        Arc::new(ShellLog::open(&dir.path().join("shell.log")))
    }

    const ID: &str = "3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41";

    fn consent(dir: &tempfile::TempDir) -> Arc<Consent> {
        let shell = ShellSays {
            instance_id: ID,
            first_boot: None,
            lost: false,
            used_before: false,
        };
        Consent::open(dir.path().join("analytics-choice.json"), false, Some(shell))
    }

    fn via_engine(dir: &tempfile::TempDir, path: PathBuf) -> Arc<Telemetry> {
        Telemetry::load(path, log_for(dir), consent(dir), None)
    }

    fn direct(dir: &tempfile::TempDir, port: u16) -> Arc<Telemetry> {
        let direct = Direct {
            posthog: PostHog {
                host: format!("http://127.0.0.1:{port}"),
                key: "phc_test".into(),
            },
            facts: || Facts::here("2.4.0-r1"),
        };
        let path = dir.path().join("pending-telemetry.json");
        Telemetry::load(path, log_for(dir), consent(dir), Some(direct))
    }

    fn sent(request: &str) -> Value {
        serde_json::from_str(request.split_once("\r\n\r\n").unwrap().1).unwrap()
    }

    fn wait_for(what: &str, pred: impl Fn() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !pred() {
            assert!(Instant::now() < deadline, "timed out waiting for {what}");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn saved_events(path: &PathBuf) -> Vec<TelemetryEvent> {
        fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    #[test]
    fn codes_are_lowercased_and_anything_else_falls_back() {
        assert_eq!(safe_code("sha256_mismatch"), "sha256_mismatch");
        assert_eq!(safe_code("WSL_E_SOMETHING_NEW"), "wsl_e_something_new");
        assert_eq!(safe_code("/Users/alice/file"), "other");
        assert_eq!(safe_code("two words"), "other");
        assert_eq!(safe_code(""), "other");
    }

    #[test]
    fn versions_must_look_like_release_versions() {
        assert_eq!(safe_version("2.5.0"), Some("2.5.0".into()));
        assert_eq!(safe_version("2.5.0-rc.1"), Some("2.5.0-rc.1".into()));
        assert_eq!(safe_version("https://evil.example/x"), None);
        assert_eq!(safe_version("has space"), None);
        assert_eq!(safe_version(""), None);
    }

    #[test]
    fn events_carry_only_the_closed_schema_fields() {
        assert_eq!(
            TelemetryEvent::setup_started("setup", Some("missing_wsl")),
            TelemetryEvent {
                event: "desktop_setup_started".into(),
                properties: json!({"trigger": "setup", "wsl_status": "missing_wsl"}),
            }
        );
        assert_eq!(
            TelemetryEvent::setup_failed(
                FailedStage::VerifySig,
                "sha256_mismatch",
                Some("setup"),
                Some(Duration::from_millis(420))
            ),
            TelemetryEvent {
                event: "desktop_setup_failed".into(),
                properties: json!({
                    "failed_stage": "verify_sig",
                    "error_code": "sha256_mismatch",
                    "trigger": "setup",
                    "duration_ms": 420,
                }),
            }
        );
        assert_eq!(
            TelemetryEvent::update_checked("auto", "available", Some("2.5.0")),
            TelemetryEvent {
                event: "desktop_update_checked".into(),
                properties: json!({
                    "trigger": "auto",
                    "result": "available",
                    "target_version": "2.5.0",
                }),
            }
        );
        assert_eq!(
            TelemetryEvent::prereq_action("wsl_install", "failed", Some("wsl_error")),
            TelemetryEvent {
                event: "desktop_prereq_action".into(),
                properties: json!({
                    "prereq": "wsl_install",
                    "outcome": "failed",
                    "error_code": "wsl_error",
                }),
            }
        );
    }

    #[test]
    fn queued_events_persist_and_reload_bounded_to_known_events() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pending-telemetry.json");
        let t = via_engine(&dir, path.clone());
        t.report(TelemetryEvent::setup_started("launch", None));
        t.report(TelemetryEvent::update_action(
            "download_completed",
            Some("2.5.0"),
        ));
        assert_eq!(t.pending(), 2);
        wait_for("the queue file", || saved_events(&path).len() == 2);

        let reloaded = via_engine(&dir, path.clone());
        assert_eq!(reloaded.pending(), 2);

        // An old or hand-edited file with unknown events is filtered, and an
        // oversized queue keeps only the newest MAX_PENDING entries.
        let mut events: Vec<TelemetryEvent> = (0..MAX_PENDING + 5)
            .map(|_| TelemetryEvent::setup_started("launch", None))
            .collect();
        events.push(TelemetryEvent {
            event: "not_an_event".into(),
            properties: json!({"x": 1}),
        });
        fs::write(&path, serde_json::to_vec(&events).unwrap()).unwrap();
        let loaded = via_engine(&dir, path);
        assert_eq!(loaded.pending(), MAX_PENDING);
    }

    #[test]
    fn a_ready_runtime_drains_the_queue_over_the_desktop_api() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pending-telemetry.json");
        let t = via_engine(&dir, path.clone());
        t.report(TelemetryEvent::setup_started("setup", None));

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = Vec::new();
            let mut chunk = [0u8; 4096];
            loop {
                let n = stream.read(&mut chunk).unwrap();
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&chunk[..n]);
                let text = String::from_utf8_lossy(&buf);
                if let Some(head) = text.find("\r\n\r\n") {
                    let headers = &text[..head];
                    let len = headers
                        .lines()
                        .find_map(|l| {
                            l.to_ascii_lowercase()
                                .strip_prefix("content-length: ")
                                .map(|v| v.trim().parse::<usize>().unwrap_or(0))
                        })
                        .unwrap_or(0);
                    if buf.len() >= head + 4 + len {
                        break;
                    }
                }
            }
            tx.send(String::from_utf8_lossy(&buf).to_string()).unwrap();
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}")
                .unwrap();
        });

        t.set_endpoint(port, "test-token");
        wait_for("the worker to drain the queue", || t.pending() == 0);
        let request = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(
            request.starts_with("POST /api/v1/desktop/events "),
            "{request}"
        );
        assert!(
            request
                .to_ascii_lowercase()
                .contains("cookie: snapotter-desktop=test-token"),
            "{request}"
        );
        assert!(request.contains("\"desktop_setup_started\""), "{request}");
        assert!(request.contains("\"trigger\":\"setup\""), "{request}");
        wait_for("the emptied queue file", || {
            fs::read_to_string(&path).is_ok_and(|s| s == "[]")
        });
    }

    #[test]
    fn reporting_and_setting_endpoint_never_block_the_caller() {
        let dir = tempfile::tempdir().unwrap();
        let t = via_engine(&dir, dir.path().join("pending-telemetry.json"));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (accepted_tx, accepted_rx) = mpsc::channel();
        let holder = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = accepted_tx.send(());
            // Hold the request open past the 500 ms sleep in the test so a
            // synchronous flush in the caller would be obvious.
            std::thread::sleep(Duration::from_millis(300));
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}");
        });

        let started = Instant::now();
        t.report(TelemetryEvent::setup_started("launch", None));
        t.set_endpoint(port, "token");
        t.report(TelemetryEvent::update_action("declined", Some("2.5.0")));
        let elapsed = started.elapsed();
        assert!(
            elapsed < Duration::from_millis(200),
            "caller blocked for {elapsed:?}"
        );
        assert!(
            accepted_rx.recv_timeout(Duration::from_secs(5)).is_ok(),
            "the worker should have connected on its own thread"
        );
        drop(t);
        holder.join().unwrap();
    }

    #[test]
    fn a_rejected_event_is_dropped_and_a_failed_send_stays_queued() {
        assert!(matches!(classify_status(200), Delivery::Sent));
        assert!(matches!(classify_status(204), Delivery::Sent));
        assert!(matches!(classify_status(400), Delivery::Drop));
        assert!(matches!(classify_status(500), Delivery::Retry));
        assert!(matches!(classify_status(503), Delivery::Retry));

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pending-telemetry.json");
        let t = via_engine(&dir, path.clone());
        t.report(TelemetryEvent::setup_started("launch", None));
        // Nothing listening on this port: the event stays queued and persisted.
        t.set_endpoint(1, "token");
        assert_eq!(t.pending(), 1);
        wait_for("the persisted queue", || saved_events(&path).len() == 1);
    }

    #[test]
    fn times_are_written_the_way_posthog_reads_them() {
        assert_eq!(iso_time(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso_time(951_782_400_000), "2000-02-29T00:00:00.000Z");
        assert_eq!(iso_time(1_798_761_599_999), "2026-12-31T23:59:59.999Z");
    }

    #[test]
    fn a_release_sends_a_failed_setup_without_an_engine() {
        let dir = tempfile::tempdir().unwrap();
        let posthog = Stub::start(200, "{}");
        let t = direct(&dir, posthog.port);
        t.report(TelemetryEvent::setup_failed(
            FailedStage::Extract,
            "io",
            Some("setup"),
            None,
        ));
        wait_for("the event", || t.pending() == 0);
        let request = &posthog.requests()[0];
        assert!(request.starts_with("POST /batch/ "), "{request}");
        let body = sent(request);
        assert_eq!(body["api_key"], "phc_test");
        let event = &body["batch"][0];
        assert_eq!(event["event"], "desktop_setup_failed");
        assert_eq!(event["distinct_id"], ID);
        let props = event["properties"].as_object().unwrap();
        assert_eq!(props["failed_stage"], "extract");
        assert_eq!(props["instance_id"], ID);
        assert_eq!(props["$ip"], "0.0.0.0");
        assert_eq!(props["$geoip_disable"], true);
        assert_eq!(props["deploy_mode"], "desktop");
        assert_eq!(props["engine_version"], "2.4.0-r1");
        assert!(props.contains_key("host_os") && props.contains_key("shell_version"));
    }

    #[test]
    fn a_release_never_uses_the_engine_route_as_well() {
        let dir = tempfile::tempdir().unwrap();
        let posthog = Stub::start(200, "{}");
        let engine = Stub::start(200, &format!(r#"{{"enabled":true,"instanceId":"{ID}"}}"#));
        let t = direct(&dir, posthog.port);
        t.set_endpoint(engine.port, "tok");
        t.report(TelemetryEvent::launched(true, "none"));
        wait_for("the event", || t.pending() == 0);
        assert_eq!(posthog.requests().len(), 1);
        assert!(engine
            .requests()
            .iter()
            .all(|r| r.starts_with("GET /api/v1/config/analytics ")));
    }

    #[test]
    fn a_send_repeated_after_a_crash_is_the_same_event() {
        let dir = tempfile::tempdir().unwrap();
        let busy = Stub::start(503, "{}");
        let t = direct(&dir, busy.port);
        t.report(TelemetryEvent::launched(true, "none"));
        wait_for("the first try", || !busy.requests().is_empty());
        drop(t);
        // The next launch, with the event still on disk.
        let posthog = Stub::start(200, "{}");
        let t = direct(&dir, posthog.port);
        wait_for("the second try", || t.pending() == 0);
        let (first, second) = (sent(&busy.requests()[0]), sent(&posthog.requests()[0]));
        for field in ["uuid", "timestamp", "distinct_id", "event", "properties"] {
            assert_eq!(
                first["batch"][0][field], second["batch"][0][field],
                "{field}"
            );
            assert!(!first["batch"][0][field].is_null());
        }
    }

    #[test]
    fn an_opt_out_empties_the_queue_and_sends_nothing_more() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pending-telemetry.json");
        let posthog = Stub::start(200, "{}");
        let t = via_engine(&dir, path.clone());
        t.report(TelemetryEvent::launched(true, "none"));
        wait_for("the queue file", || saved_events(&path).len() == 1);
        drop(t);

        // The engine says no before the queued event could go.
        let engine = Stub::start(200, r#"{"enabled":false,"instanceId":""}"#);
        let choice = consent(&dir);
        choice.set_endpoint(engine.port, "tok");
        let t = Telemetry::load(
            path.clone(),
            log_for(&dir),
            choice,
            Some(Direct {
                posthog: PostHog {
                    host: format!("http://127.0.0.1:{}", posthog.port),
                    key: "phc_test".into(),
                },
                facts: Facts::default,
            }),
        );
        wait_for("the queue to be dropped", || {
            t.shared.wake.notify_all();
            fs::read_to_string(&path).is_ok_and(|s| s == "[]")
        });
        t.report(TelemetryEvent::launched(false, "crash"));
        assert_eq!(t.pending(), 0);
        // And on a later launch whose engine never starts.
        drop(t);
        let t = direct(&dir, posthog.port);
        t.report(TelemetryEvent::launched(false, "crash"));
        assert_eq!(t.pending(), 0);
        assert!(posthog.requests().is_empty());
    }

    #[test]
    fn an_engine_that_does_not_answer_holds_events_back() {
        let dir = tempfile::tempdir().unwrap();
        let posthog = Stub::start(200, "{}");
        let engine = Stub::start(503, "{}");
        let t = direct(&dir, posthog.port);
        t.set_endpoint(engine.port, "tok");
        t.report(TelemetryEvent::launched(true, "none"));
        wait_for("the question", || !engine.requests().is_empty());
        assert_eq!(t.pending(), 1);
        assert!(posthog.requests().is_empty());
    }
}
