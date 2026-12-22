//! `MacBackend`: Plan 3's `Backend` and `RuntimeHandle` over runtime.rs.
//! Everything macOS-specific lives in runtime.rs and below; if the trait
//! changes, only this file follows it.
use super::runtime::{MacVm, RunningVm, TestOptions};
use super::sizing;
use super::stop::StopMethod;
use crate::backend::{
    Backend, BackendContext, BackendError, BackendKind, BootRequest, ExitStatus, HostArch,
    HostFacts, HostOs, InstallFormat, Prereq, PrereqOutcome, PrereqStatus, RuntimeHandle,
    StopOutcome, VerifiedArtifact,
};
use crate::manifest::Platform;
use std::collections::BTreeMap;
use std::ffi::CString;
use std::io;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::process::ExitStatusExt;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// The note keys under `desktop.notes` in packages/shared/src/i18n.
const SETUP_NOTES: [&str; 2] = ["aiOnCpu", "timeMachine"];

pub struct MacBackend {
    vm: MacVm,
    root: PathBuf,
    format: Option<InstallFormat>,
}

impl MacBackend {
    pub fn new(ctx: BackendContext) -> Result<Self, BackendError> {
        let exe = std::env::current_exe()
            .map_err(|e| BackendError::new("sidecar_missing", e.to_string()))?;
        let bin_dir = exe.parent().map(Path::to_path_buf).ok_or_else(|| {
            BackendError::new("sidecar_missing", "the shell binary has no folder")
        })?;
        // The installed app runs from SnapOtter.app/Contents/MacOS; `tauri dev`
        // and `cargo run` don't, and a dev build reports no install format.
        let format = exe
            .to_string_lossy()
            .contains(".app/Contents/MacOS/")
            .then_some(InstallFormat::Dmg);
        Ok(Self::with_parts(ctx.root, sidecar_dir(bin_dir), format))
    }

    fn with_parts(root: PathBuf, sidecars: PathBuf, format: Option<InstallFormat>) -> Self {
        Self {
            vm: MacVm::new(&root, sidecars),
            root,
            format,
        }
    }
}

/// vfkit and gvproxy sit next to the shell binary: Tauri's externalBin puts
/// them in Contents/MacOS, and `tauri dev` copies them next to the debug binary.
fn sidecar_dir(default: PathBuf) -> PathBuf {
    #[cfg(feature = "fleet-test")]
    if let Some(dir) = std::env::var_os("SNAPOTTER_TEST_SIDECAR_DIR") {
        return PathBuf::from(dir);
    }
    default
}

fn statvfs_free(path: &Path) -> io::Result<u64> {
    let c = CString::new(path.as_os_str().as_bytes())?;
    // SAFETY: statvfs fills the zeroed struct when it returns 0.
    let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(c.as_ptr(), &mut s) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(s.f_bavail as u64 * s.f_frsize)
}

/// runtime.rs reports launch failures as anyhow text. The lock's message is
/// the one the UI must tell apart: a second SnapOtter owns the data disk.
fn launch_code(detail: &str) -> &'static str {
    if detail.contains("already running its VM") {
        "vm_locked"
    } else {
        "vm_boot_failed"
    }
}

fn exit_status(status: std::process::ExitStatus) -> ExitStatus {
    match (status.code(), status.signal()) {
        (Some(code), _) => ExitStatus::Code(code),
        (None, Some(sig)) => ExitStatus::Signal(sig),
        _ => ExitStatus::Unknown,
    }
}

impl Backend for MacBackend {
    fn kind(&self) -> BackendKind {
        BackendKind::VzVfkit
    }

    fn install_format(&self) -> Option<InstallFormat> {
        self.format
    }

    fn platform(&self) -> Platform {
        Platform::MacosArm64
    }

    /// Only gvproxy's loopback forward reaches the guest, so the API keeps its
    /// default bind inside the VM (spec 3.2 control 1).
    fn bind_loopback(&self) -> bool {
        false
    }

    fn host_facts(&self) -> HostFacts {
        HostFacts {
            os: HostOs::Darwin,
            arch: HostArch::Arm64,
            ram_bytes: sizing::host_memory_bytes().unwrap_or(0),
            cpus: std::thread::available_parallelism()
                .map(|n| n.get() as u32)
                .unwrap_or(1),
        }
    }

    /// The Mac's own free space: data.img is a 256 GiB sparse file, so the
    /// guest's free space means nothing (spec 5.1).
    fn free_disk_bytes(&self) -> Result<u64, BackendError> {
        std::fs::create_dir_all(&self.root)
            .and_then(|()| statvfs_free(&self.root))
            .map_err(|e| BackendError::new("statvfs_failed", e.to_string()))
    }

