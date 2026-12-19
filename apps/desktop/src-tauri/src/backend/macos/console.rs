//! Carries the guest console into the runtime log through a FIFO.
//!
//! vfkit opens a serial `logFilePath` itself, without O_APPEND, so after the
//! shell truncates the log at its cap vfkit keeps writing at its old offset
//! and leaves a hole of zeros. vfkit writes to this FIFO instead, and the
//! pump below copies the bytes into the log through a descriptor opened for
//! append, which always lands at the current end.
use std::ffi::CString;
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Read, Write};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::OpenOptionsExt;
use std::os::unix::io::AsRawFd;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};

/// The longest the pump waits for data before it looks at the quit flag.
/// Data wakes it at once: a sleep here would cap the console at one pipe
/// buffer per nap and stall a guest that prints a lot, including at shutdown.
const IDLE_WAIT_MS: libc::c_int = 100;

#[derive(Debug)]
pub struct ConsolePump {
    fifo: PathBuf,
    quit: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl ConsolePump {
    /// Creates the FIFO (replacing a leftover one) and starts copying from it
    /// into `log`. The pump holds the FIFO open for reading and writing, so
    /// vfkit opening or closing its end neither blocks nor ends the stream.
    pub fn start(fifo: &Path, log: &Path) -> io::Result<Self> {
        match fs::remove_file(fifo) {
            Ok(()) => {}
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        let c_path = CString::new(fifo.as_os_str().as_bytes())
            .map_err(|_| io::Error::new(ErrorKind::InvalidInput, "NUL in the FIFO path"))?;
        // SAFETY: c_path is a valid NUL-terminated string for the call.
        if unsafe { libc::mkfifo(c_path.as_ptr(), 0o600) } != 0 {
            return Err(io::Error::last_os_error());
        }
        let mut reader = OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(fifo)?;
        let mut out = OpenOptions::new().create(true).append(true).open(log)?;
        let quit = Arc::new(AtomicBool::new(false));
        let flag = quit.clone();
        let thread = thread::spawn(move || pump(&mut reader, &mut out, &flag));
        Ok(Self {
            fifo: fifo.to_path_buf(),
            quit,
            thread: Some(thread),
        })
    }

    pub fn path(&self) -> &Path {
        &self.fifo
    }
}

impl Drop for ConsolePump {
    fn drop(&mut self) {
        self.quit.store(true, Ordering::SeqCst);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
        let _ = fs::remove_file(&self.fifo);
    }
}

/// Copies until `quit` is set, then once more to the end of what's queued.
fn pump(reader: &mut File, out: &mut File, quit: &AtomicBool) {
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let stopping = quit.load(Ordering::SeqCst);
        match reader.read(&mut buf) {
            Ok(0) => {}
            Ok(n) => {
                if out.write_all(&buf[..n]).is_err() {
                    return;
                }
                continue;
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => {}
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(_) => return,
        }
        if stopping {
            return;
        }
        wait_readable(reader);
    }
}

fn wait_readable(fifo: &File) {
    let mut fds = libc::pollfd {
        fd: fifo.as_raw_fd(),
        events: libc::POLLIN,
        revents: 0,
    };
    // SAFETY: fds is one valid pollfd and the count says so. An error or an
    // early return only makes the caller read again.
    unsafe { libc::poll(&mut fds, 1, IDLE_WAIT_MS) };
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::macos::scratch_dir;
    use crate::paths::LogCap;
    use std::time::{Duration, Instant};

    fn until(what: &str, mut done: impl FnMut() -> bool) {
        let t = Instant::now();
        while !done() {
            assert!(t.elapsed() < Duration::from_secs(10), "timed out: {what}");
            thread::sleep(Duration::from_millis(10));
        }
    }

    #[test]
    fn a_console_writer_opened_like_vfkit_leaves_no_nuls_across_two_caps() {
        let dir = scratch_dir("console-pump");
        let log = dir.join("runtime.log");
        let fifo = dir.join("console.fifo");
        let pump = ConsolePump::start(&fifo, &log).unwrap();
        // vfkit does os.Create on logFilePath: write-only, create, truncate,
        // no append, and one descriptor for the life of the VM.
        let mut vfkit = File::create(pump.path()).unwrap();
        let mut cap = LogCap::new(100);
        let size = |p: &Path| fs::metadata(p).map(|m| m.len()).unwrap_or(0);
        let mut capped = 0;
        for round in 0..2 {
            for i in 0..30 {
                writeln!(vfkit, "round {round} line {i:03}").unwrap();
            }
            vfkit.flush().unwrap();
            // The whole burst, not just past the cap: a tail the pump copies
            // after the cap would leave the log over it at the end.
            let last = format!("round {round} line 029");
            until("the pump to copy the burst", || {
                fs::read_to_string(&log).is_ok_and(|s| s.contains(&last))
            });
            if cap.check(&log).unwrap() {
                capped += 1;
            }
        }
        // A last burst lands after the second cap, at the log's new end.
        writeln!(vfkit, "after the caps").unwrap();
        until("the last line", || {
            fs::read_to_string(&log).is_ok_and(|s| s.contains("after the caps"))
        });
        assert_eq!(capped, 2, "the cap fires twice");
        let text = fs::read(&log).unwrap();
        assert!(!text.contains(&0), "no NULs in runtime.log");
        assert!(size(&log) <= 100, "the log stays near the cap");
        let earlier = fs::read(dir.join("runtime.log.earlier")).unwrap();
        assert!(!earlier.contains(&0), "no NULs in runtime.log.earlier");
        assert!(String::from_utf8_lossy(&earlier).contains("round"));
        drop(pump);
        assert!(!fifo.exists(), "the FIFO goes with the pump");
    }

    #[test]
    fn a_blocking_writer_isnt_slowed_to_a_pipe_buffer_per_nap() {
        let dir = scratch_dir("console-speed");
        let log = dir.join("runtime.log");
        let pump = ConsolePump::start(&dir.join("console.fifo"), &log).unwrap();
        let mut vfkit = File::create(pump.path()).unwrap();
        let chunk = vec![b'x'; 4096];
        for _ in 0..4096 {
            vfkit.write_all(&chunk).unwrap();
        }
        // 16 MiB; a napping pump moves about 1 MiB a second at best.
        let started = Instant::now();
        until("16 MiB to arrive", || {
            fs::metadata(&log).is_ok_and(|m| m.len() == 16 * 1024 * 1024)
        });
        assert!(started.elapsed() < Duration::from_secs(8));
    }

    #[test]
    fn a_plain_file_writer_is_what_leaves_the_hole() {
        // Pins the bug the pump exists for: without it a File::create writer
        // keeps its offset across the cap's truncate.
        use std::io::Seek;
        let dir = scratch_dir("console-hole");
        let log = dir.join("runtime.log");
        let mut w = File::create(&log).unwrap();
        w.write_all(&[b'x'; 50]).unwrap();
        fs::OpenOptions::new()
            .write(true)
            .open(&log)
            .unwrap()
            .set_len(0)
            .unwrap();
        w.write_all(b"y").unwrap();
        assert_eq!(w.stream_position().unwrap(), 51);
        assert!(fs::read(&log).unwrap().contains(&0));
    }
}
