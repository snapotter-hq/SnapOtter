//! The Mac's side of the guest's two inputs. The launch environment goes on
//! a read-only disk with serial snapotter-env (Plan 2's guest contract), never
//! on vfkit's command line, which every user on the Mac can read in ps. The
//! control channel is the guest's vsock port 6 (stop_listener.py), which vfkit
//! maps to <run>/control.sock: one line out, one reply back, per connection.
use anyhow::{bail, Result};
use std::collections::BTreeMap;
use std::io::{self, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const ENV_DISK_BYTES: usize = 1 << 20;
/// Would change how PID 1 finds or loads programs, or s6-overlay's own settings.
pub const DENIED: [&str; 5] = ["PATH", "HOME", "SHELL", "IFS", "ENV"];
pub const DENIED_PREFIXES: [&str; 3] = ["LD_", "S6_", "PYTHON"];
/// Plan 3 sets HOST only where bind_loopback() is true, which isn't macOS; the
/// guest must leave it unset (Plan 1 Part C). PUID and PGID would make
/// entrypoint.sh edit /etc/passwd on the read-only root (A3).
const DROPPED: [&str; 3] = ["HOST", "PUID", "PGID"];

fn valid_key(key: &str) -> bool {
    let b = key.as_bytes();
    !b.is_empty()
        && b.len() <= 64
        && (b[0].is_ascii_uppercase() || b[0] == b'_')
        && b.iter()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || *c == b'_')
}

/// The environment the guest gets. Errors name keys, never values.
pub fn guest_env(
    shell_env: &BTreeMap<String, String>,
    port: u16,
) -> Result<BTreeMap<String, String>> {
    if port < 1024 {
        bail!("the macOS VM needs a port from 1024 up, not {port}");
    }
    let mut env = shell_env.clone();
    for key in DROPPED {
        env.remove(key);
    }
    for (key, value) in &env {
        if !valid_key(key)
            || DENIED.contains(&key.as_str())
            || DENIED_PREFIXES.iter().any(|p| key.starts_with(p))
        {
            bail!("the VM refuses the variable {key}");
        }
        if value.contains(['\n', '\r', '\0']) {
            bail!("{key} holds a newline or a NUL");
        }
    }
    // gvproxy forwards the same port on both sides and the guard pins PORT (spec 3.2).
    if env.get("PORT").map(String::as_str) != Some(port.to_string().as_str()) {
        bail!("PORT in the launch environment isn't the forwarded port {port}");
    }
    if env.get("SNAPOTTER_DESKTOP").map(String::as_str) != Some("1") {
        bail!("the launch environment lacks SNAPOTTER_DESKTOP=1");
    }
    if !env.contains_key("SNAPOTTER_DESKTOP_TOKEN") {
        bail!("the launch environment lacks the session token");
    }
    Ok(env)
}

/// The bytes of env.img: sorted KEY=VALUE lines, then NUL to 1 MiB.
pub fn env_disk_image(env: &BTreeMap<String, String>) -> Result<Vec<u8>> {
    let mut image = Vec::with_capacity(ENV_DISK_BYTES);
    for (key, value) in env {
        image.extend_from_slice(key.as_bytes());
        image.push(b'=');
        image.extend_from_slice(value.as_bytes());
        image.push(b'\n');
    }
    if image.len() >= ENV_DISK_BYTES {
        bail!("the launch environment is larger than its {ENV_DISK_BYTES}-byte disk");
    }
    image.resize(ENV_DISK_BYTES, 0);
    Ok(image)
}

/// The guest reads at most 64 bytes of command (stop_listener.py read_command).
const MAX_COMMAND_BYTES: usize = 63;
/// A diag reply is a few KiB; the cap only stops a runaway guest.
const MAX_REPLY_BYTES: u64 = 1 << 20;

pub fn send(socket: &Path, line: &str, timeout: Duration) -> io::Result<String> {
    if line.len() > MAX_COMMAND_BYTES || line.contains('\n') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "a control command is one line of at most 63 bytes",
        ));
    }
    let mut stream = UnixStream::connect(socket)?;
    stream.set_read_timeout(Some(timeout))?;
    stream.set_write_timeout(Some(timeout))?;
    stream.write_all(line.as_bytes())?;
    stream.write_all(b"\n")?;
    let mut bytes = Vec::new();
    stream.take(MAX_REPLY_BYTES).read_to_end(&mut bytes)?;
    let reply = String::from_utf8_lossy(&bytes).into_owned();
    if reply.is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::UnexpectedEof,
            "no reply: the guest's port 6 didn't answer",
        ));
    }
    Ok(reply)
}