    fn storage_root(&self) -> &Path {
        &self.root
    }

    /// The .dmg holds arm64 binaries only (Intel Macs are a non-goal), and
    /// every Apple silicon Mac has Virtualization.framework.
    fn check_prereqs(&self) -> Result<PrereqStatus, BackendError> {
        Ok(PrereqStatus::Ready)
    }

    fn run_prereq(
        &self,
        prereq: &Prereq,
        _cancelled: &dyn Fn() -> bool,
    ) -> Result<PrereqOutcome, BackendError> {
        Err(BackendError::new(
            "prereq_unsupported",
            format!("{prereq:?}"),
        ))
    }

    fn installed_runtimes(&self) -> Result<Vec<String>, BackendError> {
        self.vm
            .installed_runtimes()
            .map_err(|e| BackendError::new("runtime_list_failed", e.to_string()))
    }

    /// disks::install_images already speaks Plan 3's extract vocabulary
    /// (manifest_invalid, extract_failed, disk_full, cancelled).
    fn install_runtime(
        &self,
        version: &str,
        files: &[VerifiedArtifact<'_>],
        progress: &mut dyn FnMut(u64, u64) -> bool,
    ) -> Result<(), BackendError> {
        self.vm
            .install(version, files, progress)
            .map_err(|e| BackendError::new(e.code, e.detail))
    }

    fn remove_runtime(&self, version: &str) -> Result<(), BackendError> {
        self.vm
            .remove(version)
            .map_err(|e| BackendError::new("remove_failed", e.to_string()))
    }

    /// Nothing: the copy is a clone of data.img and shares its blocks.
    fn backup_bytes(&self) -> Result<u64, BackendError> {
        Ok(0)
    }

    fn backup_data(&self, _cancelled: &dyn Fn() -> bool) -> Result<(), BackendError> {
        self.vm
            .backup_data()
            .map_err(|e| BackendError::new("backup_failed", format!("{e:#}")))
    }

    fn restore_data(&self) -> Result<(), BackendError> {
        self.vm
            .restore_data()
            .map_err(|e| BackendError::new("restore_failed", format!("{e:#}")))
    }

    fn discard_backup(&self) -> Result<(), BackendError> {
        self.vm
            .discard_backup()
            .map_err(|e| BackendError::new("remove_failed", e.to_string()))
    }

    fn remove_data(&self) -> Result<(), BackendError> {
        self.vm
            .remove_data()
            .map_err(|e| BackendError::new("remove_failed", e.to_string()))
    }

    fn cleanup_stale(&self) -> Result<(), BackendError> {
        self.vm
            .cleanup_stale()
            .map(|_| ())
            .map_err(|e| BackendError::new("stale_cleanup_failed", format!("{e:#}")))
    }

    fn start(&self, req: &BootRequest<'_>) -> Result<Box<dyn RuntimeHandle>, BackendError> {
        if !self
            .installed_runtimes()?
            .iter()
            .any(|v| v == req.runtime_version)
        {
            return Err(BackendError::new(
                "runtime_missing",
                req.runtime_version.to_string(),
            ));
        }
        let env: BTreeMap<String, String> = req
            .env
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        // req.gpu is ignored: Virtualization.framework guests get no GPU (spec non-goals).
        let running = self
            .vm
            .launch(
                req.runtime_version,
                req.port,
                &env,
                req.log_path,
                TestOptions::from_env(),
            )
            .map_err(|e| {
                let detail = format!("{e:#}");
                BackendError::new(launch_code(&detail), detail)
            })?;
        Ok(Box::new(MacHandle(running)))
    }

    /// A2 booted cold in 7.6 s; 90 s leaves room for a slow first initdb.
    fn boot_timeout(&self) -> Duration {
        Duration::from_secs(90)
    }

    fn setup_notes(&self) -> Vec<&'static str> {
        SETUP_NOTES.to_vec()
    }
}

/// Dropping it drops the RunningVm, whose Drop stops the VM in order.
struct MacHandle(RunningVm);

impl RuntimeHandle for MacHandle {
    fn try_wait(&mut self) -> Result<Option<ExitStatus>, BackendError> {
        self.0
            .try_wait()
            .map(|s| s.map(exit_status))
            .map_err(|e| BackendError::new("vm_wait_failed", e.to_string()))
    }

