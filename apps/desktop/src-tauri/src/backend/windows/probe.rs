//! Can this PC run the WSL backend, and if not, which card does the setup
//! page show (spec 4.2 Prerequisites, 7.3)?
//!
//! Virtualization comes only from wsl.exe's answer, never from WMI's
//! `Win32_Processor.VirtualizationFirmwareEnabled`: that reads false on the
//! test laptop while WSL2 runs, because Hyper-V already owns VT-x.

use super::cli::{WslCallError, WslCli};
use super::errors::WslErrorKind;
use crate::backend::{BackendError, Prereq, PrereqStatus};
use std::time::Duration;

/// `wsl --manage` (sparse VHD) and WSL_UTF8 both need the Store WSL. W21
/// checks this floor against what `wsl --update` installs on a clean PC.
pub const MIN_WSL: (u32, u32, u32) = (2, 0, 0);
/// The first Windows 10 build with `wsl --install --no-distribution`.
pub const MIN_WINDOWS_BUILD: u32 = 19041;

const VERSION_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HostStatus {
    Ready {
        wsl_version: String,
    },
    UnsupportedArm,
    WindowsTooOld {
        build: u32,
    },
    MissingWsl,
    WslUpdateRequired,
    RebootPending,
    VirtualizationOff,
    /// `.wslconfig` turns localhost forwarding off in NAT mode, so the
    /// window can't reach the runtime. The backend sets it after the probe
    /// (wslconfig.rs reads the file); the probe never returns it.
    LocalhostForwardingOff,
    Failed {
        code: String,
    },
}

impl HostStatus {
    /// The `wsl_status` property of `desktop_setup_started` (spec 6.2).
    pub fn wsl_status(&self) -> &'static str {
        match self {
            Self::Ready { .. } => "ready",
            Self::UnsupportedArm => "unsupported_arm",
            Self::VirtualizationOff => "missing_virt",
            _ => "missing_wsl",
        }
    }
}

/// The two Windows facts the probe needs before it asks wsl.exe anything.
/// win/host.rs reads them on a real PC (Task W8).
pub struct HostFacts {
    pub is_arm64: bool,
    pub windows_build: u32,
}

/// The first dotted version on the first non-empty line. The label before
/// it ("WSL version:") is localized, and some languages glue it to the
/// number with a full-width colon, so anything but digits and dots splits.
pub fn parse_wsl_version(stdout: &str) -> Option<(u32, u32, u32)> {
    let first = stdout.lines().find(|l| !l.trim().is_empty())?;
    first
        .split(|c: char| !(c.is_ascii_digit() || c == '.'))
        .find_map(|token| {
            let mut parts = token.split('.');
            let major = parts.next()?.parse().ok()?;
            let minor = parts.next()?.parse().ok()?;
            let patch = parts.next()?.parse().ok()?;
            Some((major, minor, patch))
        })
}

/// Read-only: runs `wsl --version` and nothing else, and only once the
/// Windows checks pass.
pub fn probe_host(cli: &dyn WslCli, facts: &HostFacts) -> HostStatus {
    if facts.is_arm64 {
        return HostStatus::UnsupportedArm;
    }
    if facts.windows_build < MIN_WINDOWS_BUILD {
        return HostStatus::WindowsTooOld {
            build: facts.windows_build,
        };
    }
    match cli.run(&["--version"], None, VERSION_TIMEOUT) {
        Err(WslCallError::NotInstalled) => HostStatus::MissingWsl,
        Err(WslCallError::TimedOut(_)) => HostStatus::Failed {
            code: "wsl_timeout".into(),
        },
        Err(WslCallError::Io(_)) => HostStatus::Failed {
            code: "wsl_spawn".into(),
        },
        Ok(out) if out.success() => match parse_wsl_version(&out.stdout) {
            Some(v) if v >= MIN_WSL => HostStatus::Ready {
                wsl_version: format!("{}.{}.{}", v.0, v.1, v.2),
            },
            _ => HostStatus::WslUpdateRequired,
        },
        Ok(out) => match out.error_kind() {
            WslErrorKind::WslNotInstalled => HostStatus::MissingWsl,
            WslErrorKind::WslUpdateRequired => HostStatus::WslUpdateRequired,
            WslErrorKind::VirtualizationDisabled => HostStatus::VirtualizationOff,
            // The inbox WSL of older Windows 10 builds has no --version and
            // prints its usage, with no Wsl/ symbol.
            WslErrorKind::Unrecognized => HostStatus::WslUpdateRequired,
            other => HostStatus::Failed { code: other.code() },
        },
    }
}

