//! Running wsl.exe (spec 4.2 Prerequisites): always the System32 binary, with
//! an argument array, never through cmd.exe or PowerShell, and with
//! WSL_UTF8=1 so its output is UTF-8 instead of UTF-16.

use super::errors::{classify, WslErrorKind};
use super::DISTRO;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WslOutput {
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

impl WslOutput {
    pub fn success(&self) -> bool {
        self.exit_code == Some(0)
    }

    /// Every failure exits -1, so the reason comes from the `Wsl/` symbol in
    /// either stream (errors.rs).
    pub fn error_kind(&self) -> WslErrorKind {
        classify(&format!("{}\n{}", self.stdout, self.stderr))
    }
}

#[derive(Debug)]
pub enum WslCallError {
    /// wsl.exe isn't there at all.
    NotInstalled,
    TimedOut(Duration),
    Io(std::io::Error),
}

impl std::fmt::Display for WslCallError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotInstalled => write!(f, "wsl.exe not found"),
            Self::TimedOut(d) => write!(f, "wsl.exe did not finish within {} s", d.as_secs()),
            Self::Io(e) => write!(f, "wsl.exe: {e}"),
        }
    }
}

impl std::error::Error for WslCallError {}

pub trait WslCli: Send + Sync {
    /// Run wsl.exe with `args`, feed it `stdin` (small payloads only: it is
    /// written before the output is read), and wait at most `timeout`.
    fn run(
        &self,
        args: &[&str],
        stdin: Option<&[u8]>,
        timeout: Duration,
    ) -> Result<WslOutput, WslCallError>;
}

/// `-d SnapOtter -u root -- <cmd...>`
pub fn root_args<'a>(cmd: &[&'a str]) -> Vec<&'a str> {
    let mut args = vec!["-d", DISTRO, "-u", "root", "--"];
    args.extend_from_slice(cmd);
    args
}

/// What WSL_UTF8 sometimes leaves behind: a byte-order mark and NULs.
pub fn clean_output(raw: &[u8]) -> String {
    let bom = std::char::from_u32(0xFEFF).expect("U+FEFF is a valid char");
    String::from_utf8_lossy(raw)
        .trim_start_matches(bom)
        .replace('\0', "")
}

#[cfg(windows)]
pub struct RealWsl;

#[cfg(windows)]
impl RealWsl {
    pub fn exe() -> std::path::PathBuf {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
        std::path::PathBuf::from(root)
            .join("System32")
            .join("wsl.exe")
    }

    /// A wsl.exe command with no console window (the shell is a GUI app, so
    /// a console child would flash a window) and UTF-8 output.
    pub fn command(args: &[&str]) -> std::process::Command {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut cmd = std::process::Command::new(Self::exe());
        cmd.args(args)
            .env("WSL_UTF8", "1")
            .creation_flags(CREATE_NO_WINDOW);
        cmd
    }
}

#[cfg(windows)]
impl WslCli for RealWsl {
    fn run(
        &self,
        args: &[&str],
        stdin: Option<&[u8]>,
        timeout: Duration,
    ) -> Result<WslOutput, WslCallError> {
        use std::io::{Read, Write};
        use std::process::Stdio;
        if !Self::exe().exists() {
            return Err(WslCallError::NotInstalled);
        }
        let mut child = Self::command(args)
            .stdin(if stdin.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| {
                if e.kind() == std::io::ErrorKind::NotFound {
                    WslCallError::NotInstalled
                } else {
                    WslCallError::Io(e)
                }
            })?;
        // The pipe drops at the end of this block, so wsl.exe sees EOF.
        if let (Some(bytes), Some(mut pipe)) = (stdin, child.stdin.take()) {
            if let Err(e) = pipe.write_all(bytes) {
                let _ = child.kill();
                let _ = child.wait();
                return Err(WslCallError::Io(e));
            }
        }
        let mut out = child.stdout.take().expect("piped stdout");
        let mut err = child.stderr.take().expect("piped stderr");
        let out_reader = std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = out.read_to_end(&mut buf);
            buf
        });
        let err_reader = std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = err.read_to_end(&mut buf);
            buf
        });
        let deadline = std::time::Instant::now() + timeout;
        let status = loop {
            if let Some(status) = child.try_wait().map_err(WslCallError::Io)? {
                break status;
            }
            if std::time::Instant::now() >= deadline {
                let _ = child.kill();
                let _ = child.wait();
                return Err(WslCallError::TimedOut(timeout));
            }
            std::thread::sleep(Duration::from_millis(50));
        };
        Ok(WslOutput {
            exit_code: status.code(),
            stdout: clean_output(&out_reader.join().unwrap_or_default()),
            stderr: clean_output(&err_reader.join().unwrap_or_default()),
        })
    }
}

