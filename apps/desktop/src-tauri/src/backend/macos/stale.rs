//! The shell records nothing it could lose: vfkit and gvproxy name their pid
//! files on their command lines, inside this user's 0700 run directory, so a
//! crashed shell's VM is found by its arguments and by those pid files (spec
//! 4.3 Lifetime). Either way a pid is signalled only while it is still the
//! expected program run by this user (`stop::Pid`), so neither another user's
//! VM, Podman's vfkit, nor a recycled pid is touched.
use super::layout::{VmLayout, SOCKETS};
use super::stop::{self, Pid, StopTimings, Stopped};
use anyhow::{bail, Result};
use std::fs;
use std::io;
use std::os::unix::fs::{FileTypeExt, MetadataExt, OpenOptionsExt};
use std::os::unix::io::AsRawFd;
use std::path::Path;
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Vfkit,
    Gvproxy,
}

impl Kind {
    pub fn program(self) -> &'static str {
        match self {
            Kind::Vfkit => "vfkit",
            Kind::Gvproxy => "gvproxy",
        }
    }
}

/// Processes whose arguments name this layout's pid files.
pub fn find(ps_output: &str, layout: &VmLayout) -> Vec<(i32, Kind)> {
    let vfkit = format!("--pidfile {}", layout.vfkit_pidfile().display());
    let gvproxy = format!("-pid-file {}", layout.gvproxy_pidfile().display());
    ps_output
        .lines()
        .filter_map(|line| {
            let (pid, args) = line.trim_start().split_once(' ')?;
            let pid: i32 = pid.parse().ok()?;
            if args.contains(&vfkit) {
                Some((pid, Kind::Vfkit))
            } else if args.contains(&gvproxy) {
                Some((pid, Kind::Gvproxy))
            } else {
                None
            }
        })
        .collect()
}

