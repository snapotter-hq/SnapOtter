//! Fleet-only hooks for the Windows backend, behind Plan 3's `fleet-test`
//! cargo feature, which release builds never enable: build.rs refuses the
//! feature with SNAPOTTER_RELEASE_BUILD=1, and check-release-binary.sh fails
//! any binary carrying the fleet marker. Code that reads these variables is
//! compiled only with the feature.
//!
//! They let the fleet laptop, whose WSL is installed and shared with the
//! test fleet, walk the WSL-missing, reboot and memory paths without
//! installing WSL, rebooting, running `wsl --shutdown`, or editing the real
//! .wslconfig.

use super::probe::HostStatus;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Path of a JSON `FakePrereq`; when set, it replaces the host probe.
pub const FAKE_PREREQ: &str = "SNAPOTTER_TEST_FAKE_PREREQ";
/// Pretend Windows booted at this epoch second; change it to simulate a reboot.
pub const BOOT_EPOCH: &str = "SNAPOTTER_TEST_BOOT_EPOCH";
/// Use this file instead of %USERPROFILE%\.wslconfig.
pub const WSLCONFIG_PATH: &str = "SNAPOTTER_TEST_WSLCONFIG_PATH";
/// Serve the Chrome DevTools Protocol from WebView2 on 127.0.0.1:<port>.
pub const WEBVIEW_DEBUG_PORT: &str = "SNAPOTTER_TEST_WEBVIEW_DEBUG_PORT";
/// argv[1] that turns the exe into the stub WSL installer.
pub const STUB_INSTALL_ARG: &str = "--fleet-test-fake-wsl-install";
/// Written instead of restarting Windows or running wsl --shutdown.
pub const RESTART_MARKER: &str = "fleet-test-restart-requested";
pub const SHUTDOWN_MARKER: &str = "fleet-test-wsl-shutdown-requested";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct FakePrereq {
    pub status: String,
    pub boot_epoch: Option<u64>,
    pub after_reboot: Option<String>,
    pub mem_total_kib: Option<u64>,
}

fn parse(name: &str) -> Option<HostStatus> {
    Some(match name {
        "real" => return None,
        "missing_wsl" => HostStatus::MissingWsl,
        "wsl_update_required" => HostStatus::WslUpdateRequired,
        "virtualization_off" => HostStatus::VirtualizationOff,
        "unsupported_arm" => HostStatus::UnsupportedArm,
        "windows_too_old" => HostStatus::WindowsTooOld { build: 18363 },
        "localhost_forwarding_off" => HostStatus::LocalhostForwardingOff,
        other => HostStatus::Failed {
            code: other.strip_prefix("failed:").unwrap_or(other).to_string(),
        },
    })
}

/// `None` means: run the real probe.
pub fn status_from_fake(fake: &FakePrereq, now_boot_epoch: u64) -> Option<HostStatus> {
    match fake.boot_epoch {
        Some(at) if at != now_boot_epoch => {
            parse(fake.after_reboot.as_deref().unwrap_or(&fake.status))
        }
        _ => parse(&fake.status),
    }
}

pub fn fake_prereq() -> Option<(PathBuf, FakePrereq)> {
    let path = PathBuf::from(std::env::var_os(FAKE_PREREQ)?);
    let fake = serde_json::from_str(&std::fs::read_to_string(&path).ok()?).ok()?;
    Some((path, fake))
}

pub fn boot_epoch_override() -> Option<u64> {
    std::env::var(BOOT_EPOCH).ok()?.parse().ok()
}

pub fn wslconfig_override() -> Option<PathBuf> {
    std::env::var_os(WSLCONFIG_PATH).map(PathBuf::from)
}

pub fn webview_debug_port() -> Option<u16> {
    std::env::var(WEBVIEW_DEBUG_PORT).ok()?.parse().ok()
}

/// What the stub installer does instead of `wsl --install`: mark the fake as
/// installed on this (fake) boot, so it reports missing until the next one.
pub fn run_stub_install(path: &Path, boot_epoch: u64) -> i32 {
    let Ok(text) = std::fs::read_to_string(path) else {
        return 2;
    };
    let Ok(mut fake) = serde_json::from_str::<FakePrereq>(&text) else {
        return 3;
    };
    fake.boot_epoch = Some(boot_epoch);
    fake.after_reboot = Some("real".into());
    match std::fs::write(
        path,
        serde_json::to_string_pretty(&fake).unwrap_or_default(),
    ) {
        Ok(()) => 0,
        Err(_) => 4,
    }
}

