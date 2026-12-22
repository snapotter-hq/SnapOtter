//! Every path the macOS backend uses (spec 4.3). Everything lives under
//! `<data root>/vm/`, which Time Machine skips as one folder. The core's own
//! files (shell.json, logs/runtime.log, downloads/) sit beside it (Plan 3 §1.4).
use sha2::{Digest, Sha256};
use std::ffi::OsString;
use std::fs;
use std::io;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};

/// sun_path is 104 bytes on macOS, and the path needs its trailing NUL.
pub const SOCKET_PATH_MAX: usize = 103;
pub const SOCKETS: [&str; 4] = ["gvproxy.sock", "net.sock", "vfkit.sock", "control.sock"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VmLayout {
    pub root: PathBuf,
    /// The unix sockets, the gvproxy token and config, and the pid files. Mode 0700.
    pub run: PathBuf,
}

impl VmLayout {
    pub fn new(data_root: &Path, uid: u32) -> Self {
        Self::with_user_temp(data_root, uid, user_temp_dir().as_deref())
    }

    /// The run dir is `<root>/vm/run` when its sockets fit sun_path and need no
    /// URL escaping. Otherwise it moves out, named by `root_key` so two data
    /// roots (the app's and a fleet vmctl's) never share one and can't stop
    /// each other's VM. The per-user temp dir comes first: it is 0700 and
    /// owned by this user, so nobody else can plant the run dir, and the
    /// 3-day /tmp cleaner doesn't sweep it. /tmp is the last resort;
    /// ensure_private_dir refuses a run dir there unless it is a real
    /// directory this user owns.
    pub fn with_user_temp(data_root: &Path, uid: u32, user_temp: Option<&Path>) -> Self {
        let root = data_root.join("vm");
        let usable = |run: &Path| longest_socket_path(run) <= SOCKET_PATH_MAX && url_path_safe(run);
        let key = root_key(data_root);
        let run = [
            Some(root.join("run")),
            user_temp.map(|temp| temp.join(format!("snapotter-{key}"))),
        ]
        .into_iter()
        .flatten()
        .find(|run| usable(run))
        .unwrap_or_else(|| PathBuf::from(format!("/tmp/snapotter-{uid}-{key}")));
        Self { root, run }
    }

    pub fn runtime_dir(&self, runtime_version: &str) -> PathBuf {
        self.root.join("runtimes").join(runtime_version)
    }
    pub fn rootfs(&self, rv: &str) -> PathBuf {
        self.runtime_dir(rv).join("rootfs.img")
    }
    pub fn kernel(&self, rv: &str) -> PathBuf {
        self.runtime_dir(rv).join("kernel")
    }
    pub fn initrd(&self, rv: &str) -> PathBuf {
        self.runtime_dir(rv).join("initrd")
    }
    pub fn installed_marker(&self, rv: &str) -> PathBuf {
        self.runtime_dir(rv).join(".installed")
    }
    pub fn data_img(&self) -> PathBuf {
        self.root.join("data.img")
    }
    /// The data disk as it was before an engine update.
    pub fn data_backup(&self) -> PathBuf {
        self.root.join("data.img.backup")
    }
    pub fn swap_img(&self) -> PathBuf {
        self.root.join("swap.img")
    }
    pub fn lock_file(&self) -> PathBuf {
        self.root.join(".lock")
    }
    pub fn logs(&self) -> PathBuf {
        self.root.join("logs")
    }
    pub fn vfkit_log(&self) -> PathBuf {
        self.logs().join("vfkit.log")
    }
    pub fn gvproxy_log(&self) -> PathBuf {
        self.logs().join("gvproxy.log")
    }
    pub fn backend_log(&self) -> PathBuf {
        self.logs().join("backend.log")
    }
    pub fn socket(&self, name: &str) -> PathBuf {
        self.run.join(name)
    }
    /// Where vfkit writes the guest console; the shell copies it into the runtime log.
    pub fn console_fifo(&self) -> PathBuf {
        self.run.join("console.fifo")
    }
    pub fn gvproxy_token(&self) -> PathBuf {
        self.run.join("gvproxy.token")
    }
    pub fn gvproxy_config(&self) -> PathBuf {
        self.run.join("gvproxy.yaml")
    }
    /// The launch-env disk (Plan 2's snapotter-env). It holds the session
    /// token, so it lives in the private run dir and goes when the VM stops.
    pub fn env_img(&self) -> PathBuf {
        self.run.join("env.img")
    }
    pub fn vfkit_pidfile(&self) -> PathBuf {
        self.run.join("vfkit.pid")
    }
    pub fn gvproxy_pidfile(&self) -> PathBuf {
        self.run.join("gvproxy.pid")
    }

    /// vfkit splits --device and --bootloader options on commas and treats
    /// double quotes as delimiters, so a path holding either gets cut short.
    pub fn check_vfkit_safe(&self) -> io::Result<()> {
        for path in [&self.root, &self.run] {
            let text = path.to_string_lossy();
            if text.contains(',') || text.contains('"') {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    format!("the VM can't use a folder whose path has a comma or a double quote: {text}"),
                ));
            }
        }
        Ok(())
    }
}

