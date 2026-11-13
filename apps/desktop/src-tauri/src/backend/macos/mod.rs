//! The macOS backend: a Virtualization.framework VM run by vfkit and networked
//! by gvproxy (spec 4.3). The builders and parsers are plain Rust, and only the
//! modules that touch macOS APIs or spawn the VM are marked macOS-only below.
//! The whole module is declared only on macOS (backend/mod.rs).

pub mod control;
pub mod disks;
pub mod gvproxy;
pub mod layout;
pub mod sizing;
pub mod stale;
pub mod stop;
pub mod unix_http;
pub mod vfkit;

#[cfg(target_os = "macos")]
pub mod adapter;
#[cfg(target_os = "macos")]
pub mod runtime;
#[cfg(target_os = "macos")]
pub mod timemachine;

/// A fresh, empty directory for one test, short enough for unix sockets.
#[cfg(test)]
#[allow(
    dead_code,
    reason = "the module tests that call it land in later Plan 4 tasks, which must not edit this file"
)]
pub(crate) fn scratch_dir(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("so-p4-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("create the test scratch dir");
    dir
}
