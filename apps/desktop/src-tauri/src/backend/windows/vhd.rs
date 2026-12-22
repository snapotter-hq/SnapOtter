//! The runtime disk (rootfs-vhdx): where it lives on the host, and attaching
//! it to the WSL VM with `wsl --mount --vhd <file> --bare`, which hands the
//! VM the raw disk and mounts nothing. The launcher mounts it read-only
//! (mount.sh, boot.sh).
//!
//! Measured on WSL 3.0.5 (spike, 2026-12-19): an attach takes 0.1 to 0.3 s,
//! outlives `wsl --terminate` of the distro but not a restart of the VM, so
//! the shell attaches before every start and takes "already attached" as
//! done. A file that is attached can't be deleted or replaced, so it is
//! detached first. The file must stay writable on the host: with the
//! read-only attribute set the attach fails with HCS E_ACCESSDENIED. The
//! guest's `blockdev --setro` is what keeps it unchanged.
//!
//! A standard (non-admin) account can attach too, with no UAC prompt, but
//! only once it has a WSL2 distro registered: with none, the attach fails
//! with WSL_E_WSL2_NEEDED. The launcher distro is imported first
//! (`ensure_distro`, part of the prerequisites), so that is a plain failure
//! here, never a refusal. `--unmount` needs the full absolute path.

use super::cli::{WslCallError, WslCli};
use super::errors::WslErrorKind;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// The disk's file name inside its version's folder.
pub const DISK_FILE: &str = "runtime.vhdx";

/// An attach can start the WSL VM, which takes longer than the attach.
const ATTACH_TIMEOUT: Duration = Duration::from_secs(120);

/// `<root>\runtimes`, beside the distro's own `wsl\` folder.
pub fn runtimes_dir(root: &Path) -> PathBuf {
    root.join("runtimes")
}

/// `<root>\runtimes\<version>`. Callers that delete or create must check
/// the version with `validate_version` first; this only builds the path.
pub fn disk_dir(root: &Path, version: &str) -> PathBuf {
    runtimes_dir(root).join(version)
}

/// Refuses anything but `<MAJOR.MINOR.PATCH>-r<N>`, N >= 1, so a version can
/// never name a parent or another folder under `runtimes`.
pub fn validate_version(version: &str) -> Result<(), String> {
    if crate::manifest::is_runtime_version(version) {
        Ok(())
    } else {
        Err(format!("invalid runtime version {version:?}"))
    }
}

pub fn disk_path(root: &Path, version: &str) -> PathBuf {
    disk_dir(root, version).join(DISK_FILE)
}

