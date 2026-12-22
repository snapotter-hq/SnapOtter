//! Updating the engine (the runtime) under a newer shell (spec 5.2): the
//! journal kept in shell.json, and the work done beside a running engine.
//! `supervisor/engine.rs` drives it and owns the switch itself.
//!
//! The order that keeps user data safe:
//!
//! 1. The new engine is downloaded, verified and installed next to the old
//!    one while the old one serves. Journal: `Staged`.
//! 2. The old engine stops and its data is copied. Only once the copy is
//!    complete does the journal say `Switching`.
//! 3. The new engine boots. A shell that finds `Switching` at launch puts the
//!    copy back, whatever happened in between.
//! 4. Healthy: one write records the new engine and `Cleanup`, before the
//!    window opens the app, so the copy can never replace data the user made
//!    in the new engine. Unhealthy: the copy goes back, journal `Failed`.
//! 5. The old engine and the copy go after a later launch has come up.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Deserializer, Serialize};

use crate::backend::{Backend, BackendError, VerifiedArtifact, ARTIFACT_UNUSABLE};
use crate::manifest::{self, Artifact};
use crate::preflight;
use crate::supervisor::{partial_bytes, Source};

/// How often a switch that was cut off (a crash, a power cut) is tried again
/// before the update counts as failed.
pub const MAX_ATTEMPTS: u32 = 2;
/// How long after a failed background download the next one starts.
pub const RETRY_EVERY: Duration = Duration::from_secs(30 * 60);
/// How long a new engine gets for its first boot, which migrates the database
/// and may rebuild the AI environment. macOS allows only 90 s otherwise.
pub const SWITCH_BOOT_TIMEOUT: Duration = Duration::from_secs(300);
/// The Postgres major of every engine from before shell.json recorded it.
pub const FIRST_PG_MAJOR: u32 = 17;
const PROGRESS_EVERY: Duration = Duration::from_millis(500);

/// shell.json's `engine_update`. A shell that doesn't know the key keeps it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "phase", rename_all = "snake_case")]
pub enum EngineUpdate {
    /// `to` is installed next to the engine in use and waits for a restart.
    Staged {
        to: String,
        pg_major: u32,
        #[serde(default)]
        attempts: u32,
    },
    /// The data copy is complete and `to` may have touched the data.
    Switching {
        from: String,
        to: String,
        pg_major: u32,
        attempts: u32,
    },
    /// The new engine was accepted; `old` and the data copy can go.
    Cleanup { old: String },
    /// `version` didn't work here. It isn't fetched again until the user asks
    /// or the shell wants another version.
    Failed {
        version: String,
        /// The user has dismissed the notice.
        #[serde(default)]
        told: bool,
    },
}

/// A journal this shell can't read (a newer shell wrote it) must not turn
/// shell.json into `config_invalid`.
pub fn lenient<'de, D: Deserializer<'de>>(d: D) -> Result<Option<EngineUpdate>, D::Error> {
    let value = Option::<serde_json::Value>::deserialize(d)?;
    Ok(value.and_then(|v| serde_json::from_value(v).ok()))
}

/// Whether runtime version `a` is newer than `b`. Anything that isn't a
/// runtime version is never newer.
pub fn newer(a: &str, b: &str) -> bool {
    match (
        manifest::runtime_version_key(a),
        manifest::runtime_version_key(b),
    ) {
        (Some(a), Some(b)) => a > b,
        _ => false,
    }
}

/// What the window says about an engine update, apart from the switch itself
/// (`ShellState::Updating`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EngineStatus {
    /// Nothing to say.
    Idle,
    Downloading {
        version: String,
        done: u64,
        total: u64,
    },
    Installing {
        version: String,
    },
    /// Installed; restarting finishes it.
    Ready {
        version: String,
    },
    /// The disk has no room for a second engine and the data copy.
    NoSpace {
        needed: u64,
        free: u64,
    },
    /// The new engine didn't start and the old one is back.
    Failed {
        version: String,
    },
}

