//! The shell's directories and file names (plan §1.4). The backend owns the
//! rest of the root (Linux: runtimes/, data/, tmp/, runtime.pid).

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug)]
pub struct Layout {
    root: PathBuf,
}

impl Layout {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn shell_config(&self) -> PathBuf {
        self.root.join("shell.json")
    }

    pub fn shell_lock(&self) -> PathBuf {
        self.root.join("shell.lock")
    }

    pub fn logs(&self) -> PathBuf {
        self.root.join("logs")
    }

    pub fn shell_log(&self) -> PathBuf {
        self.logs().join("shell.log")
    }

    /// Bounded desktop lifecycle events waiting for a ready runtime.
    pub fn telemetry_queue(&self) -> PathBuf {
        self.root.join("pending-telemetry.json")
    }

    /// Marker for an update that started installing and hasn't been confirmed
    /// on the next launch yet.
    pub fn pending_update(&self) -> PathBuf {
        self.root.join("pending-update")
    }

    pub fn runtime_log(&self) -> PathBuf {
        self.logs().join("runtime.log")
    }

    pub fn downloads(&self) -> PathBuf {
        self.root.join("downloads")
    }

    /// Retry mark for WebView data that a reset couldn't remove while the
    /// window was open. The next launch clears it before creating a window.
    pub fn webview_cleanup_marker(&self) -> PathBuf {
        self.root.join("webview-cleanup")
    }

    /// The shell's copy of the analytics choice (reporting/consent.rs).
    /// Remove SnapOtter Data keeps it, so an opt-out survives.
    pub fn analytics_choice(&self) -> PathBuf {
        self.root.join("analytics-choice.json")
    }

    /// Crash and error reports waiting to be sent (reporting/mod.rs).
    pub fn reports(&self) -> PathBuf {
        self.root.join("reports")
    }

    /// Removes the shell-owned data under the root: logs, artifact
    /// downloads, queued telemetry, an unconfirmed update marker and damaged
    /// copies of `shell.json`. The
    /// backend deletes runtimes and user data; `shell.lock` stays because
    /// this process holds it, and `shell.json` is replaced with a fresh one
    /// by the caller.
    pub fn clear_data(&self) -> io::Result<()> {
        let mut first = None;
        let damaged = fs::read_dir(&self.root)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| {
                e.file_name()
                    .to_string_lossy()
                    .starts_with(crate::config::DAMAGED)
            })
            .map(|e| e.path());
        for path in [
            self.logs(),
            self.downloads(),
            self.telemetry_queue(),
            self.pending_update(),
        ]
        .into_iter()
        .chain(damaged)
        {
            let result = if path.is_file() {
                fs::remove_file(&path)
            } else {
                crate::extract::remove_tree(&path)
            };
            if let Err(e) = result {
                if e.kind() != io::ErrorKind::NotFound {
                    first.get_or_insert(e);
                }
            }
        }
        match first {
            Some(e) => Err(e),
            None => Ok(()),
        }
    }

    pub fn mark_webview_cleanup(&self) -> io::Result<()> {
        fs::write(self.webview_cleanup_marker(), b"")
    }

    /// Creates the root and logs/ readable by this user only on unix: the
    /// root holds the runtime's data and the logs name the user's files.
    pub fn ensure(&self) -> io::Result<()> {
        private_dir(&self.root)?;
        private_dir(&self.logs())?;
        fs::create_dir_all(self.downloads())
    }
}

/// Creates `dir` (parents keep the default mode) and sets it to 0700, which
/// also tightens a directory an earlier build left open.
#[cfg(unix)]
fn private_dir(dir: &Path) -> io::Result<()> {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    if let Some(parent) = dir.parent() {
        fs::create_dir_all(parent)?;
    }
    match fs::DirBuilder::new().mode(0o700).create(dir) {
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists && dir.is_dir() => {}
        other => other?,
    }
    fs::set_permissions(dir, fs::Permissions::from_mode(0o700))
}

#[cfg(not(unix))]
fn private_dir(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)
}