/// Plan 3's prerequisite vocabulary. `BackendError.code` must be a fixed
/// string (it becomes telemetry's `error_code`), so a WSL symbol we don't
/// know goes into `detail` under the code `wsl_error`.
pub fn to_prereq(status: &HostStatus) -> Result<PrereqStatus, BackendError> {
    let blocked = |code: &str| {
        Ok(PrereqStatus::Needs(Prereq::Blocked {
            code: code.to_string(),
        }))
    };
    match status {
        HostStatus::Ready { .. } => Ok(PrereqStatus::Ready),
        HostStatus::MissingWsl => Ok(PrereqStatus::Needs(Prereq::WslInstall)),
        HostStatus::WslUpdateRequired => Ok(PrereqStatus::Needs(Prereq::WslUpdate)),
        HostStatus::RebootPending => Ok(PrereqStatus::Needs(Prereq::WslReboot)),
        HostStatus::UnsupportedArm => blocked("unsupported_arm"),
        HostStatus::WindowsTooOld { .. } => blocked("windows_too_old"),
        HostStatus::VirtualizationOff => blocked("missing_virt"),
        HostStatus::LocalhostForwardingOff => blocked("localhost_forwarding_off"),
        HostStatus::Failed { code } if code == "wsl_install_incomplete" => {
            blocked("wsl_install_incomplete")
        }
        HostStatus::Failed { code } => {
            let fixed = match code.as_str() {
                "wsl_timeout" => "wsl_timeout",
                "wsl_spawn" => "wsl_spawn",
                _ => "wsl_error",
            };
            Err(BackendError::new(fixed, code.clone()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::windows::cli::fake::{FakeResponse, FakeWsl};
    use crate::backend::{Prereq, PrereqStatus};

    fn facts() -> HostFacts {
        HostFacts {
            is_arm64: false,
            windows_build: 19045,
        }
    }

    #[test]
    fn ready_with_the_laptop_output() {
        let fake = FakeWsl::new(vec![(
            vec!["--version"],
            FakeWsl::ok("WSL version: 3.0.5.0\nKernel version: 6.18.58.1-1\n"),
        )]);
        assert_eq!(
            probe_host(&fake, &facts()),
            HostStatus::Ready {
                wsl_version: "3.0.5".into()
            }
        );
        fake.assert_done();
    }

    #[test]
    fn a_localized_label_still_parses() {
        let fake = FakeWsl::new(vec![(
            vec!["--version"],
            FakeWsl::ok("Version WSL : 2.4.13.0\n"),
        )]);
        assert_eq!(
            probe_host(&fake, &facts()),
            HostStatus::Ready {
                wsl_version: "2.4.13".into()
            }
        );
    }

    #[test]
    fn a_label_glued_to_the_number_still_parses() {
        let full_width_colon = std::char::from_u32(0xFF1A).unwrap();
        let line = format!("WSL version{full_width_colon}2.6.1.0\n");
        assert_eq!(parse_wsl_version(&line), Some((2, 6, 1)));
        assert_eq!(
            parse_wsl_version("\n\nWSL version: 2.0.9.0\n"),
            Some((2, 0, 9))
        );
        assert_eq!(parse_wsl_version("WSL 2\n"), None);
        assert_eq!(parse_wsl_version(""), None);
    }

    #[test]
    fn arm_and_old_windows_stop_before_wsl_is_asked() {
        let fake = FakeWsl::new(vec![]);
        assert_eq!(
            probe_host(
                &fake,
                &HostFacts {
                    is_arm64: true,
                    windows_build: 26100
                }
            ),
            HostStatus::UnsupportedArm
        );
        assert_eq!(
            probe_host(
                &fake,
                &HostFacts {
                    is_arm64: false,
                    windows_build: 18363
                }
            ),
            HostStatus::WindowsTooOld { build: 18363 }
        );
        fake.assert_done();
    }

    #[test]
    fn the_build_floor_itself_is_allowed() {
        let fake = FakeWsl::new(vec![(
            vec!["--version"],
            FakeWsl::ok("WSL version: 2.0.0.0\n"),
        )]);
        let floor = HostFacts {
            is_arm64: false,
            windows_build: MIN_WINDOWS_BUILD,
        };
        assert_eq!(
            probe_host(&fake, &floor),
            HostStatus::Ready {
                wsl_version: "2.0.0".into()
            }
        );
    }

    #[test]
    fn missing_old_and_broken_wsl() {
        let missing = FakeWsl::new(vec![(vec!["--version"], FakeResponse::NotInstalled)]);
        assert_eq!(probe_host(&missing, &facts()), HostStatus::MissingWsl);
        let not_enabled = FakeWsl::new(vec![(
            vec!["--version"],
            FakeWsl::fail("Error: 0x8007019e"),
        )]);
        assert_eq!(probe_host(&not_enabled, &facts()), HostStatus::MissingWsl);
        let inbox = FakeWsl::new(vec![(
            vec!["--version"],
            FakeWsl::fail("Invalid command line option: --version\nUsage: wsl.exe [Argument]"),
        )]);
        assert_eq!(probe_host(&inbox, &facts()), HostStatus::WslUpdateRequired);
        let old = FakeWsl::new(vec![(
            vec!["--version"],
            FakeWsl::ok("WSL version: 1.2.5.0\n"),
        )]);
        assert_eq!(probe_host(&old, &facts()), HostStatus::WslUpdateRequired);
        let update = FakeWsl::new(vec![(
            vec!["--version"],
            FakeWsl::fail("Error code: Wsl/ERROR_LINUX_SUBSYSTEM_UPDATE_REQUIRED"),
        )]);
        assert_eq!(probe_host(&update, &facts()), HostStatus::WslUpdateRequired);
        let hung = FakeWsl::new(vec![(vec!["--version"], FakeResponse::TimedOut)]);
        assert_eq!(
            probe_host(&hung, &facts()),
            HostStatus::Failed {
                code: "wsl_timeout".into()
            }
        );
    }

    #[test]
    fn virtualization_off_comes_from_wsl_not_from_wmi() {
        let fake = FakeWsl::new(vec![(
            vec!["--version"],
            FakeWsl::fail(
                "Error code: Wsl/Service/CreateInstance/CreateVm/HCS/HCS_E_HYPERV_NOT_INSTALLED",
            ),
        )]);
        assert_eq!(probe_host(&fake, &facts()), HostStatus::VirtualizationOff);
        let old = FakeWsl::new(vec![(
            vec!["--version"],
            FakeWsl::fail("Error: 0x80370102"),
        )]);
        assert_eq!(probe_host(&old, &facts()), HostStatus::VirtualizationOff);
    }

    #[test]
    fn an_unknown_symbol_is_kept() {
        let fake = FakeWsl::new(vec![(
            vec!["--version"],
            FakeWsl::fail("Error code: Wsl/Service/WSL_E_SOMETHING_NEW"),
        )]);
        assert_eq!(
            probe_host(&fake, &facts()),
            HostStatus::Failed {
                code: "WSL_E_SOMETHING_NEW".into()
            }
        );
    }

    #[test]
    fn telemetry_vocabulary() {
        assert_eq!(
            HostStatus::Ready {
                wsl_version: "3.0.5".into()
            }
            .wsl_status(),
            "ready"
        );
        assert_eq!(HostStatus::VirtualizationOff.wsl_status(), "missing_virt");
        assert_eq!(HostStatus::UnsupportedArm.wsl_status(), "unsupported_arm");
        assert_eq!(HostStatus::RebootPending.wsl_status(), "missing_wsl");
        assert_eq!(
            HostStatus::WindowsTooOld { build: 1 }.wsl_status(),
            "missing_wsl"
        );
        assert_eq!(
            HostStatus::LocalhostForwardingOff.wsl_status(),
            "missing_wsl"
        );
    }

    #[test]
    fn maps_onto_plan_3_prereqs() {
        let blocked = |c: &str| Ok(PrereqStatus::Needs(Prereq::Blocked { code: c.into() }));
        assert_eq!(
            to_prereq(&HostStatus::Ready {
                wsl_version: "3.0.5".into()
            }),
            Ok(PrereqStatus::Ready)
        );
        assert_eq!(
            to_prereq(&HostStatus::MissingWsl),
            Ok(PrereqStatus::Needs(Prereq::WslInstall))
        );
        assert_eq!(
            to_prereq(&HostStatus::WslUpdateRequired),
            Ok(PrereqStatus::Needs(Prereq::WslUpdate))
        );
        assert_eq!(
            to_prereq(&HostStatus::RebootPending),
            Ok(PrereqStatus::Needs(Prereq::WslReboot))
        );
        assert_eq!(
            to_prereq(&HostStatus::VirtualizationOff),
            blocked("missing_virt")
        );
        assert_eq!(
            to_prereq(&HostStatus::UnsupportedArm),
            blocked("unsupported_arm")
        );
        assert_eq!(
            to_prereq(&HostStatus::WindowsTooOld { build: 18363 }),
            blocked("windows_too_old")
        );
        assert_eq!(
            to_prereq(&HostStatus::LocalhostForwardingOff),
            blocked("localhost_forwarding_off")
        );
        assert_eq!(
            to_prereq(&HostStatus::Failed {
                code: "wsl_install_incomplete".into()
            }),
            blocked("wsl_install_incomplete")
        );
        let err = to_prereq(&HostStatus::Failed {
            code: "WSL_E_SOMETHING".into(),
        })
        .unwrap_err();
        assert_eq!(err.code, "wsl_error");
        assert_eq!(err.detail, "WSL_E_SOMETHING");
        assert_eq!(
            to_prereq(&HostStatus::Failed {
                code: "wsl_timeout".into()
            })
            .unwrap_err()
            .code,
            "wsl_timeout"
        );
        assert_eq!(
            to_prereq(&HostStatus::Failed {
                code: "wsl_spawn".into()
            })
            .unwrap_err()
            .code,
            "wsl_spawn"
        );
    }

    /// Read-only: `wsl --version` on the PC running the tests. Run on the
    /// windows laptop with `cargo test real_wsl -- --ignored`.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn real_wsl_reports_ready() {
        let status = probe_host(&crate::backend::windows::cli::RealWsl, &facts());
        assert!(matches!(status, HostStatus::Ready { .. }), "got {status:?}");
    }

    #[test]
    fn the_new_prereqs_serialize_for_the_ui() {
        assert_eq!(
            serde_json::to_value(Prereq::WslUpdate).unwrap(),
            serde_json::json!({ "kind": "wsl_update" })
        );
        assert_eq!(
            serde_json::to_value(Prereq::WslReboot).unwrap(),
            serde_json::json!({ "kind": "wsl_reboot" })
        );
    }
}
