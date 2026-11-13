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
    /// `code` is a fixed snake_case string (never a path or a name): the
    /// card's "Error code" line and telemetry's `error_code`.
    Failed {
        stage: FailedStage,
        code: String,
        log_tail: Vec<String>,
    },
}

impl ShellState {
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
        })
        .unwrap();
        assert_eq!(f["stage"], "verify_sig");
        assert_eq!(ShellState::Ready.summary(), "ready");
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
