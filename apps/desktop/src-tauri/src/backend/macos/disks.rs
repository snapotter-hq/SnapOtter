//! The VM's disks on the Mac: sparse `data.img` and `swap.img`, the ext4
//! signature that decides first-boot formatting, the launch-env disk, and the
//! runtime's three images unpacked from their verified zstd downloads. APFS
//! keeps files sparse, so a 256 GiB data.img costs what the guest has written.
//!
//! Errors carry the core's codes (`ExtractError`, the same as the Linux
//! install) so the adapter maps them to `BackendError` unchanged.

use crate::backend::VerifiedArtifact;
use crate::extract::{is_disk_full, remove_tree, zstd_reader, ExtractError};
use crate::manifest::Role;
use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

pub const GIB: u64 = 1 << 30;
pub const DATA_IMG_BYTES: u64 = 256 * GIB;
/// The guest's disks.sh only runs mkswap on a disk of at most 4 GiB.
pub const SWAP_IMG_BYTES: u64 = 2 * GIB;
// disks.sh swap_disk_ok: more than 0 and at most 8388608 512-byte sectors.
const _: () = assert!(SWAP_IMG_BYTES > 0 && SWAP_IMG_BYTES / 512 <= 8_388_608);
/// The launch-env disk: KEY=VALUE lines, then NUL bytes to 1 MiB (Plan 2's
/// guest contract, read by launch-env.sh).
pub const ENV_DISK_BYTES: usize = 1 << 20;
/// Written last into a runtime folder, so a folder without it is never used.
pub const INSTALLED_MARKER: &str = ".installed";
/// ext4 allocates in 4 KiB blocks; 64 KiB keeps most holes and few syscalls.
const BLOCK: usize = 64 * 1024;
/// How often install progress is reported (and a stop noticed), in bytes.
const REPORT_EVERY: u64 = 8 * 1024 * 1024;
/// Keys launch-env.sh refuses outright (its `PATH | IFS | LD_PRELOAD |
/// LD_LIBRARY_PATH` case).
const GUEST_REFUSED_KEYS: [&str; 4] = ["PATH", "IFS", "LD_PRELOAD", "LD_LIBRARY_PATH"];

fn err(code: &'static str, detail: impl Into<String>) -> ExtractError {
    ExtractError {
        code,
        detail: detail.into(),
    }
}

fn io_err(context: &str) -> impl Fn(io::Error) -> ExtractError + '_ {
    move |e| {
        err(
            if is_disk_full(&e) {
                "disk_full"
            } else {
                "extract_failed"
            },
            format!("{context}: {e}"),
        )
    }
}

/// Creates `path` as a sparse file of `size` bytes, mode 0600, when it's
/// missing and returns true. An existing file is never touched: data.img is
/// the library.
pub fn ensure_sparse_file(path: &Path, size: u64) -> io::Result<bool> {
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)
    {
        Ok(file) => {
            if let Err(e) = file.set_len(size).and_then(|()| file.sync_all()) {
                let _ = fs::remove_file(path);
                return Err(e);
            }
            Ok(true)
        }
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Ok(false),
        Err(e) => Err(e),
    }
}

/// swap.img holds nothing worth keeping (the guest runs mkswap at every boot),
/// so a wrong size or type is fixed by starting over.
pub fn ensure_swap_file(path: &Path) -> io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && meta.len() == SWAP_IMG_BYTES => return Ok(()),
        Ok(meta) if meta.is_dir() => {
            return Err(io::Error::other(format!(
                "{} is a directory",
                path.display()
            )))
        }
        Ok(_) => fs::remove_file(path)?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    ensure_sparse_file(path, SWAP_IMG_BYTES).map(|_| ())
}

pub fn allocated_bytes(path: &Path) -> io::Result<u64> {
    Ok(fs::metadata(path)?.blocks() * 512)
}

/// Whether `path` holds an ext2/3/4 filesystem: the superblock's magic, 0xEF53
/// little-endian, at byte 1024 + 56. A missing or short file has none.
pub fn has_ext4_signature(path: &Path) -> io::Result<bool> {
    let mut f = match fs::File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e),
    };
    let mut magic = [0u8; 2];
    f.seek(SeekFrom::Start(1080))?;
    match f.read_exact(&mut magic) {
        Ok(()) => Ok(magic == [0x53, 0xEF]),
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => Ok(false),
        Err(e) => Err(e),
    }
}