pub fn ps_snapshot() -> io::Result<String> {
    let out = Command::new("/bin/ps")
        .args(["-axww", "-o", "pid=,args="])
        .output()?;
    if !out.status.success() {
        return Err(io::Error::other(format!("ps failed: {}", out.status)));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// The pid in a pid file: digits and surrounding whitespace only, above 1.
pub fn parse_pidfile(text: &str) -> Option<i32> {
    let text = text.trim();
    if text.is_empty() || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse::<i32>().ok().filter(|pid| *pid > 1)
}

fn read_pidfile(path: &Path) -> Option<i32> {
    // A pid file is a few bytes; anything bigger isn't one of ours.
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.file_type().is_file() || meta.len() > 32 {
        return None;
    }
    parse_pidfile(&fs::read_to_string(path).ok()?)
}

/// Every pid that might be this layout's vfkit or gvproxy: from ps and from the
/// pid files, without duplicates. Unverified: `cleanup` checks each one.
pub fn candidates(ps_output: &str, layout: &VmLayout) -> Vec<(i32, Kind)> {
    let mut all = find(ps_output, layout);
    for (path, kind) in [
        (layout.vfkit_pidfile(), Kind::Vfkit),
        (layout.gvproxy_pidfile(), Kind::Gvproxy),
    ] {
        if let Some(pid) = read_pidfile(&path) {
            all.push((pid, kind));
        }
    }
    let mut seen = Vec::new();
    all.retain(|entry| {
        let fresh = !seen.contains(entry);
        seen.push(*entry);
        fresh
    });
    all
}

/// Held for as long as the VM runs. vfkit doesn't lock disk images, and two
/// VMs on one data.img would corrupt the library. The lock lives next to
/// data.img (not in the run dir, which can move to /tmp), and flock lets go
/// when the process dies, so a crash never leaves it held.
pub fn lock(layout: &VmLayout) -> Result<fs::File> {
    let file = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .mode(0o600)
        .open(layout.lock_file())?;
    // SAFETY: flock on a descriptor we own.
    let rc = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
    if rc != 0 {
        let err = io::Error::last_os_error();
        if err.raw_os_error() == Some(libc::EWOULDBLOCK) {
            bail!("another SnapOtter is already running its VM on this data disk");
        }
        return Err(err.into());
    }
    Ok(file)
}

/// Stops what a crashed shell left running: the VM first, the clean way when it
/// still answers, then gvproxy. Call it only while holding `lock`, or it would
/// stop a VM another shell is still using. Returns one line per action for the
/// backend log.
pub fn cleanup(layout: &VmLayout) -> Result<Vec<String>> {
    cleanup_with(layout, stop::PRODUCTION)
}

pub fn cleanup_with(layout: &VmLayout, timings: StopTimings) -> Result<Vec<String>> {
    let mut lines = Vec::new();
    let found = candidates(&ps_snapshot()?, layout);
    let mut verified = Vec::new();
    for (pid, kind) in found {
        match Pid::verified(pid, kind.program()) {
            Some(target) => verified.push((target, kind)),
            None => lines.push(format!(
                "left pid {pid} alone: it isn't a {} this user runs",
                kind.program()
            )),
        }
    }
    for (target, kind) in &mut verified {
        if *kind == Kind::Vfkit {
            let pid = target.pid();
            let Stopped { method, seconds } = stop::stop_sequence(layout, timings, target);
            lines.push(format!(
                "stopped a stale vfkit (pid {pid}): {method:?} after {seconds:.1} s"
            ));
        }
    }
    for (target, kind) in &verified {
        if *kind == Kind::Gvproxy {
            end_pid(target);
            lines.push(format!("stopped a stale gvproxy (pid {})", target.pid()));
        }
    }
    remove_run_files(layout);
    Ok(lines)
}

/// SIGTERM, then SIGKILL after 2 s, each only while the pid is still ours.
pub fn end_pid(target: &Pid) {
    if !target.signal(libc::SIGTERM) {
        return;
    }
    let deadline = Instant::now() + Duration::from_secs(2);
    while Instant::now() < deadline && target.signal(0) {
        thread::sleep(Duration::from_millis(100));
    }
    target.signal(libc::SIGKILL);
}

/// gvproxy refuses to start while net.sock exists; the token, config, vmctl
/// session and env.img (which holds the session token) belong to one launch,
/// and vfkit leaves a vfkit-*.sock client socket per network device. Only
/// regular files and sockets this user owns go: a symlink, a directory or
/// someone else's file stays, so a planted link never redirects a removal.
pub fn remove_run_files(layout: &VmLayout) {
    let mut paths: Vec<_> = SOCKETS.iter().map(|name| layout.socket(name)).collect();
    paths.extend([
        layout.gvproxy_token(),
        layout.gvproxy_config(),
        layout.console_fifo(),
        layout.env_img(),
        layout.vfkit_pidfile(),
        layout.gvproxy_pidfile(),
        layout.run.join("vmctl-session.json"),
    ]);
    if let Ok(entries) = fs::read_dir(&layout.run) {
        paths.extend(entries.flatten().map(|e| e.path()).filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("vfkit-") && name.ends_with(".sock"))
        }));
    }
    // SAFETY: getuid has no preconditions and can't fail.
    let uid = unsafe { libc::getuid() };
    for path in paths {
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        let kind = meta.file_type();
        if (kind.is_file() || kind.is_socket() || kind.is_fifo()) && meta.uid() == uid {
            let _ = fs::remove_file(path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::macos::scratch_dir;
    use crate::backend::macos::stop::stand_in;
    use std::ffi::OsString;
    use std::path::PathBuf;

    const FAST: StopTimings = StopTimings {
        stop: Duration::from_millis(300),
        grace: Duration::from_millis(300),
    };

    fn layout() -> VmLayout {
        VmLayout {
            root: PathBuf::from("/Users/sam/Library/Application Support/SnapOtter/vm"),
            run: PathBuf::from("/Users/sam/Library/Application Support/SnapOtter/vm/run"),
        }
    }

    fn scratch_layout(name: &str) -> VmLayout {
        let dir = scratch_dir(name);
        VmLayout {
            root: dir.clone(),
            run: dir,
        }
    }

    fn gone_soon(pid: i32) -> bool {
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if !stand_in::alive(pid) {
                return true;
            }
            thread::sleep(Duration::from_millis(50));
        }
        false
    }

    #[test]
    fn finds_only_processes_that_name_this_layout_pid_files() {
        let ps = "\
  1 /sbin/launchd
 812 /Applications/SnapOtter.app/Contents/MacOS/vfkit --cpus 8 --memory 8192 --pidfile /Users/sam/Library/Application Support/SnapOtter/vm/run/vfkit.pid
 813 /Applications/SnapOtter.app/Contents/MacOS/gvproxy -config x -pid-file /Users/sam/Library/Application Support/SnapOtter/vm/run/gvproxy.pid -log-file y
 900 /opt/homebrew/bin/vfkit --pidfile /tmp/podman/vfkit.pid
 901 grep vfkit.pid
";
        assert_eq!(
            find(ps, &layout()),
            vec![(812, Kind::Vfkit), (813, Kind::Gvproxy)]
        );
    }

    #[test]
    fn pid_files_hold_one_pid_above_1() {
        assert_eq!(parse_pidfile("812\n"), Some(812));
        assert_eq!(parse_pidfile("  813  "), Some(813));
        for bad in ["", "\n", "0", "1", "-5", "12ab", "1 2", "99999999999"] {
            assert_eq!(parse_pidfile(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn candidates_merge_ps_and_pid_files_once() {
        let l = scratch_layout("stale-cands");
        fs::write(l.vfkit_pidfile(), "812\n").unwrap();
        fs::write(l.gvproxy_pidfile(), "1\n").unwrap();
        let ps = format!(
            " 812 /x/vfkit --pidfile {}\n 813 /x/gvproxy -pid-file {}\n",
            l.vfkit_pidfile().display(),
            l.gvproxy_pidfile().display()
        );
        assert_eq!(
            candidates(&ps, &l),
            vec![(812, Kind::Vfkit), (813, Kind::Gvproxy)]
        );
    }

    /// Another test spawning a process at the wrong moment can hold a forked
    /// copy of the lock's descriptor until its exec closes it, so a re-lock
    /// right after a release gets a moment to succeed.
    fn lock_soon(l: &VmLayout) -> fs::File {
        let deadline = Instant::now() + Duration::from_secs(2);
        loop {
            match lock(l) {
                Ok(file) => return file,
                Err(e) if Instant::now() >= deadline => panic!("{e}"),
                Err(_) => thread::sleep(Duration::from_millis(20)),
            }
        }
    }

    #[test]
    fn a_second_lock_on_the_same_disk_fails() {
        let l = scratch_layout("stale-lock");
        let first = lock(&l).unwrap();
        let err = lock(&l).unwrap_err().to_string();
        assert!(err.contains("already running"), "{err}");
        drop(first);
        lock_soon(&l);
    }

    #[test]
    fn a_lock_held_by_another_process_also_blocks() {
        let l = scratch_layout("stale-lock-proc");
        fs::write(l.lock_file(), "").unwrap();
        // flock(1) isn't on macOS; perl is, and holds the lock until killed.
        let mut holder = Command::new("/usr/bin/perl")
            .arg("-e")
            .arg("use Fcntl ':flock'; open(my $f, '<', $ARGV[0]) or die; flock($f, LOCK_EX) or die; print \"held\\n\"; $| = 1; sleep 30;")
            .arg(l.lock_file())
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        let mut line = String::new();
        io::BufRead::read_line(
            &mut io::BufReader::new(holder.stdout.as_mut().unwrap()),
            &mut line,
        )
        .unwrap();
        assert_eq!(line, "held\n");
        assert!(lock(&l).is_err());
        holder.kill().unwrap();
        holder.wait().unwrap();
        lock_soon(&l);
    }

    #[test]
    fn ps_lists_this_test_process() {
        let me = std::process::id().to_string();
        assert!(ps_snapshot()
            .unwrap()
            .lines()
            .any(|l| l.trim_start().starts_with(&format!("{me} "))));
    }

    #[test]
    fn cleanup_stops_a_crashed_shells_vfkit_and_gvproxy() {
        let l = scratch_layout("stale-clean");
        let vf_pidfile = l.vfkit_pidfile();
        let gv_pidfile = l.gvproxy_pidfile();
        let vf = stand_in::spawn(
            &l.run,
            "vfkit",
            [OsString::from("--pidfile"), vf_pidfile.clone().into()],
            true,
        );
        // A gvproxy that ignores SIGTERM still goes, by SIGKILL.
        let gv = stand_in::spawn(
            &l.run,
            "gvproxy",
            [OsString::from("-pid-file"), gv_pidfile.clone().into()],
            true,
        );
        let (vf, gv) = (stand_in::reap(vf), stand_in::reap(gv));
        fs::write(&vf_pidfile, format!("{vf}\n")).unwrap();
        fs::write(l.gvproxy_token(), "t").unwrap();
        fs::write(l.socket("net.sock"), "").unwrap();

        let lines = cleanup_with(&l, FAST).unwrap();
        assert!(gone_soon(vf), "vfkit survived: {lines:?}");
        assert!(gone_soon(gv), "gvproxy survived: {lines:?}");
        assert!(
            lines
                .iter()
                .any(|x| x.contains(&format!("stale vfkit (pid {vf}): Killed"))),
            "{lines:?}"
        );
        assert!(
            lines
                .iter()
                .any(|x| x.contains(&format!("stale gvproxy (pid {gv})"))),
            "{lines:?}"
        );
        for path in [
            vf_pidfile,
            gv_pidfile,
            l.gvproxy_token(),
            l.socket("net.sock"),
        ] {
            assert!(!path.exists(), "{} is still there", path.display());
        }
    }

    #[test]
    fn remove_run_files_clears_every_launch_file_but_follows_no_link() {
        let l = scratch_layout("stale-run-files");
        let outside = scratch_dir("stale-run-files-outside");
        fs::write(outside.join("precious"), "keep").unwrap();
        fs::write(l.gvproxy_config(), "c").unwrap();
        fs::write(l.run.join("vmctl-session.json"), "{}").unwrap();
        fs::write(l.env_img(), "e").unwrap();
        let _client =
            std::os::unix::net::UnixDatagram::bind(l.run.join("vfkit-812-net.sock")).unwrap();
        fs::write(l.run.join("vfkit-old.sock"), "").unwrap();
        fs::create_dir(l.run.join("vfkit-dir.sock")).unwrap();
        std::os::unix::fs::symlink(outside.join("precious"), l.run.join("vfkit-link.sock"))
            .unwrap();
        fs::write(l.run.join("keep.txt"), "k").unwrap();

        remove_run_files(&l);

        for name in [
            "gvproxy.yaml",
            "vmctl-session.json",
            "env.img",
            "vfkit-812-net.sock",
            "vfkit-old.sock",
        ] {
            assert!(
                fs::symlink_metadata(l.run.join(name)).is_err(),
                "{name} is still there"
            );
        }
        assert!(l.run.join("vfkit-dir.sock").is_dir());
        assert!(fs::symlink_metadata(l.run.join("vfkit-link.sock"))
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(
            fs::read_to_string(outside.join("precious")).unwrap(),
            "keep"
        );
        assert!(l.run.join("keep.txt").exists());
    }

    #[test]
    fn remove_run_files_leaves_a_symlinked_launch_file() {
        let l = scratch_layout("stale-run-link");
        let outside = scratch_dir("stale-run-link-outside");
        fs::write(outside.join("precious"), "keep").unwrap();
        std::os::unix::fs::symlink(outside.join("precious"), l.gvproxy_config()).unwrap();
        remove_run_files(&l);
        assert!(fs::symlink_metadata(l.gvproxy_config()).is_ok());
        assert_eq!(
            fs::read_to_string(outside.join("precious")).unwrap(),
            "keep"
        );
    }

    #[test]
    fn a_pid_file_naming_some_other_program_is_left_alone() {
        let l = scratch_layout("stale-other");
        let mut other = stand_in::spawn(&l.run, "sleeper", ["x"], false);
        fs::write(l.vfkit_pidfile(), format!("{}\n", other.id())).unwrap();
        fs::write(l.gvproxy_pidfile(), "1\n").unwrap();

        let lines = cleanup_with(&l, FAST).unwrap();
        assert!(
            matches!(other.try_wait(), Ok(None)),
            "the other program was signalled"
        );
        assert!(
            lines
                .iter()
                .any(|x| x.contains(&format!("left pid {} alone", other.id()))),
            "{lines:?}"
        );
        assert!(!l.vfkit_pidfile().exists());
        other.kill().unwrap();
        other.wait().unwrap();
    }
}
