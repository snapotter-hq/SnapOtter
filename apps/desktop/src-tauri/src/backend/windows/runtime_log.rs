//! runtime.log on Windows, where the shell's own pumps are its only writer.
//!
//! LogCap's copy-then-truncate loses whatever a separate writer appends
//! between the copy's last read and the truncate. That window is one
//! syscall of code but as long in time as the capping thread stays off the
//! CPU, and under load Windows keeps it off for a long time: on the fleet
//! laptop with every core busy, the supervisor thread sat 218 ms between
//! the two and a tight writer lost 5,493 lines in one cap. The pumps here
//! are the log's only writer and write through one lock, so the cap runs
//! under that lock, between two lines, and nothing can land in the window.

use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use crate::paths::LogCap;

pub struct CappedLog {
    file: File,
    path: PathBuf,
    cap: LogCap,
    max: u64,
    len: u64,
}

impl CappedLog {
    pub fn open(path: &Path, max: u64) -> io::Result<Self> {
        let file = OpenOptions::new().create(true).append(true).open(path)?;
        let len = file.metadata()?.len();
        Ok(Self {
            file,
            path: path.to_path_buf(),
            cap: LogCap::whole(max),
            max,
            len,
        })
    }

    /// Appends one line, then caps the log if it went past `max`. Returns
    /// whether it moved the log aside.
    pub fn line(&mut self, line: &str) -> io::Result<bool> {
        let mut buf = Vec::with_capacity(line.len() + 1);
        buf.extend_from_slice(line.as_bytes());
        buf.push(b'\n');
        self.file.write_all(&buf)?;
        self.len += buf.len() as u64;
        if self.len <= self.max {
            return Ok(false);
        }
        let moved = self.cap.check(&self.path)?;
        self.len = self.file.metadata()?.len();
        Ok(moved)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::{Arc, Mutex};

    #[test]
    fn two_pumps_through_the_lock_lose_nothing_across_caps() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("runtime.log");
        let earlier = dir.path().join("runtime.log.earlier");
        let capped = Arc::new(Mutex::new(CappedLog::open(&log, 4096).unwrap()));
        let seen = Arc::new(Mutex::new(Vec::<u8>::new()));
        const LINES: u32 = 20_000;
        let pumps: Vec<_> = ["out", "err"]
            .into_iter()
            .map(|name| {
                let (capped, seen, earlier) = (capped.clone(), seen.clone(), earlier.clone());
                std::thread::spawn(move || {
                    let mut caps = 0u32;
                    for i in 0..LINES {
                        let mut log = capped.lock().unwrap();
                        if log.line(&format!("{name} {i:06}")).unwrap() {
                            caps += 1;
                            // Read before the next line can replace the copy.
                            seen.lock().unwrap().extend(fs::read(&earlier).unwrap());
                        }
                    }
                    caps
                })
            })
            .collect();
        let caps: u32 = pumps.into_iter().map(|p| p.join().unwrap()).sum();
        let mut all = seen.lock().unwrap().clone();
        all.extend(fs::read(&log).unwrap());
        assert!(caps > 10, "the cap fired {caps} times");
        assert!(!all.contains(&0), "a NUL reached the log");
        let text = String::from_utf8(all).unwrap();
        for name in ["out", "err"] {
            let numbers: Vec<u32> = text
                .lines()
                .filter_map(|l| l.strip_prefix(name)?.trim().parse().ok())
                .collect();
            assert_eq!(numbers, (0..LINES).collect::<Vec<_>>(), "{name}");
        }
    }

    #[test]
    fn an_existing_log_counts_toward_the_cap() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("runtime.log");
        fs::write(&log, "0123456789").unwrap();
        let mut capped = CappedLog::open(&log, 12).unwrap();
        assert!(!capped.line("a").unwrap(), "12 bytes is at the cap");
        assert!(capped.line("b").unwrap());
        assert_eq!(
            fs::read_to_string(dir.path().join("runtime.log.earlier")).unwrap(),
            "0123456789a\nb\n"
        );
        assert_eq!(fs::metadata(&log).unwrap().len(), 0);
        capped.line("c").unwrap();
        assert_eq!(fs::read_to_string(&log).unwrap(), "c\n");
    }
}
