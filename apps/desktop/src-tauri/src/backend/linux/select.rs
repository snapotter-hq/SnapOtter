//! Which bwrap to run. Each candidate is probed with a tiny sandbox that uses
//! every namespace flag the real one does; the first that works wins.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use super::bwrap::SANDBOX_UID;
use crate::backend::InstallFormat;

pub const DEB_BWRAP: &str = "/usr/lib/snapotter/bwrap";
pub const HELPER_BWRAP: &str = "/usr/local/lib/snapotter/bwrap";
pub const SYSTEM_BWRAP: &str = "/usr/bin/bwrap";

/// `resource_dir` is where Tauri put the bundle's resources (Task 20).
pub fn candidates(format: Option<InstallFormat>, resource_dir: Option<&Path>) -> Vec<PathBuf> {
    let bundled = resource_dir.map(|r| r.join("linux/bwrap"));
    match format {
        Some(InstallFormat::Deb) => vec![DEB_BWRAP.into(), SYSTEM_BWRAP.into()],
        Some(InstallFormat::AppImage) => {
            let mut v = vec![PathBuf::from(HELPER_BWRAP)];
            v.extend(bundled);
            v.push(SYSTEM_BWRAP.into());
            v
        }
        _ => vec![DEB_BWRAP.into(), HELPER_BWRAP.into(), SYSTEM_BWRAP.into()],
    }
}

pub fn first_working(candidates: &[PathBuf], probe: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    candidates.iter().find(|c| probe(c)).cloned()
}

/// True when `bwrap` can build a sandbox with this plan's namespace flags.
pub fn probe(bwrap: &Path) -> bool {
    if !bwrap.is_file() {
        return false;
    }
    let child = Command::new(bwrap)
        .args([
            "--unshare-user",
            "--unshare-pid",
            "--unshare-ipc",
            "--unshare-uts",
            "--uid",
            SANDBOX_UID,
            "--gid",
            SANDBOX_UID,
            "--disable-userns",
            "--as-pid-1",
            "--ro-bind",
            "/",
            "/",
            "--proc",
            "/proc",
            "--dev",
            "/dev",
            "/bin/true",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else { return false };
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::InstallFormat;

    #[test]
    fn candidates_follow_the_install_format() {
        assert_eq!(
            candidates(Some(InstallFormat::Deb), None),
            vec![
                PathBuf::from("/usr/lib/snapotter/bwrap"),
                PathBuf::from("/usr/bin/bwrap")
            ]
        );
        let res = PathBuf::from("/tmp/.mount_x/usr/lib/SnapOtter");
        assert_eq!(
            candidates(Some(InstallFormat::AppImage), Some(&res)),
            vec![
                PathBuf::from("/usr/local/lib/snapotter/bwrap"),
                res.join("linux/bwrap"),
                PathBuf::from("/usr/bin/bwrap")
            ]
        );
        assert_eq!(candidates(None, None).len(), 3);
    }

    #[test]
    fn the_first_candidate_that_probes_wins() {
        let c = vec![
            PathBuf::from("/a"),
            PathBuf::from("/b"),
            PathBuf::from("/c"),
        ];
        assert_eq!(
            first_working(&c, &|p| p == Path::new("/b") || p == Path::new("/c")),
            Some(PathBuf::from("/b"))
        );
        assert_eq!(first_working(&c, &|_| false), None);
    }

    #[test]
    fn a_missing_binary_never_probes() {
        assert!(!probe(Path::new("/nonexistent/bwrap")));
    }
}