/// First thing in main(): `snapotter-desktop.exe --fleet-test-fake-wsl-install <path>`
/// runs the stub and exits, before Tauri starts.
pub fn maybe_run_stub(mut args: impl Iterator<Item = impl AsRef<std::ffi::OsStr>>) -> Option<i32> {
    let _exe = args.next();
    let arg = args.next()?;
    if arg.as_ref() != std::ffi::OsStr::new(STUB_INSTALL_ARG) {
        return None;
    }
    let Some(path) = args.next() else {
        return Some(2);
    };
    Some(run_stub_install(
        Path::new(path.as_ref()),
        boot_epoch_override().unwrap_or(0),
    ))
}

pub fn write_marker(dir: &Path, name: &str) {
    let _ = std::fs::create_dir_all(dir);
    let _ = std::fs::write(dir.join(name), b"1\n");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake(status: &str, boot: Option<u64>, after: Option<&str>) -> FakePrereq {
        FakePrereq {
            status: status.into(),
            boot_epoch: boot,
            after_reboot: after.map(String::from),
            mem_total_kib: None,
        }
    }

    #[test]
    fn before_the_stub_install_wsl_stays_missing() {
        assert_eq!(
            status_from_fake(&fake("missing_wsl", None, None), 100),
            Some(HostStatus::MissingWsl)
        );
    }

    #[test]
    fn after_the_stub_install_the_same_boot_still_reports_missing() {
        assert_eq!(
            status_from_fake(&fake("missing_wsl", Some(100), Some("real")), 100),
            Some(HostStatus::MissingWsl)
        );
    }

    #[test]
    fn after_the_simulated_reboot_the_real_probe_runs() {
        assert_eq!(
            status_from_fake(&fake("missing_wsl", Some(100), Some("real")), 200),
            None
        );
    }

    #[test]
    fn every_card_can_be_faked() {
        for (name, want) in [
            ("unsupported_arm", HostStatus::UnsupportedArm),
            (
                "windows_too_old",
                HostStatus::WindowsTooOld { build: 18363 },
            ),
            ("wsl_update_required", HostStatus::WslUpdateRequired),
            ("virtualization_off", HostStatus::VirtualizationOff),
            (
                "localhost_forwarding_off",
                HostStatus::LocalhostForwardingOff,
            ),
            (
                "failed:WSL_E_TEST",
                HostStatus::Failed {
                    code: "WSL_E_TEST".into(),
                },
            ),
            (
                "failed:wsl_install_incomplete",
                HostStatus::Failed {
                    code: "wsl_install_incomplete".into(),
                },
            ),
        ] {
            assert_eq!(
                status_from_fake(&fake(name, None, None), 1),
                Some(want),
                "{name}"
            );
        }
        assert_eq!(status_from_fake(&fake("real", None, None), 1), None);
    }

    #[test]
    fn stub_install_marks_the_fake_installed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("prereq.json");
        std::fs::write(&path, r#"{"status":"missing_wsl"}"#).unwrap();
        assert_eq!(run_stub_install(&path, 4242), 0);
        let back: FakePrereq =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(back.boot_epoch, Some(4242));
        assert_eq!(back.after_reboot.as_deref(), Some("real"));
        assert_eq!(back.status, "missing_wsl");
    }

    #[test]
    fn stub_install_reports_a_missing_or_broken_file() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(run_stub_install(&dir.path().join("none.json"), 1), 2);
        let bad = dir.path().join("bad.json");
        std::fs::write(&bad, "not json").unwrap();
        assert_eq!(run_stub_install(&bad, 1), 3);
    }

    #[test]
    fn stub_mode_only_on_its_argument() {
        let args = |v: &[&str]| {
            v.iter()
                .map(|s| s.to_string())
                .collect::<Vec<_>>()
                .into_iter()
        };
        assert_eq!(maybe_run_stub(args(&["snapotter-desktop.exe"])), None);
        assert_eq!(
            maybe_run_stub(args(&["snapotter-desktop.exe", "--resume-setup"])),
            None
        );
        assert_eq!(
            maybe_run_stub(args(&["snapotter-desktop.exe", STUB_INSTALL_ARG])),
            Some(2)
        );
        assert_eq!(
            maybe_run_stub(args(&[
                "snapotter-desktop.exe",
                STUB_INSTALL_ARG,
                "/no/such/file"
            ])),
            Some(2)
        );
    }
}
