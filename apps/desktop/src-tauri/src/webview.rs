//! Navigation and download policy for the one window (spec §4.6, §3.2
//! control 6). The window shows the bundled setup page and the runtime's own
//! origin; any other web page opens in the system browser.

use std::collections::HashSet;
use std::fs;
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
/// http://tauri.localhost on Windows. Each OS trusts only its own, so on
/// Linux and macOS a page at http://tauri.localhost (which DNS could point
/// anywhere) is just another web page.
pub fn is_bundled_page(url: &Url) -> bool {
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        "http" | "https" => cfg!(windows) && url.host_str() == Some("tauri.localhost"),
        _ => false,
    }
}

/// The bundled page, or in a dev build (`dev_url` set) the Vite server it
/// comes from. The one test for "is this our own page", used by navigation
/// and by the command guard.
pub fn is_bundled(url: &Url, dev_url: Option<&Url>) -> bool {
    is_bundled_page(url)
        || dev_url.is_some_and(|dev| dev.origin() == url.origin() && dev.origin().is_tuple())
}

/// The runtime's own page: http on loopback at the port it is Ready on.
pub fn is_app_origin(url: &Url, app_port: Option<u16>) -> bool {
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

/// Loads `url` in place of the current page, so the page doesn't stay in
/// the back list. The window uses it to leave the bundled page for the
/// app: otherwise Back, or the mouse's back button, returns to the setup
/// screen. The URL holds the session token; it goes only into
/// this script, never a log.
pub fn replace_location_script(url: &Url) -> String {
    let quoted = serde_json::to_string(url.as_str()).expect("a string always serializes");
    format!("window.location.replace({quoted})")
}

/// Turns off the page's "Leave this page?" prompt for the rest of its life:
/// a capturing listener stops every other beforeunload listener, and the
/// event can no longer ask for the prompt even if one runs first. Only for
/// a page the shell is taking away on purpose (an idle stop), after asking it
/// about unsaved work: WebKitGTK and WebView2 would otherwise leave the
/// window stuck on the prompt while the runtime stops under it.
const NO_LEAVE_PROMPT: &str = r#"(()=>{try{window.onbeforeunload=null;window.addEventListener("beforeunload",e=>e.stopImmediatePropagation(),true);const p=window.BeforeUnloadEvent&&BeforeUnloadEvent.prototype;if(p){Object.defineProperty(p,"preventDefault",{value(){},configurable:true});Object.defineProperty(p,"returnValue",{get(){return ""},set(){},configurable:true});}}catch(_){}})();"#;

/// replace_location_script without the page's leave prompt.
pub fn leave_without_prompt_script(url: &Url) -> String {
    format!("{NO_LEAVE_PROMPT}{}", replace_location_script(url))
}

/// Opens `url` from the current page, which stays in the back list as it does
/// for any navigation, without the page's leave prompt. Only after the user
/// answered the shell's own dialog (leave_guard.rs).
pub fn open_without_prompt_script(url: &Url) -> String {
    let quoted = serde_json::to_string(url.as_str()).expect("a string always serializes");
    format!("{NO_LEAVE_PROMPT}window.location.assign({quoted})")
}

/// Remembers in the page whether somebody has put work into it.
pub const WORK_MARK_SCRIPT: &str = include_str!("js/work-mark.js");

/// Evaluates to "none" when leaving the page loses nothing, and "unsaved"
/// when it would lose work. WORK_MARK_SCRIPT knows about added files, changed
/// settings and edits. The web app's own leave guard (navigation-guard.tsx),
/// asked by sending it the event a real navigation would, knows about a
/// running job, a result nobody has downloaded and an unsaved editor document.
pub const UNSAVED_WORK: &str = r#"(()=>{try{const holds=window.__snapotterHoldsWork;if(typeof holds!=="function")return"unknown";if(holds())return"unsaved";const e=new Event("beforeunload",{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented?"unsaved":"none"}catch(_){return"unknown"}})()"#;

/// Asks what leaving the page now would lose.
pub const LEAVING: &str = include_str!("js/leaving.js");

/// What leaving the page would lose.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AtStake {
    Nothing,
    /// Files or settings nobody has run yet, or a page that doesn't answer.
    Page,
    /// Unsaved edits in the image editor, or an editor that doesn't answer.
    Editor,
}

