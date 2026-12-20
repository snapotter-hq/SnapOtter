//! What the WSL setup remembers across launches, in <root>\wsl-setup.json.
//! It's the backend's own file (Plan 3 gives everything under the root that
//! isn't the core's to the backend), so the core's shell.json stays as is.

use super::probe::HostStatus;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SparseState {
    #[default]
    Pending,
    Done,
    /// This WSL doesn't know --set-sparse, or refused it for good.
    Unsupported,
}

/// Whether runtimes install from the prebuilt disk (rootfs-vhdx) or the tar.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "state")]
pub enum DiskState {
    /// Not tried yet: the next install asks for the disk.
    #[default]
    Untried,
    /// A disk attached here before.
    Works,
    /// Attaching failed with `code` (wsl.exe's symbol); every later install
    /// takes the tar. Kept for good: the tar always works, and a second
    /// 2 GB download to find out again costs more than the faster install.
    Unusable { code: String },
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct WslSetupState {
    /// When Windows had last booted (seconds since the epoch) at the moment
    /// the WSL install ran. A different value later means the PC restarted.
    pub install_boot_epoch: Option<u64>,
    pub sparse: SparseState,
    pub launcher_version: Option<String>,
    /// The user chose "Continue without OCR and AI" on the memory card.
    pub memory_declined: bool,
    pub disk: DiskState,
}

/// A boot time computed as now minus uptime wobbles by a second or two.
pub const SAME_BOOT_TOLERANCE_S: u64 = 120;

/// Turn a fresh probe into what the user should see, given an earlier
/// install. WSL that is still missing on the same boot needs the restart;
/// still missing after a restart means the install didn't take.
pub fn after_install(state: &WslSetupState, now_boot_epoch: u64, status: HostStatus) -> HostStatus {
    let Some(at) = state.install_boot_epoch else {
        return status;
    };
    let same_boot = now_boot_epoch.abs_diff(at) <= SAME_BOOT_TOLERANCE_S;
    match status {
        HostStatus::MissingWsl | HostStatus::WslUpdateRequired if same_boot => {
            HostStatus::RebootPending
        }
        HostStatus::MissingWsl | HostStatus::WslUpdateRequired => HostStatus::Failed {
            code: "wsl_install_incomplete".into(),
        },
        other => other,
    }
}

impl WslSetupState {
    /// Forget the install once it is resolved: WSL works, or the restart
    /// came and went without it. The `wsl_install_incomplete` card shows
    /// once; its "Check again" then probes afresh, so WSL repaired by hand
    /// is found, and WSL still missing offers the install again.
    pub fn note_status(&mut self, status: &HostStatus) {
        let resolved = match status {
            HostStatus::Ready { .. } => true,
            HostStatus::Failed { code } => code == "wsl_install_incomplete",
            _ => false,
        };
        if resolved {
            self.install_boot_epoch = None;
        }
    }

