//! Idle stop: the runtime stops while nobody uses it and starts again when
//! the window comes back, the way Docker Desktop's Resource Saver does. It
//! takes the whole runtime's memory back (on macOS and Windows, the VM's).
//!
//! Idle means the window has been out of focus (minimized, hidden or behind
//! another window) and every activity check in that time found no job
//! running or queued, no feature bundle installing and no upload or tool
//! request in flight. A focused window never stops. The checks run only
//! while the window is out of focus, and rarely.

use std::time::{Duration, Instant};

use serde_json::Value;

/// How long the window has to be out of focus, with nothing running.
pub const STOP_AFTER: Duration = Duration::from_secs(15 * 60);
const POLL_MIN: Duration = Duration::from_secs(1);
const POLL_MAX: Duration = Duration::from_secs(60);

/// The window's session cookie (apps/api/src/lib/desktop-mode.ts
/// DESKTOP_COOKIE). The activity check sends it the way the window does.
const SESSION_COOKIE: &str = "snapotter-desktop";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct IdleTiming {
    pub stop_after: Duration,
    pub poll_every: Duration,
}

impl IdleTiming {
    /// A check about four times per stop delay, at most once a minute.
    pub fn for_delay(stop_after: Duration) -> Self {
        Self {
            stop_after,
            poll_every: (stop_after / 4).clamp(POLL_MIN, POLL_MAX),
        }
    }
}

/// STOP_AFTER, or in a fleet-test build SNAPOTTER_TEST_IDLE_STOP_SECS, so a
/// harness can watch a stop without waiting 15 minutes.
pub fn timing() -> IdleTiming {
    #[cfg(feature = "fleet-test")]
    if let Some(d) = parse_override(std::env::var("SNAPOTTER_TEST_IDLE_STOP_SECS").ok()) {
        return IdleTiming::for_delay(d);
    }
    IdleTiming::for_delay(STOP_AFTER)
}

#[cfg(any(test, feature = "fleet-test"))]
fn parse_override(v: Option<String>) -> Option<Duration> {
    v?.trim()
        .parse::<u64>()
        .ok()
        .filter(|s| *s > 0)
        .map(Duration::from_secs)
}

/// When to check for activity and when to stop. The supervisor feeds it
/// focus changes and check results; it holds no clock of its own.
pub struct IdleClock {
    timing: IdleTiming,
    focused: bool,
    next_poll: Option<Instant>,
    quiet_since: Option<Instant>,
}

impl IdleClock {
    /// `focused` is the window's real state when the clock starts. A window
    /// that opens behind another one, or never gets focus at all, sends no
    /// focus event, so assuming it is in front would keep it up forever.
    pub fn new(timing: IdleTiming, focused: bool) -> Self {
        Self {
            timing,
            focused,
            next_poll: None,
            quiet_since: None,
        }
    }

    pub fn focused(&self) -> bool {
        self.focused
    }

    /// Focus came or went. Losing it starts the checks with one right away;
    /// getting it back ends them. A repeat of the current state changes
    /// nothing, so a second blur doesn't restart the count.
    pub fn set_focused(&mut self, focused: bool, now: Instant) {
        if focused == self.focused {
            return;
        }
        self.focused = focused;
        self.restart(now);
    }

    /// Starts the count over, as when the runtime has just become Ready.
    pub fn restart(&mut self, now: Instant) {
        self.quiet_since = None;
        self.next_poll = (!self.focused).then_some(now);
    }

    pub fn poll_due(&self, now: Instant) -> bool {
        self.next_poll.is_some_and(|t| now >= t)
    }

    /// Records one check. True when the runtime has been quiet, with the
    /// window out of focus, for the whole stop delay. A busy check (or one
    /// that failed, which the caller reports as busy) starts the count over.
    pub fn record(&mut self, busy: bool, now: Instant) -> bool {
        if self.focused {
            return false;
        }
        self.next_poll = Some(now + self.timing.poll_every);
        if busy {
            self.quiet_since = None;
            return false;
        }
        let since = *self.quiet_since.get_or_insert(now);
        now.duration_since(since) >= self.timing.stop_after
    }
}

/// Whether the runtime has work, from GET /api/v1/admin/health and GET
/// /api/v1/features. Anything missing or unreadable is an error, which the
/// caller treats as busy: an unknown never stops the runtime.
pub fn busy_from(health: &Value, features: &Value) -> Result<bool, String> {
    let count = |v: &Value| v.as_u64();
    let queue = &health["queue"];
    let (Some(active), Some(pending)) = (count(&queue["active"]), count(&queue["pending"])) else {
        return Err("the health answer has no queue counts".into());
    };
    // Newer runtimes also count delayed jobs and requests still being
    // handled (an upload, a tool run); older ones leave them out.
    let delayed = count(&queue["delayed"]).unwrap_or(0);
    let in_flight = count(&health["requestsInFlight"]).unwrap_or(0);
    let Some(bundles) = features["bundles"].as_array() else {
        return Err("the features answer has no bundles".into());
    };
    let installing = bundles
        .iter()
        .any(|b| matches!(b["status"].as_str(), Some("queued" | "installing")));
    Ok(active + pending + delayed + in_flight > 0 || installing)
}

