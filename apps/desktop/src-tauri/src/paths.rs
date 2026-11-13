//! The shell's directories and file names (plan §1.4). The backend owns the
//! rest of the root (Linux: runtimes/, data/, tmp/, runtime.pid).

use std::fs;
use std::io;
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
    let mut old = path.as_os_str().to_owned();
    old.push(".1");
    fs::rename(path, PathBuf::from(old))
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
}