/// Everything the background thread needs. The supervisor never uses the
/// source while one runs: it cancels and joins the thread first.
pub struct Job {
    pub backend: Arc<dyn Backend>,
    pub source: Arc<dyn Source>,
    pub downloads: PathBuf,
    pub to: String,
    /// The engine in use.
    pub active: String,
    pub data_pg_major: u32,
    /// Any of these ends the job.
    pub cancel: Vec<Arc<AtomicBool>>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Fetched {
    Staged {
        pg_major: u32,
    },
    NoSpace {
        needed: u64,
        free: u64,
    },
    /// The new engine's Postgres can't open the data the old one wrote.
    PgMajor {
        found: u32,
    },
    Failed {
        code: String,
        detail: String,
    },
    Cancelled,
}

impl Job {
    fn cancelled(&self) -> bool {
        self.cancel.iter().any(|c| c.load(Ordering::SeqCst))
    }

    fn failed(&self, code: impl Into<String>, detail: impl Into<String>) -> Fetched {
        if self.cancelled() {
            return Fetched::Cancelled;
        }
        Fetched::Failed {
            code: code.into(),
            detail: detail.into(),
        }
    }

    /// Downloads, verifies and installs the new engine next to the one in
    /// use. A cancelled or failed download leaves its `.part`, so the next
    /// try resumes it.
    pub fn fetch(&self, report: &dyn Fn(EngineStatus)) -> Fetched {
        let m = match self.source.manifest() {
            Ok(m) => m,
            Err(e) => return self.failed(e.code, e.detail),
        };
        if m.pg_major != self.data_pg_major {
            return Fetched::PgMajor { found: m.pg_major };
        }
        match self.backend.installed_runtimes() {
            Ok(v) if v.contains(&self.to) => {
                return Fetched::Staged {
                    pg_major: m.pg_major,
                }
            }
            Ok(_) => {}
            Err(e) => return self.failed(e.code, e.detail),
        }
        // Twice, because installing can find that this machine can't use the
        // preferred artifact (Windows: a disk it can't attach).
        for _ in 0..2 {
            let prefer = self.backend.preferred_role();
            let arts = m.install_set(self.backend.platform(), prefer);
            if arts.is_empty() {
                return self.failed("manifest_invalid", "no artifacts for this platform");
            }
            match self.install(&arts, report) {
                Ok(()) => {
                    return Fetched::Staged {
                        pg_major: m.pg_major,
                    }
                }
                Err(Fetched::Failed { code, .. })
                    if code == ARTIFACT_UNUSABLE && self.backend.preferred_role() != prefer => {}
                Err(other) => return other,
            }
        }
        self.failed(ARTIFACT_UNUSABLE, "")
    }

    fn space(&self, refs: &[&Artifact]) -> Option<Fetched> {
        let backup = self.backend.backup_bytes().unwrap_or(0);
        let needed = preflight::needed_bytes(refs, partial_bytes(&self.downloads, refs))
            .saturating_add(backup);
        let free = self.backend.free_disk_bytes().ok()?;
        (free < needed).then_some(Fetched::NoSpace { needed, free })
    }

    fn install(&self, refs: &[&Artifact], report: &dyn Fn(EngineStatus)) -> Result<(), Fetched> {
        self.drop_other_downloads(refs);
        if let Some(no_space) = self.space(refs) {
            return Err(no_space);
        }
        let source_failed = |e: crate::supervisor::SourceError| {
            if e.code == "disk_full" {
                if let Some(no_space) = self.space(refs) {
                    return no_space;
                }
            }
            self.failed(e.code, e.detail)
        };
        let total: u64 = refs.iter().map(|a| a.size).sum();
        let mut files = Vec::new();
        let mut before = 0u64;
        for a in refs {
            let mut last: Option<Instant> = None;
            let mut progress = |done: u64| {
                if last.is_none_or(|t| t.elapsed() >= PROGRESS_EVERY) {
                    last = Some(Instant::now());
                    report(EngineStatus::Downloading {
                        version: self.to.clone(),
                        done: before + done,
                        total,
                    });
                }
                !self.cancelled()
            };
            let file = self
                .source
                .download(a, &self.downloads, &mut progress)
                .map_err(source_failed)?;
            if self.cancelled() {
                return Err(Fetched::Cancelled);
            }
            files.push(
                self.source
                    .verify(a, &file, &self.downloads)
                    .map_err(source_failed)?,
            );
            before += a.size;
        }
        if self.cancelled() {
            return Err(Fetched::Cancelled);
        }
        report(EngineStatus::Installing {
            version: self.to.clone(),
        });
        let verified: Vec<VerifiedArtifact<'_>> = refs
            .iter()
            .zip(&files)
            .map(|(a, p)| VerifiedArtifact {
                artifact: a,
                path: p.as_path(),
            })
            .collect();
        let result = self
            .backend
            .install_runtime(&self.to, &verified, &mut |_, _| !self.cancelled());
        match result {
            Err(e) if self.cancelled() || e.code == "cancelled" => Err(Fetched::Cancelled),
            Err(e) if e.code == "disk_full" => {
                Err(self.space(refs).unwrap_or(self.failed(e.code, e.detail)))
            }
            other => {
                // Installed, or an archive this machine can't use: either way
                // the download has done its job.
                if other.as_ref().is_ok()
                    || other.as_ref().is_err_and(|e| e.code == ARTIFACT_UNUSABLE)
                {
                    for f in &files {
                        let _ = std::fs::remove_file(f);
                    }
                }
                other.map_err(|e| self.failed(e.code, e.detail))
            }
        }
    }

