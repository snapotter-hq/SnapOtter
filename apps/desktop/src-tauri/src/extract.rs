//! zstd and tar extraction for the runtime archive. The decoder allows the
//! 128 MiB window `zstd -19 --long=27` builds use (docker/desktop/build-runtime.sh).
//! A frame that asks for more fails with "Frame requires too much memory"
//! instead of reserving that much memory, so a bigger window has to be a
//! deliberate change on both sides. Runtimes up to r6 used --long=31 (2 GiB)
//! and no longer install.
//!
//! The archive is signature-checked before it gets here, but extraction still
//! assumes a hostile tar: it runs as the user, next to the user's own files.

use std::fs::{self, File};
use std::io::{self, BufReader, Read};
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtractError {
    /// unsupported_entry, extract_failed, disk_full, cancelled.
    pub code: &'static str,
    pub detail: String,
}

fn xerr(code: &'static str, detail: impl Into<String>) -> ExtractError {
    ExtractError {
        code,
        detail: detail.into(),
    }
}

/// Raw OS error numbers so the Windows build compiles without the Unix-only
/// `libc` dependency. ENOSPC is 28 on Unix; EDQUOT is 69 on macOS and 122 on
/// Linux. On Windows the ErrorKind check catches ERROR_DISK_FULL (112).
pub(crate) const ENOSPC: i32 = 28;
#[cfg(unix)]
pub(crate) const EDQUOT: i32 = if cfg!(target_os = "macos") { 69 } else { 122 };

/// True when an I/O error means the filesystem is out of space or a quota.
/// The tar crate rewraps errors with context, which keeps the kind but drops
/// the raw OS code, so the kind check is what still sees StorageFull and
/// QuotaExceeded. Raw ENOSPC covers older std; raw EDQUOT covers Linux 122
/// and macOS 69. Windows ERROR_DISK_FULL (112) is not mapped here: Windows
/// does not call extract_rootfs_tar_zst, and 112 is EHOSTDOWN on Linux.
pub(crate) fn is_disk_full(e: &io::Error) -> bool {
    if matches!(
        e.kind(),
        io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded
    ) {
        return true;
    }
    if e.raw_os_error() == Some(ENOSPC) {
        return true;
    }
    #[cfg(unix)]
    if e.raw_os_error() == Some(EDQUOT) {
        return true;
    }
    false
}

fn from_io(e: io::Error) -> ExtractError {
    xerr(
        if is_disk_full(&e) {
            "disk_full"
        } else {
            "extract_failed"
        },
        e.to_string(),
    )
}

/// log2 of the largest zstd window the shell will decode. The decoder holds a
/// buffer this big for as long as it lives, so the cap is also the extractor's
/// worst-case memory (2 GiB at 31, 128 MiB at 27).
pub const MAX_WINDOW_LOG: u32 = 27;

/// A zstd decoder for runtime artifacts. Windows (Plan 5) streams its output
/// into wsl.exe; Linux feeds it to the tar reader below.
pub fn zstd_reader<R: Read>(
    inner: R,
) -> io::Result<zstd::stream::read::Decoder<'static, BufReader<R>>> {
    let mut decoder = zstd::stream::read::Decoder::new(inner)?;
    decoder.window_log_max(MAX_WINDOW_LOG)?;
    Ok(decoder)
}

/// Counts decompressed bytes and fails the read once they pass `limit`, so a
/// stream that decompresses past the manifest's size stops there instead of
/// filling the disk. `report` returning false fails the read too (a quit).
struct Counting<R, F: FnMut(u64) -> bool> {
    inner: R,
    done: u64,
    limit: u64,
    last_report: u64,
    report: F,
}