/// The first 12 hex digits of the SHA-256 of the canonical data root. A root
/// that doesn't exist yet is resolved through its deepest existing ancestor,
/// so it keys the same before and after it is created.
pub fn root_key(data_root: &Path) -> String {
    let mut existing = data_root;
    let mut tail = Vec::new();
    let canonical = loop {
        if let Ok(path) = fs::canonicalize(existing) {
            break tail
                .iter()
                .rev()
                .fold(path, |acc: PathBuf, part| acc.join(part));
        }
        match (existing.parent(), existing.file_name()) {
            (Some(parent), Some(name)) => {
                tail.push(name.to_owned());
                existing = parent;
            }
            _ => break data_root.to_path_buf(),
        }
    };
    let digest = Sha256::digest(canonical.as_os_str().as_bytes());
    hex::encode(digest)[..12].to_string()
}

/// This user's private temp dir (/var/folders/.../T/), from
/// confstr(_CS_DARWIN_USER_TEMP_DIR). None when it can't be read.
pub fn user_temp_dir() -> Option<PathBuf> {
    let mut buf = vec![0u8; 1024];
    // SAFETY: the buffer is writable for its full length, and confstr writes at
    // most that many bytes, NUL included.
    let needed = unsafe {
        libc::confstr(
            libc::_CS_DARWIN_USER_TEMP_DIR,
            buf.as_mut_ptr().cast(),
            buf.len(),
        )
    };
    if needed == 0 || needed > buf.len() {
        return None;
    }
    buf.truncate(needed - 1);
    let path = PathBuf::from(OsString::from_vec(buf));
    path.is_absolute().then_some(path)
}

pub fn longest_socket_path(run: &Path) -> usize {
    SOCKETS
        .iter()
        .map(|name| run.join(name).as_os_str().len())
        .max()
        .unwrap_or(0)
}

/// True when Go's url.URL.EscapedPath() returns `path` unchanged. vfkit v0.6.4
/// binds its vsock socket at the escaped form of socketURL (pkg/vf/vsock.go,
/// connectVsock), so under "Application Support" it binds ".../Application%20Support/..."
/// and fails; the socket dir must need no escaping at all (Task 13, 2026-11-13).
pub fn url_path_safe(path: &Path) -> bool {
    path.to_string_lossy()
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b"-_.~$&+,/:;=@".contains(&b))
}

/// A unix:// URL for gvproxy and vfkit, which parse it with Go's url.Parse and
/// open its unescaped path. "Application Support" has a space.
pub fn unix_url(scheme: &str, path: &Path) -> String {
    let mut out = format!("{scheme}://");
    for ch in path.to_string_lossy().chars() {
        match ch {
            '%' => out.push_str("%25"),
            ' ' => out.push_str("%20"),
            '#' => out.push_str("%23"),
            '?' => out.push_str("%3F"),
            c => out.push(c),
        }
    }
    out
}