    /// Downloads for a version nobody wants any more (a shell update landed
    /// before the last one finished) are gigabytes nothing else removes.
    fn drop_other_downloads(&self, refs: &[&Artifact]) {
        let keep: Vec<String> = refs
            .iter()
            .flat_map(|a| [a.file.clone(), format!("{}.part", a.file)])
            .collect();
        let Ok(entries) = std::fs::read_dir(&self.downloads) else {
            return;
        };
        for e in entries.flatten() {
            let name = e.file_name();
            if !keep.iter().any(|k| name == k.as_str()) && e.path().is_file() {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }

    /// Removes every engine but the one in use, then the data copy.
    pub fn cleanup(&self) -> Result<(), BackendError> {
        for v in self.backend.installed_runtimes()? {
            if v == self.active {
                continue;
            }
            if self.cancelled() {
                return Err(BackendError::new("cancelled", ""));
            }
            self.backend.remove_runtime(&v)?;
        }
        if self.cancelled() {
            return Err(BackendError::new("cancelled", ""));
        }
        self.backend.discard_backup()
    }
}

/// Keeps the calling thread out of the way of the engine the user is working
/// in. Best effort: a refusal only means a normal priority.
pub fn lower_priority() {
    #[cfg(target_os = "linux")]
    // SAFETY: both calls act on the calling thread and take plain integers.
    unsafe {
        let tid = libc::syscall(libc::SYS_gettid) as libc::id_t;
        libc::setpriority(libc::PRIO_PROCESS as _, tid, 19);
        const IOPRIO_WHO_PROCESS: libc::c_int = 1;
        const IDLE_CLASS: libc::c_int = 3 << 13;
        libc::syscall(libc::SYS_ioprio_set, IOPRIO_WHO_PROCESS, 0, IDLE_CLASS);
    }
    #[cfg(target_os = "macos")]
    // SAFETY: acts on the calling thread and takes plain integers.
    unsafe {
        libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_UTILITY, 0);
    }
    #[cfg(windows)]
    // SAFETY: the pseudo handle always names the calling thread.
    unsafe {
        use windows_sys::Win32::System::Threading::{
            GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_BELOW_NORMAL,
        };
        SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_by_number_and_revision() {
        assert!(newer("2.5.0-r1", "2.4.0-r1"));
        assert!(newer("2.4.0-r2", "2.4.0-r1"));
        assert!(newer("2.4.0-r10", "2.4.0-r9"));
        assert!(newer("2.10.0-r1", "2.9.9-r3"));
        assert!(!newer("2.4.0-r1", "2.4.0-r1"));
        assert!(!newer("2.4.0-r1", "2.4.0-r2"));
        assert!(!newer("nonsense", "2.4.0-r1"));
        assert!(!newer("2.5.0-r1", "nonsense"));
    }

    #[test]
    fn the_journal_reads_back_and_names_its_phase() {
        let s = EngineUpdate::Switching {
            from: "2.4.0-r1".into(),
            to: "2.5.0-r1".into(),
            pg_major: 17,
            attempts: 1,
        };
        let v = serde_json::to_value(&s).unwrap();
        assert_eq!(v["phase"], "switching");
        assert_eq!(serde_json::from_value::<EngineUpdate>(v).unwrap(), s);
    }
}