impl AtStake {
    /// Reads the answer to LEAVING, a JSON string. `on_editor` decides for a
    /// page that gave none.
    pub fn from_answer(answer: Option<&str>, on_editor: bool) -> Self {
        match answer {
            Some("\"none\"") => Self::Nothing,
            Some("\"files\"") => Self::Page,
            Some("\"editor\"") => Self::Editor,
            _ if on_editor => Self::Editor,
            _ => Self::Page,
        }
    }
}

/// What the page said when asked whether it holds work.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PageWork {
    None,
    Unsaved,
    /// No answer, or an odd one: the page is stuck, crashed or blank.
    Unknown,
}

impl PageWork {
    /// Reads the answer to UNSAVED_WORK, a JSON string.
    pub fn from_answer(answer: &str) -> Self {
        match answer {
            "\"none\"" => Self::None,
            "\"unsaved\"" => Self::Unsaved,
            _ => Self::Unknown,
        }
    }
}

/// Stem bytes kept from a long name. With an extension of at most
/// `MAX_EXTENSION_BYTES` the result stays inside the 255-byte name limit of
/// ext4, APFS and NTFS, with room for a " (n)" suffix.
const MAX_STEM_BYTES: usize = 200;
const MAX_EXTENSION_BYTES: usize = 40;

/// Unicode format characters (category Cf) that render as nothing: a
/// right-to-left override makes `invoice\u{202E}gpj.exe` display as
/// `invoiceexe.jpg`.
fn is_invisible_format(c: char) -> bool {
    matches!(
        c,
        '\u{00AD}'
            | '\u{061C}'
            | '\u{180E}'
            | '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{2064}'
            | '\u{2066}'..='\u{206F}'
            | '\u{FEFF}'
            | '\u{FFF9}'..='\u{FFFB}'
    )
}

/// Windows opens a device instead of a file for these names, with or without
/// an extension, in any case.
fn is_reserved_windows_name(name: &str) -> bool {
    let base = name.split('.').next().unwrap_or("").trim_end();
    let upper = base.to_ascii_uppercase();
    match upper.as_str() {
        "CON" | "PRN" | "AUX" | "NUL" => true,
        _ => {
            let b = upper.as_bytes();
            b.len() == 4
                && (upper.starts_with("COM") || upper.starts_with("LPT"))
                && (b'1'..=b'9').contains(&b[3])
        }
    }
}

fn trim_dots_and_spaces(s: &str) -> &str {
    s.trim_matches(|c: char| c == '.' || c.is_whitespace())
}