    /// A missing or unreadable file is a fresh state, never an error.
    pub fn load(path: &Path) -> Self {
        std::fs::read_to_string(path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    /// Write to a sibling temp file, then rename over the old one, so a
    /// crash never leaves half a file.
    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        let tmp = path.with_extension("json.tmp");
        let bytes = serde_json::to_vec_pretty(self).map_err(std::io::Error::other)?;
        std::fs::write(&tmp, bytes)?;
        std::fs::rename(&tmp, path)
    }

    /// Remove Data clears the backend's setup state but keeps the disk
    /// preference, so a host that already knows disks don't attach, or that
    /// already attached one, does not rediscover that on every reset.
    pub fn kept_for_reset(&self) -> Self {
        Self {
            disk: self.disk.clone(),
            ..Self::default()
        }
    }
}

/// Records a background sparse retry's result. Returns false without touching
/// the state or its file when a reset set `stop` first, so a deleted
/// wsl-setup.json is not recreated. The caller holds the distro lock, which
/// keeps the check and save from racing the reset's deletion.
pub fn record_sparse_result(
    state: &Mutex<WslSetupState>,
    path: &Path,
    stop: &AtomicBool,
    result: SparseState,
) -> bool {
    if stop.load(Ordering::SeqCst) {
        return false;
    }
    let mut s = state.lock().unwrap_or_else(|e| e.into_inner());
    s.sparse = result;
    let _ = s.save(path);
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_disk_choice_survives_a_save_and_a_file_from_before_it_is_untried() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("wsl-setup.json");
        let state = WslSetupState {
            disk: DiskState::Unusable {
                code: "WSL_E_ELEVATION_NEEDED_TO_MOUNT_DISK".into(),
            },
            ..Default::default()
        };
        state.save(&path).unwrap();
        assert_eq!(WslSetupState::load(&path), state);
        std::fs::write(&path, r#"{"sparse":"done","memory_declined":true}"#).unwrap();
        let old = WslSetupState::load(&path);
        assert_eq!(old.disk, DiskState::Untried);
        assert!(old.memory_declined);
    }

    fn installed_at(epoch: u64) -> WslSetupState {
        WslSetupState {
            install_boot_epoch: Some(epoch),
            ..Default::default()
        }
    }

    #[test]
    fn nothing_installed_passes_through() {
        assert_eq!(
            after_install(&WslSetupState::default(), 5_000, HostStatus::MissingWsl),
            HostStatus::MissingWsl
        );
    }

    #[test]
    fn same_boot_means_reboot_pending() {
        let s = installed_at(1_000_000);
        assert_eq!(
            after_install(&s, 1_000_050, HostStatus::MissingWsl),
            HostStatus::RebootPending
        );
        assert_eq!(
            after_install(&s, 1_000_050, HostStatus::WslUpdateRequired),
            HostStatus::RebootPending
        );
        assert_eq!(
            after_install(&s, 999_990, HostStatus::MissingWsl),
            HostStatus::RebootPending
        );
    }

    #[test]
    fn rebooted_but_still_missing_is_a_failure() {
        let s = installed_at(1_000_000);
        assert_eq!(
            after_install(&s, 1_090_000, HostStatus::MissingWsl),
            HostStatus::Failed {
                code: "wsl_install_incomplete".into()
            }
        );
    }

    #[test]
    fn other_cards_pass_through_after_an_install() {
        let s = installed_at(1_000_000);
        assert_eq!(
            after_install(&s, 1_090_000, HostStatus::VirtualizationOff),
            HostStatus::VirtualizationOff
        );
    }

    #[test]
    fn ready_wins_and_clears() {
        let mut s = installed_at(1_000_000);
        let ready = HostStatus::Ready {
            wsl_version: "2.6.1".into(),
        };
        assert_eq!(after_install(&s, 1_000_010, ready.clone()), ready);
        s.note_status(&HostStatus::RebootPending);
        assert_eq!(s.install_boot_epoch, Some(1_000_000));
        s.note_status(&ready);
        assert_eq!(s.install_boot_epoch, None);
    }

    #[test]
    fn an_incomplete_install_is_reported_once_then_offered_again() {
        let mut s = installed_at(1_000_000);
        let later = 1_090_000;
        let first = after_install(&s, later, HostStatus::MissingWsl);
        assert_eq!(
            first,
            HostStatus::Failed {
                code: "wsl_install_incomplete".into()
            }
        );
        s.note_status(&first);
        assert_eq!(s.install_boot_epoch, None);
        // "Check again": still missing means the Install WSL card again.
        assert_eq!(
            after_install(&s, later, HostStatus::MissingWsl),
            HostStatus::MissingWsl
        );
    }

    #[test]
    fn other_failures_keep_the_install_in_mind() {
        let mut s = installed_at(1_000_000);
        s.note_status(&HostStatus::Failed {
            code: "wsl_timeout".into(),
        });
        assert_eq!(s.install_boot_epoch, Some(1_000_000));
    }

    #[test]
    fn saves_atomically_and_loads_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("wsl-setup.json");
        assert_eq!(WslSetupState::load(&path), WslSetupState::default());
        let s = WslSetupState {
            install_boot_epoch: Some(7),
            sparse: SparseState::Done,
            launcher_version: Some("1".into()),
            memory_declined: true,
            disk: DiskState::Works,
        };
        s.save(&path).unwrap();
        assert_eq!(WslSetupState::load(&path), s);
        assert!(!dir.path().join("wsl-setup.json.tmp").exists());
        std::fs::write(&path, "{ not json").unwrap();
        assert_eq!(WslSetupState::load(&path), WslSetupState::default());
    }

    #[test]
    fn reset_keeps_only_the_disk_preference() {
        for disk in [
            DiskState::Works,
            DiskState::Unusable {
                code: "WSL_E_ELEVATION_NEEDED_TO_MOUNT_DISK".into(),
            },
        ] {
            let state = WslSetupState {
                install_boot_epoch: Some(7),
                sparse: SparseState::Done,
                launcher_version: Some("7".into()),
                memory_declined: true,
                disk: disk.clone(),
            };
            let kept = state.kept_for_reset();
            assert_eq!(
                kept,
                WslSetupState {
                    disk,
                    ..Default::default()
                }
            );
        }
    }

    #[test]
    fn a_stopped_sparse_retry_does_not_recreate_the_setup_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("wsl-setup.json");
        let state = Mutex::new(WslSetupState::default());
        let stop = AtomicBool::new(true);
        assert!(!record_sparse_result(
            &state,
            &path,
            &stop,
            SparseState::Unsupported
        ));
        assert!(!path.exists());
        assert_eq!(state.lock().unwrap().sparse, SparseState::Pending);
        stop.store(false, Ordering::SeqCst);
        assert!(record_sparse_result(
            &state,
            &path,
            &stop,
            SparseState::Unsupported
        ));
        assert_eq!(WslSetupState::load(&path).sparse, SparseState::Unsupported);
    }

    #[test]
    fn an_older_file_with_fewer_fields_still_loads() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("wsl-setup.json");
        std::fs::write(&path, r#"{"sparse":"unsupported"}"#).unwrap();
        let s = WslSetupState::load(&path);
        assert_eq!(s.sparse, SparseState::Unsupported);
        assert_eq!(s.install_boot_epoch, None);
        assert!(!s.memory_declined);
    }
}
