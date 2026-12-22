//! Waiting for /api/v1/readyz (spec §4.5). It checks Postgres, Redis and
//! disk; /api/v1/health only checks the database. Exempt from the desktop
//! token (Plan 1 B3), and the Host header reqwest sends is exactly
//! 127.0.0.1:<port>, which the Host allowlist accepts.

use std::time::{Duration, Instant};

use crate::backend::ExitStatus;

pub const POLL: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReadyError {
    Exited(ExitStatus),
    Timeout,
    Cancelled,
}

pub struct ReadyProbe {
    client: reqwest::blocking::Client,
}

impl Default for ReadyProbe {
    fn default() -> Self {
        Self::new()
    }
}

impl ReadyProbe {
    pub fn new() -> Self {
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(1))
            .no_proxy()
            .tls_built_in_root_certs(false)
            .build()
            .expect("a reqwest client builds");
        Self { client }
    }

    pub fn ready(&self, port: u16) -> bool {
        self.client
            .get(format!("http://127.0.0.1:{port}/api/v1/readyz"))
            .send()
            .map(|r| r.status().as_u16() == 200)
            .unwrap_or(false)
    }
}

/// Polls `probe` every 250 ms until it passes, the runtime exits, the shell
/// is quitting, or `deadline` passes. Returns how long it took.
pub fn wait_ready(
    probe: &dyn Fn() -> bool,
    exited: &mut dyn FnMut() -> Option<ExitStatus>,
    cancelled: &dyn Fn() -> bool,
    deadline: Duration,
) -> Result<Duration, ReadyError> {
    let start = Instant::now();
    loop {
        if cancelled() {
            return Err(ReadyError::Cancelled);
        }
        if let Some(status) = exited() {
            return Err(ReadyError::Exited(status));
        }
        if probe() {
            return Ok(start.elapsed());
        }
        if start.elapsed() >= deadline {
            return Err(ReadyError::Timeout);
        }
        std::thread::sleep(POLL);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn passes_once_the_probe_does() {
        let calls = Cell::new(0);
        let r = wait_ready(
            &|| {
                calls.set(calls.get() + 1);
                calls.get() >= 3
            },
            &mut || None,
            &|| false,
            Duration::from_secs(5),
        );
        assert!(r.is_ok());
        assert_eq!(calls.get(), 3);
    }

    #[test]
    fn an_early_exit_wins_over_waiting() {
        let r = wait_ready(
            &|| false,
            &mut || Some(ExitStatus::Code(1)),
            &|| false,
            Duration::from_secs(5),
        );
        assert_eq!(r, Err(ReadyError::Exited(ExitStatus::Code(1))));
    }

    #[test]
    fn quitting_and_the_deadline_end_the_wait() {
        assert_eq!(
            wait_ready(&|| false, &mut || None, &|| true, Duration::from_secs(5)),
            Err(ReadyError::Cancelled)
        );
        assert_eq!(
            wait_ready(&|| false, &mut || None, &|| false, Duration::ZERO),
            Err(ReadyError::Timeout)
        );
    }

    #[test]
    fn the_probe_says_no_when_nothing_listens() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        drop(l);
        assert!(!ReadyProbe::new().ready(port));
    }
}
