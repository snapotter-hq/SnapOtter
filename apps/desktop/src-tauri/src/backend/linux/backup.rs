//! The data copy an engine update can go back to (engine_update.rs), and its
//! restore. It lives inside data/, so the links and the renames stay on one
//! filesystem even when data/ is a link to another disk.
//!
//! The Windows launcher does the same inside its distro
//! (wsl-launcher/rootfs/opt/launcher/backup-lib.sh); keep the two in step.

use std::fs;
use std::io;
use std::os::fd::AsRawFd;
use std::path::Path;

use crate::extract::remove_tree;

/// A complete copy. The name a copy has while it is made or deleted is
/// PARTIAL, so this one existing means it can be restored.
const BACKUP: &str = ".engine-backup";
const PARTIAL: &str = ".engine-backup.partial";
/// Which of ITEMS the data had when it was copied, one per line.
const LIST: &str = "list";

/// What a newer runtime changes and an older one needs back. The AI
/// environment is linked, not copied: runtimes replace its files and never
/// write into them (docker/embedded-lib.sh).
const ITEMS: &[(&str, How)] = &[
    ("postgres", How::Copy),
    ("redis", How::Copy),
    ("ai/installed.json", How::Copy),
    ("ai/pending-reinstall.json", How::Copy),
    ("ai/venv", How::Link),
];

#[derive(Clone, Copy, PartialEq)]
enum How {
    Copy,
    Link,
}

fn cancelled_error() -> io::Error {
    io::Error::from(io::ErrorKind::Interrupted)
}

fn exists(p: &Path) -> bool {
    fs::symlink_metadata(p).is_ok()
}

/// The name of an item inside the backup, which is one flat directory.
fn flat(item: &str) -> String {
    item.replace('/', "%")
}