pub fn settime_line(now: SystemTime) -> String {
    let ms = now
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("settime {ms}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::macos::scratch_dir;
    use std::io::{BufRead, BufReader};
    use std::os::unix::net::UnixListener;
    use std::thread;

    fn shell_env() -> BTreeMap<String, String> {
        [
            ("SNAPOTTER_DESKTOP", "1"),
            ("SNAPOTTER_DESKTOP_TOKEN", "t0ken"),
            ("AUTH_ENABLED", "false"),
            ("PORT", "1349"),
            ("WORKSPACE_PATH", "/data/workspace"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
    }

    #[test]
    fn the_guest_gets_the_shell_env_minus_host() {
        let mut env = shell_env();
        env.insert("HOST".into(), "127.0.0.1".into());
        let guest = guest_env(&env, 1349).unwrap();
        assert!(!guest.contains_key("HOST"));
        assert_eq!(guest["PORT"], "1349");
        assert_eq!(guest["WORKSPACE_PATH"], "/data/workspace");
    }

    #[test]
    fn refuses_what_would_move_pid_1_or_a_mismatched_port() {
        for key in ["LD_PRELOAD", "S6_KEEP_ENV", "PATH", "PYTHONPATH", "lower"] {
            let mut env = shell_env();
            env.insert(key.into(), "x".into());
            let err = guest_env(&env, 1349).unwrap_err().to_string();
            assert!(err.contains(key), "{err}");
        }
        assert!(
            guest_env(&shell_env(), 1350).is_err(),
            "PORT must be the forwarded port"
        );
        assert!(guest_env(&shell_env(), 80).is_err());
        let mut env = shell_env();
        env.remove("SNAPOTTER_DESKTOP_TOKEN");
        assert!(guest_env(&env, 1349).is_err());
    }

    #[test]
    fn errors_never_carry_a_value() {
        let mut env = shell_env();
        env.insert("AUTH_ENABLED".into(), "secret\nvalue".into());
        let err = guest_env(&env, 1349).unwrap_err().to_string();
        assert!(!err.contains("secret"));
    }

    #[test]
    fn the_env_disk_is_one_mib_of_lines_then_nul() {
        let image = env_disk_image(&guest_env(&shell_env(), 1349).unwrap()).unwrap();
        assert_eq!(image.len(), ENV_DISK_BYTES);
        let text_end = image.iter().position(|b| *b == 0).unwrap();
        let text = std::str::from_utf8(&image[..text_end]).unwrap();
        assert!(text.starts_with("AUTH_ENABLED=false\nPORT=1349\n"));
        assert!(text.ends_with("WORKSPACE_PATH=/data/workspace\n"));
        assert!(image[text_end..].iter().all(|b| *b == 0));
    }

    #[test]
    fn an_env_too_big_for_the_disk_is_refused() {
        let mut env = shell_env();
        env.insert("BIG".into(), "x".repeat(ENV_DISK_BYTES));
        assert!(env_disk_image(&env).is_err());
    }

    #[test]
    fn plan_2s_guest_reads_back_what_was_written() {
        // The loop from Plan 2's vm-init.sh, run here under sh on a real file.
        let dir = scratch_dir("envdisk");
        let img = dir.join("env.img");
        std::fs::write(
            &img,
            env_disk_image(&guest_env(&shell_env(), 1349).unwrap()).unwrap(),
        )
        .unwrap();
        let script = r#"while IFS= read -r line; do
  case $line in '') continue ;; [A-Z_]*=*) ;; *) exit 3 ;; esac
  export "$line"
done << EOF
$(tr -d '\000' < "$1")
EOF
printf '%s|%s|%s' "$PORT" "$SNAPOTTER_DESKTOP_TOKEN" "$WORKSPACE_PATH""#;
        let out = std::process::Command::new("sh")
            .arg("-c")
            .arg(script)
            .arg("sh")
            .arg(&img)
            .output()
            .unwrap();
        assert_eq!(
            String::from_utf8_lossy(&out.stdout),
            "1349|t0ken|/data/workspace"
        );
    }

    #[test]
    fn settime_sends_milliseconds() {
        let at = UNIX_EPOCH + Duration::from_millis(1_793_000_000_123);
        assert_eq!(settime_line(at), "settime 1793000000123");
    }

    #[test]
    fn send_writes_one_line_and_reads_to_eof() {
        let dir = scratch_dir("control-send");
        let sock = dir.join("control.sock");
        let listener = UnixListener::bind(&sock).unwrap();
        let server = thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let mut line = String::new();
            BufReader::new(&conn).read_line(&mut line).unwrap();
            conn.write_all(b"pong\n").unwrap();
            line
        });
        assert_eq!(
            send(&sock, "ping", Duration::from_secs(2)).unwrap(),
            "pong\n"
        );
        assert_eq!(server.join().unwrap(), "ping\n");
    }

    #[test]
    fn a_command_the_guest_would_truncate_is_refused_before_connecting() {
        let nowhere = std::path::Path::new("/nonexistent/control.sock");
        let err = send(nowhere, &"x".repeat(64), Duration::from_secs(1)).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidInput);
        let err = send(nowhere, "ping\nstop", Duration::from_secs(1)).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidInput);
    }

    #[test]
    fn a_diag_reply_with_odd_bytes_still_comes_back() {
        let dir = scratch_dir("control-diag");
        let sock = dir.join("control.sock");
        let listener = UnixListener::bind(&sock).unwrap();
        let server = thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let mut line = String::new();
            BufReader::new(&conn).read_line(&mut line).unwrap();
            conn.write_all(b"$ cat\n\xff\xfe\n").unwrap();
        });
        let reply = send(&sock, "diag", Duration::from_secs(2)).unwrap();
        server.join().unwrap();
        assert!(reply.starts_with("$ cat\n"));
    }

    #[test]
    fn an_empty_reply_is_an_error() {
        let dir = scratch_dir("control-empty");
        let sock = dir.join("control.sock");
        let listener = UnixListener::bind(&sock).unwrap();
        let server = thread::spawn(move || drop(listener.accept().unwrap()));
        assert!(send(&sock, "ping", Duration::from_secs(2)).is_err());
        server.join().unwrap();
    }
}