/// Whether the disk's file is there. An error that isn't "not found" (a
/// drive that went away, access denied) says nothing about it.
pub fn disk_exists(disk: &Path) -> std::io::Result<bool> {
    match std::fs::metadata(disk) {
        Ok(meta) => Ok(meta.is_file()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AttachError {
    /// This Windows account may not attach disks (a standard user, a policy,
    /// or a file WSL can't open for writing). The code is wsl.exe's symbol.
    Denied(String),
    /// Anything else, with wsl.exe's symbol or the call's own error.
    Failed(String),
}

impl AttachError {
    pub fn code(&self) -> &str {
        match self {
            Self::Denied(c) | Self::Failed(c) => c,
        }
    }
}

/// wsl.exe's symbols are matched by the words in them, since the exact
/// symbol differs between WSL releases and the path before it
/// (`Wsl/Service/AttachDisk/...`) is not kept by `classify`.
fn has(code: &str, words: &[&str]) -> bool {
    let code = code.to_ascii_uppercase();
    words.iter().any(|w| code.contains(w))
}

fn is_denied(code: &str) -> bool {
    // 0x80070005 is E_ACCESSDENIED, 0x80070522 ERROR_PRIVILEGE_NOT_HELD.
    has(
        code,
        &["ELEVATION", "ACCESSDENIED", "ACCESS_DENIED", "PRIVILEGE"],
    ) || matches!(code, "0x80070005" | "0x80070522")
}

/// WSL 3.0.5 answers a second attach of the same file with 0x80040312
/// (measured on the laptop, 2026-12-19).
fn is_already_attached(code: &str) -> bool {
    has(code, &["ALREADY_ATTACHED", "ALREADY_MOUNTED"]) || code == "0x80040312"
}

/// WSL 3.0.5 answers a detach of a file that isn't attached with
/// `Wsl/Service/DetachDisk/ERROR_FILE_NOT_FOUND` (laptop, 2026-12-19).
fn is_not_attached(code: &str) -> bool {
    has(code, &["NOT_ATTACHED", "NOT_MOUNTED"]) || code == "ERROR_FILE_NOT_FOUND"
}

/// Attach `disk` to the WSL VM. Already attached is success.
pub fn attach(cli: &dyn WslCli, disk: &Path) -> Result<(), AttachError> {
    let path = disk.to_string_lossy();
    let out = cli
        .run(&["--mount", "--vhd", &path, "--bare"], None, ATTACH_TIMEOUT)
        .map_err(|e| AttachError::Failed(e.to_string()))?;
    if out.success() {
        return Ok(());
    }
    let code = out.error_kind().code();
    if is_already_attached(&code) {
        Ok(())
    } else if is_denied(&code) {
        Err(AttachError::Denied(code))
    } else {
        Err(AttachError::Failed(code))
    }
}

/// Detach `disk`. A disk that isn't attached is success. Only ever this
/// path: a bare `wsl --unmount` would detach the user's own disks too.
pub fn detach(cli: &dyn WslCli, disk: &Path) -> Result<(), String> {
    let path = disk.to_string_lossy();
    let out = match cli.run(&["--unmount", &path], None, ATTACH_TIMEOUT) {
        Ok(out) => out,
        // Without wsl.exe no VM can hold the disk open; delete is safe.
        Err(WslCallError::NotInstalled) => return Ok(()),
        Err(e) => return Err(e.to_string()),
    };
    if out.success() {
        return Ok(());
    }
    match out.error_kind() {
        WslErrorKind::Other(code) if is_not_attached(&code) => Ok(()),
        // WSL's optional component missing means no VM is running either.
        WslErrorKind::WslNotInstalled => Ok(()),
        kind => Err(kind.code()),
    }
}

/// Detach the disk of `version` and delete its folder. A folder that was
/// never there is fine. The version is checked before any path is built or
/// removed: callers do not all come from manifest validation.
pub fn discard(cli: &dyn WslCli, root: &Path, version: &str) -> Result<(), String> {
    validate_version(version)?;
    let dir = disk_dir(root, version);
    if !dir.exists() {
        return Ok(());
    }
    let disk = disk_path(root, version);
    if disk.exists() {
        detach(cli, &disk)?;
        // Windows won't delete a read-only file, and the attribute is also
        // the one thing that makes an attach fail for an account that may
        // attach (HCS E_ACCESSDENIED), so it may well be set here.
        if let Ok(meta) = std::fs::metadata(&disk) {
            let mut perms = meta.permissions();
            if perms.readonly() {
                #[allow(clippy::permissions_set_readonly_false)]
                perms.set_readonly(false);
                let _ = std::fs::set_permissions(&disk, perms);
            }
        }
    }
    std::fs::remove_dir_all(&dir).map_err(|e| format!("deleting {}: {e}", dir.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::windows::cli::fake::{FakeResponse, FakeWsl};

    const DISK: &str = r"C:\u\SnapOtter\runtimes\2.4.0-r1\runtime.vhdx";

    fn mount(response: FakeResponse) -> FakeWsl {
        FakeWsl::new(vec![(vec!["--mount", "--vhd", DISK, "--bare"], response)])
    }

    #[test]
    fn the_disk_lives_under_runtimes_by_version() {
        assert_eq!(
            disk_path(Path::new("/r/SnapOtter"), "2.4.0-r1"),
            Path::new("/r/SnapOtter/runtimes/2.4.0-r1/runtime.vhdx")
        );
    }

    #[test]
    fn an_invalid_version_is_refused_before_any_path_is_built_or_deleted() {
        let root = tempfile::tempdir().unwrap();
        let runtimes = runtimes_dir(root.path());
        let sibling = root.path().join("2.4.0-r1");
        std::fs::create_dir_all(&runtimes).unwrap();
        std::fs::create_dir_all(&sibling).unwrap();
        std::fs::write(runtimes.join("keep"), b"keep").unwrap();
        std::fs::write(sibling.join("keep"), b"keep").unwrap();
        for bad in [
            "",
            "2.4.0",
            "2.4.0-r0",
            "2.4.0-r01",
            "02.4.0-r1",
            "../2.4.0-r1",
            "2.4.0-r1/..",
            "2.4.0-r1/x",
            r"..\2.4.0-r1",
        ] {
            let fake = FakeWsl::new(vec![]);
            let err = discard(&fake, root.path(), bad).unwrap_err();
            assert!(err.contains("invalid runtime version"), "{bad:?}: {err}");
            fake.assert_done();
        }
        assert!(runtimes.exists());
        assert!(sibling.exists());
        assert!(sibling.join("keep").exists());
    }

    #[test]
    fn an_attach_and_a_second_attach_both_succeed() {
        assert_eq!(attach(&mount(FakeWsl::ok("")), Path::new(DISK)), Ok(()));
        let again = mount(FakeWsl::fail(
            "Error code: Wsl/Service/AttachDisk/0x80040312",
        ));
        assert_eq!(attach(&again, Path::new(DISK)), Ok(()));
        for symbol in ["WSL_E_DISK_ALREADY_ATTACHED", "WSL_E_DISK_ALREADY_MOUNTED"] {
            let fake = mount(FakeWsl::fail(&format!(
                "Error code: Wsl/Service/AttachDisk/{symbol}"
            )));
            assert_eq!(attach(&fake, Path::new(DISK)), Ok(()), "{symbol}");
            fake.assert_done();
        }
    }

    #[test]
    fn an_account_that_may_not_attach_is_told_apart() {
        for out in [
            "Error code: Wsl/Service/AttachDisk/WSL_E_ELEVATION_NEEDED_TO_MOUNT_DISK",
            "Error code: Wsl/Service/AttachDisk/HCS/E_ACCESSDENIED",
            "Error code: Wsl/Service/AttachDisk/ERROR_PRIVILEGE_NOT_HELD",
            "Error: 0x80070005",
        ] {
            let got = attach(&mount(FakeWsl::fail(out)), Path::new(DISK));
            assert!(matches!(got, Err(AttachError::Denied(_))), "{out}: {got:?}");
        }
        let other = attach(
            &mount(FakeWsl::fail(
                "Error code: Wsl/Service/AttachDisk/ERROR_FILE_NOT_FOUND",
            )),
            Path::new(DISK),
        );
        assert_eq!(
            other,
            Err(AttachError::Failed("ERROR_FILE_NOT_FOUND".into()))
        );
        // No WSL2 distro yet: not the account's rights, so no fallback.
        let no_distro = attach(
            &mount(FakeWsl::fail(
                "Error code: Wsl/Service/AttachDisk/WSL_E_WSL2_NEEDED",
            )),
            Path::new(DISK),
        );
        assert_eq!(
            no_distro,
            Err(AttachError::Failed("WSL_E_WSL2_NEEDED".into()))
        );
        let gone = attach(&mount(FakeResponse::NotInstalled), Path::new(DISK));
        assert!(matches!(gone, Err(AttachError::Failed(_))));
    }

    #[test]
    fn a_detach_names_the_one_disk_and_a_disk_not_attached_is_fine() {
        let unmount = |r| FakeWsl::new(vec![(vec!["--unmount", DISK], r)]);
        assert_eq!(detach(&unmount(FakeWsl::ok("")), Path::new(DISK)), Ok(()));
        for out in [
            "The system cannot find the file specified. Error code: Wsl/Service/DetachDisk/ERROR_FILE_NOT_FOUND",
            "Error code: Wsl/Service/DetachDisk/WSL_E_DISK_NOT_ATTACHED",
        ] {
            assert_eq!(detach(&unmount(FakeWsl::fail(out)), Path::new(DISK)), Ok(()), "{out}");
        }
        let busy = unmount(FakeWsl::fail(
            "Error code: Wsl/Service/DetachDisk/ERROR_SHARING_VIOLATION",
        ));
        assert_eq!(
            detach(&busy, Path::new(DISK)),
            Err("ERROR_SHARING_VIOLATION".into())
        );
        // No WSL at all: nothing can be holding the disk, so removing it is
        // safe and must not fail the runtime removal.
        assert_eq!(
            detach(&unmount(FakeResponse::NotInstalled), Path::new(DISK)),
            Ok(())
        );
        let no_wsl = unmount(FakeWsl::fail(
            "Error code: Wsl/Service/WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED",
        ));
        assert_eq!(detach(&no_wsl, Path::new(DISK)), Ok(()));
    }

    #[test]
    fn discard_detaches_before_it_deletes() {
        let root = tempfile::tempdir().unwrap();
        let disk = disk_path(root.path(), "2.4.0-r1");
        std::fs::create_dir_all(disk.parent().unwrap()).unwrap();
        std::fs::write(&disk, b"vhdx").unwrap();
        let path = disk.to_string_lossy().to_string();
        let fake = FakeWsl::new(vec![(vec!["--unmount", &path], FakeWsl::ok(""))]);
        discard(&fake, root.path(), "2.4.0-r1").unwrap();
        fake.assert_done();
        assert!(!disk_dir(root.path(), "2.4.0-r1").exists());
        // A read-only file still goes.
        std::fs::create_dir_all(disk.parent().unwrap()).unwrap();
        std::fs::write(&disk, b"vhdx").unwrap();
        let mut perms = std::fs::metadata(&disk).unwrap().permissions();
        perms.set_readonly(true);
        std::fs::set_permissions(&disk, perms).unwrap();
        let fake = FakeWsl::new(vec![(vec!["--unmount", &path], FakeWsl::ok(""))]);
        discard(&fake, root.path(), "2.4.0-r1").unwrap();
        assert!(!disk_dir(root.path(), "2.4.0-r1").exists());
        // Nothing there: no wsl.exe call at all.
        discard(&FakeWsl::new(vec![]), root.path(), "2.4.0-r1").unwrap();
        // A detach that fails keeps the file, which is still in use.
        std::fs::create_dir_all(disk.parent().unwrap()).unwrap();
        std::fs::write(&disk, b"vhdx").unwrap();
        let fake = FakeWsl::new(vec![(
            vec!["--unmount", &path],
            FakeWsl::fail("Error code: Wsl/Service/DetachDisk/ERROR_SHARING_VIOLATION"),
        )]);
        assert!(discard(&fake, root.path(), "2.4.0-r1").is_err());
        assert!(disk.exists());
    }
}