/// Whether this boot passes snapotter.format_data=1 (plan decision 6). Read
/// from the disk itself, not a marker file, so a crash between creating
/// data.img and the first format can't strand it. The guest still runs
/// blkid -p and formats only a disk with no signature at all.
pub fn needs_format(data_img: &Path) -> io::Result<bool> {
    has_ext4_signature(data_img).map(|has| !has)
}

fn valid_env_key(key: &str) -> bool {
    let b = key.as_bytes();
    !b.is_empty()
        && (b[0].is_ascii_uppercase() || b[0] == b'_')
        && b.iter()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || *c == b'_')
}

/// Refuses anything launch-env.sh would refuse (it fails the boot closed), so
/// the mistake shows on the Mac. This is the one copy of the guest's rules;
/// control::guest_env checks through it too. Errors name keys, never values:
/// one is the token.
pub fn check_launch_env(env: &BTreeMap<String, String>) -> Result<(), ExtractError> {
    let invalid = |detail: String| err("launch_env_invalid", detail);
    if env.is_empty() {
        return Err(invalid("the launch environment is empty".into()));
    }
    for (key, value) in env {
        if !valid_env_key(key) || GUEST_REFUSED_KEYS.contains(&key.as_str()) {
            return Err(invalid(format!("the VM refuses the variable '{key}'")));
        }
        if value.contains(['\n', '\r', '\0']) {
            return Err(invalid(format!("{key} holds a newline or a NUL")));
        }
    }
    Ok(())
}

/// The bytes of env.img: sorted KEY=VALUE lines, then NUL to 1 MiB.
pub fn env_disk_image(env: &BTreeMap<String, String>) -> Result<Vec<u8>, ExtractError> {
    check_launch_env(env)?;
    let mut image = Vec::with_capacity(ENV_DISK_BYTES);
    for (key, value) in env {
        image.extend_from_slice(key.as_bytes());
        image.push(b'=');
        image.extend_from_slice(value.as_bytes());
        image.push(b'\n');
    }
    if image.len() >= ENV_DISK_BYTES {
        return Err(err(
            "launch_env_invalid",
            format!("the launch environment is larger than its {ENV_DISK_BYTES}-byte disk"),
        ));
    }
    image.resize(ENV_DISK_BYTES, 0);
    Ok(image)
}

/// Writes env.img, mode 0600 because it holds the session token. The image
/// goes to a new file beside it and is renamed over, so a symlink or a
/// looser file already at `path` is replaced, never written through.
pub fn write_env_disk(path: &Path, env: &BTreeMap<String, String>) -> Result<(), ExtractError> {
    let image = env_disk_image(env)?;
    let tmp = sibling(path, ".tmp");
    let _ = fs::remove_file(&tmp);
    let result = (|| -> io::Result<()> {
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&tmp)?;
        // create_new's mode passes through the umask, which only removes bits;
        // set it outright so the file is exactly 0600.
        f.set_permissions(fs::Permissions::from_mode(0o600))?;
        f.write_all(&image)?;
        f.sync_all()?;
        fs::rename(&tmp, path)
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&tmp);
        return Err(io_err("writing the launch env disk")(e));
    }
    Ok(())
}

/// `path` with `suffix` appended to its file name. Not with_extension:
/// version folders like "0.0.0-r2" already have dots in them.
fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(suffix);
    path.with_file_name(name)
}

