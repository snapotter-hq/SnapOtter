//! The state the bundled setup page renders. Serialized as
//! {"phase": "...", ...fields}; apps/desktop/ui/src/tauri.ts mirrors it.

use serde::Serialize;

use crate::backend::Prereq;

/// The `failed_stage` vocabulary of `desktop_setup_failed` (spec §6.2). The
/// setup page picks the failure card's title from it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FailedStage {
    Prereq,
    Download,
    VerifySig,
    Extract,
    VmBoot,
    HealthTimeout,
    DiskLow,
}

impl FailedStage {
    pub fn as_str(self) -> &'static str {
        match self {
            FailedStage::Prereq => "prereq",
            FailedStage::Download => "download",
            FailedStage::VerifySig => "verify_sig",
            FailedStage::Extract => "extract",
            FailedStage::VmBoot => "vm_boot",
            FailedStage::HealthTimeout => "health_timeout",
            FailedStage::DiskLow => "disk_low",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "phase", rename_all = "snake_case")]
pub enum ShellState {
    Checking,
    NeedsSetup {
        download_bytes: u64,
        disk_bytes: u64,
        ram_short: bool,
        is_upgrade: bool,
        notes: Vec<String>,
        /// The analytics choice already saved in shell.json, which a later
        /// Start can't change; None until the first Start.
        analytics_saved: Option<bool>,
        /// An earlier choice was lost with a damaged shell.json. The checkbox
        /// is offered again, unticked, also when the card is an upgrade.
        analytics_unknown: bool,
    },
    NeedsPrereq {
        prereq: Prereq,
        declined: bool,
    },
    PrereqRunning {
        prereq: Prereq,
    },
    RebootRequired,
    Downloading {
        done: u64,
        total: u64,
        bytes_per_sec: u64,
    },
    Verifying,
    Unpacking {
        done: u64,
        total: u64,
    },
    Starting {
        cold: bool,
    },
    PortBusy {
        port: u16,
    },
    DiskLow {
        free_bytes: u64,
        needed_bytes: u64,
        stopped: bool,
    },
    Ready,
    Stopping,
    /// Stopped because nobody was using it (idle.rs). The window coming
    /// back, or the card's button, starts it again.
    Paused,
    /// `code` is a fixed snake_case string (never a path or a name): the
    /// card's "Error code" line and telemetry's `error_code`. `relaunch` is
    /// true when the shell failed before the supervisor existed: Retry has
    /// nothing to talk to, so the card asks the user to quit and reopen.
    Failed {
        stage: FailedStage,
        code: String,
        log_tail: Vec<String>,
        relaunch: bool,
    },
}

impl ShellState {
    /// A failure before the supervisor exists (no backend, no runtime source,
    /// bad config): the card offers Quit instead of Try again.
    pub fn failed_early(stage: FailedStage, code: &str) -> Self {
        ShellState::Failed {
            stage,
            code: code.to_string(),
            log_tail: Vec::new(),
            relaunch: true,
        }
    }

    /// The serialized `phase` tag, without serializing.
    pub fn phase(&self) -> &'static str {
        match self {
            ShellState::Checking => "checking",
            ShellState::NeedsSetup { .. } => "needs_setup",
            ShellState::NeedsPrereq { .. } => "needs_prereq",
            ShellState::PrereqRunning { .. } => "prereq_running",
            ShellState::RebootRequired => "reboot_required",
            ShellState::Downloading { .. } => "downloading",
            ShellState::Verifying => "verifying",
            ShellState::Unpacking { .. } => "unpacking",
            ShellState::Starting { .. } => "starting",
            ShellState::PortBusy { .. } => "port_busy",
            ShellState::DiskLow { .. } => "disk_low",
            ShellState::Ready => "ready",
            ShellState::Stopping => "stopping",
            ShellState::Paused => "paused",
            ShellState::Failed { .. } => "failed",
        }
    }

    /// One line for Copy Diagnostics and the tests.
    pub fn summary(&self) -> String {
        match self {
            ShellState::Failed { stage, code, .. } => format!("failed {} {code}", stage.as_str()),
            ShellState::NeedsPrereq { prereq, declined } => {
                format!("needs_prereq {prereq:?} declined={declined}")
            }
            ShellState::DiskLow {
                free_bytes,
                needed_bytes,
                stopped,
            } => format!("disk_low free={free_bytes} needed={needed_bytes} stopped={stopped}"),
            other => serde_json::to_value(other)
                .ok()
                .and_then(|v| v["phase"].as_str().map(str::to_string))
                .unwrap_or_default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn states_serialize_with_a_phase_tag() {
        let s = serde_json::to_value(ShellState::NeedsPrereq {
            prereq: Prereq::ApparmorPolicy,
            declined: false,
        })
        .unwrap();
        assert_eq!(
            s,
            serde_json::json!({"phase": "needs_prereq", "prereq": {"kind": "apparmor_policy"}, "declined": false})
        );
        let f = serde_json::to_value(ShellState::Failed {
            stage: FailedStage::VerifySig,
            code: "sig_invalid".into(),
            log_tail: vec![],
            relaunch: false,
        })
        .unwrap();
        assert_eq!(f["stage"], "verify_sig");
        assert_eq!(f["relaunch"], false);
        assert_eq!(ShellState::Ready.summary(), "ready");
        assert_eq!(
            serde_json::to_value(ShellState::Paused).unwrap(),
            serde_json::json!({"phase": "paused"})
        );
    }

    #[test]
    fn phase_matches_the_serialized_tag() {
        let p = Prereq::ApparmorPolicy;
        for s in [
            ShellState::Checking,
            ShellState::NeedsSetup {
                download_bytes: 0,
                disk_bytes: 0,
                ram_short: false,
                is_upgrade: false,
                notes: vec![],
                analytics_saved: None,
                analytics_unknown: false,
            },
            ShellState::NeedsPrereq {
                prereq: p.clone(),
                declined: false,
            },
            ShellState::PrereqRunning { prereq: p },
            ShellState::RebootRequired,
            ShellState::Downloading {
                done: 0,
                total: 0,
                bytes_per_sec: 0,
            },
            ShellState::Verifying,
            ShellState::Unpacking { done: 0, total: 0 },
            ShellState::Starting { cold: true },
            ShellState::PortBusy { port: 1 },
            ShellState::DiskLow {
                free_bytes: 0,
                needed_bytes: 0,
                stopped: false,
            },
            ShellState::Ready,
            ShellState::Stopping,
            ShellState::Paused,
            ShellState::failed_early(FailedStage::Prereq, "x"),
        ] {
            assert_eq!(serde_json::to_value(&s).unwrap()["phase"], s.phase());
        }
    }

    #[test]
    fn an_early_failure_asks_for_a_relaunch_and_a_supervised_one_does_not() {
        let early = serde_json::to_value(ShellState::failed_early(
            FailedStage::Prereq,
            "unsupported_os",
        ))
        .unwrap();
        assert_eq!(early["relaunch"], true);
        assert_eq!(early["code"], "unsupported_os");
        assert_eq!(early["log_tail"], serde_json::json!([]));
    }

    #[test]
    fn the_stage_strings_match_the_serialized_ones() {
        for stage in [
            FailedStage::Prereq,
            FailedStage::Download,
            FailedStage::VerifySig,
            FailedStage::Extract,
            FailedStage::VmBoot,
            FailedStage::HealthTimeout,
            FailedStage::DiskLow,
        ] {
            assert_eq!(serde_json::to_value(stage).unwrap(), stage.as_str());
        }
    }
}