#[cfg(test)]
pub mod fake {
    use super::*;
    use std::collections::VecDeque;
    use std::sync::Mutex;

    pub enum FakeResponse {
        Out(WslOutput),
        NotInstalled,
        TimedOut,
    }

    /// Replays scripted wsl.exe results in order and checks each call's args.
    pub struct FakeWsl {
        script: Mutex<VecDeque<(Vec<String>, FakeResponse)>>,
        pub stdin_seen: Mutex<Vec<Vec<u8>>>,
    }

    impl FakeWsl {
        pub fn new(script: Vec<(Vec<&str>, FakeResponse)>) -> Self {
            Self {
                script: Mutex::new(
                    script
                        .into_iter()
                        .map(|(a, r)| (a.into_iter().map(String::from).collect(), r))
                        .collect(),
                ),
                stdin_seen: Mutex::new(Vec::new()),
            }
        }

        pub fn ok(stdout: &str) -> FakeResponse {
            FakeResponse::Out(WslOutput {
                exit_code: Some(0),
                stdout: stdout.into(),
                stderr: String::new(),
            })
        }

        /// A failure as wsl.exe reports every one: exit -1, reason in text.
        pub fn fail(stdout: &str) -> FakeResponse {
            FakeResponse::Out(WslOutput {
                exit_code: Some(-1),
                stdout: stdout.into(),
                stderr: String::new(),
            })
        }

        pub fn assert_done(&self) {
            assert!(
                self.script.lock().unwrap().is_empty(),
                "scripted wsl.exe calls left over"
            );
        }
    }

    impl WslCli for FakeWsl {
        fn run(
            &self,
            args: &[&str],
            stdin: Option<&[u8]>,
            timeout: Duration,
        ) -> Result<WslOutput, WslCallError> {
            let (want, response) = self
                .script
                .lock()
                .unwrap()
                .pop_front()
                .unwrap_or_else(|| panic!("unexpected wsl.exe call {args:?}"));
            assert_eq!(want, args, "wsl.exe called with other args");
            if let Some(bytes) = stdin {
                self.stdin_seen.lock().unwrap().push(bytes.to_vec());
            }
            match response {
                FakeResponse::Out(out) => Ok(out),
                FakeResponse::NotInstalled => Err(WslCallError::NotInstalled),
                FakeResponse::TimedOut => Err(WslCallError::TimedOut(timeout)),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::fake::FakeWsl;
    use super::*;

    #[test]
    fn clean_output_drops_bom_and_nul() {
        let bom = std::char::from_u32(0xFEFF).unwrap();
        let raw = format!("{bom}Ubuntu\0\r\nSnapOtter\r\n");
        assert_eq!(clean_output(raw.as_bytes()), "Ubuntu\r\nSnapOtter\r\n");
    }

    #[test]
    fn root_args_name_the_distro_and_root() {
        assert_eq!(
            root_args(&["/opt/launcher/status.sh"]),
            vec![
                "-d",
                "SnapOtter",
                "-u",
                "root",
                "--",
                "/opt/launcher/status.sh"
            ]
        );
    }

    #[test]
    fn fake_replays_in_order_and_checks_args() {
        let fake = FakeWsl::new(vec![
            (vec!["--version"], FakeWsl::ok("WSL version: 3.0.5.0\n")),
            (
                vec!["-l", "-q"],
                FakeWsl::fail("Error code: Wsl/Service/WSL_E_DISTRO_NOT_FOUND"),
            ),
        ]);
        let out = fake
            .run(&["--version"], None, Duration::from_secs(1))
            .unwrap();
        assert!(out.success());
        let out = fake
            .run(&["-l", "-q"], None, Duration::from_secs(1))
            .unwrap();
        assert!(!out.success());
        assert_eq!(out.error_kind(), WslErrorKind::DistroNotFound);
        fake.assert_done();
    }
}
