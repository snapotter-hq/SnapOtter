//! Log tails, scrubbing, and the Copy Diagnostics text (spec §4.5, §6.4: no
//! usernames or home paths, which become `<user>`).

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

const TAIL_WINDOW: u64 = 128 * 1024;
/// The diagnostics drawer and the failure card show this many runtime lines
/// (spec §4.5); the copied report carries REPORT_LINES.
pub const DRAWER_LINES: usize = 30;
const REPORT_LINES: usize = 200;

/// The last `n` lines of a log, read from its last 128 KiB.
pub fn tail_lines(path: &Path, n: usize) -> Vec<String> {
    let Ok(mut f) = File::open(path) else {
        return Vec::new();
    };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let start = len.saturating_sub(TAIL_WINDOW);
    if f.seek(SeekFrom::Start(start)).is_err() {
        return Vec::new();
    }
    let mut buf = Vec::new();
    if f.read_to_end(&mut buf).is_err() {
        return Vec::new();
    }
    let text = String::from_utf8_lossy(&buf);
    let mut lines: Vec<&str> = text.lines().collect();
    if start > 0 && !lines.is_empty() {
        lines.remove(0);
    }
    let from = lines.len().saturating_sub(n);
    lines[from..].iter().map(|l| l.to_string()).collect()
}

#[derive(Clone, Debug, Default)]
pub struct Scrubber {
    home: Option<String>,
    user: Option<String>,
    secrets: Vec<String>,
}

impl Scrubber {
    pub fn new(home: Option<String>, user: Option<String>) -> Self {
        Self {
            home: home.filter(|h| h.len() > 1),
            // A one or two letter name would mangle ordinary words.
            user: user.filter(|u| u.len() >= 3),
            secrets: Vec::new(),
        }
    }

    pub fn from_env() -> Self {
        let home = std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .ok();
        let user = std::env::var("USER")
            .or_else(|_| std::env::var("USERNAME"))
            .ok();
        Self::new(home, user)
    }

    pub fn with_secret(mut self, secret: &str) -> Self {
        if secret.len() >= 8 {
            self.secrets.push(secret.to_string());
        }
        self
    }

    pub fn scrub(&self, line: &str) -> String {
        let mut out = mask_query_tokens(line);
        for s in &self.secrets {
            out = out.replace(s.as_str(), "<secret>");
        }
        if let Some(h) = &self.home {
            out = out.replace(h.as_str(), "<user>");
        }
        if let Some(u) = &self.user {
            out = out.replace(u.as_str(), "<user>");
        }
        out
    }
}

/// Replaces the hex value of every `?t=` or `&t=` with `<secret>`: the
/// session URL carries the launch token, and a line logged under an earlier
/// token than the one `with_secret` knows still has to lose it.
fn mask_query_tokens(line: &str) -> String {
    let b = line.as_bytes();
    let mut out = String::with_capacity(line.len());
    let mut copied = 0;
    let mut i = 0;
    while i + 3 < b.len() {
        if (b[i] == b'?' || b[i] == b'&') && b[i + 1] == b't' && b[i + 2] == b'=' {
            let start = i + 3;
            let end = start
                + b[start..]
                    .iter()
                    .take_while(|c| c.is_ascii_hexdigit())
                    .count();
            if end > start {
                out.push_str(&line[copied..start]);
                out.push_str("<secret>");
                copied = end;
                i = end;
                continue;
            }
        }
        i += 1;
    }
    out.push_str(&line[copied..]);
    out
}

pub struct ReportInput<'a> {
    pub shell_version: &'a str,
    pub runtime_version: Option<&'a str>,
    pub backend: &'a str,
    pub install_format: Option<&'a str>,
    /// One line describing the current state, e.g. "failed vm_boot runtime_exited".
    pub state_line: &'a str,
    pub runtime_log: &'a Path,
    pub shell_log: &'a Path,
}

pub fn render_report(input: &ReportInput<'_>, scrubber: &Scrubber) -> String {
    let mut out = String::new();
    out.push_str(&format!("SnapOtter desktop {}\n", input.shell_version));
    out.push_str(&format!(
        "runtime: {}\n",
        input.runtime_version.unwrap_or("none")
    ));
    out.push_str(&format!(
        "backend: {}, format: {}\n",
        input.backend,
        input.install_format.unwrap_or("dev")
    ));
    out.push_str(&format!(
        "os: {} {}\n",
        std::env::consts::OS,
        std::env::consts::ARCH
    ));
    out.push_str(&format!("state: {}\n", input.state_line));
    out.push_str(&format!("\n--- runtime.log (last {REPORT_LINES} lines)\n"));
    for l in tail_lines(input.runtime_log, REPORT_LINES) {
        out.push_str(&scrubber.scrub(&l));
        out.push('\n');
    }
    out.push_str("\n--- shell.log (last 50 lines)\n");
    for l in tail_lines(input.shell_log, 50) {
        out.push_str(&scrubber.scrub(&l));
        out.push('\n');
    }
    out
}

