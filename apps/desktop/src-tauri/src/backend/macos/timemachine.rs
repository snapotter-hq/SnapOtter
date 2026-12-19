//! Time Machine skips the VM folder (spec 4.3), Docker Desktop's default.
//! Rootfs images download again, and a file-level backup would copy all of
//! data.img after every change. The library is in data.img, so it isn't backed
//! up either (owner decision D4); the docs say so.
use std::ffi::{CStr, CString};
use std::io;
use std::os::unix::ffi::OsStrExt;
use std::path::Path;

const KEY: &CStr = c"com.apple.metadata:com_apple_backup_excludeItem";

/// A binary plist holding the string "com.apple.backupd", byte for byte what
/// `tmutil addexclusion` writes (macOS 26.6, checked 2026-11-10).
pub const VALUE: &[u8] = b"bplist00_\x10\x11com.apple.backupd\x08\0\0\0\0\0\0\x01\x01\0\0\0\0\0\0\0\x01\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\x1c";

/// Safe to call at every launch and after every install. Applied to the folder,
/// it covers whatever is inside, including images swapped in later.
pub fn exclude(path: &Path) -> io::Result<()> {
    let c_path = CString::new(path.as_os_str().as_bytes())?;
    // SAFETY: both strings are NUL-terminated and VALUE outlives the call.
    let rc = unsafe {
        libc::setxattr(
            c_path.as_ptr(),
            KEY.as_ptr(),
            VALUE.as_ptr().cast(),
            VALUE.len(),
            0,
            0,
        )
    };
    if rc == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

pub fn is_excluded(path: &Path) -> io::Result<bool> {
    let c_path = CString::new(path.as_os_str().as_bytes())?;
    let mut buf = [0u8; 128];
    // SAFETY: buf is writable for its whole length.
    let n = unsafe {
        libc::getxattr(
            c_path.as_ptr(),
            KEY.as_ptr(),
            buf.as_mut_ptr().cast(),
            buf.len(),
            0,
            0,
        )
    };
    if n < 0 {
        let err = io::Error::last_os_error();
        return if err.raw_os_error() == Some(libc::ENOATTR) {
            Ok(false)
        } else {
            Err(err)
        };
    }
    Ok(&buf[..n as usize] == VALUE)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::macos::scratch_dir;
    use std::process::Command;

    #[test]
    fn the_value_is_the_plist_tmutil_writes() {
        assert_eq!(VALUE.len(), 61);
        assert!(VALUE.starts_with(b"bplist00"));
    }

    #[test]
    fn tmutil_agrees_the_folder_is_excluded() {
        let dir = scratch_dir("tm").join("vm");
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!is_excluded(&dir).unwrap());
        exclude(&dir).unwrap();
        exclude(&dir).unwrap(); // idempotent
        assert!(is_excluded(&dir).unwrap());
        let out = Command::new("/usr/bin/tmutil")
            .arg("isexcluded")
            .arg(&dir)
            .output()
            .unwrap();
        assert!(String::from_utf8_lossy(&out.stdout).contains("[Excluded]"));
    }
}