impl<R: Read, F: FnMut(u64) -> bool> Read for Counting<R, F> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.inner.read(buf)?;
        let done = self.done + n as u64;
        if done > self.limit {
            return Err(io::Error::other(format!(
                "the archive unpacks to more than the manifest's {} bytes",
                self.limit
            )));
        }
        self.done = done;
        if n == 0 || self.done - self.last_report >= 8 * 1024 * 1024 {
            self.last_report = self.done;
            if !(self.report)(self.done) {
                return Err(io::Error::other("cancelled"));
            }
        }
        Ok(n)
    }
}

/// The entry's path inside the runtime, or None for a path that is absolute
/// or climbs out. The tar crate would strip a leading `/` and unpack the
/// entry inside anyway, but an image export never has one, and the caller's
/// `dest.join(path)` must never be handed an absolute path.
fn relative_inside(path: &Path) -> Option<PathBuf> {
    let mut rel = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::Normal(p) => rel.push(p),
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    Some(rel)
}

fn allowed(kind: tar::EntryType) -> bool {
    // Anything the tar crate doesn't recognise it writes as a regular file,
    // so the list is what an image export holds, not what to refuse.
    kind.is_file()
        || kind.is_dir()
        || kind.is_symlink()
        || kind.is_hard_link()
        || kind.is_pax_global_extensions()
}

/// Unpacks a verified `tar.zst` into `dest`, which must not exist yet.
/// `progress(done, total)` counts decompressed bytes against `total` (the
/// manifest's `unpacked_size`, the exact length of the decompressed stream);
/// returning false stops the extraction with `cancelled`.
/// Owners and set-id and sticky bits are dropped, directories always get
/// `u+rwx`, and device nodes, FIFOs and paths or links that leave `dest` are
/// refused. On error the caller removes the partial tree.
pub fn extract_rootfs_tar_zst(
    archive: &Path,
    dest: &Path,
    total: u64,
    progress: &mut dyn FnMut(u64, u64) -> bool,
) -> Result<(), ExtractError> {
    let cancelled = std::cell::Cell::new(false);
    let result = extract_inner(archive, dest, total, &mut |d, t| {
        let go_on = progress(d, t);
        cancelled.set(!go_on);
        go_on
    });
    match result {
        Err(_) if cancelled.get() => Err(xerr("cancelled", "the shell is quitting")),
        other => other,
    }
}

fn extract_inner(
    archive: &Path,
    dest: &Path,
    total: u64,
    progress: &mut dyn FnMut(u64, u64) -> bool,
) -> Result<(), ExtractError> {
    if fs::symlink_metadata(dest).is_ok() {
        return Err(xerr(
            "extract_failed",
            format!("{} already exists", dest.display()),
        ));
    }
    fs::create_dir_all(dest).map_err(from_io)?;
    let decoder = zstd_reader(File::open(archive).map_err(from_io)?).map_err(from_io)?;
    let counting = Counting {
        inner: decoder,
        done: 0,
        limit: total,
        last_report: 0,
        report: |d: u64| progress(d, total),
    };
    let mut tar = tar::Archive::new(counting);
    // preserve_permissions(false) keeps rwx bits and drops set-id and sticky.
    tar.set_preserve_permissions(false);
    tar.set_preserve_ownerships(false);
    tar.set_unpack_xattrs(false);
    tar.set_preserve_mtime(true);
    tar.set_overwrite(true);
    for entry in tar.entries().map_err(from_io)? {
        let mut entry = entry.map_err(from_io)?;
        let kind = entry.header().entry_type();
        let path = entry.path().map_err(from_io)?.into_owned();
        if !allowed(kind) {
            return Err(xerr("unsupported_entry", path.display().to_string()));
        }
        let Some(rel) = relative_inside(&path) else {
            return Err(xerr(
                "extract_failed",
                format!("{} is outside the runtime", path.display()),
            ));
        };
        // unpack_in refuses symlinked parents and hard link targets that
        // resolve outside `dest` with an error, and skips `..` with Ok(false).
        // Symlinks themselves are created as they are: the rootfs is full of
        // absolute ones that only make sense inside the sandbox.
        if !entry.unpack_in(dest).map_err(from_io)? {
            return Err(xerr(
                "extract_failed",
                format!("{} is outside the runtime", path.display()),
            ));
        }
        if kind.is_dir() {
            make_dir_owner_rwx(&dest.join(rel)).map_err(from_io)?;
        }
    }
    // Whatever follows the end-of-archive blocks still counts toward `total`.
    let mut counting = tar.into_inner();
    io::copy(&mut counting, &mut io::sink()).map_err(from_io)?;
    if counting.done != total {
        return Err(xerr(
            "extract_failed",
            format!(
                "the archive unpacks to {} bytes, the manifest says {total}",
                counting.done
            ),
        ));
    }
    // The reader holds the progress callback; release it first.
    drop(counting);
    progress(total, total);
    Ok(())
}

