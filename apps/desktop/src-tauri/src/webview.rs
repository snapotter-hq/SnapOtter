//! Navigation and download policy for the one window (spec §4.6, §3.2
//! control 6). The window shows the bundled setup page and the runtime's own
//! origin; any other web page opens in the system browser.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub use tauri::Url;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NavDecision {
    Allow,
    OpenExternally,
    Deny,
}

/// The bundled page's origin: tauri://localhost on Linux and macOS,
/// http://tauri.localhost on Windows.
pub fn is_bundled_page(url: &Url) -> bool {
    url.scheme() == "tauri"
        || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost"))
}

fn is_app_origin(url: &Url, app_port: Option<u16>) -> bool {
    url.scheme() == "http"
        && matches!(url.host_str(), Some("127.0.0.1") | Some("localhost"))
        && app_port.is_some()
        && url.port() == app_port
}

/// `app_port` is set once the runtime is ready, and None before.
pub fn classify_navigation(url: &Url, app_port: Option<u16>) -> NavDecision {
    if is_bundled_page(url) {
        return NavDecision::Allow;
    }
    match url.scheme() {
        "about" => NavDecision::Allow,
        // blob:http://127.0.0.1:1349/<uuid>: the inner URL carries the origin.
        "blob" => match Url::parse(url.path()) {
            Ok(inner) if is_app_origin(&inner, app_port) => NavDecision::Allow,
            _ => NavDecision::Deny,
        },
        "http" | "https" if is_app_origin(url, app_port) => NavDecision::Allow,
        "http" | "https" | "mailto" => NavDecision::OpenExternally,
        _ => NavDecision::Deny,
    }
}

/// The last path component of a server-suggested name, with characters no
/// desktop file system accepts replaced, and at most 200 characters.
pub fn sanitize_file_name(suggested: &str) -> String {
    let last = suggested.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = last
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches(|c: char| c == '.' || c.is_whitespace());
    if trimmed.is_empty() {
        return "download".to_string();
    }
    trimmed.chars().take(200).collect()
}

fn numbered(name: &str, n: u32) -> String {
    match name.rfind('.') {
        Some(dot) if dot > 0 => format!("{} ({n}){}", &name[..dot], &name[dot..]),
        _ => format!("{name} ({n})"),
    }
}

/// Picks a destination that neither exists nor belongs to a download still
/// in flight, so two results with one name don't overwrite each other.
#[derive(Default)]
pub struct DownloadNamer {
    reserved: Mutex<HashSet<PathBuf>>,
}

impl DownloadNamer {
    pub fn reserve(&self, dir: &Path, suggested: &str) -> PathBuf {
        let name = sanitize_file_name(suggested);
        let mut reserved = self.reserved.lock().unwrap();
        let mut candidate = dir.join(&name);
        let mut n = 1;
        while candidate.exists() || reserved.contains(&candidate) {
            candidate = dir.join(numbered(&name, n));
            n += 1;
        }
        reserved.insert(candidate.clone());
        candidate
    }

    pub fn release(&self, path: &Path) {
        self.reserved.lock().unwrap().remove(path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn the_bundled_page_and_the_runtime_origin_stay_in_the_window() {
        assert_eq!(
            classify_navigation(&u("tauri://localhost/index.html"), None),
            NavDecision::Allow
        );
        assert_eq!(
            classify_navigation(&u("http://tauri.localhost/index.html"), None),
            NavDecision::Allow
        );
        assert_eq!(
            classify_navigation(
                &u("http://127.0.0.1:1349/__desktop/session?t=x"),
                Some(1349)
            ),
            NavDecision::Allow
        );
        assert_eq!(
            classify_navigation(&u("http://localhost:1349/image/resize"), Some(1349)),
            NavDecision::Allow
        );
        assert_eq!(
            classify_navigation(&u("about:blank"), Some(1349)),
            NavDecision::Allow
        );
        assert_eq!(
            classify_navigation(&u("blob:http://127.0.0.1:1349/2f1c"), Some(1349)),
            NavDecision::Allow
        );
    }

    #[test]
    fn other_web_pages_open_in_the_browser() {
        assert_eq!(
            classify_navigation(&u("https://docs.snapotter.com/guide"), Some(1349)),
            NavDecision::OpenExternally
        );
        assert_eq!(
            classify_navigation(&u("http://127.0.0.1:8080/"), Some(1349)),
            NavDecision::OpenExternally
        );
        assert_eq!(
            classify_navigation(&u("mailto:contact@snapotter.com"), Some(1349)),
            NavDecision::OpenExternally
        );
        // Before the runtime is ready no port is the app's.
        assert_eq!(
            classify_navigation(&u("http://127.0.0.1:1349/"), None),
            NavDecision::OpenExternally
        );
    }

    #[test]
    fn everything_else_is_refused() {
        assert_eq!(
            classify_navigation(&u("file:///etc/passwd"), Some(1349)),
            NavDecision::Deny
        );
        assert_eq!(
            classify_navigation(&u("data:text/html,hi"), Some(1349)),
            NavDecision::Deny
        );
        assert_eq!(
            classify_navigation(&u("blob:https://evil.example/1"), Some(1349)),
            NavDecision::Deny
        );
        assert_eq!(
            classify_navigation(&u("javascript:alert(1)"), Some(1349)),
            NavDecision::Deny
        );
    }

    #[test]
    fn file_names_are_made_safe() {
        assert_eq!(sanitize_file_name("report.pdf"), "report.pdf");
        assert_eq!(sanitize_file_name("../../etc/passwd"), "passwd");
        assert_eq!(sanitize_file_name("a\\b:c*?.png"), "b_c__.png");
        assert_eq!(sanitize_file_name(".."), "download");
        assert_eq!(sanitize_file_name("  .hidden. "), "hidden");
        assert_eq!(sanitize_file_name(""), "download");
        assert_eq!(sanitize_file_name(&"x".repeat(300)).chars().count(), 200);
    }

    #[test]
    fn names_are_unique_on_disk_and_among_downloads_in_flight() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("out.png"), "").unwrap();
        let namer = DownloadNamer::default();
        let a = namer.reserve(dir.path(), "out.png");
        let b = namer.reserve(dir.path(), "out.png");
        assert_eq!(a, dir.path().join("out (1).png"));
        assert_eq!(b, dir.path().join("out (2).png"));
        namer.release(&a);
        assert_eq!(
            namer.reserve(dir.path(), "out.png"),
            dir.path().join("out (1).png")
        );
        assert_eq!(
            namer.reserve(dir.path(), "archive"),
            dir.path().join("archive")
        );
    }
}
