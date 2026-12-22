//! The analytics choice, as the shell knows it while the engine is down.
//!
//! The engine's own setting (Settings > System > Privacy) is the source of
//! truth. The shell copies the engine's last answer into
//! `analytics-choice.json`, so a crash before the next engine start still
//! honours it. When the choice can't be known, the answer is Unknown, and
//! Unknown sends and queues nothing.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};

const READ_TIMEOUT: Duration = Duration::from_millis(1500);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Choice {
    Unknown = 0,
    Off = 1,
    On = 2,
}

#[derive(Serialize, Deserialize)]
struct Mirror {
    enabled: bool,
    /// The engine's instance id, so events sent without the engine carry the
    /// same id as the engine's own.
    #[serde(default)]
    instance_id: String,
}

/// What `shell.json` says about analytics. None when it couldn't be read.
pub struct ShellSays<'a> {
    pub instance_id: &'a str,
    pub first_boot: Option<bool>,
    /// The choice was lost with a damaged file, or the damaged file is still
    /// in place.
    pub lost: bool,
    /// The shell has set up before, so a missing copy means it was lost.
    pub used_before: bool,
}

struct Inner {
    instance_id: String,
    endpoint: Option<(u16, String)>,
}

pub struct Consent {
    choice: AtomicU8,
    killed: bool,
    first_run: bool,
    path: PathBuf,
    inner: Mutex<Inner>,
    client: reqwest::blocking::Client,
}

/// The engine's kill switches (analytics-gate.ts), same names and values, read
/// from the shell's own environment.
pub fn kill_switch(get: &dyn Fn(&str) -> Option<String>) -> bool {
    [
        "SNAPOTTER_TELEMETRY",
        "ANALYTICS_ENABLED",
        "SNAPOTTER_ANALYTICS",
    ]
    .iter()
    .any(|name| {
        get(name).is_some_and(|v| {
            matches!(
                v.trim().to_ascii_lowercase().as_str(),
                "0" | "false" | "off"
            )
        })
    })
}

fn starting_choice(mirror: &io::Result<Mirror>, shell: Option<&ShellSays<'_>>) -> Choice {
    let mirror = match mirror {
        Ok(m) if !m.enabled => return Choice::Off,
        Ok(_) => true,
        Err(e) if e.kind() == io::ErrorKind::NotFound => false,
        Err(_) => return Choice::Unknown,
    };
    let Some(shell) = shell else {
        return Choice::Unknown;
    };
    if shell.lost {
        return Choice::Unknown;
    }
    match (shell.first_boot, mirror) {
        // Opted out at setup. A copy that says on means the engine's setting
        // may have been turned on since, which only the engine can confirm.
        (Some(false), false) => Choice::Off,
        (Some(false), true) => Choice::Unknown,
        (_, true) => Choice::On,
        (_, false) if shell.used_before => Choice::Unknown,
        (_, false) => Choice::On,
    }
}

fn read_mirror(path: &Path) -> io::Result<Mirror> {
    let text = fs::read_to_string(path)?;
    serde_json::from_str(&text).map_err(io::Error::from)
}

impl Consent {
    /// `shell` is None when shell.json couldn't be read at all.
    pub fn open(path: PathBuf, killed: bool, shell: Option<ShellSays<'_>>) -> Arc<Self> {
        let mirror = read_mirror(&path);
        let choice = if killed {
            Choice::Off
        } else {
            starting_choice(&mirror, shell.as_ref())
        };
        let known_before = mirror.is_ok();
        let instance_id = mirror
            .ok()
            .map(|m| m.instance_id)
            .filter(|id| crate::config::valid_instance_id(id))
            .or_else(|| shell.map(|s| s.instance_id.to_string()))
            .unwrap_or_default();
        let consent = Arc::new(Self {
            choice: AtomicU8::new(choice as u8),
            killed,
            first_run: choice == Choice::On && !known_before,
            path,
            inner: Mutex::new(Inner {
                instance_id,
                endpoint: None,
            }),
            client: reqwest::blocking::Client::builder()
                .timeout(READ_TIMEOUT)
                .no_proxy()
                .build()
                .expect("a reqwest client builds"),
        });
        // A fresh install keeps its default, so a second launch after a
        // failed setup isn't mistaken for one whose choice was lost.
        if consent.first_run {
            consent.save();
        }
        consent
    }

    pub fn choice(&self) -> Choice {
        match self.choice.load(Ordering::SeqCst) {
            2 => Choice::On,
            1 => Choice::Off,
            _ => Choice::Unknown,
        }
    }

    pub fn is_on(&self) -> bool {
        self.choice() == Choice::On
    }