fn read_block(reader: &mut impl Read, buf: &mut [u8]) -> io::Result<usize> {
    let mut filled = 0;
    while filled < buf.len() {
        match reader.read(&mut buf[filled..]) {
            Ok(0) => break,
            Ok(n) => filled += n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    Ok(filled)
}

/// Decompresses one verified artifact (a zstd stream, made with
/// --long=27) to `dest`, read-only. With `sparse`, all-zero blocks become
/// holes: A2's rootfs is 5.26 GB apparent and 3.8 GiB allocated (APFS fills
/// holes under 16 MiB, so only the long zero runs stay free). The size must
/// match the manifest's `unpacked_size` exactly. `progress` gets the
/// decompressed bytes so far every few MiB and at the end; returning false
/// stops with `cancelled`. On any error nothing is left at `dest` or beside it.
pub fn decompress_artifact(
    src: &Path,
    dest: &Path,
    expected_size: u64,
    sparse: bool,
    progress: &mut dyn FnMut(u64) -> bool,
) -> Result<(), ExtractError> {
    let partial = sibling(dest, ".partial");
    let _ = fs::remove_file(&partial);
    let result = unpack_to(src, &partial, expected_size, sparse, progress).and_then(|()| {
        fs::set_permissions(&partial, fs::Permissions::from_mode(0o444))
            .and_then(|()| fs::rename(&partial, dest))
            .map_err(io_err("finishing the unpacked image"))
    });
    if result.is_err() {
        let _ = fs::remove_file(&partial);
    }
    result
}

fn unpack_to(
    src: &Path,
    out_path: &Path,
    expected_size: u64,
    sparse: bool,
    progress: &mut dyn FnMut(u64) -> bool,
) -> Result<(), ExtractError> {
    let name = src.file_name().unwrap_or_default().to_string_lossy();
    let input = fs::File::open(src).map_err(io_err(&format!("opening {name}")))?;
    let mut decoder = zstd_reader(input).map_err(io_err(&format!("reading {name}")))?;
    let mut out = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(out_path)
        .map_err(io_err("creating the image file"))?;
    let write_failed = io_err("writing the image file");
    let mut buf = vec![0u8; BLOCK];
    let mut total: u64 = 0;
    let mut last_report: u64 = 0;
    loop {
        let n = read_block(&mut decoder, &mut buf)
            .map_err(|e| err("extract_failed", format!("decompressing {name}: {e}")))?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > expected_size {
            return Err(err(
                "extract_failed",
                format!("{name} unpacks to more than the manifest's {expected_size} bytes"),
            ));
        }
        if sparse && buf[..n].iter().all(|b| *b == 0) {
            out.seek(SeekFrom::Current(n as i64))
                .map_err(&write_failed)?;
        } else {
            out.write_all(&buf[..n]).map_err(&write_failed)?;
        }
        if total - last_report >= REPORT_EVERY && total != expected_size {
            last_report = total;
            if !progress(total) {
                return Err(err("cancelled", "the shell is quitting"));
            }
        }
    }
    if total != expected_size {
        return Err(err(
            "extract_failed",
            format!("{name} unpacks to {total} bytes, the manifest says {expected_size}"),
        ));
    }
    // A trailing hole: the seeks above don't extend the file.
    out.set_len(total).map_err(&write_failed)?;
    out.sync_all().map_err(&write_failed)?;
    if !progress(total) {
        return Err(err("cancelled", "the shell is quitting"));
    }
    Ok(())
}

/// The file each macOS artifact becomes, and whether it's unpacked sparse.
fn image_file(role: Role) -> Option<(&'static str, bool)> {
    match role {
        Role::RootfsExt4 => Some(("rootfs.img", true)),
        Role::Kernel => Some(("kernel", false)),
        Role::Initrd => Some(("initrd", false)),
        Role::RootfsTar | Role::RootfsVhdx => None,
    }
}

/// Unpacks the three verified macOS artifacts into `runtime_dir`
/// (`vm/runtimes/<version>`). The folder appears whole, with
/// [`INSTALLED_MARKER`], or not at all: an older copy is replaced only once
/// the new one is complete, and any error, a cancel included, removes the
/// partial folder. `progress(done, total)` follows Plan 3's install_runtime
/// contract: decompressed bytes against the sum of `unpacked_size`, and false
/// stops the install with `cancelled`.
pub fn install_images(
    runtime_dir: &Path,
    files: &[VerifiedArtifact<'_>],
    progress: &mut dyn FnMut(u64, u64) -> bool,
) -> Result<(), ExtractError> {
    let mut roles: Vec<Role> = files.iter().map(|f| f.artifact.role).collect();
    roles.sort();
    let mut wanted = crate::manifest::Platform::MacosArm64.roles().to_vec();
    wanted.sort();
    if roles != wanted {
        return Err(err(
            "manifest_invalid",
            format!("macOS needs rootfs-ext4, kernel and initrd, got {roles:?}"),
        ));
    }
    let parent = runtime_dir
        .parent()
        .ok_or_else(|| err("extract_failed", "the runtime folder has no parent"))?;
    fs::create_dir_all(parent).map_err(io_err("creating the runtimes folder"))?;
    let partial = sibling(runtime_dir, ".partial");
    remove_tree(&partial).map_err(io_err("clearing an old partial install"))?;
    let result = (|| {
        fs::create_dir(&partial).map_err(io_err("creating the partial install"))?;
        let total: u64 = files.iter().map(|f| f.artifact.unpacked_size).sum();
        let mut base = 0u64;
        for file in files {
            let Some((name, sparse)) = image_file(file.artifact.role) else {
                unreachable!("the role set was checked above");
            };
            decompress_artifact(
                file.path,
                &partial.join(name),
                file.artifact.unpacked_size,
                sparse,
                &mut |n| progress(base + n, total),
            )?;
            base += file.artifact.unpacked_size;
        }
        fs::write(partial.join(INSTALLED_MARKER), b"").map_err(io_err("marking the install"))?;
        remove_tree(runtime_dir).map_err(io_err("removing the older copy"))?;
        fs::rename(&partial, runtime_dir).map_err(io_err("moving the install into place"))
    })();
    if result.is_err() {
        let _ = remove_tree(&partial);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::macos::scratch_dir;
    use crate::manifest::{Artifact, Platform};
    use std::collections::BTreeMap;
    use std::os::unix::fs::MetadataExt;

    #[test]
    fn a_new_disk_is_sparse_and_an_existing_one_is_left_alone() {
        let dir = scratch_dir("disks-sparse");
        let img = dir.join("data.img");
        assert!(ensure_sparse_file(&img, 8 * GIB).unwrap());
        assert_eq!(fs::metadata(&img).unwrap().len(), 8 * GIB);
        assert!(allocated_bytes(&img).unwrap() < 1 << 20);
        assert_eq!(fs::metadata(&img).unwrap().mode() & 0o777, 0o600);
        fs::OpenOptions::new()
            .write(true)
            .open(&img)
            .unwrap()
            .write_all(b"library")
            .unwrap();
        assert!(!ensure_sparse_file(&img, 8 * GIB).unwrap());
        assert_eq!(&fs::read(&img).unwrap()[..7], b"library");
    }

    #[test]
    fn the_real_data_disk_size_stays_sparse() {
        let dir = scratch_dir("disks-256g");
        let img = dir.join("data.img");
        assert!(ensure_sparse_file(&img, DATA_IMG_BYTES).unwrap());
        assert_eq!(fs::metadata(&img).unwrap().len(), DATA_IMG_BYTES);
        assert!(allocated_bytes(&img).unwrap() < 1 << 20);
    }

    #[test]
    fn an_ext4_superblock_decides_formatting() {
        let dir = scratch_dir("disks-ext4");
        let img = dir.join("data.img");
        ensure_sparse_file(&img, 8 << 20).unwrap();
        assert!(
            !has_ext4_signature(&img).unwrap(),
            "a new disk has no filesystem"
        );
        assert!(needs_format(&img).unwrap());
        let mut f = fs::OpenOptions::new().write(true).open(&img).unwrap();
        f.seek(SeekFrom::Start(1080)).unwrap();
        f.write_all(&[0x53, 0xEF]).unwrap();
        assert!(has_ext4_signature(&img).unwrap());
        assert!(!needs_format(&img).unwrap());
        assert!(!has_ext4_signature(&dir.join("missing.img")).unwrap());
        let short = dir.join("short.img");
        fs::write(&short, [0u8; 100]).unwrap();
        assert!(!has_ext4_signature(&short).unwrap());
    }

    #[test]
    fn a_swap_disk_of_the_wrong_size_is_replaced() {
        let dir = scratch_dir("disks-swap");
        let swap = dir.join("swap.img");
        ensure_sparse_file(&swap, GIB).unwrap();
        ensure_swap_file(&swap).unwrap();
        assert_eq!(fs::metadata(&swap).unwrap().len(), SWAP_IMG_BYTES);
        assert_eq!(fs::metadata(&swap).unwrap().mode() & 0o777, 0o600);
        assert!(allocated_bytes(&swap).unwrap() < 1 << 20);
        ensure_swap_file(&dir.join("new-swap.img")).unwrap();
        assert_eq!(
            fs::metadata(dir.join("new-swap.img")).unwrap().len(),
            SWAP_IMG_BYTES
        );
    }

    fn env() -> BTreeMap<String, String> {
        [
            ("SNAPOTTER_DESKTOP", "1"),
            ("SNAPOTTER_DESKTOP_TOKEN", "t0ken with spaces $HOME `x`"),
            ("AUTH_ENABLED", "false"),
            ("PORT", "1349"),
            ("WORKSPACE_PATH", "/data/workspace"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
    }

    #[test]
    fn the_env_disk_is_one_mib_of_sorted_lines_then_nul() {
        let image = env_disk_image(&env()).unwrap();
        assert_eq!(image.len(), ENV_DISK_BYTES);
        let text_end = image.iter().position(|b| *b == 0).unwrap();
        let text = std::str::from_utf8(&image[..text_end]).unwrap();
        assert!(
            text.starts_with("AUTH_ENABLED=false\nPORT=1349\n"),
            "{text}"
        );
        assert!(text.ends_with("WORKSPACE_PATH=/data/workspace\n"));
        assert!(image[text_end..].iter().all(|b| *b == 0));
    }

    #[test]
    fn the_env_disk_refuses_what_the_guest_would_refuse() {
        for key in [
            "PATH",
            "IFS",
            "LD_PRELOAD",
            "LD_LIBRARY_PATH",
            "lower",
            "1X",
            "A-B",
            "",
        ] {
            let mut e = env();
            e.insert(key.into(), "x".into());
            let err = env_disk_image(&e).unwrap_err();
            assert_eq!(err.code, "launch_env_invalid");
            assert!(err.detail.contains(key), "{}", err.detail);
        }
        let mut e = env();
        e.insert("AUTH_ENABLED".into(), "secret\nvalue".into());
        let err = env_disk_image(&e).unwrap_err();
        assert!(!err.detail.contains("secret"), "errors never carry a value");
        e.insert("AUTH_ENABLED".into(), "nul\0value".into());
        assert!(env_disk_image(&e).is_err());
        e.insert("AUTH_ENABLED".into(), "cr\rvalue".into());
        assert!(env_disk_image(&e).is_err());
        assert!(
            env_disk_image(&BTreeMap::new()).is_err(),
            "the guest refuses an empty disk"
        );
        let mut big = env();
        big.insert("BIG".into(), "x".repeat(ENV_DISK_BYTES));
        assert!(env_disk_image(&big).is_err());
    }

    #[test]
    fn the_env_disk_file_is_private_and_replaced_whole() {
        let dir = scratch_dir("disks-envfile");
        let img = dir.join("env.img");
        fs::write(&img, b"old").unwrap();
        fs::set_permissions(&img, fs::Permissions::from_mode(0o644)).unwrap();
        write_env_disk(&img, &env()).unwrap();
        let meta = fs::metadata(&img).unwrap();
        assert_eq!(meta.mode() & 0o777, 0o600);
        assert_eq!(meta.len(), ENV_DISK_BYTES as u64);
        assert_eq!(fs::read(&img).unwrap(), env_disk_image(&env()).unwrap());
        let leftovers: Vec<_> = fs::read_dir(&dir).unwrap().collect();
        assert_eq!(leftovers.len(), 1, "no temp file left beside env.img");
    }

    #[test]
    fn the_env_disk_never_writes_through_a_symlink() {
        let dir = scratch_dir("disks-envlink");
        let target = dir.join("elsewhere");
        fs::write(&target, b"keep").unwrap();
        std::os::unix::fs::symlink(&target, dir.join("env.img")).unwrap();
        write_env_disk(&dir.join("env.img"), &env()).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"keep");
        assert!(!fs::symlink_metadata(dir.join("env.img"))
            .unwrap()
            .file_type()
            .is_symlink());
    }

    #[test]
    fn a_bad_env_leaves_no_disk_behind() {
        let dir = scratch_dir("disks-envbad");
        let mut e = env();
        e.insert("PATH".into(), "/evil".into());
        assert!(write_env_disk(&dir.join("env.img"), &e).is_err());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
    }

    /// load_launch_env from feat/desktop-runtime's
    /// docker/desktop/overlay/macos-arm64/opt/snapotter-vm/launch-env.sh,
    /// verbatim, with the fail and say vm-init.sh gives it.
    const GUEST_LOAD_LAUNCH_ENV: &str = r#"
fail() { printf 'FAIL %s\n' "$*"; exit 3; }
say() { :; }
load_launch_env() {
  envtext=$(tr -d '\000' < "$1") || fail "read launch env disk"
  count=0
  while IFS= read -r line; do
    case $line in
      '') continue ;;
      [A-Z_]*=*) ;;
      *) fail "launch env line $((count + 1)) is not KEY=VALUE" ;;
    esac
    key=${line%%=*}
    case $key in
      *[!A-Z0-9_]*) fail "launch env key on line $((count + 1)) is not [A-Z0-9_]" ;;
      PATH | IFS | LD_PRELOAD | LD_LIBRARY_PATH) fail "launch env may not set $key" ;;
    esac
    export "$line"
    count=$((count + 1))
  done << EOT
$envtext
EOT
  [ "$count" -gt 0 ] || fail "launch env disk is empty"
  say "launch env: $count variables"
}
load_launch_env "$1"
printf '%s|%s|%s|%s' "$count" "$PORT" "$SNAPOTTER_DESKTOP_TOKEN" "$WORKSPACE_PATH"
"#;

    #[test]
    fn the_refused_keys_are_the_guests() {
        // The fixture above stands in for launch-env.sh; check it against the
        // real file whenever this tree carries the guest overlay (it lands on
        // feat/desktop-runtime first).
        let refused = format!("      {}) fail", GUEST_REFUSED_KEYS.join(" | "));
        assert!(GUEST_LOAD_LAUNCH_ENV.contains(&refused));
        let real = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../docker/desktop/overlay/macos-arm64/opt/snapotter-vm/launch-env.sh");
        match fs::read_to_string(&real) {
            Ok(text) => assert!(
                text.contains(&refused),
                "launch-env.sh changed its refused keys"
            ),
            Err(_) => eprintln!("skipped: {} is not in this tree", real.display()),
        }
    }

    #[test]
    fn the_guests_loader_reads_back_what_was_written() {
        let dir = scratch_dir("disks-envguest");
        let img = dir.join("env.img");
        write_env_disk(&img, &env()).unwrap();
        let out = std::process::Command::new("sh")
            .arg("-c")
            .arg(GUEST_LOAD_LAUNCH_ENV)
            .arg("sh")
            .arg(&img)
            .output()
            .unwrap();
        assert_eq!(
            String::from_utf8_lossy(&out.stdout),
            "5|1349|t0ken with spaces $HOME `x`|/data/workspace"
        );
        assert!(out.status.success());
    }

    fn sample() -> Vec<u8> {
        let mut data: Vec<u8> = (0..(1 << 20)).map(|i| (i % 251 + 1) as u8).collect();
        // APFS fills any hole under 16 MiB (measured on macOS 26), so the
        // zero runs are bigger than that.
        data.extend(std::iter::repeat_n(0u8, 32 << 20));
        data.extend((0..(1 << 20)).map(|i| (i % 241 + 1) as u8));
        data.extend(std::iter::repeat_n(0u8, 20 << 20));
        data
    }

    fn zst(dir: &Path, name: &str, data: &[u8]) -> PathBuf {
        let path = dir.join(name);
        fs::write(&path, zstd::encode_all(data, 3).unwrap()).unwrap();
        path
    }

    #[test]
    fn decompresses_sparse_read_only_and_exact() {
        let dir = scratch_dir("disks-zst");
        let data = sample();
        let src = zst(&dir, "rootfs.img.zst", &data);
        let dest = dir.join("rootfs.img");
        let mut last = 0;
        decompress_artifact(&src, &dest, data.len() as u64, true, &mut |n| {
            last = n;
            true
        })
        .unwrap();
        assert_eq!(last, data.len() as u64);
        assert_eq!(fs::read(&dest).unwrap(), data);
        assert!(
            allocated_bytes(&dest).unwrap() < 4 << 20,
            "the zero runs should be holes"
        );
        assert_eq!(fs::metadata(&dest).unwrap().mode() & 0o777, 0o444);
        assert!(!dir.join("rootfs.img.partial").exists());
    }

    #[test]
    fn decompresses_a_stream_at_the_largest_allowed_window() {
        let dir = scratch_dir("disks-long");
        let data = sample();
        let mut enc = zstd::stream::Encoder::new(Vec::new(), 3).unwrap();
        enc.long_distance_matching(true).unwrap();
        enc.window_log(crate::extract::MAX_WINDOW_LOG).unwrap();
        enc.write_all(&data).unwrap();
        let src = dir.join("kernel.zst");
        fs::write(&src, enc.finish().unwrap()).unwrap();
        let dest = dir.join("kernel");
        decompress_artifact(&src, &dest, data.len() as u64, false, &mut |_| true).unwrap();
        assert_eq!(fs::read(&dest).unwrap(), data);
    }

    #[test]
    fn a_size_mismatch_leaves_nothing_behind() {
        let dir = scratch_dir("disks-zst-bad");
        let data = sample();
        let src = zst(&dir, "kernel.zst", &data);
        let dest = dir.join("kernel");
        for size in [data.len() as u64 - 1, data.len() as u64 + 1] {
            let err = decompress_artifact(&src, &dest, size, false, &mut |_| true).unwrap_err();
            assert_eq!(err.code, "extract_failed");
        }
        assert!(!dest.exists());
        assert!(!dir.join("kernel.partial").exists());
    }

    #[test]
    fn a_stop_from_progress_is_cancelled_and_leaves_nothing_behind() {
        let dir = scratch_dir("disks-zst-cancel");
        let data = sample();
        let src = zst(&dir, "rootfs.img.zst", &data);
        let dest = dir.join("rootfs.img");
        let mut calls = 0;
        let err = decompress_artifact(&src, &dest, data.len() as u64, true, &mut |_| {
            calls += 1;
            false
        })
        .unwrap_err();
        assert_eq!(err.code, "cancelled");
        assert_eq!(calls, 1, "nothing more is read after a stop");
        assert!(!dest.exists());
        assert!(!dir.join("rootfs.img.partial").exists());
    }

    fn artifact(role: Role, unpacked_size: u64) -> Artifact {
        Artifact {
            platform: Platform::MacosArm64,
            role,
            file: crate::manifest::artifact_file("0.0.0-r2", Platform::MacosArm64, role),
            size: 0,
            sha256: String::new(),
            unpacked_size,
            installed_bytes: unpacked_size,
            image_digest: String::new(),
            fs_uuid: None,
            unpacked_sha256: None,
        }
    }

    struct Fixture {
        dir: PathBuf,
        artifacts: Vec<(Artifact, PathBuf)>,
        datas: [Vec<u8>; 3],
    }

    fn fixture(name: &str) -> Fixture {
        let dir = scratch_dir(name);
        let datas = [
            sample(),
            b"kernel bytes".repeat(1000),
            b"initrd".repeat(5000),
        ];
        let roles = [Role::RootfsExt4, Role::Kernel, Role::Initrd];
        let artifacts = roles
            .iter()
            .zip(&datas)
            .map(|(role, data)| {
                let path = zst(&dir, &format!("{role:?}.zst"), data);
                (artifact(*role, data.len() as u64), path)
            })
            .collect();
        Fixture {
            dir,
            artifacts,
            datas,
        }
    }

    fn verified(f: &Fixture) -> Vec<VerifiedArtifact<'_>> {
        f.artifacts
            .iter()
            .map(|(artifact, path)| VerifiedArtifact {
                artifact,
                path: path.as_path(),
            })
            .collect()
    }

    #[test]
    fn install_unpacks_the_three_images_into_one_folder() {
        let f = fixture("disks-install");
        let runtimes = f.dir.join("runtimes");
        let target = runtimes.join("0.0.0-r2");
        let total: u64 = f.datas.iter().map(|d| d.len() as u64).sum();
        let mut seen = Vec::new();
        install_images(&target, &verified(&f), &mut |done, t| {
            seen.push((done, t));
            true
        })
        .unwrap();
        assert_eq!(fs::read(target.join("rootfs.img")).unwrap(), f.datas[0]);
        assert_eq!(fs::read(target.join("kernel")).unwrap(), f.datas[1]);
        assert_eq!(fs::read(target.join("initrd")).unwrap(), f.datas[2]);
        assert!(target.join(INSTALLED_MARKER).exists());
        assert!(allocated_bytes(&target.join("rootfs.img")).unwrap() < 4 << 20);
        assert_eq!(seen.last(), Some(&(total, total)));
        assert!(seen.iter().all(|(_, t)| *t == total));
        assert!(seen.windows(2).all(|w| w[0].0 <= w[1].0));
        assert_eq!(
            fs::read_dir(&runtimes).unwrap().count(),
            1,
            "no partial folder left"
        );
    }

    #[test]
    fn install_replaces_an_older_copy_of_the_same_version() {
        let f = fixture("disks-reinstall");
        let target = f.dir.join("runtimes/0.0.0-r2");
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("stale"), b"x").unwrap();
        install_images(&target, &verified(&f), &mut |_, _| true).unwrap();
        assert!(!target.join("stale").exists());
        assert!(target.join(INSTALLED_MARKER).exists());
    }

    #[test]
    fn a_cancelled_install_leaves_no_files() {
        for stop_after in [1usize, 3, 1000] {
            let f = fixture("disks-install-cancel");
            let runtimes = f.dir.join("runtimes");
            let target = runtimes.join("0.0.0-r2");
            let mut calls = 0usize;
            let result = install_images(&target, &verified(&f), &mut |_, _| {
                calls += 1;
                calls < stop_after
            });
            if stop_after == 1000 {
                // More calls than the install makes: it finished.
                result.unwrap();
                continue;
            }
            assert_eq!(result.unwrap_err().code, "cancelled");
            assert!(!target.exists());
            assert_eq!(fs::read_dir(&runtimes).unwrap().count(), 0);
        }
    }

    #[test]
    fn a_stop_on_the_last_report_still_cancels() {
        let f = fixture("disks-install-last");
        let target = f.dir.join("runtimes/0.0.0-r2");
        let total: u64 = f.datas.iter().map(|d| d.len() as u64).sum();
        let err = install_images(&target, &verified(&f), &mut |done, _| done < total).unwrap_err();
        assert_eq!(err.code, "cancelled");
        assert!(!target.exists());
    }

    #[test]
    fn a_full_or_quota_disk_error_is_tagged_disk_full() {
        for error in [
            io::Error::from(io::ErrorKind::StorageFull),
            io::Error::from(io::ErrorKind::QuotaExceeded),
            io::Error::from_raw_os_error(libc::ENOSPC),
            io::Error::from_raw_os_error(libc::EDQUOT),
        ] {
            let tagged = io_err("writing the image file")(error);
            assert_eq!(tagged.code, "disk_full");
            assert!(tagged.detail.contains("writing the image file"));
        }
        let other = io_err("writing the image file")(io::Error::from_raw_os_error(5));
        assert_eq!(other.code, "extract_failed");
    }

    #[test]
    fn install_refuses_a_wrong_artifact_set() {
        let f = fixture("disks-install-roles");
        let all = verified(&f);
        let target = f.dir.join("runtimes/0.0.0-r2");
        let err = install_images(&target, &all[..2], &mut |_, _| true).unwrap_err();
        assert_eq!(err.code, "manifest_invalid");
        let tar = artifact(Role::RootfsTar, 1);
        let mut with_tar = verified(&f);
        with_tar.push(VerifiedArtifact {
            artifact: &tar,
            path: &f.artifacts[0].1,
        });
        assert_eq!(
            install_images(&target, &with_tar, &mut |_, _| true)
                .unwrap_err()
                .code,
            "manifest_invalid"
        );
        assert!(!target.exists());
    }

    #[test]
    fn a_corrupt_image_fails_the_install_and_leaves_no_files() {
        let mut f = fixture("disks-install-corrupt");
        fs::write(&f.artifacts[1].1, b"not zstd").unwrap();
        f.artifacts[1].0.unpacked_size = 5;
        let target = f.dir.join("runtimes/0.0.0-r2");
        let err = install_images(&target, &verified(&f), &mut |_, _| true).unwrap_err();
        assert_eq!(err.code, "extract_failed");
        assert!(!target.exists());
        assert_eq!(fs::read_dir(f.dir.join("runtimes")).unwrap().count(), 0);
    }
}