    /// `clean` means the guest powered off by itself after the vsock stop;
    /// HardStop and SIGKILL are not.
    fn stop(&mut self, grace: Duration) -> Result<StopOutcome, BackendError> {
        let stopped = self.0.stop(grace);
        Ok(StopOutcome {
            clean: stopped.method == StopMethod::Clean,
            took: Duration::from_secs_f64(stopped.seconds),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::macos::disks;
    use crate::backend::macos::runtime::tests::{FAKE_GVPROXY, FAKE_VFKIT};
    use crate::backend::macos::scratch_dir;
    use crate::config::GpuMode;
    use crate::launch_env::LaunchEnv;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::time::Instant;

    const PORT: u16 = 41359;

    /// A backend over the fake vfkit and gvproxy from runtime.rs's tests, with
    /// a data root whose run dir stays under it (layout::url_path_safe).
    fn rig(name: &str) -> (PathBuf, MacBackend) {
        let base = scratch_dir(name);
        let sidecars = base.join("bin");
        fs::create_dir_all(&sidecars).unwrap();
        for (file, text) in [("gvproxy", FAKE_GVPROXY), ("vfkit", FAKE_VFKIT)] {
            let path = sidecars.join(file);
            fs::write(&path, text).unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        }
        let backend = MacBackend::with_parts(base.join("A_B"), sidecars, None);
        assert!(backend.vm.layout().run.starts_with(&base));
        (base, backend)
    }

    /// Stands in for an install: launch only needs the marker.
    fn mark_installed(b: &MacBackend, version: &str) {
        let dir = b.vm.layout().runtime_dir(version);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(disks::INSTALLED_MARKER), b"").unwrap();
    }

    fn launch_env() -> LaunchEnv {
        let mut env = LaunchEnv::default();
        for (k, v) in [
            ("SNAPOTTER_DESKTOP", "1"),
            ("SNAPOTTER_DESKTOP_TOKEN", "t0ken"),
            ("PORT", "41359"),
            ("WORKSPACE_PATH", "/data/workspace"),
        ] {
            env.insert(k, v).unwrap();
        }
        env
    }

    fn boot(
        b: &MacBackend,
        base: &Path,
        version: &str,
    ) -> Result<Box<dyn RuntimeHandle>, BackendError> {
        let env = launch_env();
        b.start(&BootRequest {
            runtime_version: version,
            port: PORT,
            env: &env,
            log_path: &base.join("runtime.log"),
            gpu: GpuMode::Auto,
        })
    }

    /// start() returns once vfkit is spawned; the fake guest takes control
    /// lines once its socket exists, as the real one does once it has booted.
    fn wait_for_guest(b: &MacBackend) {
        let socket = b.vm.layout().socket("control.sock");
        let deadline = Instant::now() + Duration::from_secs(10);
        while !socket.exists() {
            assert!(Instant::now() < deadline, "the fake guest never listened");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn wait_exit(h: &mut dyn RuntimeHandle) -> ExitStatus {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            if let Some(status) = h.try_wait().unwrap() {
                return status;
            }
            assert!(Instant::now() < deadline, "vfkit never exited");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn host_facts_are_this_mac() {
        let (_base, b) = rig("ad-facts");
        let facts = b.host_facts();
        assert_eq!((facts.os, facts.arch), (HostOs::Darwin, HostArch::Arm64));
        // A GitHub-hosted arm64 runner has 7 GB and 3 cores, so this checks the
        // sysctl read is plausible rather than a developer-sized Mac.
        assert!(facts.ram_bytes >= 4 << 30 && facts.cpus >= 2);
        assert!(b.free_disk_bytes().unwrap() > 0);
        assert!(!b.bind_loopback());
        assert_eq!(b.kind(), BackendKind::VzVfkit);
        assert_eq!(b.platform(), Platform::MacosArm64);
        assert_eq!(b.boot_timeout(), Duration::from_secs(90));
        assert_eq!(b.check_prereqs().unwrap(), PrereqStatus::Ready);
        assert_eq!(b.installed_runtimes().unwrap(), Vec::<String>::new());
    }

    #[test]
    fn remove_data_removes_the_vm_folder_and_leaves_other_files() {
        let (base, b) = rig("ad-reset");
        mark_installed(&b, "0.0.0-r1");
        let l = b.vm.layout().clone();
        fs::create_dir_all(l.data_img().parent().unwrap()).unwrap();
        fs::write(l.data_img(), b"library").unwrap();
        fs::write(base.join("keep"), b"keep").unwrap();
        b.remove_data().unwrap();
        assert!(!l.root.exists());
        assert!(!l.run.exists(), "the run dir goes too");
        assert!(b.installed_runtimes().unwrap().is_empty());
        assert_eq!(fs::read(base.join("keep")).unwrap(), b"keep");
    }

    #[test]
    fn a_restore_puts_the_data_disk_back_and_runs_once() {
        let (_base, b) = rig("ad-backup");
        let l = b.vm.layout().clone();
        // No data disk yet: nothing to copy, and nothing to go back to.
        b.backup_data(&|| false).unwrap();
        b.restore_data().unwrap();
        assert!(!l.data_img().exists());

        fs::create_dir_all(&l.root).unwrap();
        fs::write(l.data_img(), b"old").unwrap();
        b.backup_data(&|| false).unwrap();
        fs::write(l.data_img(), b"new").unwrap();
        b.restore_data().unwrap();
        assert_eq!(fs::read(l.data_img()).unwrap(), b"old");
        fs::write(l.data_img(), b"later").unwrap();
        b.restore_data().unwrap();
        assert_eq!(fs::read(l.data_img()).unwrap(), b"later");

        // A clone cut off before its rename is never restored.
        fs::write(l.data_backup().with_extension("partial"), b"half").unwrap();
        b.restore_data().unwrap();
        assert_eq!(fs::read(l.data_img()).unwrap(), b"later");
        b.backup_data(&|| false).unwrap();
        b.discard_backup().unwrap();
        assert!(!l.data_backup().exists());
        assert!(!l.data_backup().with_extension("partial").exists());
    }

    #[test]
    fn the_data_disk_of_a_running_vm_is_never_copied_or_replaced() {
        let (_base, b) = rig("ad-backup-run");
        let l = b.vm.layout().clone();
        fs::create_dir_all(&l.root).unwrap();
        fs::write(l.data_img(), b"live").unwrap();
        fs::write(l.data_backup(), b"old").unwrap();
        let _vm = crate::backend::macos::stale::lock(&l).unwrap();
        assert_eq!(b.backup_data(&|| false).unwrap_err().code, "backup_failed");
        assert_eq!(b.restore_data().unwrap_err().code, "restore_failed");
        assert_eq!(fs::read(l.data_img()).unwrap(), b"live");
        assert_eq!(fs::read(l.data_backup()).unwrap(), b"old");
    }

    #[test]
    fn a_test_binary_has_no_install_format() {
        let dir = scratch_dir("ad-new");
        let b = MacBackend::new(BackendContext {
            root: dir.clone(),
            resource_dir: None,
        })
        .unwrap();
        assert_eq!(
            b.install_format(),
            None,
            "cargo test doesn't run from an .app"
        );
        assert_eq!(b.storage_root(), dir.as_path());
    }

    #[test]
    fn there_is_no_prereq_to_run() {
        let (_base, b) = rig("ad-prereq");
        let err = b.run_prereq(&Prereq::WslInstall, &|| false).unwrap_err();
        assert_eq!(err.code, "prereq_unsupported");
    }

    #[test]
    fn install_errors_keep_the_extract_codes() {
        let (_base, b) = rig("ad-install");
        let mut progress = |_: u64, _: u64| true;
        let err = b
            .install_runtime("0.0.0-r2", &[], &mut progress)
            .unwrap_err();
        assert_eq!(err.code, "manifest_invalid");
        let err = b.install_runtime("../x", &[], &mut progress).unwrap_err();
        assert_eq!(err.code, "manifest_invalid");
        assert!(b.installed_runtimes().unwrap().is_empty());
    }

    #[test]
    fn a_runtime_that_isnt_installed_is_missing() {
        let (base, b) = rig("ad-missing");
        let err = boot(&b, &base, "0.0.0-r2").err().unwrap();
        assert_eq!(err.code, "runtime_missing");
    }

    #[test]
    fn start_try_wait_and_a_clean_stop() {
        let (base, b) = rig("ad-clean");
        mark_installed(&b, "0.0.0-r2");
        assert_eq!(
            b.installed_runtimes().unwrap(),
            vec!["0.0.0-r2".to_string()]
        );
        let mut h = boot(&b, &base, "0.0.0-r2").unwrap();
        assert_eq!(h.try_wait().unwrap(), None);
        wait_for_guest(&b);
        let out = h.stop(Duration::from_secs(5)).unwrap();
        assert!(out.clean, "the fake guest powers off on stop");
        assert!(out.took < Duration::from_secs(5));
        assert_eq!(wait_exit(h.as_mut()), ExitStatus::Code(0));
    }

    #[test]
    fn a_guest_that_ignores_stop_is_not_clean() {
        let (base, b) = rig("ad-hard");
        fs::write(base.join("bin/vfkit.mode"), "ignore-stop").unwrap();
        mark_installed(&b, "0.0.0-r2");
        let mut h = boot(&b, &base, "0.0.0-r2").unwrap();
        wait_for_guest(&b);
        let out = h.stop(Duration::from_millis(300)).unwrap();
        assert!(!out.clean, "HardStop ended it");
    }

    #[test]
    fn a_second_vm_on_the_same_disk_is_locked() {
        let (base, b) = rig("ad-lock");
        mark_installed(&b, "0.0.0-r2");
        let mut first = boot(&b, &base, "0.0.0-r2").unwrap();
        let err = boot(&b, &base, "0.0.0-r2").err().unwrap();
        assert_eq!(err.code, "vm_locked", "{}", err.detail);
        first.stop(Duration::from_secs(5)).unwrap();
    }

    #[test]
    fn a_boot_that_fails_says_so() {
        let (base, b) = rig("ad-noboot");
        fs::remove_file(base.join("bin/gvproxy")).unwrap();
        mark_installed(&b, "0.0.0-r2");
        let err = boot(&b, &base, "0.0.0-r2").err().unwrap();
        assert_eq!(err.code, "vm_boot_failed");
    }

    #[test]
    fn exit_statuses_map_to_codes_and_signals() {
        assert_eq!(
            exit_status(std::process::ExitStatus::from_raw(3 << 8)),
            ExitStatus::Code(3)
        );
        assert_eq!(
            exit_status(std::process::ExitStatus::from_raw(libc::SIGKILL)),
            ExitStatus::Signal(libc::SIGKILL)
        );
    }

    /// The first-run card looks each note up as desktop.notes.<key>; a key
    /// without an English string would show the raw key. Biome may wrap a long
    /// value onto the next line, so the value is found past any whitespace.
    #[test]
    fn every_setup_note_has_an_english_string() {
        let en =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../packages/shared/src/i18n/en.ts");
        let text = fs::read_to_string(&en).unwrap();
        let notes = english_block(&text, &["desktop", "notes"]).expect("desktop.notes in en.ts");
        for key in SETUP_NOTES {
            let value = string_value(notes, key)
                .unwrap_or_else(|| panic!("desktop.notes.{key} has no string in en.ts"));
            assert!(!value.trim().is_empty(), "desktop.notes.{key} is empty");
        }
    }

    /// The body of the object at `path` (`name: {` nested), up to its closing
    /// brace. Good enough for en.ts, whose strings hold no braces at these keys.
    fn english_block<'a>(text: &'a str, path: &[&str]) -> Option<&'a str> {
        let mut rest = text;
        for name in path {
            let open = find_key(rest, name, '{')?;
            rest = &rest[open..];
            let mut depth = 0usize;
            let end = rest.char_indices().find_map(|(i, c)| {
                match c {
                    '{' => depth += 1,
                    '}' => {
                        depth -= 1;
                        if depth == 0 {
                            return Some(i);
                        }
                    }
                    _ => {}
                }
                None
            })?;
            rest = &rest[1..end];
        }
        Some(rest)
    }

    /// The byte index of the `opener` after `name:` (and whitespace), where
    /// `name` starts a key: preceded by whitespace, `{` or `,`.
    fn find_key(text: &str, name: &str, opener: char) -> Option<usize> {
        let needle = format!("{name}:");
        let mut from = 0;
        while let Some(i) = text[from..].find(&needle) {
            let at = from + i;
            let starts_key = text[..at]
                .chars()
                .next_back()
                .is_none_or(|c| c.is_whitespace() || c == '{' || c == ',');
            let after = at + needle.len();
            let value = text[after..].trim_start();
            if starts_key && value.starts_with(opener) {
                return Some(text.len() - value.len());
            }
            from = after;
        }
        None
    }

    fn string_value<'a>(block: &'a str, key: &str) -> Option<&'a str> {
        let open = find_key(block, key, '"')?;
        let body = &block[open + 1..];
        body.find('"').map(|end| &body[..end])
    }

    #[test]
    fn the_en_ts_reader_handles_wrapped_values() {
        let text = "x: { desktop: {\n  notes: {\n    aiOnCpu:\n      \"slow\",\n    timeMachine: \"tm\",\n  },\n} }";
        let notes = english_block(text, &["desktop", "notes"]).unwrap();
        assert_eq!(string_value(notes, "aiOnCpu"), Some("slow"));
        assert_eq!(string_value(notes, "timeMachine"), Some("tm"));
        assert_eq!(string_value(notes, "missing"), None);
        assert_eq!(english_block(text, &["desktop", "nope"]), None);
    }
}
