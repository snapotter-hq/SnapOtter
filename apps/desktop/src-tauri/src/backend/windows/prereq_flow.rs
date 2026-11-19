//! The Windows backend's setup decisions that need no Windows API, so their
//! tests run on every OS. win/backend.rs gathers the facts and calls these.

use super::meminfo::{self, MemoryAdvice};
use super::probe::HostStatus;
use super::wslconfig;
use crate::backend::{Prereq, PrereqOutcome, PrereqStatus};

/// ERROR_SUCCESS_REBOOT_REQUIRED, which installers return when a restart
/// finishes the job.
pub const EXIT_REBOOT_REQUIRED: u32 = 3010;

/// A probe that found WSL ready can still be unusable: `.wslconfig` may turn
/// localhost forwarding off, and then the window can't reach the runtime.
pub fn with_forwarding(status: HostStatus, wslconfig_text: &str) -> HostStatus {
    match status {
        HostStatus::Ready { .. } if wslconfig::localhost_forwarding_blocked(wslconfig_text) => {
            HostStatus::LocalhostForwardingOff
        }
        other => other,
    }
}

/// What "Install WSL" or "Update WSL" achieved, from the elevated
/// installer's exit code and a fresh probe (already passed through
/// setup_state::after_install). The caller arms the RunOnce resume when
/// this says RebootRequired.
pub fn after_installer(exit_code: u32, status: &HostStatus) -> PrereqOutcome {
    match status {
        HostStatus::Ready { .. } => PrereqOutcome::Completed,
        HostStatus::RebootPending => PrereqOutcome::RebootRequired,
        _ if exit_code != 0 && exit_code != EXIT_REBOOT_REQUIRED => PrereqOutcome::Failed {
            error_code: format!("wsl_install_exit_{exit_code}"),
        },
        other => PrereqOutcome::Failed {
            error_code: format!("wsl_install_{}", other.wsl_status()),
        },
    }
}

/// The memory card, or Ready. `mem_total_kib` is what the distro sees.
pub fn memory_prereq(mem_total_kib: u64, host_ram_bytes: u64) -> PrereqStatus {
    match meminfo::advise(mem_total_kib, host_ram_bytes) {
        MemoryAdvice::Enough => PrereqStatus::Ready,
        MemoryAdvice::Low { suggested_gb, .. } => PrereqStatus::Needs(Prereq::WslMemory {
            current_bytes: mem_total_kib * 1024,
            // 0: no size is safe to offer; the card shows only the manual
            // steps and "Continue without OCR and AI".
            wanted_bytes: suggested_gb.map_or(0, |gb| u64::from(gb) << 30),
        }),
    }
}

/// The `memory=` value for a WslMemory card's `wanted_bytes`, in WSL's GB
/// (GiB). None when the card offered no size.
pub fn memory_gb(wanted_bytes: u64) -> Option<u32> {
    match wanted_bytes >> 30 {
        0 => None,
        gb => u32::try_from(gb).ok(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ready() -> HostStatus {
        HostStatus::Ready {
            wsl_version: "2.6.1".into(),
        }
    }

    #[test]
    fn forwarding_off_in_nat_mode_blocks_a_ready_host() {
        let off = "[wsl2]\nlocalhostForwarding=false\n";
        assert_eq!(
            with_forwarding(ready(), off),
            HostStatus::LocalhostForwardingOff
        );
        let mirrored = "[wsl2]\nnetworkingMode=mirrored\nlocalhostForwarding=false\n";
        assert_eq!(with_forwarding(ready(), mirrored), ready());
        assert_eq!(with_forwarding(ready(), ""), ready());
        // Only a ready host is overridden: a missing WSL stays missing.
        assert_eq!(
            with_forwarding(HostStatus::MissingWsl, off),
            HostStatus::MissingWsl
        );
    }

    #[test]
    fn the_probe_after_the_installer_decides() {
        assert_eq!(after_installer(1, &ready()), PrereqOutcome::Completed);
        assert_eq!(
            after_installer(0, &HostStatus::RebootPending),
            PrereqOutcome::RebootRequired
        );
        assert_eq!(
            after_installer(EXIT_REBOOT_REQUIRED, &HostStatus::RebootPending),
            PrereqOutcome::RebootRequired
        );
        assert_eq!(
            after_installer(5, &HostStatus::MissingWsl),
            PrereqOutcome::Failed {
                error_code: "wsl_install_exit_5".into()
            }
        );
        assert_eq!(
            after_installer(0, &HostStatus::VirtualizationOff),
            PrereqOutcome::Failed {
                error_code: "wsl_install_missing_virt".into()
            }
        );
        assert_eq!(
            after_installer(EXIT_REBOOT_REQUIRED, &HostStatus::MissingWsl),
            PrereqOutcome::Failed {
                error_code: "wsl_install_missing_wsl".into()
            }
        );
    }

    #[test]
    fn low_memory_offers_a_size_only_when_one_is_safe() {
        let gib = 1u64 << 30;
        assert_eq!(
            memory_prereq(8 * 1024 * 1024, 16 * gib),
            PrereqStatus::Ready
        );
        assert_eq!(
            memory_prereq(3 * 1024 * 1024, 16 * gib),
            PrereqStatus::Needs(Prereq::WslMemory {
                current_bytes: 3 * gib,
                wanted_bytes: 6 * gib,
            })
        );
        assert_eq!(
            memory_prereq(3 * 1024 * 1024, 6 * gib),
            PrereqStatus::Needs(Prereq::WslMemory {
                current_bytes: 3 * gib,
                wanted_bytes: 0,
            })
        );
    }

    #[test]
    fn the_offered_size_round_trips() {
        assert_eq!(memory_gb(6 << 30), Some(6));
        assert_eq!(memory_gb(0), None);
        assert_eq!(memory_gb((1 << 30) - 1), None);
    }
}
