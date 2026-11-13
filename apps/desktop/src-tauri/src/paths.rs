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

    pub fn ensure(&self) -> io::Result<()> {
        fs::create_dir_all(self.logs())?;
        fs::create_dir_all(self.downloads())
    }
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