/// Creates `dir` with mode 0700, or checks an existing one is a real directory
/// this user owns and tightens its mode.
pub fn ensure_private_dir(dir: &Path, uid: u32) -> io::Result<()> {
    match fs::symlink_metadata(dir) {
        Ok(meta) => {
            if !meta.file_type().is_dir() || meta.uid() != uid {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    format!("{} isn't a directory this user owns", dir.display()),
                ));
            }
            if meta.mode() & 0o077 != 0 {
                fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
            }
            Ok(())
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(dir),
        Err(e) => Err(e),
    }
}

/// Keeps one previous copy, so the diagnostics drawer can still show the run that failed.
pub fn rotate_log(path: &Path) -> io::Result<()> {
    match fs::rename(path, path.with_extension("1.log")) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::macos::scratch_dir;
    use std::os::unix::fs::symlink;

    fn uid() -> u32 {
        unsafe { libc::getuid() }
    }

    const TEMP: &str = "/var/folders/r_/fn3qxrwd0051rxs17c7cldp80000gn/T/";
    const HOME_ROOT: &str = "/Users/sam/Library/Application Support/SnapOtter";

    fn layout_in(root: &str, temp: Option<&str>) -> VmLayout {
        VmLayout::with_user_temp(Path::new(root), 501, temp.map(Path::new))
    }

    #[test]
    fn a_normal_home_keeps_the_disks_under_vm_and_the_run_dir_in_the_user_temp_dir() {
        let l = layout_in(HOME_ROOT, Some(TEMP));
        assert_eq!(l.root, PathBuf::from(format!("{HOME_ROOT}/vm")));
        // The space in "Application Support" would break vfkit's vsock socket.
        let key = root_key(Path::new(HOME_ROOT));
        let run = PathBuf::from(format!("{TEMP}snapotter-{key}"));
        assert_eq!(l.run, run);
        assert_eq!(
            l.rootfs("2.3.0-r1"),
            l.root.join("runtimes/2.3.0-r1/rootfs.img")
        );
        assert_eq!(l.data_img(), l.root.join("data.img"));
        assert_eq!(l.swap_img(), l.root.join("swap.img"));
        assert_eq!(l.socket("control.sock"), run.join("control.sock"));
        assert_eq!(l.env_img(), run.join("env.img"));
    }

    #[test]
    fn the_root_key_is_12_hex_of_the_root_and_differs_per_root() {
        let a = root_key(Path::new(HOME_ROOT));
        assert_eq!(a.len(), 12);
        assert!(a
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
        assert_eq!(a, root_key(Path::new(HOME_ROOT)));
        assert_ne!(a, root_key(Path::new("/Users/sam/Other SnapOtter")));
        assert_ne!(
            layout_in(HOME_ROOT, Some(TEMP)).run,
            layout_in("/Users/sam/Other SnapOtter", Some(TEMP)).run
        );
    }

    #[test]
    fn the_root_key_follows_symlinks_and_missing_tails() {
        let base = scratch_dir("root-key");
        fs::create_dir(base.join("real")).unwrap();
        symlink(base.join("real"), base.join("link")).unwrap();
        assert_eq!(
            root_key(&base.join("link/Some Data")),
            root_key(&base.join("real/Some Data"))
        );
        // A root that doesn't exist yet keys the same once it does.
        let before = root_key(&base.join("real/later/deeper"));
        fs::create_dir_all(base.join("real/later/deeper")).unwrap();
        assert_eq!(before, root_key(&base.join("real/later/deeper")));
    }

    #[test]
    fn without_a_usable_user_temp_dir_the_run_dir_is_per_root_in_tmp() {
        let key = root_key(Path::new(HOME_ROOT));
        let tmp = PathBuf::from(format!("/tmp/snapotter-501-{key}"));
        assert_eq!(layout_in(HOME_ROOT, None).run, tmp);
        // A temp dir Go would escape, or one too long for sun_path.
        assert_eq!(layout_in(HOME_ROOT, Some("/var/fold ers/T/")).run, tmp);
        let long = format!("/{}/", "t".repeat(70));
        assert_eq!(layout_in(HOME_ROOT, Some(&long)).run, tmp);
        assert_ne!(
            layout_in("/Users/sam/Other SnapOtter", None).run,
            tmp,
            "two roots never share a /tmp run dir"
        );
    }

    #[test]
    fn this_macs_user_temp_dir_is_private_and_absolute() {
        let temp = user_temp_dir().expect("confstr(_CS_DARWIN_USER_TEMP_DIR)");
        assert!(temp.is_absolute(), "{}", temp.display());
        let meta = fs::metadata(&temp).unwrap();
        assert_eq!(meta.uid(), uid());
        assert_eq!(meta.mode() & 0o077, 0);
    }

    #[test]
    fn a_root_without_escapable_bytes_keeps_run_under_vm() {
        let l = layout_in("/Users/sam/SnapOtter", Some(TEMP));
        assert_eq!(l.run, PathBuf::from("/Users/sam/SnapOtter/vm/run"));
        assert_eq!(l.socket("control.sock"), l.root.join("run/control.sock"));
    }

    #[test]
    fn url_path_safe_matches_go_escaped_path() {
        assert!(url_path_safe(Path::new("/Users/sam/x-y_z.~$&+,:;=@/a")));
        for bad in [
            "/a b",
            "/a%b",
            "/a#b",
            "/a?b",
            "/a(b",
            "/a!b",
            "/a'b",
            "/caf\u{e9}",
        ] {
            assert!(!url_path_safe(Path::new(bad)), "{bad}");
        }
    }

    #[test]
    fn sockets_leave_vm_run_exactly_when_they_would_not_fit() {
        // The longest socket name is 12 bytes and run adds "/vm/run/" (8), so a
        // data root of 83 bytes gives a 103-byte path, the most sun_path takes.
        let fits = format!("/{}", "a".repeat(82));
        assert_eq!(
            layout_in(&fits, Some(TEMP)).run,
            PathBuf::from(format!("{fits}/vm/run"))
        );
        let too_long = format!("/{}", "a".repeat(83));
        let key = root_key(Path::new(&too_long));
        assert_eq!(
            layout_in(&too_long, Some(TEMP)).run,
            PathBuf::from(format!("{TEMP}snapotter-{key}"))
        );
    }

    #[test]
    fn unix_urls_survive_a_space_in_the_path() {
        assert_eq!(
            unix_url(
                "unix",
                Path::new("/Users/sam/Library/Application Support/x.sock")
            ),
            "unix:///Users/sam/Library/Application%20Support/x.sock"
        );
        assert_eq!(
            unix_url("unixgram", Path::new("/a/100%#?.sock")),
            "unixgram:///a/100%25%23%3F.sock"
        );
    }

    #[test]
    fn a_comma_or_quote_in_the_path_is_refused() {
        assert!(VmLayout::new(Path::new("/Users/sam"), 501)
            .check_vfkit_safe()
            .is_ok());
        assert!(VmLayout::new(Path::new("/Users/a,b"), 501)
            .check_vfkit_safe()
            .is_err());
        assert!(VmLayout::new(Path::new("/Users/a\"b"), 501)
            .check_vfkit_safe()
            .is_err());
    }

    #[test]
    fn private_dir_is_created_0700_and_tightened() {
        let base = scratch_dir("private");
        let dir = base.join("run");
        ensure_private_dir(&dir, uid()).unwrap();
        assert_eq!(fs::metadata(&dir).unwrap().mode() & 0o777, 0o700);
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
        ensure_private_dir(&dir, uid()).unwrap();
        assert_eq!(fs::metadata(&dir).unwrap().mode() & 0o777, 0o700);
    }

    #[test]
    fn private_dir_refuses_a_symlink_or_someone_else() {
        let base = scratch_dir("private-link");
        fs::create_dir(base.join("real")).unwrap();
        symlink(base.join("real"), base.join("link")).unwrap();
        assert!(ensure_private_dir(&base.join("link"), uid()).is_err());
        assert!(ensure_private_dir(&base.join("real"), uid() + 1).is_err());
    }

    #[test]
    fn rotate_keeps_one_previous_log() {
        let base = scratch_dir("rotate");
        let log = base.join("console.log");
        fs::write(&log, "first").unwrap();
        rotate_log(&log).unwrap();
        assert!(!log.exists());
        assert_eq!(
            fs::read_to_string(base.join("console.1.log")).unwrap(),
            "first"
        );
        rotate_log(&log).unwrap(); // nothing to rotate is fine
    }
}