    pub fn killed(&self) -> bool {
        self.killed
    }

    /// The first launch of a fresh install.
    pub fn first_run(&self) -> bool {
        self.first_run
    }

    /// The id the engine reports under, or the one shell.json gave it.
    pub fn instance_id(&self) -> String {
        self.lock().instance_id.clone()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn save(&self) {
        let mirror = Mirror {
            enabled: self.is_on(),
            instance_id: self.instance_id(),
        };
        let written = serde_json::to_vec(&mirror)
            .map_err(io::Error::from)
            .and_then(|body| super::write_atomic(&self.path, &body));
        // A copy that still says on would outlive an opt-out, so drop it: a
        // missing copy reads as Unknown on the next launch.
        if written.is_err() && !mirror.enabled {
            let _ = fs::remove_file(&self.path);
        }
    }

    fn decide(&self, on: bool) {
        if self.killed {
            return;
        }
        let choice = if on { Choice::On } else { Choice::Off };
        self.choice.store(choice as u8, Ordering::SeqCst);
        self.save();
    }

    /// Setup was started with an answer. Only an opt-out acts at once: a yes
    /// can't override an engine that already holds a no.
    pub fn setup_answered(&self, on: bool) {
        if !on {
            self.decide(false);
        }
    }

    /// Remove SnapOtter Data finished. The new shell.json has a new id; the
    /// choice stays what it was, so a reset can't turn reporting back on.
    pub fn after_reset(&self, instance_id: &str) {
        self.lock().instance_id = instance_id.to_string();
        if self.killed || self.choice() == Choice::Unknown {
            let _ = fs::remove_file(&self.path);
            return;
        }
        self.save();
    }

    pub fn set_endpoint(&self, port: u16, token: &str) {
        self.lock().endpoint = Some((port, token.to_string()));
    }

    pub fn clear_endpoint(&self) {
        self.lock().endpoint = None;
    }

    /// Asks a running engine for its setting. False when the engine is up but
    /// didn't answer, so the caller must wait instead of trusting an old copy.
    pub fn refresh(&self) -> bool {
        if self.killed {
            return true;
        }
        let Some((port, token)) = self.lock().endpoint.clone() else {
            return true;
        };
        let answer = self
            .client
            .get(format!("http://127.0.0.1:{port}/api/v1/config/analytics"))
            .header(
                reqwest::header::COOKIE,
                format!("{}={token}", crate::telemetry::DESKTOP_COOKIE),
            )
            .send()
            .ok()
            .filter(|r| r.status().is_success())
            .and_then(|r| r.bytes().ok())
            .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok());
        let Some(answer) = answer else {
            return false;
        };
        let Some(enabled) = answer.get("enabled").and_then(|v| v.as_bool()) else {
            return false;
        };
        let id = answer
            .get("instanceId")
            .and_then(|v| v.as_str())
            .filter(|id| crate::config::valid_instance_id(id));
        let mut changed = self.choice() != if enabled { Choice::On } else { Choice::Off };
        if let Some(id) = id {
            let mut inner = self.lock();
            if inner.instance_id != id {
                inner.instance_id = id.to_string();
                changed = true;
            }
        }
        if changed || !self.path.exists() {
            self.decide(enabled);
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reporting::testing::Stub;

    const ID: &str = "3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41";
    const ENGINE_ID: &str = "9a1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d99";

    fn fresh() -> ShellSays<'static> {
        ShellSays {
            instance_id: ID,
            first_boot: None,
            lost: false,
            used_before: false,
        }
    }

    fn open(dir: &tempfile::TempDir, shell: Option<ShellSays<'_>>) -> Arc<Consent> {
        Consent::open(dir.path().join("analytics-choice.json"), false, shell)
    }

    fn mirror(dir: &tempfile::TempDir, text: &str) {
        fs::write(dir.path().join("analytics-choice.json"), text).unwrap();
    }

    #[test]
    fn only_a_fresh_install_defaults_to_on() {
        let dir = tempfile::tempdir().unwrap();
        let c = open(&dir, Some(fresh()));
        assert!(c.is_on() && c.first_run());
        assert!(!open(&dir, Some(fresh())).first_run());
        // The default was kept, so a launch after a failed setup still knows.
        let again = ShellSays {
            used_before: true,
            ..fresh()
        };
        assert_eq!(open(&dir, Some(again)).choice(), Choice::On);

        let lost_copy = tempfile::tempdir().unwrap();
        let again = ShellSays {
            used_before: true,
            ..fresh()
        };
        assert_eq!(open(&lost_copy, Some(again)).choice(), Choice::Unknown);
    }

    #[test]
    fn an_opt_out_from_an_older_setup_wins() {
        let dir = tempfile::tempdir().unwrap();
        let opted_out = || ShellSays {
            first_boot: Some(false),
            ..fresh()
        };
        assert_eq!(open(&dir, Some(opted_out())).choice(), Choice::Off);
        mirror(&dir, r#"{"enabled":true}"#);
        assert_eq!(open(&dir, Some(opted_out())).choice(), Choice::Unknown);
    }

    #[test]
    fn a_choice_that_exists_but_cannot_be_read_is_unknown() {
        for text in ["", "{", "{}", r#"{"enabled":"yes"}"#] {
            let dir = tempfile::tempdir().unwrap();
            mirror(&dir, text);
            let c = open(&dir, Some(fresh()));
            assert_eq!(c.choice(), Choice::Unknown, "{text:?}");
        }
        // Unreadable as a file.
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("analytics-choice.json")).unwrap();
        assert_eq!(open(&dir, Some(fresh())).choice(), Choice::Unknown);
    }

    #[test]
    fn a_damaged_shell_json_is_unknown_even_with_a_copy_that_says_on() {
        let dir = tempfile::tempdir().unwrap();
        mirror(&dir, r#"{"enabled":true}"#);
        let lost = ShellSays {
            lost: true,
            ..fresh()
        };
        assert_eq!(open(&dir, Some(lost)).choice(), Choice::Unknown);
        assert_eq!(open(&dir, None).choice(), Choice::Unknown);
        // A copy that says off is still an opt-out.
        mirror(&dir, r#"{"enabled":false}"#);
        assert_eq!(open(&dir, None).choice(), Choice::Off);
    }

    #[test]
    fn the_kill_switch_beats_everything_and_saves_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("analytics-choice.json");
        let c = Consent::open(path.clone(), true, Some(fresh()));
        c.decide(true);
        assert_eq!(c.choice(), Choice::Off);
        assert!(!path.exists());

        let env = |k: &'static str, v: &'static str| move |n: &str| (n == k).then(|| v.to_string());
        for name in [
            "SNAPOTTER_TELEMETRY",
            "ANALYTICS_ENABLED",
            "SNAPOTTER_ANALYTICS",
        ] {
            for v in ["0", "false", "off", "OFF"] {
                assert!(kill_switch(&env(name, v)), "{name}={v}");
            }
            assert!(!kill_switch(&env(name, "true")));
            assert!(!kill_switch(&env(name, "")));
        }
    }

    #[test]
    fn the_engine_s_answer_wins_and_is_kept_for_the_next_launch() {
        let dir = tempfile::tempdir().unwrap();
        let c = open(&dir, Some(fresh()));
        let engine = Stub::start(200, r#"{"enabled":false,"instanceId":""}"#);
        c.set_endpoint(engine.port, "tok");
        assert!(c.refresh());
        assert_eq!(c.choice(), Choice::Off);
        assert!(engine.requests()[0].contains("snapotter-desktop=tok"));
        assert_eq!(open(&dir, Some(fresh())).choice(), Choice::Off);

        let body = format!(r#"{{"enabled":true,"instanceId":"{ENGINE_ID}"}}"#);
        let engine = Stub::start(200, &body);
        c.set_endpoint(engine.port, "tok");
        assert!(c.refresh());
        assert_eq!(c.choice(), Choice::On);
        assert_eq!(c.instance_id(), ENGINE_ID);
        let again = open(&dir, Some(fresh()));
        assert_eq!(again.choice(), Choice::On);
        assert_eq!(again.instance_id(), ENGINE_ID);
    }

    #[test]
    fn an_engine_that_does_not_answer_means_wait() {
        let dir = tempfile::tempdir().unwrap();
        let c = open(&dir, Some(fresh()));
        c.set_endpoint(1, "tok");
        assert!(!c.refresh());
        let engine = Stub::start(503, "{}");
        c.set_endpoint(engine.port, "tok");
        assert!(!c.refresh());
        c.clear_endpoint();
        assert!(c.refresh());
        assert_eq!(c.choice(), Choice::On);
    }

    #[test]
    fn a_reset_changes_the_id_and_keeps_an_opt_out() {
        let dir = tempfile::tempdir().unwrap();
        let c = open(&dir, Some(fresh()));
        c.setup_answered(true);
        assert!(c.is_on());
        c.setup_answered(false);
        c.after_reset(ENGINE_ID);
        assert_eq!(c.choice(), Choice::Off);
        assert_eq!(c.instance_id(), ENGINE_ID);
        assert_eq!(open(&dir, Some(fresh())).choice(), Choice::Off);
    }
}
