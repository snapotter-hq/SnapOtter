//! One-click update of a `.deb` install: the verified package goes straight
//! from this process's memory to a short root script (linux/install-deb.sh)
//! behind the system's own password prompt. It is never a file the user's
//! other processes could change between the signature check and the install.

use std::ffi::OsStr;
use std::io::{self, Write};
use std::process::{Command, Stdio};

use sha2::{Digest, Sha256};

use super::helper::PKEXEC;

const SCRIPT: &str = include_str!("../../../linux/install-deb.sh");

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outcome {
    Installed,
    /// The password prompt was dismissed.
    Declined,
    Failed(String),
}

fn outcome(code: Option<i32>) -> Outcome {
    match code {
        Some(0) => Outcome::Installed,
        // pkexec: 126 is a dismissed prompt, 127 not authorized or no prompt
        // to show.
        Some(126) => Outcome::Declined,
        Some(n) => Outcome::Failed(format!("exit code {n}")),
        None => Outcome::Failed("killed".into()),
    }
}

/// Runs `sh <args> SCRIPT` with `deb` on its stdin and waits for it.
fn run(program: &OsStr, args: &[&str], deb: &[u8], version: &str) -> Outcome {
    let sha256: String = Sha256::digest(deb)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    // Output goes nowhere rather than to a pipe: a closed pipe could stop
    // dpkg halfway. apt keeps its own log in /var/log/apt.
    let child = Command::new(program)
        .args(args)
        .args([SCRIPT, "snapotter-update", &sha256, version])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    let mut child = match child {
        Ok(c) => c,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return Outcome::Failed("pkexec is not installed".into())
        }
        Err(e) => return Outcome::Failed(e.to_string()),
    };
    // A dismissed prompt closes the pipe early; the exit code says so.
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(deb);
    }
    match child.wait() {
        Ok(status) => outcome(status.code()),
        Err(e) => Outcome::Failed(e.to_string()),
    }
}

/// `deb` must already have passed its signature check. Blocks until the user
/// has answered the prompt and apt is done.
pub fn install(deb: &[u8], version: &str) -> Outcome {
    run(PKEXEC.as_ref(), &["/bin/sh", "-c"], deb, version)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_dismissed_prompt_is_not_a_failure() {
        assert_eq!(outcome(Some(0)), Outcome::Installed);
        assert_eq!(outcome(Some(126)), Outcome::Declined);
        assert_eq!(outcome(Some(127)), Outcome::Failed("exit code 127".into()));
        assert_eq!(outcome(None), Outcome::Failed("killed".into()));
    }

    // Without root the script can only get as far as refusing the package.
    #[test]
    fn what_is_not_our_package_never_reaches_apt() {
        if Command::new("dpkg-deb").arg("--version").output().is_err() {
            return;
        }
        let sh = |deb: &[u8]| run("/bin/sh".as_ref(), &["-c"], deb, "2.5.0");
        assert_eq!(sh(b"not a package"), Outcome::Failed("exit code 4".into()));
    }

    #[test]
    fn a_package_cut_short_on_the_way_is_refused() {
        let mut child = Command::new("/bin/sh")
            .args(["-c", SCRIPT, "snapotter-update", &"0".repeat(64), "2.5.0"])
            .stdin(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(b"half").unwrap();
        assert_eq!(child.wait().unwrap().code(), Some(3));
    }

    #[test]
    fn a_missing_pkexec_says_so() {
        assert_eq!(
            run("/nonexistent/pkexec".as_ref(), &[], b"x", "2.5.0"),
            Outcome::Failed("pkexec is not installed".into())
        );
    }
}
