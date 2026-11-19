//! Minimal HTTP/1.1 over a unix socket, for the vfkit and gvproxy APIs (Plan 4 Task 3).
//!
//! Both servers are Go `net/http`, so `Connection: close` ends the reply with EOF and no HTTP crate
//! is needed. Reads are capped in size and in total time so a wedged peer cannot hang or balloon us.
use std::io::{self, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::{Duration, Instant};

/// Only the status line matters; anything past this is dropped.
const MAX_RESPONSE_BYTES: usize = 64 * 1024;

/// Sends one request and returns the response's status code. `timeout` bounds the whole call,
/// not each read.
pub fn request(
    socket: &Path,
    method: &str,
    path: &str,
    body: &str,
    timeout: Duration,
) -> io::Result<u16> {
    let deadline = Instant::now() + timeout;
    let mut stream = UnixStream::connect(socket)?;
    stream.set_write_timeout(Some(timeout))?;
    let head = format!(
        "{method} {path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(body.as_bytes())?;
    let mut response = Vec::new();
    // A read error after the status line still counts: vfkit can exit before it
    // finishes writing its HardStop reply (A2).
    let _ = read_bounded(&mut stream, &mut response, deadline);
    parse_status(&response).ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::UnexpectedEof,
            "no HTTP status line in the reply",
        )
    })
}

fn read_bounded(stream: &mut UnixStream, out: &mut Vec<u8>, deadline: Instant) -> io::Result<()> {
    let mut chunk = [0u8; 4096];
    while out.len() < MAX_RESPONSE_BYTES {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "the reply took too long",
            ));
        }
        stream.set_read_timeout(Some(left))?;
        match stream.read(&mut chunk)? {
            0 => break,
            n => out.extend_from_slice(&chunk[..n]),
        }
    }
    Ok(())
}

pub fn parse_status(response: &[u8]) -> Option<u16> {
    let line = response.split(|b| *b == b'\n').next()?;
    let mut parts = std::str::from_utf8(line).ok()?.split_whitespace();
    if !parts.next()?.starts_with("HTTP/1.") {
        return None;
    }
    parts.next()?.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::macos::scratch_dir;
    use std::os::unix::net::UnixListener;
    use std::thread;

    #[test]
    fn parses_status_lines() {
        assert_eq!(parse_status(b"HTTP/1.1 202 Accepted\r\n\r\n"), Some(202));
        assert_eq!(
            parse_status(b"HTTP/1.0 200 OK\r\nX: y\r\n\r\nbody"),
            Some(200)
        );
        assert_eq!(parse_status(b""), None);
        assert_eq!(parse_status(b"pong\n"), None);
    }

    /// The whole request: `request` writes the head and the body separately,
    /// so one read can return only the head.
    fn read_request(conn: &mut UnixStream) -> String {
        let mut seen = Vec::new();
        let mut chunk = [0u8; 1024];
        loop {
            let text = String::from_utf8_lossy(&seen).into_owned();
            if let Some(head_end) = text.find("\r\n\r\n") {
                let body_len = text[..head_end]
                    .lines()
                    .find_map(|l| l.strip_prefix("Content-Length: "))
                    .and_then(|n| n.trim().parse::<usize>().ok())
                    .unwrap_or(0);
                if seen.len() >= head_end + 4 + body_len {
                    return text;
                }
            }
            let n = conn.read(&mut chunk).unwrap();
            assert!(n > 0, "the client hung up mid-request: {text:?}");
            seen.extend_from_slice(&chunk[..n]);
        }
    }

    #[test]
    fn sends_the_request_and_reads_the_status() {
        let dir = scratch_dir("unix-http");
        let sock = dir.join("api.sock");
        let listener = UnixListener::bind(&sock).unwrap();
        let server = thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let seen = read_request(&mut conn);
            conn.write_all(b"HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\n\r\n")
                .unwrap();
            seen
        });
        let status = request(
            &sock,
            "POST",
            "/vm/state",
            r#"{"state":"HardStop"}"#,
            Duration::from_secs(2),
        )
        .unwrap();
        let seen = server.join().unwrap();
        assert_eq!(status, 202);
        assert!(seen.starts_with("POST /vm/state HTTP/1.1\r\n"));
        assert!(seen.contains("Content-Length: 20\r\n"));
        assert!(seen.ends_with(r#"{"state":"HardStop"}"#));
    }

    #[test]
    fn a_server_that_closes_without_a_status_is_an_error() {
        let dir = scratch_dir("unix-http-eof");
        let sock = dir.join("api.sock");
        let listener = UnixListener::bind(&sock).unwrap();
        let server = thread::spawn(move || drop(listener.accept().unwrap()));
        assert!(request(&sock, "GET", "/", "", Duration::from_secs(2)).is_err());
        server.join().unwrap();
    }

    #[test]
    fn a_missing_socket_is_an_error() {
        let dir = scratch_dir("unix-http-missing");
        assert!(request(
            &dir.join("nope.sock"),
            "GET",
            "/",
            "",
            Duration::from_secs(1)
        )
        .is_err());
    }

    #[test]
    fn an_endless_body_is_cut_off_and_the_status_still_returns() {
        let dir = scratch_dir("unix-http-big");
        let sock = dir.join("api.sock");
        let listener = UnixListener::bind(&sock).unwrap();
        let server = thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let mut buf = [0u8; 1024];
            let _ = conn.read(&mut buf);
            let _ = conn.write_all(b"HTTP/1.1 200 OK\r\n\r\n");
            let junk = [b'x'; 8192];
            // Stops on EPIPE once the client hangs up after hitting its cap.
            while conn.write_all(&junk).is_ok() {}
        });
        let status = request(&sock, "GET", "/", "", Duration::from_secs(5)).unwrap();
        assert_eq!(status, 200);
        server.join().unwrap();
    }

    #[test]
    fn a_stalled_reply_times_out_in_total_time() {
        let dir = scratch_dir("unix-http-stall");
        let sock = dir.join("api.sock");
        let listener = UnixListener::bind(&sock).unwrap();
        let server = thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let mut buf = [0u8; 1024];
            let _ = conn.read(&mut buf);
            // Trickle bytes under the per-read timeout so only a total deadline can stop it.
            for _ in 0..20 {
                if conn.write_all(b" ").is_err() {
                    return;
                }
                thread::sleep(Duration::from_millis(100));
            }
        });
        let started = Instant::now();
        let result = request(&sock, "GET", "/", "", Duration::from_millis(500));
        assert!(result.is_err());
        assert!(started.elapsed() < Duration::from_millis(1500));
        server.join().unwrap();
    }
}