/// The shell's root for this OS. `data_dir` and `local_data_dir` are Tauri's
/// path resolver's answers (XDG_DATA_HOME on Linux, Application Support on
/// macOS, %APPDATA% and %LOCALAPPDATA% on Windows).
pub fn default_root(data_dir: &Path, local_data_dir: &Path) -> PathBuf {
    if cfg!(target_os = "linux") {
        data_dir.join("snapotter")
    } else if cfg!(target_os = "windows") {
        local_data_dir.join("SnapOtter")
    } else {
        data_dir.join("SnapOtter")
    }
}

/// The Tauri bundle identifier, used for the WebView's own data folders.
pub const APP_IDENTIFIER: &str = "com.snapotter.desktop";

/// The WebKit data, cache and preferences paths this app owns on macOS.
/// Nothing outside the bundle identifier is touched.
pub fn macos_webview_paths(home: &Path) -> Vec<PathBuf> {
    if home.as_os_str().is_empty() {
        return Vec::new();
    }
    vec![
        home.join("Library/WebKit").join(APP_IDENTIFIER),
        home.join("Library/Caches").join(APP_IDENTIFIER),
        home.join("Library/HTTPStorages").join(APP_IDENTIFIER),
        home.join("Library/Preferences")
            .join(format!("{APP_IDENTIFIER}.plist")),
    ]
}

/// WebKitGTK keeps its data, cache and cookies in Tauri's app-local data
/// directory on Linux.
pub fn linux_webview_paths(data_dir: &Path) -> Vec<PathBuf> {
    if data_dir.as_os_str().is_empty() {
        return Vec::new();
    }
    vec![data_dir.join(APP_IDENTIFIER)]
}

/// Tauri gives WebView2 `app_local_data_dir()` as its user data folder on
/// Windows (`%LOCALAPPDATA%\com.snapotter.desktop`).
pub fn windows_webview_paths(local_data_dir: &Path) -> Vec<PathBuf> {
    if local_data_dir.as_os_str().is_empty() {
        return Vec::new();
    }
    vec![local_data_dir.join(APP_IDENTIFIER)]
}

/// The WebView storage this OS's build owns. `data_dir` and `local_data_dir`
/// are Tauri's path resolver's answers.
pub fn webview_storage_paths(home: &Path, data_dir: &Path, local_data_dir: &Path) -> Vec<PathBuf> {
    if cfg!(target_os = "macos") {
        macos_webview_paths(home)
    } else if cfg!(target_os = "linux") {
        linux_webview_paths(data_dir)
    } else if cfg!(target_os = "windows") {
        windows_webview_paths(local_data_dir)
    } else {
        Vec::new()
    }
}

/// Deletes files and directories, continuing past failures so one stubborn
/// path doesn't leave the rest behind. Returns each path that failed.
pub fn remove_paths(paths: &[PathBuf]) -> Vec<(PathBuf, io::Error)> {
    let mut failed = Vec::new();
    for path in paths {
        if let Err(e) = crate::extract::remove_tree(path) {
            failed.push((path.clone(), e));
        }
    }
    failed
}

/// Runs a cleanup a reset scheduled for the next launch, before the window
/// exists. The marker stays when a path still can't be removed, so the next
/// launch tries again. True when a pending cleanup ran.
pub fn finish_webview_cleanup(layout: &Layout, paths: &[PathBuf]) -> io::Result<bool> {
    if fs::symlink_metadata(layout.webview_cleanup_marker()).is_err() {
        return Ok(false);
    }
    if let Some((_, e)) = remove_paths(paths).into_iter().next() {
        return Err(e);
    }
    match fs::remove_file(layout.webview_cleanup_marker()) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(true),
        Err(e) => Err(e),
    }
}

/// Keeps one previous launch's log: `runtime.log` becomes `runtime.log.1`.
/// The last launch's capped-off lines (`runtime.log.earlier`) go, so a
/// session leaves at most three files.
pub fn rotate_log(path: &Path) -> io::Result<()> {
    match fs::remove_file(sibling(path, ".earlier")) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
        _ => {}
    }
    if !path.exists() {
        return Ok(());
    }
    fs::rename(path, sibling(path, ".1"))
}

fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// Keeps a log that a running process writes under `max` bytes: past it, the
/// log is copied to `<log>.earlier` and emptied in place, because the writer
/// holds it open (a rename would leave it writing to the copy). `<log>.1`,
/// the previous launch's log, is left alone so a crash's log survives.
///
/// Every writer must hold the log open for append: one that keeps its offset
/// across the truncate leaves a hole of zeros.
///
/// A late tick can find the log well past `max`; `.earlier` still gets only
/// the newest `max` bytes, starting on a line boundary, so it can't overshoot.
///
/// Copy-then-truncate can't be atomic: whatever the writer adds between the
/// copy reaching the end and the truncate is lost. The window is one read.
pub struct LogCap {
    max: u64,
    whole: bool,
}

impl LogCap {
    pub fn new(max: u64) -> Self {
        Self { max, whole: false }
    }

    /// For a writer that checks after every line, so the log is never far
    /// past `max`: `.earlier` gets all of it, because a window would drop
    /// lines the writer has just confirmed.
    pub fn whole(max: u64) -> Self {
        Self { max, whole: true }
    }

    /// Returns whether it moved the log aside.
    pub fn check(&mut self, path: &Path) -> io::Result<bool> {
        let len = match fs::metadata(path) {
            Ok(m) => m.len(),
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
            Err(e) => return Err(e),
        };
        if len <= self.max {
            return Ok(false);
        }
        // Everything is open before the copy so the truncate follows its last
        // read with no other syscall in between.
        let mut src = OpenOptions::new().read(true).write(true).open(path)?;
        let mut dst = File::create(sibling(path, ".earlier"))?;
        let len = src.metadata()?.len();
        let start = if self.whole {
            0
        } else {
            newest_window_start(&mut src, len, self.max)?
        };
        src.seek(SeekFrom::Start(start))?;
        io::copy(&mut src, &mut dst)?;
        src.set_len(0)?;
        Ok(true)
    }
}

