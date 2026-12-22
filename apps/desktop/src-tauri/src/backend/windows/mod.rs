//! Windows backend: the runtime in a WSL2 distro named SnapOtter (spec 4.2).
//!
//! The pure modules build on every OS so their tests run anywhere; the ones
//! that call Windows APIs live under `win` and only build on Windows.

pub mod cli;
pub mod distro;
pub mod env_protocol;
pub mod errors;
pub mod meminfo;
pub mod prereq_flow;
pub mod probe;
pub mod runtime_life;
pub mod runtime_log;
pub mod setup_state;
pub mod vhd;
pub mod wslconfig;

#[cfg(feature = "fleet-test")]
pub mod test_hooks;

#[cfg(windows)]
pub mod win;

/// The distro this app imports. Every destructive wsl.exe call names it, and
/// nothing else, so the user's own distros are never touched.
pub const DISTRO: &str = "SnapOtter";

/// Layout version of the launcher scripts; must equal
/// apps/desktop/wsl-launcher/rootfs/opt/launcher/VERSION.
pub const LAUNCHER_VERSION: &str = "8";

#[cfg(test)]
mod tests {
    #[test]
    fn launcher_version_matches_the_rootfs() {
        let file = include_str!("../../../../wsl-launcher/rootfs/opt/launcher/VERSION");
        assert_eq!(file.trim(), super::LAUNCHER_VERSION);
    }
}
