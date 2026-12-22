//! The Linux backend: the runtime under bubblewrap with one mapped UID
//! (spec §4.4, spike A6). Layout under the root: runtimes/<v>/ (read-only in
//! the sandbox), runtimes/<v>.ok, data/ (/data), tmp/ (/tmp, emptied at
//! launch except tsx's cache), runtime.pid.

pub mod bwrap;
pub mod gpu;
pub mod helper;
pub mod select;
pub mod spawn;

use std::ffi::{CString, OsStr, OsString};
use std::fs;
use std::io::{self, Write};
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use super::{
    Backend, BackendContext, BackendError, BackendKind, BootRequest, HostArch, HostFacts, HostOs,
    InstallFormat, Prereq, PrereqOutcome, PrereqStatus, RuntimeHandle, VerifiedArtifact,
};
use crate::config::GpuMode;
use crate::extract;
use crate::manifest::{Platform, Role};

/// What the sandbox binds onto or runs, which a read-only runtime can't create.
const REQUIRED: &[&str] = &[
    "data",
    "tmp",
    "run",
    "proc",
    "dev",
    "sys",
    "etc/resolv.conf",
    "etc/snapotter/image-env",
    "usr/local/bin/desktop-linux-init.sh",
    "opt/snapotter-desktop/shim/halt",
];

pub struct LinuxBackend {
    root: PathBuf,
    resource_dir: Option<PathBuf>,
    format: Option<InstallFormat>,
    bwrap: Mutex<Option<PathBuf>>,
}

pub fn detect_format() -> Option<InstallFormat> {
    if std::env::var_os("APPIMAGE").is_some() {
        return Some(InstallFormat::AppImage);
    }
    match std::env::current_exe() {
        Ok(p) if p.starts_with("/usr/bin") => Some(InstallFormat::Deb),
        _ => None,
    }
}