/// Where to start copying so at most `max` bytes of the `len` remain and the
/// first one begins a line. A log with no newline in the window keeps it all.
fn newest_window_start(src: &mut File, len: u64, max: u64) -> io::Result<u64> {
    let start = len.saturating_sub(max);
    if start == 0 {
        return Ok(0);
    }
    // One byte before the window says whether it already begins a line.
    src.seek(SeekFrom::Start(start - 1))?;
    let mut window = Vec::new();
    src.by_ref().take(max + 1).read_to_end(&mut window)?;
    if window[0] == b'\n' {
        return Ok(start);
    }
    Ok(match window.iter().position(|&b| b == b'\n') {
        Some(i) => start - 1 + i as u64 + 1,
        None => start,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_under_the_root() {
        let l = Layout::new(PathBuf::from("/r"));
        assert_eq!(l.shell_config(), PathBuf::from("/r/shell.json"));
        assert_eq!(l.runtime_log(), PathBuf::from("/r/logs/runtime.log"));
        assert_eq!(l.shell_log(), PathBuf::from("/r/logs/shell.log"));
        assert_eq!(l.downloads(), PathBuf::from("/r/downloads"));
        assert_eq!(
            l.telemetry_queue(),
            PathBuf::from("/r/pending-telemetry.json")
        );
        assert_eq!(l.pending_update(), PathBuf::from("/r/pending-update"));
    }

    #[test]
    fn the_root_follows_the_spec_per_os() {
        let root = default_root(Path::new("/data"), Path::new("/local"));
        if cfg!(target_os = "linux") {
            assert_eq!(root, PathBuf::from("/data/snapotter"));
        } else if cfg!(target_os = "windows") {
            assert_eq!(root, PathBuf::from("/local/SnapOtter"));
        } else {
            assert_eq!(root, PathBuf::from("/data/SnapOtter"));
        }
    }

    #[cfg(unix)]
    fn mode(path: &Path) -> u32 {
        use std::os::unix::fs::PermissionsExt;
        fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[cfg(unix)]
    #[test]
    fn the_root_and_logs_are_private_to_the_user() {
        let dir = tempfile::tempdir().unwrap();
        let l = Layout::new(dir.path().join("parent").join("snapotter"));
        l.ensure().unwrap();
        assert_eq!(mode(l.root()), 0o700);
        assert_eq!(mode(&l.logs()), 0o700);
        assert!(l.downloads().is_dir());
    }

    #[cfg(unix)]
    #[test]
    fn an_existing_open_root_is_tightened() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("snapotter");
        fs::create_dir_all(root.join("logs")).unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o755)).unwrap();
        fs::set_permissions(root.join("logs"), fs::Permissions::from_mode(0o755)).unwrap();
        let l = Layout::new(root);
        l.ensure().unwrap();
        assert_eq!(mode(l.root()), 0o700);
        assert_eq!(mode(&l.logs()), 0o700);
    }

    #[test]
    fn rotation_keeps_one_previous_log() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("runtime.log");
        fs::write(&log, "first").unwrap();
        rotate_log(&log).unwrap();
        fs::write(&log, "second").unwrap();
        rotate_log(&log).unwrap();
        assert!(!log.exists());
        assert_eq!(
            fs::read_to_string(dir.path().join("runtime.log.1")).unwrap(),
            "second"
        );
        rotate_log(&log).unwrap();
    }

    fn earlier(dir: &Path) -> String {
        fs::read_to_string(dir.join("runtime.log.earlier")).unwrap()
    }

    #[test]
    fn the_cap_moves_a_full_log_aside_while_an_appending_writer_keeps_going() {
        use std::io::Write;
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("runtime.log");
        let mut writer = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log)
            .unwrap();
        let mut cap = LogCap::new(10);
        writer.write_all(b"0123456789").unwrap();
        assert!(!cap.check(&log).unwrap(), "at the cap is still fine");
        writer.write_all(b"ab").unwrap();
        assert!(cap.check(&log).unwrap());
        // 12 bytes against a cap of 10, and no newline: the newest 10.
        assert_eq!(earlier(dir.path()), "23456789ab");
        assert_eq!(fs::metadata(&log).unwrap().len(), 0);
        writer.write_all(b"next").unwrap();
        assert_eq!(fs::read_to_string(&log).unwrap(), "next");
        assert!(!cap.check(&log).unwrap());
        writer.write_all(b"-more-lines").unwrap();
        assert!(cap.check(&log).unwrap());
        assert_eq!(earlier(dir.path()), "more-lines");
    }

    #[test]
    fn the_cap_leaves_the_previous_launch_log_and_launch_clears_its_copy() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("runtime.log");
        fs::write(&log, "crashed launch").unwrap();
        rotate_log(&log).unwrap();
        fs::write(&log, "0123456789ab").unwrap();
        assert!(LogCap::new(10).check(&log).unwrap());
        assert_eq!(
            fs::read_to_string(dir.path().join("runtime.log.1")).unwrap(),
            "crashed launch"
        );
        assert_eq!(earlier(dir.path()), "23456789ab");
        rotate_log(&log).unwrap();
        assert!(!dir.path().join("runtime.log.earlier").exists());
        let names = fs::read_dir(dir.path()).unwrap().count();
        assert_eq!(names, 1, "only runtime.log.1 is left");
    }

    // Windows caps runtime.log inside its only writer instead
    // (backend::windows::runtime_log), because a loaded Windows host can
    // stall the capping thread inside this window for hundreds of ms.
    #[cfg(not(windows))]
    #[test]
    fn a_concurrent_appending_writer_loses_nothing_outside_the_window_and_gains_no_nuls() {
        use std::io::Write;
        use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
        use std::sync::Arc;
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("runtime.log");
        let mut writer = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log)
            .unwrap();
        let done = Arc::new(AtomicBool::new(false));
        let stop = done.clone();
        // The writer waits for a check after every batch, so the log can't
        // outrun the cap by more than a batch and the lines that a window
        // drops stay few.
        let checks = Arc::new(AtomicU32::new(0));
        let checked = checks.clone();
        const LINES: u32 = 20_000;
        const BATCH: u32 = 20;
        let t = std::thread::spawn(move || {
            for i in 0..LINES {
                writer
                    .write_all(format!("line {i:06}\n").as_bytes())
                    .unwrap();
                if i % BATCH == BATCH - 1 {
                    let seen = checked.load(Ordering::SeqCst);
                    while checked.load(Ordering::SeqCst) == seen {
                        std::thread::yield_now();
                    }
                }
            }
            stop.store(true, Ordering::SeqCst);
        });
        let mut cap = LogCap::new(4096);
        let mut seen = Vec::new();
        let mut rotations = 0u32;
        while !done.load(Ordering::SeqCst) {
            if cap.check(&log).unwrap() {
                rotations += 1;
                seen.extend(fs::read(dir.path().join("runtime.log.earlier")).unwrap());
            }
            checks.fetch_add(1, Ordering::SeqCst);
        }
        t.join().unwrap();
        seen.extend(fs::read(&log).unwrap());
        assert!(rotations > 0, "the cap never fired");
        assert!(!seen.contains(&0), "a NUL reached the copy");
        let text = String::from_utf8(seen).unwrap();
        let numbers: Vec<u32> = text
            .lines()
            .filter_map(|l| l.strip_prefix("line ")?.parse().ok())
            .collect();
        assert!(numbers.windows(2).all(|w| w[0] < w[1]), "out of order");
        // What can go: the lines a copy's window drops past the cap (a batch
        // at most) and what lands between its last read and its truncate. 64
        // a cap leaves room for a loaded runner.
        let lost = LINES - numbers.len() as u32;
        assert!(
            lost <= rotations * 64,
            "lost {lost} lines over {rotations} caps"
        );
    }

    #[test]
    fn a_late_tick_copies_only_the_newest_lines_up_to_the_cap() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("runtime.log");
        fs::write(&log, "aaaa\nbbbb\ncccc\ndddd\n").unwrap();
        assert!(LogCap::new(12).check(&log).unwrap());
        // 20 bytes against a cap of 12: the window starts mid-line, so the
        // partial line goes and the rest is whole lines.
        assert_eq!(earlier(dir.path()), "cccc\ndddd\n");
        assert_eq!(fs::metadata(&log).unwrap().len(), 0);
        fs::write(&log, "aaaa\nbbbb\ncccc\n").unwrap();
        assert!(LogCap::new(10).check(&log).unwrap());
        assert_eq!(
            earlier(dir.path()),
            "bbbb\ncccc\n",
            "window starting on a line"
        );
        fs::write(&log, "x".repeat(30)).unwrap();
        assert!(LogCap::new(10).check(&log).unwrap());
        assert_eq!(
            earlier(dir.path()),
            "x".repeat(10),
            "no newline keeps the window"
        );
    }

    #[test]
    fn the_cap_ignores_a_missing_log() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!LogCap::new(10)
            .check(&dir.path().join("runtime.log"))
            .unwrap());
    }

    #[test]
    fn webview_paths_name_only_snapotters_own_storage() {
        let home = Path::new("/home/sam");
        assert_eq!(
            macos_webview_paths(home),
            vec![
                PathBuf::from("/home/sam/Library/WebKit/com.snapotter.desktop"),
                PathBuf::from("/home/sam/Library/Caches/com.snapotter.desktop"),
                PathBuf::from("/home/sam/Library/HTTPStorages/com.snapotter.desktop"),
                PathBuf::from("/home/sam/Library/Preferences/com.snapotter.desktop.plist"),
            ]
        );
        assert_eq!(
            linux_webview_paths(Path::new("/home/sam/.local/share")),
            vec![PathBuf::from(
                "/home/sam/.local/share/com.snapotter.desktop"
            )]
        );
        assert_eq!(
            windows_webview_paths(Path::new("/Users/sam/AppData/Local")),
            vec![PathBuf::from(
                "/Users/sam/AppData/Local/com.snapotter.desktop"
            )]
        );
        // An unknown home must not turn into a relative delete.
        assert!(macos_webview_paths(Path::new("")).is_empty());
        assert!(linux_webview_paths(Path::new("")).is_empty());
        assert!(windows_webview_paths(Path::new("")).is_empty());
    }

    #[test]
    fn removing_paths_leaves_siblings_alone() {
        let dir = tempfile::tempdir().unwrap();
        let webkit = dir.path().join("WebKit/com.snapotter.desktop");
        fs::create_dir_all(&webkit).unwrap();
        fs::write(webkit.join("Cookies.db"), b"x").unwrap();
        let plist = dir.path().join("com.snapotter.desktop.plist");
        fs::write(&plist, b"x").unwrap();
        let keep = dir.path().join("other-app");
        fs::create_dir_all(&keep).unwrap();
        fs::write(keep.join("data"), b"keep").unwrap();
        let failed = remove_paths(&[webkit.clone(), plist.clone(), dir.path().join("missing")]);
        assert!(failed.is_empty(), "{failed:?}");
        assert!(!webkit.exists());
        assert!(!plist.exists());
        assert_eq!(fs::read(keep.join("data")).unwrap(), b"keep");
    }

    #[cfg(unix)]
    #[test]
    fn removing_a_symlinked_storage_path_does_not_touch_its_target() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("precious");
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("file"), b"keep").unwrap();
        let link = dir.path().join("com.snapotter.desktop");
        symlink(&target, &link).unwrap();
        assert!(remove_paths(std::slice::from_ref(&link)).is_empty());
        assert!(!link.exists());
        assert_eq!(fs::read(target.join("file")).unwrap(), b"keep");
    }

    #[test]
    fn clear_data_removes_logs_and_downloads_but_keeps_the_lock_and_config() {
        let dir = tempfile::tempdir().unwrap();
        let l = Layout::new(dir.path().join("root"));
        l.ensure().unwrap();
        fs::write(l.downloads().join("runtime.tar.zst"), b"x").unwrap();
        fs::write(l.shell_log(), b"old shell log").unwrap();
        fs::write(l.runtime_log(), b"old runtime log").unwrap();
        fs::write(l.shell_lock(), b"").unwrap();
        fs::write(l.shell_config(), b"{}").unwrap();
        fs::write(l.telemetry_queue(), b"[]").unwrap();
        fs::write(l.pending_update(), b"2.4.1").unwrap();
        let damaged = l.root().join("shell.json.damaged-2");
        fs::write(&damaged, b"{").unwrap();
        l.clear_data().unwrap();
        assert!(!l.logs().exists());
        assert!(!l.downloads().exists());
        assert!(!damaged.exists());
        assert!(!l.telemetry_queue().exists());
        assert!(!l.pending_update().exists());
        assert!(l.shell_lock().exists());
        assert!(l.shell_config().exists());
    }

    #[test]
    fn the_windows_uninstaller_removes_snapotters_webview_data() {
        let hooks = include_str!("../windows/hooks.nsh");
        assert!(hooks.contains(r#"RMDir /r "$LOCALAPPDATA\com.snapotter.desktop""#));
        assert!(hooks.contains(r#"Delete "$LOCALAPPDATA\SnapOtter\webview-cleanup""#));
        // The WSL folder is removed only when the distro is gone.
        let check = hooks.find("${If} $0 != 0").unwrap();
        let skip = hooks.find("StrCpy $SnapOtterRemoveWsl 0").unwrap();
        let guarded = hooks.find("${If} $SnapOtterRemoveWsl = 1").unwrap();
        let rmdir = hooks
            .find(r#"RMDir /r "$LOCALAPPDATA\SnapOtter\wsl""#)
            .unwrap();
        assert!(check < skip && skip < guarded && guarded < rmdir);
        assert!(hooks.contains("MessageBox MB_OK|MB_ICONEXCLAMATION"));
    }

    #[test]
    fn a_pending_webview_cleanup_runs_once_and_clears_its_marker() {
        let dir = tempfile::tempdir().unwrap();
        let l = Layout::new(dir.path().join("root"));
        l.ensure().unwrap();
        let webkit = dir.path().join("WebKit/com.snapotter.desktop");
        fs::create_dir_all(&webkit).unwrap();
        fs::write(webkit.join("Cookies.db"), b"x").unwrap();
        l.mark_webview_cleanup().unwrap();
        l.clear_data().unwrap();
        assert!(l.webview_cleanup_marker().exists());
        assert!(finish_webview_cleanup(&l, std::slice::from_ref(&webkit)).unwrap());
        assert!(!webkit.exists());
        assert!(!l.webview_cleanup_marker().exists());
        assert!(!finish_webview_cleanup(&l, &[webkit]).unwrap());
    }
}