/// What the diagnostics drawer shows: the runtime log's last DRAWER_LINES lines.
pub fn drawer_tail(runtime_log: &Path, scrubber: &Scrubber) -> String {
    tail_lines(runtime_log, DRAWER_LINES)
        .iter()
        .map(|l| scrubber.scrub(l) + "\n")
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn tails_drop_a_partial_first_line_and_keep_the_last_n() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("log");
        let mut text = String::new();
        for i in 0..20_000 {
            text.push_str(&format!("line {i}\n"));
        }
        fs::write(&p, &text).unwrap();
        let tail = tail_lines(&p, 3);
        assert_eq!(tail, vec!["line 19997", "line 19998", "line 19999"]);
        assert!(tail_lines(&dir.path().join("missing"), 3).is_empty());
    }

    #[test]
    fn scrubbing_hides_home_user_and_secrets() {
        let s = Scrubber::new(Some("/home/siddharth".into()), Some("siddharth".into()))
            .with_secret("abcdef0123456789");
        assert_eq!(
            s.scrub("open /home/siddharth/x by siddharth with t=abcdef0123456789"),
            "open <user>/x by <user> with t=<secret>"
        );
        assert_eq!(
            Scrubber::new(None, Some("al".into())).scrub("all well"),
            "all well"
        );
    }

    #[test]
    fn session_urls_lose_their_token_even_without_the_secret() {
        let s = Scrubber::new(None, None);
        assert_eq!(
            s.scrub("GET /__desktop/session?t=abcdef0123456789 200"),
            "GET /__desktop/session?t=<secret> 200"
        );
        assert_eq!(
            s.scrub("http://127.0.0.1:1349/x?a=1&t=00ff&t=9a"),
            "http://127.0.0.1:1349/x?a=1&t=<secret>&t=<secret>"
        );
        // Only hex after ?t= or &t=; other words stay.
        assert_eq!(
            s.scrub("start t=abc ?t= &t=xyz at=ff"),
            "start t=abc ?t= &t=xyz at=ff"
        );
    }

    #[test]
    fn the_report_carries_versions_and_scrubbed_tails() {
        let dir = tempfile::tempdir().unwrap();
        let rt = dir.path().join("runtime.log");
        fs::write(&rt, "boot by siddharth\n").unwrap();
        let report = render_report(
            &ReportInput {
                shell_version: "0.1.0",
                runtime_version: Some("2.3.0-r1"),
                backend: "bwrap",
                install_format: Some("deb"),
                state_line: "failed vm_boot runtime_exited",
                runtime_log: &rt,
                shell_log: &dir.path().join("none"),
            },
            &Scrubber::new(None, Some("siddharth".into())),
        );
        assert!(report.contains("runtime: 2.3.0-r1"));
        assert!(report.contains("boot by <user>"));
        assert!(!report.contains("siddharth"));
    }

    fn numbered_log(dir: &Path, n: usize) -> std::path::PathBuf {
        let rt = dir.join("runtime.log");
        let body: String = (1..=n)
            .map(|i| format!("line {i} by siddharth\n"))
            .collect();
        fs::write(&rt, body).unwrap();
        rt
    }

    #[test]
    fn the_copied_report_keeps_200_runtime_lines() {
        let dir = tempfile::tempdir().unwrap();
        let rt = numbered_log(dir.path(), 250);
        let report = render_report(
            &ReportInput {
                shell_version: "0.1.0",
                runtime_version: None,
                backend: "bwrap",
                install_format: None,
                state_line: "ready",
                runtime_log: &rt,
                shell_log: &dir.path().join("none"),
            },
            &Scrubber::new(None, Some("siddharth".into())),
        );
        assert!(report.contains("--- runtime.log (last 200 lines)\nline 51 by <user>\n"));
        assert!(!report.contains("line 50 "));
    }

    #[test]
    fn the_drawer_shows_the_last_30_runtime_lines_only() {
        let dir = tempfile::tempdir().unwrap();
        let rt = numbered_log(dir.path(), 250);
        let tail = drawer_tail(&rt, &Scrubber::new(None, Some("siddharth".into())));
        let lines: Vec<&str> = tail.lines().collect();
        assert_eq!(lines.len(), DRAWER_LINES);
        assert_eq!(lines[0], "line 221 by <user>");
        assert_eq!(lines[29], "line 250 by <user>");
    }
}