/// Writes everything pending on `path`'s filesystem to the disk: one call
/// covers every file in the runtime, as extract.sh does on Windows.
fn syncfs(path: &Path) -> io::Result<()> {
    let dir = fs::File::open(path)?;
    // SAFETY: a descriptor that stays open for the call.
    if unsafe { libc::syncfs(dir.as_raw_fd()) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

/// Moves the unpacked tree into place and marks it installed. The tree has to
/// be on the disk first: a power cut could otherwise keep the marker and lose
/// file contents, and nothing would ever install that version again.
fn finish_install(
    partial: &Path,
    target: &Path,
    marker: &Path,
    sha256: &str,
    flush: &dyn Fn(&Path) -> io::Result<()>,
) -> io::Result<()> {
    fs::rename(partial, target)?;
    flush(target)?;
    let mut file = fs::File::create(marker)?;
    writeln!(file, "{sha256}")?;
    file.sync_all()?;
    match marker.parent() {
        Some(parent) => fs::File::open(parent)?.sync_all(),
        None => Ok(()),
    }
}

/// Tauri installs resources at <prefix>/lib/<productName> next to
/// <prefix>/bin (/usr for a .deb, $APPDIR/usr in an AppImage). The terminal
/// flags run before Tauri, so they look for it themselves.
pub fn bundled_resource_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let lib = exe.parent()?.parent()?.join("lib");
    ["SnapOtter", "snapotter-desktop", "snapotter"]
        .iter()
        .map(|n| lib.join(n))
        .find(|d| d.join("linux/bwrap").is_file())
}

fn mem_total_bytes() -> u64 {
    fs::read_to_string("/proc/meminfo")
        .ok()
        .and_then(|m| {
            m.lines().find_map(|l| {
                l.strip_prefix("MemTotal:")
                    .map(|v| v.trim().trim_end_matches("kB").trim().to_string())
            })
        })
        .and_then(|kb| kb.parse::<u64>().ok())
        .map(|kb| kb * 1024)
        .unwrap_or(0)
}

fn statvfs_free(path: &Path) -> io::Result<u64> {
    let c = CString::new(path.as_os_str().as_bytes())
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?;
    // SAFETY: statvfs fills the zeroed struct when it returns 0.
    let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(c.as_ptr(), &mut s) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(s.f_bavail as u64 * s.f_frsize as u64)
}

/// Empties the disk-backed /tmp, keeping tsx's transpile cache (tsx-<uid>)
/// while the runtime version is unchanged: without it every launch transpiles
/// the whole API again, about 4 s of a 4.2 s warm boot (A6 Timings).
pub fn prepare_tmp(tmp: &Path, version: &str) -> io::Result<()> {
    fs::create_dir_all(tmp)?;
    let stamp = tmp.join(".runtime-version");
    let same = fs::read_to_string(&stamp)
        .map(|s| s.trim() == version)
        .unwrap_or(false);
    for entry in fs::read_dir(tmp)? {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name == ".runtime-version" || (same && name.starts_with("tsx-")) {
            continue;
        }
        extract::remove_tree(&entry.path())?;
    }
    fs::write(&stamp, format!("{version}\n"))
}

fn io_backend(code: &'static str) -> impl Fn(io::Error) -> BackendError {
    move |e| {
        BackendError::new(
            if extract::is_disk_full(&e) {
                "disk_full"
            } else {
                code
            },
            e.to_string(),
        )
    }
}

impl LinuxBackend {
    pub fn new(ctx: BackendContext) -> Self {
        let _ = fs::create_dir_all(&ctx.root);
        Self {
            root: ctx.root,
            resource_dir: ctx.resource_dir,
            format: detect_format(),
            bwrap: Mutex::new(None),
        }
    }

    fn runtimes(&self) -> PathBuf {
        self.root.join("runtimes")
    }

    fn marker(&self, version: &str) -> PathBuf {
        self.runtimes().join(format!("{version}.ok"))
    }

    fn resources(&self) -> Option<PathBuf> {
        self.resource_dir
            .clone()
            .filter(|d| d.join("linux/bwrap").is_file())
            .or_else(bundled_resource_dir)
    }

    fn bwrap(&self) -> Option<PathBuf> {
        let mut cached = self.bwrap.lock().unwrap();
        if cached.is_none() {
            let res = self.resources();
            *cached = select::first_working(
                &select::candidates(self.format, res.as_deref()),
                &select::probe,
            );
        }
        cached.clone()
    }
}

impl Backend for LinuxBackend {
    fn kind(&self) -> BackendKind {
        BackendKind::Bwrap
    }

    fn install_format(&self) -> Option<InstallFormat> {
        self.format
    }

    fn platform(&self) -> Platform {
        Platform::LinuxAmd64
    }

    fn bind_loopback(&self) -> bool {
        true
    }

    fn host_facts(&self) -> HostFacts {
        HostFacts {
            os: HostOs::Linux,
            arch: if cfg!(target_arch = "x86_64") {
                HostArch::Amd64
            } else {
                HostArch::Arm64
            },
            ram_bytes: mem_total_bytes(),
            cpus: std::thread::available_parallelism()
                .map(|n| n.get() as u32)
                .unwrap_or(1),
        }
    }

    fn free_disk_bytes(&self) -> Result<u64, BackendError> {
        statvfs_free(&self.root).map_err(io_backend("statvfs_failed"))
    }

    fn storage_root(&self) -> &Path {
        &self.root
    }

    fn check_prereqs(&self) -> Result<PrereqStatus, BackendError> {
        if !cfg!(target_arch = "x86_64") {
            return Ok(PrereqStatus::Needs(Prereq::Blocked {
                code: "unsupported_arch".into(),
            }));
        }
        if self.bwrap().is_some() {
            return Ok(PrereqStatus::Ready);
        }
        if self.format == Some(InstallFormat::AppImage) && self.resources().is_some() {
            return Ok(PrereqStatus::Needs(Prereq::ApparmorPolicy));
        }
        Ok(PrereqStatus::Needs(Prereq::Blocked {
            code: "sandbox_policy_missing".into(),
        }))
    }

    fn run_prereq(
        &self,
        prereq: &Prereq,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<PrereqOutcome, BackendError> {
        if *prereq != Prereq::ApparmorPolicy {
            return Err(BackendError::new(
                "prereq_unsupported",
                format!("{prereq:?}"),
            ));
        }
        let bundled = self
            .resources()
            .ok_or_else(|| BackendError::new("helper_missing", "no bundled bwrap"))?
            .join("linux/bwrap");
        let outcome = helper::install(&bundled, cancelled);
        if outcome == PrereqOutcome::Completed {
            *self.bwrap.lock().unwrap() = None;
            if self.bwrap().is_none() {
                return Ok(PrereqOutcome::Failed {
                    error_code: "sandbox_still_unavailable".into(),
                });
            }
        }
        Ok(outcome)
    }

    fn installed_runtimes(&self) -> Result<Vec<String>, BackendError> {
        let failed = io_backend("runtime_list_failed");
        let entries = match fs::read_dir(self.runtimes()) {
            Ok(entries) => entries,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(failed(e)),
        };
        let mut out = Vec::new();
        for entry in entries {
            let entry = entry.map_err(&failed)?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if !name.starts_with('.')
                && crate::backend::is_folder(&entry.path()).map_err(&failed)?
                && self.marker(&name).try_exists().map_err(&failed)?
            {
                out.push(name);
            }
        }
        out.sort();
        Ok(out)
    }

    fn install_runtime(
        &self,
        version: &str,
        files: &[VerifiedArtifact<'_>],
        progress: &mut dyn FnMut(u64, u64) -> bool,
    ) -> Result<(), BackendError> {
        let [only] = files else {
            return Err(BackendError::new(
                "manifest_invalid",
                "linux expects one rootfs-tar",
            ));
        };
        if only.artifact.role != Role::RootfsTar {
            return Err(BackendError::new(
                "manifest_invalid",
                "linux expects a rootfs-tar",
            ));
        }
        let runtimes = self.runtimes();
        fs::create_dir_all(&runtimes).map_err(io_backend("extract_failed"))?;
        let partial = runtimes.join(format!(".{version}.partial"));
        let target = runtimes.join(version);
        let _ = fs::remove_file(self.marker(version));
        extract::remove_tree(&partial).map_err(io_backend("extract_failed"))?;
        extract::remove_tree(&target).map_err(io_backend("extract_failed"))?;
        if let Err(e) = extract::extract_rootfs_tar_zst(
            only.path,
            &partial,
            only.artifact.unpacked_size,
            progress,
        ) {
            let _ = extract::remove_tree(&partial);
            return Err(BackendError::new(e.code, e.detail));
        }
        if let Some(missing) = REQUIRED
            .iter()
            .find(|p| fs::symlink_metadata(partial.join(p)).is_err())
        {
            let _ = extract::remove_tree(&partial);
            return Err(BackendError::new(
                "runtime_incomplete",
                format!("no /{missing}"),
            ));
        }
        let marker = self.marker(version);
        finish_install(&partial, &target, &marker, &only.artifact.sha256, &syncfs).map_err(|e| {
            let _ = fs::remove_file(&marker);
            let _ = extract::remove_tree(&partial);
            let _ = extract::remove_tree(&target);
            io_backend("extract_failed")(e)
        })
    }

    fn remove_runtime(&self, version: &str) -> Result<(), BackendError> {
        let _ = fs::remove_file(self.marker(version));
        extract::remove_tree(&self.runtimes().join(version))
            .map_err(io_backend("remove_failed"))?;
        extract::remove_tree(&self.runtimes().join(format!(".{version}.partial")))
            .map_err(io_backend("remove_failed"))
    }

    fn remove_data(&self) -> Result<(), BackendError> {
        // Keep going past one failure so as much data as possible goes.
        let mut first = None;
        for name in ["runtimes", "data", "tmp", "runtime.pid"] {
            if let Err(e) = extract::remove_tree(&self.root.join(name)) {
                first.get_or_insert(BackendError::new("remove_failed", e.to_string()));
            }
        }
        match first {
            Some(e) => Err(e),
            None => Ok(()),
        }
    }

    fn cleanup_stale(&self) -> Result<(), BackendError> {
        spawn::kill_stale(&self.root.join("runtime.pid"));
        Ok(())
    }

    fn start(&self, req: &BootRequest<'_>) -> Result<Box<dyn RuntimeHandle>, BackendError> {
        let bwrap = self
            .bwrap()
            .ok_or_else(|| BackendError::new("sandbox_unavailable", "no bwrap passed the probe"))?;
        if !self.marker(req.runtime_version).exists() {
            return Err(BackendError::new(
                "runtime_missing",
                req.runtime_version.to_string(),
            ));
        }
        let data = self.root.join("data");
        fs::create_dir_all(&data).map_err(io_backend("data_unusable"))?;
        fs::set_permissions(&data, fs::Permissions::from_mode(0o700))
            .map_err(io_backend("data_unusable"))?;
        let tmp = self.root.join("tmp");
        prepare_tmp(&tmp, req.runtime_version).map_err(io_backend("tmp_unusable"))?;
        let gpu = match req.gpu {
            GpuMode::Auto => gpu::discover_host(),
            GpuMode::Off => gpu::GpuBinds::default(),
        };
        let spec = bwrap::SandboxSpec {
            runtime: self.runtimes().join(req.runtime_version),
            data,
            tmp,
            dev_binds: gpu.dev,
            ro_binds: gpu.ro,
            command: vec![bwrap::INIT.to_string()],
        };
        let handle = spawn::spawn(
            &bwrap,
            &bwrap::bwrap_args(&spec),
            &req.env.to_sh(),
            req.log_path,
            &self.root.join("runtime.pid"),
        )?;
        Ok(Box::new(handle))
    }
}

enum CliAction {
    InstallHelper,
    RemoveHelper,
}

/// The terminal-only helper flags, matched as ASCII `OsStr`s so a path with
/// invalid UTF-8 falls through to the GUI instead of panicking on `args()`.
fn parse_cli(args: &[OsString]) -> Option<CliAction> {
    let first = args.first()?.as_os_str();
    if first == OsStr::new("--install-sandbox-helper") {
        Some(CliAction::InstallHelper)
    } else if first == OsStr::new("--remove-sandbox-helper") {
        Some(CliAction::RemoveHelper)
    } else {
        None
    }
}

/// `snapotter --install-sandbox-helper` and `--remove-sandbox-helper`: the
/// AppImage helper from a terminal, where pkexec can ask for the password
/// without a desktop agent. Returns an exit code when it handled the call.
pub fn cli(args: &[OsString]) -> Option<i32> {
    let action = parse_cli(args)?;
    let outcome = match action {
        CliAction::InstallHelper => match bundled_resource_dir() {
            Some(dir) => helper::install(&dir.join("linux/bwrap"), &|| false),
            None => {
                eprintln!("snapotter: no bundled bwrap next to this binary");
                return Some(1);
            }
        },
        CliAction::RemoveHelper => helper::remove(),
    };
    println!("{outcome:?}");
    Some(if outcome == PrereqOutcome::Completed {
        0
    } else {
        1
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::manifest::Artifact;

    #[test]
    fn cli_flags_are_matched_as_os_strings() {
        use std::os::unix::ffi::OsStringExt;
        assert!(matches!(
            parse_cli(&[OsString::from("--install-sandbox-helper")]),
            Some(CliAction::InstallHelper)
        ));
        assert!(matches!(
            parse_cli(&[OsString::from("--remove-sandbox-helper")]),
            Some(CliAction::RemoveHelper)
        ));
        assert!(parse_cli(&[OsString::from("--other")]).is_none());
        let bad = OsString::from_vec(b"--\xff".to_vec());
        assert!(parse_cli(&[bad]).is_none(), "invalid UTF-8 is not a flag");
        assert!(cli(&[OsString::from("file.png")]).is_none());
    }

    fn backend(root: &Path) -> LinuxBackend {
        LinuxBackend::new(BackendContext {
            root: root.to_path_buf(),
            resource_dir: None,
        })
    }

    /// Names without a dot are directories, except `halt` and `image-env`.
    /// Returns the archive and its decompressed length.
    fn tar_zst(dir: &Path, paths: &[&str]) -> (PathBuf, u64) {
        let mut b = tar::Builder::new(Vec::new());
        for p in paths {
            let mut h = tar::Header::new_gnu();
            let is_dir = !p.contains('.') && !p.ends_with("halt") && !p.ends_with("image-env");
            h.set_path(format!("./{p}")).unwrap();
            h.set_entry_type(if is_dir {
                tar::EntryType::Directory
            } else {
                tar::EntryType::Regular
            });
            h.set_mode(if is_dir { 0o755 } else { 0o644 });
            h.set_size(0);
            h.set_cksum();
            b.append(&h, &[][..]).unwrap();
        }
        let raw = b.into_inner().unwrap();
        let path = dir.join("rt.tar.zst");
        fs::write(&path, zstd::encode_all(&raw[..], 3).unwrap()).unwrap();
        (path, raw.len() as u64)
    }

    fn artifact(unpacked_size: u64) -> Artifact {
        Artifact {
            platform: Platform::LinuxAmd64,
            role: Role::RootfsTar,
            file: "rt.tar.zst".into(),
            size: 0,
            sha256: "ab".repeat(32),
            unpacked_size,
            installed_bytes: 0,
            image_digest: String::new(),
            fs_uuid: None,
            unpacked_sha256: None,
        }
    }

    const FULL: &[&str] = &[
        "data",
        "tmp",
        "run",
        "proc",
        "dev",
        "sys",
        "etc",
        "etc/resolv.conf",
        "etc/snapotter",
        "etc/snapotter/image-env",
        "usr",
        "usr/local",
        "usr/local/bin",
        "usr/local/bin/desktop-linux-init.sh",
        "opt",
        "opt/snapotter-desktop",
        "opt/snapotter-desktop/shim",
        "opt/snapotter-desktop/shim/halt",
    ];

    #[test]
    fn a_complete_runtime_installs_and_lists() {
        let dir = tempfile::tempdir().unwrap();
        let b = backend(&dir.path().join("root"));
        let (file, len) = tar_zst(dir.path(), FULL);
        let a = artifact(len);
        b.install_runtime(
            "0.0.0-r1",
            &[VerifiedArtifact {
                artifact: &a,
                path: &file,
            }],
            &mut |_, _| true,
        )
        .unwrap();
        assert_eq!(
            b.installed_runtimes().unwrap(),
            vec!["0.0.0-r1".to_string()]
        );
        b.remove_runtime("0.0.0-r1").unwrap();
        assert!(b.installed_runtimes().unwrap().is_empty());
    }

    #[test]
    fn a_list_that_cannot_be_read_is_an_error_and_not_an_empty_one() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("root");
        let b = backend(&root);
        let runtimes = b.runtimes();
        let _ = fs::remove_dir_all(&runtimes);
        assert!(b.installed_runtimes().unwrap().is_empty());

        // A loop is an error for root too, unlike a folder with no read bit.
        fs::create_dir_all(runtimes.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&runtimes, &runtimes).unwrap();
        assert_eq!(
            b.installed_runtimes().unwrap_err().code,
            "runtime_list_failed"
        );
        fs::remove_file(&runtimes).unwrap();

        fs::create_dir_all(runtimes.join("0.0.0-r1")).unwrap();
        let marker = b.marker("0.0.0-r1");
        std::os::unix::fs::symlink(&marker, &marker).unwrap();
        assert_eq!(
            b.installed_runtimes().unwrap_err().code,
            "runtime_list_failed"
        );
        fs::remove_file(&marker).unwrap();
        // A folder without its marker is still a plain "not installed".
        assert!(b.installed_runtimes().unwrap().is_empty());
    }

    #[test]
    fn a_runtime_is_on_the_disk_before_it_counts_as_installed() {
        let dir = tempfile::tempdir().unwrap();
        let (partial, target, marker) = (
            dir.path().join(".v.partial"),
            dir.path().join("v"),
            dir.path().join("v.ok"),
        );
        fs::create_dir(&partial).unwrap();
        fs::write(partial.join("file"), b"x").unwrap();
        let e = finish_install(&partial, &target, &marker, "ab", &|path| {
            assert_eq!(fs::read(path.join("file")).unwrap(), b"x");
            assert!(!marker.exists(), "marked before the flush");
            Err(io::Error::from_raw_os_error(libc::EIO))
        })
        .unwrap_err();
        assert_eq!(e.raw_os_error(), Some(libc::EIO));
        assert!(!marker.exists(), "marked although the flush failed");
        fs::rename(&target, &partial).unwrap();
        finish_install(&partial, &target, &marker, "ab", &syncfs).unwrap();
        assert_eq!(fs::read_to_string(&marker).unwrap(), "ab\n");
    }

    #[test]
    fn an_incomplete_runtime_is_refused_and_leaves_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let b = backend(&dir.path().join("root"));
        let (file, len) = tar_zst(dir.path(), &FULL[..FULL.len() - 1]);
        let a = artifact(len);
        let e = b
            .install_runtime(
                "0.0.0-r1",
                &[VerifiedArtifact {
                    artifact: &a,
                    path: &file,
                }],
                &mut |_, _| true,
            )
            .unwrap_err();
        assert_eq!(e.code, "runtime_incomplete");
        assert_eq!(
            fs::read_dir(dir.path().join("root/runtimes"))
                .unwrap()
                .count(),
            0
        );
    }

    #[test]
    fn remove_data_clears_runtimes_data_and_tmp_but_leaves_siblings() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("root");
        let b = backend(&root);
        fs::create_dir_all(root.join("runtimes/0.0.0-r1/data")).unwrap();
        fs::write(root.join("runtimes/0.0.0-r1.ok"), b"x").unwrap();
        fs::create_dir_all(root.join("data")).unwrap();
        fs::write(root.join("data/library.db"), b"x").unwrap();
        fs::create_dir_all(root.join("tmp")).unwrap();
        fs::write(root.join("tmp/cache"), b"x").unwrap();
        fs::write(root.join("runtime.pid"), b"123").unwrap();
        let keep = dir.path().join("keep.txt");
        fs::write(&keep, b"keep").unwrap();
        b.remove_data().unwrap();
        for name in ["runtimes", "data", "tmp", "runtime.pid"] {
            assert!(!root.join(name).exists(), "{name}");
        }
        assert_eq!(fs::read(&keep).unwrap(), b"keep");
        assert!(b.installed_runtimes().unwrap().is_empty());
    }

    #[test]
    fn a_cancelled_install_returns_cancelled_and_leaves_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let b = backend(&dir.path().join("root"));
        let (file, len) = tar_zst(dir.path(), FULL);
        let a = artifact(len);
        let e = b
            .install_runtime(
                "0.0.0-r1",
                &[VerifiedArtifact {
                    artifact: &a,
                    path: &file,
                }],
                &mut |_, _| false,
            )
            .unwrap_err();
        assert_eq!(e.code, "cancelled");
        assert!(b.installed_runtimes().unwrap().is_empty());
        assert_eq!(
            fs::read_dir(dir.path().join("root/runtimes"))
                .unwrap()
                .count(),
            0
        );
    }

    #[test]
    fn a_runtime_without_its_marker_is_not_installed_and_wont_start() {
        let dir = tempfile::tempdir().unwrap();
        let b = backend(&dir.path().join("root"));
        fs::create_dir_all(dir.path().join("root/runtimes/0.0.0-r1")).unwrap();
        assert!(b.installed_runtimes().unwrap().is_empty());
    }

    #[test]
    fn tmp_keeps_the_tsx_cache_only_for_the_same_runtime() {
        let dir = tempfile::tempdir().unwrap();
        let tmp = dir.path().join("tmp");
        prepare_tmp(&tmp, "0.0.0-r1").unwrap();
        fs::create_dir_all(tmp.join("tsx-1000")).unwrap();
        fs::create_dir_all(tmp.join("snapotter-scratch")).unwrap();
        prepare_tmp(&tmp, "0.0.0-r1").unwrap();
        assert!(tmp.join("tsx-1000").exists());
        assert!(!tmp.join("snapotter-scratch").exists());
        prepare_tmp(&tmp, "0.0.0-r2").unwrap();
        assert!(!tmp.join("tsx-1000").exists());
    }

    #[test]
    fn host_facts_are_real_numbers() {
        let dir = tempfile::tempdir().unwrap();
        let b = backend(dir.path());
        let f = b.host_facts();
        assert!(f.ram_bytes > 1_000_000_000);
        assert!(f.cpus >= 1);
        assert!(b.free_disk_bytes().unwrap() > 0);
    }

    /// Boots a real fleet runtime twice through this backend and checks each
    /// stop is clean, leaves no process of the sandbox and frees every port.
    /// Needs SNAPOTTER_TEST_BWRAP and SNAPOTTER_TEST_RUNTIME_TAR (a linux-amd64
    /// tar.zst with its runtime-manifest.json beside it, from a runtime that
    /// carries desktop-linux-init.sh). SNAPOTTER_TEST_SCRATCH picks the disk
    /// for the unpacked runtime (several GB).
    #[test]
    fn a_real_runtime_boots_and_stops_without_leftovers() {
        use crate::backend::linux::spawn::tests_support::{
            init_pid, pid_namespace_of_child, pids_in,
        };
        use crate::launch_env::{self, LaunchInputs};
        use crate::ports::{loopback_port_free, Ports};
        use crate::readiness::ReadyProbe;
        use std::time::{Duration, Instant};

        let (Some(bwrap), Some(tar)) = (
            std::env::var_os("SNAPOTTER_TEST_BWRAP").map(PathBuf::from),
            std::env::var_os("SNAPOTTER_TEST_RUNTIME_TAR").map(PathBuf::from),
        ) else {
            return eprintln!("skipped: SNAPOTTER_TEST_BWRAP or SNAPOTTER_TEST_RUNTIME_TAR unset");
        };
        assert!(
            select::probe(&bwrap),
            "{} can't build a sandbox",
            bwrap.display()
        );
        let manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(tar.with_file_name("runtime-manifest.json")).unwrap())
                .unwrap();
        let version = manifest["runtime_version"].as_str().unwrap().to_string();
        let entry = manifest["artifacts"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["platform"] == "linux-amd64")
            .unwrap()
            .clone();
        let art: Artifact = serde_json::from_value(entry).unwrap();
        let scratch = std::env::var_os("SNAPOTTER_TEST_SCRATCH")
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        let dir = tempfile::tempdir_in(scratch).unwrap();
        let b = backend(&dir.path().join("root"));
        *b.bwrap.lock().unwrap() = Some(bwrap);
        b.install_runtime(
            &version,
            &[VerifiedArtifact {
                artifact: &art,
                path: &tar,
            }],
            &mut |_, _| true,
        )
        .unwrap();
        assert_eq!(b.installed_runtimes().unwrap(), vec![version.clone()]);

        let free_port = || {
            std::net::TcpListener::bind("127.0.0.1:0")
                .unwrap()
                .local_addr()
                .unwrap()
                .port()
        };
        let ports = Ports {
            app: free_port(),
            pg: free_port(),
            redis: free_port(),
        };
        let log = dir.path().join("runtime.log");
        let probe = ReadyProbe::new();
        for boot in 1..=2 {
            let token = crate::token::new_session_token();
            let env = launch_env::build(&LaunchInputs {
                ports: &ports,
                token: &token,
                instance_id: "3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41",
                analytics_off: true,
                bind_loopback: b.bind_loopback(),
                facts: b.host_facts(),
                free_disk_bytes: b.free_disk_bytes().unwrap(),
                kind: b.kind(),
                format: b.install_format(),
            });
            b.cleanup_stale().unwrap();
            let started = Instant::now();
            let mut h = b
                .start(&BootRequest {
                    runtime_version: &version,
                    port: ports.app,
                    env: &env,
                    log_path: &log,
                    gpu: GpuMode::Auto,
                })
                .unwrap();
            let ns = pid_namespace_of_child(&dir.path().join("root/runtime.pid"));
            while !probe.ready(ports.app) {
                let tail = || fs::read_to_string(&log).unwrap_or_default();
                assert_eq!(
                    h.try_wait().unwrap(),
                    None,
                    "boot {boot} exited: {}",
                    tail()
                );
                assert!(
                    started.elapsed() < b.boot_timeout(),
                    "boot {boot} timed out: {}",
                    tail()
                );
                std::thread::sleep(Duration::from_millis(250));
            }
            eprintln!("boot {boot}: ready in {:?}", started.elapsed());
            // mark_snapotter_ready (embedded-lib.sh) polls /api/v1/health once
            // a second. A stop before it writes the file reads as the API
            // failing its first boot, and the init then exits with the API's
            // 143 instead of 0. Wait for it, through the sandbox's own /run.
            let marker = format!(
                "/proc/{}/root/run/s6/snapotter-ready",
                init_pid(&dir.path().join("root/runtime.pid"))
            );
            let marked = Instant::now();
            while !Path::new(&marker).exists() {
                assert!(
                    marked.elapsed() < Duration::from_secs(15),
                    "boot {boot}: no {marker}"
                );
                std::thread::sleep(Duration::from_millis(100));
            }
            assert!(!pids_in(&ns).is_empty());
            let out = h.stop(Duration::from_secs(15)).unwrap();
            eprintln!(
                "boot {boot}: stopped in {:?}, clean {}",
                out.took, out.clean
            );
            assert!(
                out.clean,
                "boot {boot}: {out:?}\n{}",
                fs::read_to_string(&log).unwrap()
            );
            assert_eq!(
                pids_in(&ns),
                Vec::<u32>::new(),
                "boot {boot} left processes"
            );
            for port in [ports.app, ports.pg, ports.redis] {
                assert!(
                    loopback_port_free(port),
                    "boot {boot} left port {port} bound"
                );
            }
            assert!(!dir.path().join("root/runtime.pid").exists());
        }
        assert!(fs::read_to_string(&log)
            .unwrap()
            .contains("desktop-linux-init: stopped, exit 0"));
    }

    #[test]
    fn a_full_disk_io_error_is_tagged_disk_full() {
        let enospc = io::Error::from_raw_os_error(libc::ENOSPC);
        let edquot = io::Error::from_raw_os_error(libc::EDQUOT);
        let ehostdown = io::Error::from_raw_os_error(112);
        let other = io::Error::from_raw_os_error(5);
        assert_eq!(io_backend("extract_failed")(enospc).code, "disk_full");
        assert_eq!(io_backend("extract_failed")(edquot).code, "disk_full");
        assert_eq!(
            io_backend("extract_failed")(ehostdown).code,
            "extract_failed"
        );
        assert_eq!(io_backend("extract_failed")(other).code, "extract_failed");
    }
}