/// The activity check, over the same loopback port and session cookie the
/// window uses. The token goes only into the Cookie header, never a URL or
/// a log line.
pub struct ActivityProbe {
    client: reqwest::blocking::Client,
}

impl Default for ActivityProbe {
    fn default() -> Self {
        Self::new()
    }
}

impl ActivityProbe {
    pub fn new() -> Self {
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(5))
            .no_proxy()
            .tls_built_in_root_certs(false)
            .build()
            .expect("a reqwest client builds");
        Self { client }
    }

    fn get(&self, port: u16, token: &str, path: &str) -> Result<Value, String> {
        let r = self
            .client
            .get(format!("http://127.0.0.1:{port}{path}"))
            .header(reqwest::header::COOKIE, format!("{SESSION_COOKIE}={token}"))
            .send()
            .map_err(|e| format!("{path}: {}", e.without_url()))?;
        if !r.status().is_success() {
            return Err(format!("{path}: HTTP {}", r.status().as_u16()));
        }
        let body = r
            .text()
            .map_err(|e| format!("{path}: {}", e.without_url()))?;
        serde_json::from_str(&body).map_err(|e| format!("{path}: {e}"))
    }

    pub fn busy(&self, port: u16, token: &str) -> Result<bool, String> {
        let health = self.get(port, token, "/api/v1/admin/health")?;
        let features = self.get(port, token, "/api/v1/features")?;
        busy_from(&health, &features)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::{BufRead, BufReader, Write};

    const S: Duration = Duration::from_secs(1);

    fn timing() -> IdleTiming {
        IdleTiming {
            stop_after: 10 * S,
            poll_every: 2 * S,
        }
    }

    #[test]
    fn the_check_runs_about_four_times_per_delay_and_at_most_once_a_minute() {
        assert_eq!(IdleTiming::for_delay(STOP_AFTER).poll_every, 60 * S);
        assert_eq!(IdleTiming::for_delay(20 * S).poll_every, 5 * S);
        assert_eq!(IdleTiming::for_delay(2 * S).poll_every, S);
    }

    #[test]
    fn the_test_override_takes_whole_positive_seconds_only() {
        assert_eq!(parse_override(Some("30".into())), Some(30 * S));
        assert_eq!(parse_override(Some(" 5\n".into())), Some(5 * S));
        for bad in ["0", "-1", "1.5", "soon", ""] {
            assert_eq!(parse_override(Some(bad.into())), None, "{bad}");
        }
        assert_eq!(parse_override(None), None);
    }

    #[cfg(not(feature = "fleet-test"))]
    #[test]
    fn a_normal_build_always_waits_fifteen_minutes() {
        assert_eq!(super::timing().stop_after, STOP_AFTER);
    }

    #[test]
    fn a_focused_window_never_checks_and_never_stops() {
        let t0 = Instant::now();
        let mut c = IdleClock::new(timing(), true);
        assert!(!c.poll_due(t0 + 3600 * S));
        assert!(!c.record(false, t0 + 3600 * S));
    }

    #[test]
    fn losing_focus_checks_at_once_then_on_the_interval() {
        let t0 = Instant::now();
        let mut c = IdleClock::new(timing(), true);
        c.set_focused(false, t0);
        assert!(c.poll_due(t0));
        assert!(!c.record(false, t0));
        assert!(!c.poll_due(t0 + S));
        assert!(c.poll_due(t0 + 2 * S));
    }

    #[test]
    fn quiet_checks_for_the_whole_delay_stop_the_runtime() {
        let t0 = Instant::now();
        let mut c = IdleClock::new(timing(), true);
        c.set_focused(false, t0);
        for s in (0..10).step_by(2) {
            assert!(!c.record(false, t0 + s * S), "{s}");
        }
        assert!(c.record(false, t0 + 10 * S));
    }

    #[test]
    fn a_busy_check_starts_the_count_over() {
        let t0 = Instant::now();
        let mut c = IdleClock::new(timing(), true);
        c.set_focused(false, t0);
        c.record(false, t0);
        c.record(true, t0 + 8 * S);
        assert!(!c.record(false, t0 + 10 * S));
        assert!(!c.record(false, t0 + 16 * S));
        assert!(c.record(false, t0 + 20 * S));
    }

    #[test]
    fn focus_coming_back_ends_the_checks_and_a_new_blur_starts_over() {
        let t0 = Instant::now();
        let mut c = IdleClock::new(timing(), true);
        c.set_focused(false, t0);
        c.record(false, t0);
        c.set_focused(true, t0 + 9 * S);
        assert!(!c.poll_due(t0 + 20 * S));
        c.set_focused(false, t0 + 20 * S);
        assert!(!c.record(false, t0 + 20 * S));
        assert!(!c.record(false, t0 + 29 * S));
        assert!(c.record(false, t0 + 30 * S));
    }

    #[test]
    fn a_second_blur_does_not_restart_the_count() {
        let t0 = Instant::now();
        let mut c = IdleClock::new(timing(), true);
        c.set_focused(false, t0);
        c.record(false, t0);
        c.set_focused(false, t0 + 5 * S);
        assert!(c.record(false, t0 + 10 * S));
    }

    #[test]
    fn a_restart_while_out_of_focus_checks_again_at_once() {
        let t0 = Instant::now();
        let mut c = IdleClock::new(timing(), true);
        c.set_focused(false, t0);
        c.record(false, t0);
        c.restart(t0 + 9 * S);
        assert!(c.poll_due(t0 + 9 * S));
        assert!(!c.record(false, t0 + 10 * S));
    }

    #[test]
    fn a_window_that_never_had_focus_checks_once_the_runtime_is_up() {
        let t0 = Instant::now();
        let mut c = IdleClock::new(timing(), false);
        assert!(!c.focused());
        c.restart(t0);
        assert!(c.poll_due(t0));
        assert!(!c.record(false, t0));
        assert!(c.record(false, t0 + 10 * S));
    }

    fn health(active: u64, pending: u64) -> Value {
        json!({"status": "healthy", "queue": {"active": active, "pending": pending}})
    }

    fn features(statuses: &[&str]) -> Value {
        json!({"bundles": statuses.iter().map(|s| json!({"id": "x", "status": s})).collect::<Vec<_>>()})
    }

    #[test]
    fn no_jobs_no_installs_and_no_requests_is_idle() {
        let f = features(&["installed", "not_installed", "error"]);
        assert_eq!(busy_from(&health(0, 0), &f), Ok(false));
    }

    #[test]
    fn a_running_or_queued_job_is_busy() {
        let f = features(&[]);
        assert_eq!(busy_from(&health(1, 0), &f), Ok(true));
        assert_eq!(busy_from(&health(0, 3), &f), Ok(true));
        let mut delayed = health(0, 0);
        delayed["queue"]["delayed"] = json!(1);
        assert_eq!(busy_from(&delayed, &f), Ok(true));
    }

    #[test]
    fn a_request_in_flight_is_busy() {
        let mut h = health(0, 0);
        h["requestsInFlight"] = json!(1);
        assert_eq!(busy_from(&h, &features(&[])), Ok(true));
    }

    #[test]
    fn a_bundle_installing_or_waiting_to_install_is_busy() {
        let h = health(0, 0);
        assert_eq!(busy_from(&h, &features(&["installing"])), Ok(true));
        assert_eq!(busy_from(&h, &features(&["installed", "queued"])), Ok(true));
    }

    #[test]
    fn an_answer_without_the_counts_is_an_error() {
        let f = features(&[]);
        assert!(busy_from(&json!({"status": "healthy"}), &f).is_err());
        assert!(busy_from(&json!({"queue": {"active": "0", "pending": 0}}), &f).is_err());
        assert!(busy_from(&health(0, 0), &json!({"error": "nope"})).is_err());
    }

    /// One HTTP exchange per answer, in order; returns the request heads.
    fn serve(answers: Vec<(u16, String)>) -> (u16, std::thread::JoinHandle<Vec<String>>) {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let h = std::thread::spawn(move || {
            let mut heads = Vec::new();
            for (status, body) in answers {
                let (mut s, _) = l.accept().unwrap();
                let mut r = BufReader::new(s.try_clone().unwrap());
                let mut head = String::new();
                loop {
                    let mut line = String::new();
                    r.read_line(&mut line).unwrap();
                    if line == "\r\n" || line.is_empty() {
                        break;
                    }
                    head.push_str(&line);
                }
                heads.push(head);
                write!(
                    s,
                    "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
            heads
        });
        (port, h)
    }

    #[test]
    fn the_probe_sends_the_session_cookie_and_reads_both_answers() {
        let (port, h) = serve(vec![
            (200, health(0, 0).to_string()),
            (200, features(&["installing"]).to_string()),
        ]);
        assert_eq!(ActivityProbe::new().busy(port, "tok"), Ok(true));
        let heads = h.join().unwrap();
        assert!(
            heads[0].starts_with("GET /api/v1/admin/health "),
            "{heads:?}"
        );
        assert!(heads[1].starts_with("GET /api/v1/features "), "{heads:?}");
        for head in &heads {
            assert!(head
                .to_ascii_lowercase()
                .contains("cookie: snapotter-desktop=tok\r\n"));
            assert!(head.contains(&format!("host: 127.0.0.1:{port}\r\n")));
        }
    }

    #[test]
    fn a_refused_check_is_an_error_without_the_token() {
        let (port, h) = serve(vec![(401, "{}".into())]);
        let e = ActivityProbe::new().busy(port, "secret-token").unwrap_err();
        assert!(e.contains("401"), "{e}");
        assert!(!e.contains("secret-token"));
        h.join().unwrap();
    }

    #[test]
    fn nothing_listening_is_an_error() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        drop(l);
        assert!(ActivityProbe::new().busy(port, "tok").is_err());
    }
}