/// Adds `u+rwx` to a directory, never following a symlink to do it.
#[cfg(unix)]
fn make_dir_owner_rwx(path: &Path) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_dir() {
        return Ok(());
    }
    let mode = meta.permissions().mode();
    if mode & 0o700 != 0o700 {
        fs::set_permissions(path, fs::Permissions::from_mode(mode | 0o700))?;
    }
    Ok(())
}

#[cfg(not(unix))]
fn make_dir_owner_rwx(_path: &Path) -> io::Result<()> {
    Ok(())
}

/// Deletes a tree even where directories lack the owner's write bit. A
/// missing path is fine. Symlinks are removed, never followed.
pub fn remove_tree(path: &Path) -> io::Result<()> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
        Ok(m) if !m.is_dir() => return fs::remove_file(path),
        Ok(_) => {}
    }
    let mut stack: Vec<PathBuf> = vec![path.to_path_buf()];
    while let Some(dir) = stack.pop() {
        make_dir_owner_rwx(&dir)?;
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            if entry.file_type()?.is_dir() {
                stack.push(entry.path());
            }
        }
    }
    fs::remove_dir_all(path)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::{MetadataExt, PermissionsExt};

    fn header(path: &str, kind: tar::EntryType, mode: u32, size: u64) -> tar::Header {
        let mut h = tar::Header::new_gnu();
        h.set_path(path).unwrap();
        h.set_entry_type(kind);
        h.set_mode(mode);
        h.set_size(size);
        h.set_uid(0);
        h.set_gid(0);
        h.set_cksum();
        h
    }

    fn link_header(path: &str, kind: tar::EntryType, target: &str) -> tar::Header {
        let mut h = header(path, kind, 0o777, 0);
        h.set_link_name(target).unwrap();
        h.set_cksum();
        h
    }

    /// A header whose name is written raw, so `set_path`'s own checks can't
    /// stop a hostile name from reaching the archive.
    fn raw_header(name: &[u8], kind: tar::EntryType, size: u64) -> tar::Header {
        let mut h = tar::Header::new_gnu();
        h.as_gnu_mut().unwrap().name[..name.len()].copy_from_slice(name);
        h.set_entry_type(kind);
        h.set_mode(0o644);
        h.set_size(size);
        h.set_cksum();
        h
    }

    fn compress(dir: &tempfile::TempDir, tar_bytes: &[u8]) -> PathBuf {
        let path = dir.path().join("rt.tar.zst");
        fs::write(&path, zstd::encode_all(tar_bytes, 3).unwrap()).unwrap();
        path
    }

    fn archive(
        build: impl FnOnce(&mut tar::Builder<Vec<u8>>),
    ) -> (tempfile::TempDir, PathBuf, u64) {
        let mut b = tar::Builder::new(Vec::new());
        build(&mut b);
        let tar_bytes = b.into_inner().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let path = compress(&dir, &tar_bytes);
        (dir, path, tar_bytes.len() as u64)
    }

    fn extract(path: &Path, dest: &Path, total: u64) -> Result<(), ExtractError> {
        extract_rootfs_tar_zst(path, dest, total, &mut |_, _| true)
    }

    #[test]
    fn unpacks_a_runtime_dropping_setid_bits_and_keeping_symlinks() {
        let (dir, path, total) = archive(|b| {
            b.append(
                &header("./usr/", tar::EntryType::Directory, 0o555, 0),
                &[][..],
            )
            .unwrap();
            b.append(
                &header("./usr/bin/", tar::EntryType::Directory, 0o755, 0),
                &[][..],
            )
            .unwrap();
            b.append(
                &header("./usr/bin/su", tar::EntryType::Regular, 0o4755, 2),
                &b"#!"[..],
            )
            .unwrap();
            b.append(
                &link_header("./etc-link", tar::EntryType::Symlink, "/etc/passwd"),
                &[][..],
            )
            .unwrap();
        });
        let dest = dir.path().join("rt");
        let mut last = (0, 0);
        extract_rootfs_tar_zst(&path, &dest, total, &mut |d, t| {
            last = (d, t);
            true
        })
        .unwrap();
        let su = fs::metadata(dest.join("usr/bin/su")).unwrap();
        assert_eq!(su.permissions().mode() & 0o7777, 0o755);
        assert!(fs::metadata(dest.join("usr")).unwrap().permissions().mode() & 0o700 == 0o700);
        assert_eq!(
            fs::read_link(dest.join("etc-link")).unwrap(),
            PathBuf::from("/etc/passwd")
        );
        assert_eq!(last, (total, total));
        remove_tree(&dest).unwrap();
        assert!(!dest.exists());
    }

    #[test]
    fn setgid_and_sticky_bits_are_dropped_too() {
        let (dir, path, total) = archive(|b| {
            b.append(
                &header("tmp/", tar::EntryType::Directory, 0o1777, 0),
                &[][..],
            )
            .unwrap();
            b.append(
                &header("wall", tar::EntryType::Regular, 0o2755, 1),
                &b"x"[..],
            )
            .unwrap();
        });
        let dest = dir.path().join("rt");
        extract(&path, &dest, total).unwrap();
        assert_eq!(
            fs::metadata(dest.join("tmp")).unwrap().permissions().mode() & 0o7777,
            0o777
        );
        assert_eq!(
            fs::metadata(dest.join("wall"))
                .unwrap()
                .permissions()
                .mode()
                & 0o7777,
            0o755
        );
    }

    #[test]
    fn a_read_only_directory_still_takes_its_children() {
        let (dir, path, total) = archive(|b| {
            b.append(&header("ro/", tar::EntryType::Directory, 0o500, 0), &[][..])
                .unwrap();
            b.append(
                &header("ro/child", tar::EntryType::Regular, 0o444, 1),
                &b"x"[..],
            )
            .unwrap();
        });
        let dest = dir.path().join("rt");
        extract(&path, &dest, total).unwrap();
        assert_eq!(fs::read(dest.join("ro/child")).unwrap(), b"x");
        remove_tree(&dest).unwrap();
        assert!(!dest.exists());
    }

    #[test]
    fn owners_are_not_kept() {
        let (dir, path, total) = archive(|b| {
            let mut h = header("f", tar::EntryType::Regular, 0o644, 1);
            h.set_uid(4242);
            h.set_gid(4242);
            h.set_cksum();
            b.append(&h, &b"x"[..]).unwrap();
        });
        let dest = dir.path().join("rt");
        extract(&path, &dest, total).unwrap();
        let me = fs::metadata(dir.path()).unwrap().uid();
        assert_eq!(fs::metadata(dest.join("f")).unwrap().uid(), me);
    }

    #[test]
    fn device_nodes_are_refused() {
        let (dir, path, total) = archive(|b| {
            b.append(
                &header("./dev/console", tar::EntryType::Char, 0o600, 0),
                &[][..],
            )
            .unwrap();
        });
        let e = extract(&path, &dir.path().join("rt"), total).unwrap_err();
        assert_eq!(e.code, "unsupported_entry");
    }

    #[test]
    fn block_devices_fifos_and_unknown_types_are_refused() {
        for kind in [
            tar::EntryType::Block,
            tar::EntryType::Fifo,
            tar::EntryType::new(b'Z'),
        ] {
            let (dir, path, total) = archive(|b| {
                b.append(&header("node", kind, 0o600, 0), &[][..]).unwrap();
            });
            let dest = dir.path().join("rt");
            let e = extract(&path, &dest, total).unwrap_err();
            assert_eq!(e.code, "unsupported_entry", "{kind:?}");
            assert!(fs::symlink_metadata(dest.join("node")).is_err(), "{kind:?}");
        }
    }

    #[test]
    fn a_path_outside_the_destination_is_refused_and_written_nowhere() {
        let (dir, path, total) = archive(|b| {
            b.append(
                &raw_header(b"../evil\0", tar::EntryType::Regular, 1),
                &b"x"[..],
            )
            .unwrap();
        });
        let e = extract(&path, &dir.path().join("rt"), total).unwrap_err();
        assert_eq!(e.code, "extract_failed");
        assert!(!dir.path().join("evil").exists());
    }

    #[test]
    fn a_parent_component_inside_the_path_is_refused() {
        let (dir, path, total) = archive(|b| {
            b.append(
                &raw_header(b"usr/../../evil\0", tar::EntryType::Regular, 1),
                &b"x"[..],
            )
            .unwrap();
        });
        let e = extract(&path, &dir.path().join("rt"), total).unwrap_err();
        assert_eq!(e.code, "extract_failed");
        assert!(!dir.path().join("evil").exists());
    }

    #[test]
    fn an_absolute_path_is_refused_and_written_nowhere() {
        let outside = tempfile::tempdir().unwrap();
        let target = outside.path().join("evil");
        let name = format!("{}\0", target.display());
        let (dir, path, total) = archive(|b| {
            b.append(
                &raw_header(name.as_bytes(), tar::EntryType::Regular, 1),
                &b"x"[..],
            )
            .unwrap();
        });
        let dest = dir.path().join("rt");
        let e = extract(&path, &dest, total).unwrap_err();
        assert_eq!(e.code, "extract_failed");
        assert!(!target.exists());
    }

    #[test]
    fn an_absolute_directory_entry_never_touches_the_host_path() {
        let outside = tempfile::tempdir().unwrap();
        let host_dir = outside.path().join("locked");
        fs::create_dir(&host_dir).unwrap();
        fs::set_permissions(&host_dir, fs::Permissions::from_mode(0o500)).unwrap();
        let name = format!("{}/\0", host_dir.display());
        let (dir, path, total) = archive(|b| {
            b.append(
                &raw_header(name.as_bytes(), tar::EntryType::Directory, 0),
                &[][..],
            )
            .unwrap();
        });
        let e = extract(&path, &dir.path().join("rt"), total).unwrap_err();
        assert_eq!(e.code, "extract_failed");
        assert_eq!(
            fs::metadata(&host_dir).unwrap().permissions().mode() & 0o777,
            0o500
        );
        fs::set_permissions(&host_dir, fs::Permissions::from_mode(0o700)).unwrap();
    }

    #[test]
    fn writing_through_a_symlink_that_leaves_the_destination_is_refused() {
        let outside = tempfile::tempdir().unwrap();
        let target = outside.path().display().to_string();
        for link in [target.as_str(), "../.."] {
            let (dir, path, total) = archive(|b| {
                b.append(
                    &link_header("escape", tar::EntryType::Symlink, link),
                    &[][..],
                )
                .unwrap();
                b.append(
                    &header("escape/evil", tar::EntryType::Regular, 0o644, 1),
                    &b"x"[..],
                )
                .unwrap();
            });
            let e = extract(&path, &dir.path().join("rt"), total).unwrap_err();
            assert_eq!(e.code, "extract_failed", "{link}");
            assert!(!outside.path().join("evil").exists(), "{link}");
            assert!(!dir.path().join("evil").exists(), "{link}");
        }
    }

    #[test]
    fn a_directory_entry_over_an_escaping_symlink_is_refused() {
        let outside = tempfile::tempdir().unwrap();
        fs::set_permissions(outside.path(), fs::Permissions::from_mode(0o500)).unwrap();
        let target = outside.path().display().to_string();
        let (dir, path, total) = archive(|b| {
            b.append(&link_header("d", tar::EntryType::Symlink, &target), &[][..])
                .unwrap();
            b.append(&header("d/", tar::EntryType::Directory, 0o755, 0), &[][..])
                .unwrap();
            b.append(
                &header("d/evil", tar::EntryType::Regular, 0o644, 1),
                &b"x"[..],
            )
            .unwrap();
        });
        let e = extract(&path, &dir.path().join("rt"), total).unwrap_err();
        assert_eq!(e.code, "extract_failed");
        assert_eq!(
            fs::metadata(outside.path()).unwrap().permissions().mode() & 0o777,
            0o500
        );
        fs::set_permissions(outside.path(), fs::Permissions::from_mode(0o700)).unwrap();
        assert!(!outside.path().join("evil").exists());
    }

    #[test]
    fn a_file_entry_replaces_an_escaping_symlink_instead_of_writing_through_it() {
        let outside = tempfile::tempdir().unwrap();
        let victim = outside.path().join("victim");
        fs::write(&victim, "original").unwrap();
        let target = victim.display().to_string();
        let (dir, path, total) = archive(|b| {
            b.append(&link_header("f", tar::EntryType::Symlink, &target), &[][..])
                .unwrap();
            b.append(&header("f", tar::EntryType::Regular, 0o644, 3), &b"new"[..])
                .unwrap();
        });
        let dest = dir.path().join("rt");
        extract(&path, &dest, total).unwrap();
        assert_eq!(fs::read_to_string(&victim).unwrap(), "original");
        assert!(fs::symlink_metadata(dest.join("f")).unwrap().is_file());
        assert_eq!(fs::read(dest.join("f")).unwrap(), b"new");
    }

    #[test]
    fn hard_links_inside_the_runtime_are_kept() {
        let (dir, path, total) = archive(|b| {
            b.append(
                &header("usr/bin/perl5", tar::EntryType::Regular, 0o755, 2),
                &b"#!"[..],
            )
            .unwrap();
            b.append(
                &link_header("usr/bin/perl", tar::EntryType::Link, "usr/bin/perl5"),
                &[][..],
            )
            .unwrap();
        });
        let dest = dir.path().join("rt");
        extract(&path, &dest, total).unwrap();
        let a = fs::metadata(dest.join("usr/bin/perl5")).unwrap();
        let b = fs::metadata(dest.join("usr/bin/perl")).unwrap();
        assert_eq!((a.dev(), a.ino()), (b.dev(), b.ino()));
    }

    #[test]
    fn hard_links_to_files_outside_the_runtime_are_refused() {
        let outside = tempfile::tempdir().unwrap();
        let secret = outside.path().join("secret");
        fs::write(&secret, "key").unwrap();
        let absolute = secret.display().to_string();
        // Relative to the destination, this names a file beside it.
        let parent_rel = "../outside-secret";
        for target in [absolute.as_str(), parent_rel] {
            let (dir, path, total) = archive(|b| {
                b.append(
                    &link_header("stolen", tar::EntryType::Link, target),
                    &[][..],
                )
                .unwrap();
            });
            fs::write(dir.path().join("outside-secret"), "key").unwrap();
            let dest = dir.path().join("rt");
            let e = extract(&path, &dest, total).unwrap_err();
            assert_eq!(e.code, "extract_failed", "{target}");
            assert!(
                fs::symlink_metadata(dest.join("stolen")).is_err(),
                "{target}"
            );
        }
        assert_eq!(fs::metadata(&secret).unwrap().nlink(), 1);
    }

    #[test]
    fn a_hard_link_through_an_escaping_symlink_is_refused() {
        let outside = tempfile::tempdir().unwrap();
        let secret = outside.path().join("secret");
        fs::write(&secret, "key").unwrap();
        let target = outside.path().display().to_string();
        let (dir, path, total) = archive(|b| {
            b.append(
                &link_header("out", tar::EntryType::Symlink, &target),
                &[][..],
            )
            .unwrap();
            b.append(
                &link_header("stolen", tar::EntryType::Link, "out/secret"),
                &[][..],
            )
            .unwrap();
        });
        let dest = dir.path().join("rt");
        let e = extract(&path, &dest, total).unwrap_err();
        assert_eq!(e.code, "extract_failed");
        assert!(fs::symlink_metadata(dest.join("stolen")).is_err());
        assert_eq!(fs::metadata(&secret).unwrap().nlink(), 1);
    }

    #[test]
    fn a_stream_longer_than_the_manifest_says_is_refused() {
        let (dir, path, total) = archive(|b| {
            b.append(
                &header("big", tar::EntryType::Regular, 0o644, 4096),
                &[0u8; 4096][..],
            )
            .unwrap();
        });
        let mut most = 0;
        let e = extract_rootfs_tar_zst(&path, &dir.path().join("rt"), total - 2048, &mut |d, t| {
            assert!(d <= t);
            most = most.max(d);
            true
        })
        .unwrap_err();
        assert_eq!(e.code, "extract_failed");
        assert!(most <= total - 2048);
    }

    #[test]
    fn a_progress_callback_that_says_stop_cancels_mid_stream() {
        // 20 MiB of zeros: reports come every 8 MiB, so the stop lands well
        // before the end of the stream.
        const SIZE: u64 = 20 * 1024 * 1024;
        let (dir, path, total) = archive(|b| {
            b.append(
                &header("big", tar::EntryType::Regular, 0o644, SIZE),
                io::repeat(0).take(SIZE),
            )
            .unwrap();
        });
        let dest = dir.path().join("rt");
        let mut calls = 0;
        let e = extract_rootfs_tar_zst(&path, &dest, total, &mut |d, _| {
            calls += 1;
            assert!(d < total, "stopped before the end");
            false
        })
        .unwrap_err();
        assert_eq!(e.code, "cancelled");
        assert_eq!(calls, 1, "nothing is read after the stop");
        assert!(fs::metadata(dest.join("big"))
            .map(|m| m.len() < SIZE)
            .unwrap_or(true));
    }

    #[test]
    fn a_stream_shorter_than_the_manifest_says_is_refused() {
        let (dir, path, total) = archive(|b| {
            b.append(&header("f", tar::EntryType::Regular, 0o644, 1), &b"x"[..])
                .unwrap();
        });
        let e = extract(&path, &dir.path().join("rt"), total + 512).unwrap_err();
        assert_eq!(e.code, "extract_failed");
    }

    #[test]
    fn an_entry_claiming_more_data_than_the_stream_holds_is_refused() {
        let mut tar_bytes = header("huge", tar::EntryType::Regular, 0o644, 1 << 40)
            .as_bytes()
            .to_vec();
        tar_bytes.extend_from_slice(&[7u8; 4096]);
        let dir = tempfile::tempdir().unwrap();
        let path = compress(&dir, &tar_bytes);
        let e = extract(&path, &dir.path().join("rt"), 1 << 41).unwrap_err();
        assert_eq!(e.code, "extract_failed");
    }

    #[test]
    fn an_existing_destination_is_refused() {
        let (dir, path, total) = archive(|_| {});
        fs::create_dir(dir.path().join("rt")).unwrap();
        assert_eq!(
            extract(&path, &dir.path().join("rt"), total)
                .unwrap_err()
                .code,
            "extract_failed"
        );
    }

    #[test]
    fn a_full_disk_is_reported_as_such() {
        assert_eq!(
            from_io(io::Error::from(io::ErrorKind::StorageFull)).code,
            "disk_full"
        );
        assert_eq!(
            from_io(io::Error::from(io::ErrorKind::QuotaExceeded)).code,
            "disk_full"
        );
        assert_eq!(
            from_io(io::Error::from_raw_os_error(ENOSPC)).code,
            "disk_full"
        );
        #[cfg(unix)]
        assert_eq!(
            from_io(io::Error::from_raw_os_error(EDQUOT)).code,
            "disk_full"
        );
        assert_eq!(
            from_io(io::Error::from_raw_os_error(112)).code,
            "extract_failed"
        );
        assert_eq!(
            from_io(io::Error::from_raw_os_error(5)).code,
            "extract_failed"
        );
        let wrapped = io::Error::new(io::ErrorKind::StorageFull, "failed to unpack `x`");
        assert_eq!(from_io(wrapped).code, "disk_full");
        assert_eq!(
            from_io(io::Error::other("bad header")).code,
            "extract_failed"
        );
    }

    #[test]
    fn remove_tree_handles_directories_without_write_permission() {
        let dir = tempfile::tempdir().unwrap();
        let locked = dir.path().join("a/b");
        fs::create_dir_all(&locked).unwrap();
        fs::write(locked.join("f"), "x").unwrap();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o555)).unwrap();
        remove_tree(&dir.path().join("a")).unwrap();
        assert!(!dir.path().join("a").exists());
        remove_tree(&dir.path().join("missing")).unwrap();
    }

    #[test]
    fn remove_tree_does_not_follow_symlinks_out_of_the_tree() {
        let outside = tempfile::tempdir().unwrap();
        let keep = outside.path().join("keep");
        fs::create_dir(&keep).unwrap();
        fs::write(keep.join("f"), "x").unwrap();
        fs::set_permissions(&keep, fs::Permissions::from_mode(0o500)).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let tree = dir.path().join("t");
        fs::create_dir(&tree).unwrap();
        std::os::unix::fs::symlink(&keep, tree.join("link")).unwrap();
        remove_tree(&tree).unwrap();
        assert!(!tree.exists());
        assert!(keep.join("f").exists());
        assert_eq!(
            fs::metadata(&keep).unwrap().permissions().mode() & 0o777,
            0o500
        );
        fs::set_permissions(&keep, fs::Permissions::from_mode(0o700)).unwrap();
    }

    fn frame_with_window_log(log: u32, data: &[u8]) -> Vec<u8> {
        use std::io::Write;
        let mut enc = zstd::stream::write::Encoder::new(Vec::new(), 3).unwrap();
        enc.set_parameter(zstd::zstd_safe::CParameter::WindowLog(log))
            .unwrap();
        enc.write_all(data).unwrap();
        enc.finish().unwrap()
    }

    #[test]
    fn the_decoder_takes_the_build_window_and_refuses_a_bigger_one() {
        let data = vec![7u8; 4096];
        let mut out = Vec::new();
        zstd_reader(&frame_with_window_log(MAX_WINDOW_LOG, &data)[..])
            .unwrap()
            .read_to_end(&mut out)
            .unwrap();
        assert_eq!(out, data);
        // An r6-style --long=31 frame is refused instead of reserving 2 GiB.
        let err = zstd_reader(&frame_with_window_log(MAX_WINDOW_LOG + 1, &data)[..])
            .unwrap()
            .read_to_end(&mut Vec::new())
            .unwrap_err();
        assert!(err.to_string().contains("too much memory"), "{err}");
    }
}