/// The longest prefix of `s` of at most `max` bytes that ends on a char
/// boundary.
fn cut_to_bytes(s: &str, max: usize) -> &str {
    if s.len() <= max {
        return s;
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

/// The last path component of a server-suggested name, with characters no
/// desktop file system accepts (and invisible ones that disguise a name)
/// replaced, Windows device names defused, and a stem of at most 200 bytes.
pub fn sanitize_file_name(suggested: &str) -> String {
    let last = suggested.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = last
        .chars()
        .map(|c| {
            if c.is_control()
                || is_invisible_format(c)
                || matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|')
            {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = trim_dots_and_spaces(&cleaned);
    if trimmed.is_empty() {
        return "download".to_string();
    }
    let (stem, ext) = match trimmed.rfind('.') {
        Some(dot) if trimmed.len() - dot <= MAX_EXTENSION_BYTES => trimmed.split_at(dot),
        _ => (trimmed, ""),
    };
    let stem = trim_dots_and_spaces(cut_to_bytes(stem, MAX_STEM_BYTES));
    let name = format!("{stem}{ext}");
    if is_reserved_windows_name(&name) {
        format!("_{name}")
    } else {
        name
    }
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
        // symlink_metadata, so a dangling link (which exists() reports as
        // absent) still counts as taken.
        while fs::symlink_metadata(&candidate).is_ok() || reserved.contains(&candidate) {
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
    fn the_windows_bundled_origin_is_only_trusted_on_windows() {
        let expected = if cfg!(windows) {
            NavDecision::Allow
        } else {
            NavDecision::OpenExternally
        };
        assert_eq!(
            classify_navigation(&u("http://tauri.localhost/index.html"), None),
            expected
        );
        assert_eq!(
            classify_navigation(&u("https://tauri.localhost/index.html"), None),
            expected
        );
    }

    #[test]
    fn a_tauri_url_on_another_host_is_refused() {
        assert_eq!(
            classify_navigation(&u("tauri://evil.example/index.html"), Some(1349)),
            NavDecision::Deny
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
        assert_eq!(sanitize_file_name(&"x".repeat(300)).len(), 200);
    }

    #[test]
    fn long_multibyte_names_fit_in_255_bytes_and_keep_the_extension() {
        for unit in ["\u{6F22}", "\u{1F600}", "a\u{1F600}"] {
            let name = sanitize_file_name(&format!("{}.png", unit.repeat(300)));
            assert!(name.len() <= 255, "{} bytes", name.len());
            assert!(name.ends_with(".png"), "{name}");
            assert!(name.len() > 150, "{} bytes", name.len());
        }
    }

    #[test]
    fn truncation_never_leaves_a_trailing_dot_or_space() {
        let name = sanitize_file_name(&format!("{}{}.png", "x".repeat(199), ". ".repeat(20)));
        assert_eq!(name, format!("{}.png", "x".repeat(199)));
    }

    #[test]
    fn invisible_format_characters_are_replaced() {
        assert_eq!(
            sanitize_file_name("invoice\u{202E}gpj.exe"),
            "invoice_gpj.exe"
        );
        for c in [
            '\u{200B}', '\u{200F}', '\u{202A}', '\u{2060}', '\u{2064}', '\u{2066}', '\u{2069}',
            '\u{FEFF}',
        ] {
            assert_eq!(
                sanitize_file_name(&format!("a{c}b.txt")),
                "a_b.txt",
                "{:X}",
                c as u32
            );
        }
    }

    #[test]
    fn reserved_windows_device_names_are_prefixed() {
        for name in [
            "CON", "con", "PRN", "AUX", "NUL", "COM1", "com9", "LPT1", "LPT9",
        ] {
            assert_eq!(sanitize_file_name(name), format!("_{name}"));
        }
        assert_eq!(sanitize_file_name("CON.txt"), "_CON.txt");
        assert_eq!(sanitize_file_name("nul.tar.gz"), "_nul.tar.gz");
        assert_eq!(sanitize_file_name("console.txt"), "console.txt");
        assert_eq!(sanitize_file_name("COM0"), "COM0");
        assert_eq!(sanitize_file_name("COM10"), "COM10");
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

    #[test]
    fn the_idle_leave_script_drops_the_leave_prompt_before_it_navigates() {
        let url = u("tauri://localhost/index.html");
        let js = leave_without_prompt_script(&url);
        assert!(js.ends_with(&replace_location_script(&url)), "{js}");
        let (patch, _) = js.split_once("window.location.replace").unwrap();
        for part in [
            "onbeforeunload=null",
            "stopImmediatePropagation(),true",
            "\"preventDefault\"",
            "\"returnValue\"",
        ] {
            assert!(patch.contains(part), "{part}: {patch}");
        }
    }

    #[test]
    fn only_a_clear_answer_says_what_the_page_holds() {
        assert_eq!(PageWork::from_answer("\"none\""), PageWork::None);
        assert_eq!(PageWork::from_answer("\"unsaved\""), PageWork::Unsaved);
        for odd in ["\"unknown\"", "", "null", "none", "false"] {
            assert_eq!(PageWork::from_answer(odd), PageWork::Unknown, "{odd}");
        }
    }

    #[test]
    fn the_replace_script_carries_the_url_as_one_string_literal() {
        let url = u("http://127.0.0.1:1349/__desktop/session?t=ab12");
        assert_eq!(
            replace_location_script(&url),
            r#"window.location.replace("http://127.0.0.1:1349/__desktop/session?t=ab12")"#
        );
        // A URL can't hold a raw quote or backslash, and the literal stays
        // closed whatever it holds.
        let odd = u("http://127.0.0.1:1349/a\\b?q=\"x\"");
        let js = replace_location_script(&odd);
        assert!(
            js.starts_with("window.location.replace(\"") && js.ends_with("\")"),
            "{js}"
        );
        assert_eq!(js.matches('"').count(), 2, "{js}");
    }

    #[cfg(unix)]
    #[test]
    fn a_dangling_symlink_counts_as_taken() {
        let dir = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(dir.path().join("missing"), dir.path().join("out.png")).unwrap();
        let namer = DownloadNamer::default();
        assert_eq!(
            namer.reserve(dir.path(), "out.png"),
            dir.path().join("out (1).png")
        );
    }
}
