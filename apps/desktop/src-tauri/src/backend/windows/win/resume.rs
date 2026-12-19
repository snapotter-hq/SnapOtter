//! Resume setup after the restart a WSL install needs (spec 4.2): a RunOnce
//! value under HKCU, which Windows runs once at the user's next sign-in and
//! deletes before running it. HKCU needs no elevation, and `disarm` removes
//! the value again when setup finishes without that restart.

use std::io;
use std::path::Path;
use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE};
use winreg::RegKey;

const RUN_ONCE: &str = r"Software\Microsoft\Windows\CurrentVersion\RunOnce";
pub const VALUE: &str = "SnapOtterSetup";

pub fn resume_command(exe: &Path) -> String {
    format!("\"{}\" --resume-setup", exe.display())
}

pub fn arm(exe: &Path) -> io::Result<()> {
    arm_value(VALUE, exe)
}

/// Removes the value; a value that isn't there is not an error.
pub fn disarm() -> io::Result<()> {
    disarm_value(VALUE)
}

pub(crate) fn arm_value(name: &str, exe: &Path) -> io::Result<()> {
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(RUN_ONCE)?;
    key.set_value(name, &resume_command(exe))
}

pub(crate) fn disarm_value(name: &str) -> io::Result<()> {
    match RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(RUN_ONCE, KEY_SET_VALUE) {
        Ok(key) => match key.delete_value(name) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        },
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

pub fn read_value(name: &str) -> io::Result<Option<String>> {
    match RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(RUN_ONCE, KEY_READ) {
        Ok(key) => match key.get_value::<String, _>(name) {
            Ok(v) => Ok(Some(v)),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e),
        },
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEST_VALUE: &str = "SnapOtterSetupTest";

    /// Removes the test value even when an assertion fails, so a red run
    /// never leaves a RunOnce entry for the next sign-in.
    struct Cleanup;
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = disarm_value(TEST_VALUE);
        }
    }

    #[test]
    fn command_quotes_the_path() {
        let cmd = resume_command(Path::new(
            r"C:\Users\A B\AppData\Local\SnapOtter\snapotter-desktop.exe",
        ));
        assert_eq!(
            cmd,
            r#""C:\Users\A B\AppData\Local\SnapOtter\snapotter-desktop.exe" --resume-setup"#
        );
    }

    #[test]
    fn arm_then_disarm_under_a_test_value() {
        let _cleanup = Cleanup;
        let exe = Path::new(r"C:\x\y.exe");
        arm_value(TEST_VALUE, exe).unwrap();
        assert_eq!(
            read_value(TEST_VALUE).unwrap().as_deref(),
            Some(r#""C:\x\y.exe" --resume-setup"#)
        );
        disarm_value(TEST_VALUE).unwrap();
        assert_eq!(read_value(TEST_VALUE).unwrap(), None);
        disarm_value(TEST_VALUE).unwrap();
    }
}
