//! Desktop shell lifecycle telemetry (spec §6.2).
//!
//! Events are queued in memory and a bounded pending list on disk until the
//! runtime's local desktop API can take them. Only fixed event names and
//! closed enum values, identifier-shaped error codes, and validated release
//! versions are ever constructed here: no paths, file names, messages, or raw
//! updater errors. The server keeps the analytics opt-out and property
//! allowlist, so an opted-out install still sends nothing; the route answers
//! 200 while analytics is off so this queue clears instead of retrying.

use std::collections::VecDeque;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::app::ShellLog;
use crate::state::FailedStage;

/// The most events kept across launches; oldest are dropped first.
pub const MAX_PENDING: usize = 64;
const SEND_TIMEOUT: Duration = Duration::from_millis(1500);
const DESKTOP_COOKIE: &str = "snapotter-desktop";

const KNOWN_EVENTS: &[&str] = &[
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

fn safe_code(code: &str) -> String {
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

struct Inner {
    queue: VecDeque<TelemetryEvent>,
    endpoint: Option<(u16, String)>,
}

pub struct Telemetry {
    inner: Mutex<Inner>,
    path: PathBuf,
    log: Arc<ShellLog>,
    client: reqwest::blocking::Client,
}

impl Telemetry {
    pub fn load(path: PathBuf, log: Arc<ShellLog>) -> Arc<Self> {
        let mut queue: VecDeque<TelemetryEvent> = fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<Vec<TelemetryEvent>>(&text).ok())
            .map(|events| {
                events
                    .into_iter()
                    .filter(|e| {
                        KNOWN_EVENTS.contains(&e.event.as_str()) && e.properties.is_object()
                    })
                    .collect()
            })
            .unwrap_or_default();
        while queue.len() > MAX_PENDING {
            queue.pop_front();
        }
        let client = reqwest::blocking::Client::builder()
            .timeout(SEND_TIMEOUT)
            .no_proxy()
            .build()
            .expect("a reqwest client builds");
        Arc::new(Self {
            inner: Mutex::new(Inner {
                queue,
                endpoint: None,
            }),
            path,
            log,
            client,
        })
    }

    pub fn report(&self, event: TelemetryEvent) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if inner.queue.len() >= MAX_PENDING {
            inner.queue.pop_front();
        }
        inner.queue.push_back(event);
        self.flush_locked(&mut inner);
    }

    /// Point the queue at the running runtime and drain what it can take.
    pub fn set_endpoint(&self, port: u16, token: &str) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.endpoint = Some((port, token.to_string()));
        self.flush_locked(&mut inner);
    }

    /// The runtime is gone; keep events queued for the next ready runtime.
    pub fn clear_endpoint(&self) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.endpoint = None;
    }

    #[cfg(test)]
    fn pending(&self) -> usize {
        self.inner.lock().unwrap().queue.len()
    }

    fn send(&self, port: u16, token: &str, event: &TelemetryEvent) -> Delivery {
        let Ok(body) = serde_json::to_vec(event) else {
            return Delivery::Drop;
        };
        let response = self
            .client
            .post(format!("http://127.0.0.1:{port}/api/v1/desktop/events"))
            .header(reqwest::header::COOKIE, format!("{DESKTOP_COOKIE}={token}"))
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body)
            .send();
        match response {
            Ok(r) => classify_status(r.status().as_u16()),
            Err(_) => Delivery::Retry,
        }
    }

    fn flush_locked(&self, inner: &mut Inner) {
        if let Some((port, token)) = inner.endpoint.clone() {
            while let Some(event) = inner.queue.front() {
                match self.send(port, &token, event) {
                    Delivery::Sent | Delivery::Drop => {
                        inner.queue.pop_front();
                    }
                    Delivery::Retry => break,
                }
            }
        }
        self.persist_locked(inner);
    }

    fn persist_locked(&self, inner: &Inner) {
        let events: Vec<&TelemetryEvent> = inner.queue.iter().collect();
        let body = serde_json::to_vec(&events).unwrap_or_else(|_| b"[]".to_vec());
        let mut tmp = self.path.as_os_str().to_owned();
        tmp.push(".tmp");
        let tmp = PathBuf::from(tmp);
        let written = fs::write(&tmp, body).and_then(|_| fs::rename(&tmp, &self.path));
        if let Err(e) = written {
            self.log
                .line(&format!("saving pending telemetry failed: {e}"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;

    fn log_for(dir: &tempfile::TempDir) -> Arc<ShellLog> {
        Arc::new(ShellLog::open(&dir.path().join("shell.log")))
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
        let t = Telemetry::load(path.clone(), log_for(&dir));
        t.report(TelemetryEvent::setup_started("launch", None));
        t.report(TelemetryEvent::update_action(
            "download_completed",
            Some("2.5.0"),
        ));
        assert_eq!(t.pending(), 2);

        let reloaded = Telemetry::load(path.clone(), log_for(&dir));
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
        let loaded = Telemetry::load(path, log_for(&dir));
        assert_eq!(loaded.pending(), MAX_PENDING);
    }

    #[test]
    fn a_ready_runtime_drains_the_queue_over_the_desktop_api() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pending-telemetry.json");
        let t = Telemetry::load(path.clone(), log_for(&dir));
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
        assert_eq!(t.pending(), 0);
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
        assert_eq!(fs::read_to_string(path).unwrap(), "[]");
    }

    #[test]
    fn a_rejected_event_is_dropped_and_a_failed_send_stays_queued() {
        assert!(matches!(classify_status(200), Delivery::Sent));
        assert!(matches!(classify_status(204), Delivery::Sent));
        assert!(matches!(classify_status(400), Delivery::Drop));
        assert!(matches!(classify_status(500), Delivery::Retry));
        assert!(matches!(classify_status(503), Delivery::Retry));

        let dir = tempfile::tempdir().unwrap();
        let t = Telemetry::load(dir.path().join("pending-telemetry.json"), log_for(&dir));
        t.report(TelemetryEvent::setup_started("launch", None));
        // Nothing listening on this port: the event stays queued and persisted.
        t.set_endpoint(1, "token");
        assert_eq!(t.pending(), 1);
        let saved: Vec<TelemetryEvent> =
            fs::read_to_string(dir.path().join("pending-telemetry.json"))
                .map(|s| serde_json::from_str(&s).unwrap())
                .unwrap();
        assert_eq!(saved.len(), 1);
    }
}
