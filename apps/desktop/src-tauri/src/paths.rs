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

    pub fn runtime_log(&self) -> PathBuf {
        self.logs().join("runtime.log")
    }

    pub fn downloads(&self) -> PathBuf {
        self.root.join("downloads")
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

/// Keeps one previous log: `runtime.log` becomes `runtime.log.1`.
pub fn rotate_log(path: &Path) -> io::Result<()> {
    if !path.exists() {
        return Ok(());
    }
    fs::rename(path, old_log_path(path))
}

fn old_log_path(path: &Path) -> PathBuf {
    let mut old = path.as_os_str().to_owned();
    old.push(".1");
    PathBuf::from(old)
}

/// Keeps a log that a running process writes under `max` bytes: past it, the
/// log is copied to `<log>.1` and emptied in place, because the writer holds
/// it open (a rename would leave it writing to `.1`). With rotate_log at each
/// launch, that is still one previous file.
pub struct LogCap {
    max: u64,
    /// Where the writer's bytes start since the last truncate. An appending
    /// writer starts over at 0; one that keeps its offset (vfkit's console)
    /// carries on past a hole.
    start: u64,
}

impl LogCap {
    pub fn new(max: u64) -> Self {
        Self { max, start: 0 }
    }

    /// Returns whether it moved the log aside.
    pub fn check(&mut self, path: &Path) -> io::Result<bool> {
        let len = match fs::metadata(path) {
            Ok(m) => m.len(),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                self.start = 0;
                return Ok(false);
            }
            Err(e) => return Err(e),
        };
        // An empty log means the writer hasn't written since the truncate,
        // which says nothing yet about where its next bytes land.
        if len > 0 && len < self.start {
            self.start = 0;
        }
        let held = len.saturating_sub(self.start);
        if held <= self.max {
            return Ok(false);
        }
        let mut src = File::open(path)?;
        src.seek(SeekFrom::Start(self.start))?;
        let mut dst = File::create(old_log_path(path))?;
        io::copy(&mut src.take(held), &mut dst)?;
        OpenOptions::new().write(true).open(path)?.set_len(0)?;
        self.start = len;
        Ok(true)
    }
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

    fn old_log(dir: &Path) -> String {
        fs::read_to_string(dir.join("runtime.log.1")).unwrap()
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
        assert_eq!(old_log(dir.path()), "0123456789ab");
        assert_eq!(fs::metadata(&log).unwrap().len(), 0);
        writer.write_all(b"next").unwrap();
        assert_eq!(fs::read_to_string(&log).unwrap(), "next");
        assert!(!cap.check(&log).unwrap());
        writer.write_all(b"-more-lines").unwrap();
        assert!(cap.check(&log).unwrap());
        assert_eq!(old_log(dir.path()), "next-more-lines");
        assert!(!dir.path().join("runtime.log.2").exists());
    }

    #[test]
    fn the_cap_copies_only_new_bytes_when_the_writer_keeps_its_offset() {
        use std::io::{Seek, Write};
        // vfkit's serial console file is not opened for append: after the
        // truncate it writes at its old offset and leaves a hole before it.
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("runtime.log");
        let mut writer = fs::File::create(&log).unwrap();
        let mut cap = LogCap::new(10);
        writer.write_all(b"0123456789ab").unwrap();
        assert!(cap.check(&log).unwrap());
        assert!(
            !cap.check(&log).unwrap(),
            "an empty log waits for the writer"
        );
        writer.write_all(b"cdef").unwrap();
        assert_eq!(writer.stream_position().unwrap(), 16);
        assert!(!cap.check(&log).unwrap());
        writer.write_all(b"ghijklm").unwrap();
        assert!(cap.check(&log).unwrap());
        assert_eq!(old_log(dir.path()), "cdefghijklm");
    }

    #[test]
    fn the_cap_ignores_a_missing_log() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!LogCap::new(10)
            .check(&dir.path().join("runtime.log"))
            .unwrap());
    }
}