/// Everything written so far under `dir`'s filesystem is on disk after this.
/// One call instead of an fsync per file: a database has thousands.
fn sync_fs(dir: &Path) -> io::Result<()> {
    let f = fs::File::open(dir)?;
    // SAFETY: a descriptor this function owns.
    if unsafe { libc::syncfs(f.as_raw_fd()) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn copy_tree(from: &Path, to: &Path, how: How, cancelled: &dyn Fn() -> bool) -> io::Result<()> {
    if cancelled() {
        return Err(cancelled_error());
    }
    let meta = fs::symlink_metadata(from)?;
    let kind = meta.file_type();
    if kind.is_dir() {
        fs::create_dir(to)?;
        for entry in fs::read_dir(from)? {
            let entry = entry?;
            copy_tree(&entry.path(), &to.join(entry.file_name()), how, cancelled)?;
        }
        // Last: a directory without the write bit couldn't be filled.
        fs::set_permissions(to, meta.permissions())
    } else if how == How::Link {
        fs::hard_link(from, to)
    } else if kind.is_symlink() {
        std::os::unix::fs::symlink(fs::read_link(from)?, to)
    } else if kind.is_file() {
        // Copies the mode too, which Postgres checks.
        fs::copy(from, to).map(|_| ())
    } else {
        // A socket or a fifo belongs to a process that is gone.
        Ok(())
    }
}

pub fn create(data: &Path, cancelled: &dyn Fn() -> bool) -> io::Result<()> {
    discard(data)?;
    if !exists(data) {
        return Ok(());
    }
    let partial = data.join(PARTIAL);
    let made = (|| {
        fs::create_dir(&partial)?;
        let mut list = String::new();
        for (item, how) in ITEMS {
            let from = data.join(item);
            if exists(&from) {
                copy_tree(&from, &partial.join(flat(item)), *how, cancelled)?;
                list.push_str(item);
                list.push('\n');
            }
        }
        fs::write(partial.join(LIST), list)?;
        sync_fs(&partial)?;
        fs::rename(&partial, data.join(BACKUP))?;
        sync_fs(data)
    })();
    if made.is_err() {
        let _ = discard(data);
    }
    made
}

/// Each item moves with one rename, so a restore that was cut off carries on:
/// an item that was copied and isn't in the backup any more is already back.
pub fn restore(data: &Path) -> io::Result<()> {
    let backup = data.join(BACKUP);
    if !exists(&backup) {
        return Ok(());
    }
    let list = fs::read_to_string(backup.join(LIST))?;
    for (item, _) in ITEMS {
        let copy = backup.join(flat(item));
        let live = data.join(item);
        if exists(&copy) {
            remove_tree(&live)?;
            fs::rename(&copy, &live)?;
        } else if !list.lines().any(|l| l == *item) {
            // The newer runtime made it.
            remove_tree(&live)?;
        }
    }
    sync_fs(data)?;
    discard(data)
}

pub fn discard(data: &Path) -> io::Result<()> {
    let partial = data.join(PARTIAL);
    remove_tree(&partial)?;
    let backup = data.join(BACKUP);
    if exists(&backup) {
        // Renamed first, so a removal that is cut off never leaves half a
        // copy under the complete one's name.
        fs::rename(&backup, &partial)?;
        remove_tree(&partial)?;
    }
    Ok(())
}

/// Bytes `create` would write now.
pub fn size(data: &Path) -> io::Result<u64> {
    fn tree(p: &Path) -> io::Result<u64> {
        let meta = match fs::symlink_metadata(p) {
            Ok(m) => m,
            // Postgres removes files while this looks.
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(0),
            Err(e) => return Err(e),
        };
        if !meta.is_dir() {
            return Ok(meta.len());
        }
        let mut sum = 0;
        let entries = match fs::read_dir(p) {
            Ok(entries) => entries,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(0),
            Err(e) => return Err(e),
        };
        for entry in entries {
            sum += tree(&entry?.path())?;
        }
        Ok(sum)
    }
    ITEMS
        .iter()
        .filter(|(_, how)| *how == How::Copy)
        .map(|(item, _)| tree(&data.join(item)))
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{MetadataExt, PermissionsExt};

    fn put(data: &Path, path: &str, text: &str) {
        let p = data.join(path);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }

    fn get(data: &Path, path: &str) -> Option<String> {
        fs::read_to_string(data.join(path)).ok()
    }

    /// Data as a runtime leaves it, and what a newer one does to it.
    fn seed() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        put(d, "postgres/PG_VERSION", "17");
        put(d, "postgres/base/1", "old rows");
        fs::set_permissions(d.join("postgres"), fs::Permissions::from_mode(0o700)).unwrap();
        put(d, "redis/appendonlydir/a.aof", "old jobs");
        put(d, "ai/installed.json", "bundles");
        put(d, "ai/venv/lib/x.py", "old x");
        std::os::unix::fs::symlink("/usr/bin/python3", d.join("ai/venv/python")).unwrap();
        put(d, "ai/models/m.bin", "model");
        put(d, "files/upload.png", "user file");
        dir
    }

    fn migrate(d: &Path) {
        put(d, "postgres/base/1", "new rows");
        put(d, "postgres/base/2", "new table");
        put(d, "redis/appendonlydir/a.aof", "new jobs");
        put(d, "ai/installed.json", "none");
        put(d, "ai/pending-reinstall.json", "bundles");
        remove_tree(&d.join("ai/venv")).unwrap();
        put(d, "ai/venv/lib/y.py", "new y");
    }

    fn assert_old(d: &Path) {
        assert_eq!(get(d, "postgres/base/1").unwrap(), "old rows");
        assert_eq!(get(d, "postgres/base/2"), None);
        assert_eq!(get(d, "redis/appendonlydir/a.aof").unwrap(), "old jobs");
        assert_eq!(get(d, "ai/installed.json").unwrap(), "bundles");
        assert_eq!(get(d, "ai/pending-reinstall.json"), None);
        assert_eq!(get(d, "ai/venv/lib/x.py").unwrap(), "old x");
        assert_eq!(get(d, "ai/venv/lib/y.py"), None);
        assert_eq!(get(d, "ai/models/m.bin").unwrap(), "model");
        assert_eq!(get(d, "files/upload.png").unwrap(), "user file");
        let mode = fs::metadata(d.join("postgres")).unwrap().mode() & 0o777;
        assert_eq!(mode, 0o700);
        assert!(!exists(&d.join(BACKUP)));
        assert!(!exists(&d.join(PARTIAL)));
    }

    #[test]
    fn a_restore_undoes_what_a_newer_runtime_did_and_leaves_files_and_models() {
        let dir = seed();
        let d = dir.path();
        assert_eq!(size(d).unwrap(), 2 + 8 + 8 + 7);
        create(d, &|| false).unwrap();
        // The environment is linked: gigabytes that must not be copied.
        let links = |p: &str| fs::metadata(d.join(p)).unwrap().nlink();
        assert_eq!(links("ai/venv/lib/x.py"), 2);
        assert_eq!(links("postgres/base/1"), 1);
        migrate(d);
        restore(d).unwrap();
        assert_old(d);
        // Again, with nothing to restore.
        restore(d).unwrap();
        assert_old(d);
    }

    #[test]
    fn a_restore_cut_off_after_any_item_is_finished_by_the_next() {
        for done in 0..=ITEMS.len() {
            let dir = seed();
            let d = dir.path();
            create(d, &|| false).unwrap();
            migrate(d);
            for (item, _) in &ITEMS[..done] {
                remove_tree(&d.join(item)).unwrap();
                let copy = d.join(BACKUP).join(flat(item));
                if exists(&copy) {
                    fs::rename(copy, d.join(item)).unwrap();
                }
            }
            // And in the worst place inside the next one.
            if let Some((item, _)) = ITEMS.get(done) {
                remove_tree(&d.join(item)).unwrap();
            }
            restore(d).unwrap();
            assert_old(d);
        }
    }

    #[test]
    fn half_a_copy_is_never_restored() {
        let dir = seed();
        let d = dir.path();
        let calls = std::cell::Cell::new(0);
        let e = create(d, &|| {
            calls.set(calls.get() + 1);
            calls.get() > 4
        })
        .unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::Interrupted);
        assert_old(d);

        // A kill leaves the unfinished copy itself.
        put(d, ".engine-backup.partial/postgres/PG_VERSION", "junk");
        restore(d).unwrap();
        assert_eq!(get(d, "postgres/base/1").unwrap(), "old rows");
        create(d, &|| false).unwrap();
        discard(d).unwrap();
        assert_old(d);
    }

    #[test]
    fn no_data_yet_is_nothing_to_copy() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        create(&data, &|| false).unwrap();
        restore(&data).unwrap();
        assert!(!data.exists());
        assert_eq!(size(&data).unwrap(), 0);
    }
}
