//! Commands the bundled setup page calls (spec §3.2 control 6). Two layers
//! keep the runtime's origin away from them: the ACL (build.rs declares the
//! app's commands and capabilities/default.json grants them to the local
//! origin only, with no `remote` entry), and `guard`, which every command
//! runs first and which refuses unless the calling webview is on the
//! bundled page.

use std::fs::File;
use std::sync::atomic::AtomicBool;
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};

use serde::Deserialize;
use tauri::{AppHandle, Manager, State, Url, Webview};

use crate::app::{MenuItems, ShellLog};
use crate::diagnostics::{drawer_tail, render_report, ReportInput, Scrubber};
use crate::paths::Layout;
use crate::state::ShellState;
use crate::supervisor::Command;
use crate::webview;

/// Labels and messages the Rust side shows, sent by the page in the user's
/// language (all text lives in packages/shared/src/i18n, desktop.*).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeStrings {
    pub quit: String,
    pub diagnostics: String,
    pub disk_warn_title: String,
    /// Holds `{free}`.
    pub disk_warn_body: String,
    /// The locale's gigabyte template, holds `{n}`.
    pub disk_unit_gb: String,
    /// The locale's decimal separator.
    pub decimal_separator: String,
}

impl NativeStrings {
    /// Until the page has loaded its locale.
    pub fn english() -> Self {
        Self {
            quit: "Quit SnapOtter".into(),
            diagnostics: "Diagnostics".into(),
            disk_warn_title: "Disk almost full".into(),
            disk_warn_body: "Only {free} is left on this disk. SnapOtter stops when less than 2 GB is free, to protect your files.".into(),
            disk_unit_gb: "{n} GB".into(),
            decimal_separator: ".".into(),
        }
    }

    /// Decimal GB with one decimal, in the page's locale.
    pub fn format_free(&self, bytes: u64) -> String {
        let n = format!("{:.1}", bytes as f64 / 1e9).replace('.', &self.decimal_separator);
        self.disk_unit_gb.replace("{n}", &n)
    }
}

pub struct DiagFacts {
    pub backend: &'static str,
    pub install_format: Option<&'static str>,
    pub runtime_version: String,
}

pub struct AppState {
    pub tx: Mutex<Sender<Command>>,
    pub state: Arc<Mutex<ShellState>>,
    pub native: Arc<Mutex<NativeStrings>>,
    /// The current session token, only so Copy Diagnostics can scrub it.
    pub session: Arc<Mutex<Option<String>>>,
    pub layout: Layout,
    pub cancel: Arc<AtomicBool>,
    pub quitting: AtomicBool,
    pub log: Arc<ShellLog>,
    pub facts: DiagFacts,
    /// Held for the app's lifetime: one shell per root.
    pub _lock: File,
}

pub(crate) fn send(state: &AppState, cmd: Command) {
    if state.tx.lock().unwrap().send(cmd).is_err() {
        state
            .log
            .line("command dropped: the supervisor isn't running");
    }
}

/// Whether a command may run for a webview showing `url` (None when the URL
/// can't be read).
fn caller_allowed(url: Option<&Url>, dev_url: Option<&Url>) -> bool {
    url.is_some_and(|u| webview::is_bundled(u, dev_url))
}

/// Refuses a command unless the caller is the bundled page. The URL is not
/// logged: the runtime's session URL holds the token.
pub(crate) fn guard(webview: &Webview) -> Result<(), String> {
    if caller_allowed(webview.url().ok().as_ref(), crate::app::dev_url()) {
        return Ok(());
    }
    if let Some(state) = webview.try_state::<AppState>() {
        state
            .log
            .line("refused a command from a page that isn't the bundled one");
    }
    Err("not allowed from this page".into())
}

#[tauri::command]
pub fn get_state(webview: Webview, state: State<'_, AppState>) -> Result<ShellState, String> {
    guard(&webview)?;
    Ok(state.state.lock().unwrap().clone())
}

#[tauri::command]
pub fn start_setup(
    analytics: bool,
    webview: Webview,
    state: State<'_, AppState>,
) -> Result<(), String> {
    guard(&webview)?;
    send(&state, Command::StartSetup { analytics });
    Ok(())
}

#[tauri::command]
pub fn retry(webview: Webview, state: State<'_, AppState>) -> Result<(), String> {
    guard(&webview)?;
    send(&state, Command::Retry);
    Ok(())
}

#[tauri::command]
pub fn repair_runtime(webview: Webview, state: State<'_, AppState>) -> Result<(), String> {
    guard(&webview)?;
    send(&state, Command::Repair);
    Ok(())
}

#[tauri::command]
pub fn run_prereq(webview: Webview, state: State<'_, AppState>) -> Result<(), String> {
    guard(&webview)?;
    send(&state, Command::RunPrereq);
    Ok(())
}

#[tauri::command]
pub fn use_new_port(webview: Webview, state: State<'_, AppState>) -> Result<(), String> {
    guard(&webview)?;
    send(&state, Command::UseNewPort);
    Ok(())
}

#[tauri::command]
pub fn open_app(webview: Webview, state: State<'_, AppState>) -> Result<(), String> {
    guard(&webview)?;
    send(&state, Command::OpenApp);
    Ok(())
}

/// The full report to copy, or with `drawer` only the runtime lines the
/// diagnostics drawer shows.
#[tauri::command]
pub fn copy_diagnostics(
    webview: Webview,
    state: State<'_, AppState>,
    drawer: Option<bool>,
) -> Result<String, String> {
    guard(&webview)?;
    let mut scrubber = Scrubber::from_env();
    if let Some(session) = state.session.lock().unwrap().as_deref() {
        scrubber = scrubber.with_secret(session);
    }
    if drawer == Some(true) {
        return Ok(drawer_tail(&state.layout.runtime_log(), &scrubber));
    }
    let summary = state.state.lock().unwrap().summary();
    Ok(render_report(
        &ReportInput {
            shell_version: env!("CARGO_PKG_VERSION"),
            runtime_version: Some(state.facts.runtime_version.as_str()),
            backend: state.facts.backend,
            install_format: state.facts.install_format,
            state_line: &summary,
            runtime_log: &state.layout.runtime_log(),
            shell_log: &state.layout.shell_log(),
        },
        &scrubber,
    ))
}

#[tauri::command]
pub fn set_native_strings(
    strings: NativeStrings,
    app: AppHandle,
    webview: Webview,
    state: State<'_, AppState>,
) -> Result<(), String> {
    guard(&webview)?;
    if let Some(items) = app.try_state::<MenuItems>() {
        let _ = items.quit.set_text(&strings.quit);
        let _ = items.diagnostics.set_text(&strings.diagnostics);
    }
    *state.native.lock().unwrap() = strings;
    Ok(())
}

#[tauri::command]
pub fn quit_app(app: AppHandle, webview: Webview) -> Result<(), String> {
    guard(&webview)?;
    crate::app::begin_quit(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    include!("command_names.rs");

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn free_space_follows_the_locale() {
        let en = NativeStrings::english();
        assert_eq!(en.format_free(1_540_000_000), "1.5 GB");
        let fr = NativeStrings {
            disk_unit_gb: "{n} Go".into(),
            decimal_separator: ",".into(),
            ..NativeStrings::english()
        };
        assert_eq!(fr.format_free(1_540_000_000), "1,5 Go");
    }

    #[test]
    fn only_the_bundled_page_may_call_a_command() {
        assert!(caller_allowed(
            Some(&u("tauri://localhost/index.html")),
            None
        ));
        let runtime = u("http://127.0.0.1:1349/__desktop/session?t=x");
        assert!(!caller_allowed(Some(&runtime), None));
        assert!(!caller_allowed(Some(&u("http://localhost:1349/")), None));
        assert!(!caller_allowed(Some(&u("https://evil.example/")), None));
        assert!(!caller_allowed(Some(&u("tauri://evil.example/")), None));
        assert!(!caller_allowed(Some(&u("about:blank")), None));
        // A webview whose URL can't be read is refused.
        assert!(!caller_allowed(None, None));
    }

    #[test]
    fn the_dev_server_may_call_commands_only_in_a_dev_build() {
        let dev = u("http://localhost:5174");
        let page = u("http://localhost:5174/index.html");
        assert!(caller_allowed(Some(&page), Some(&dev)));
        assert!(!caller_allowed(Some(&page), None));
        assert!(!caller_allowed(
            Some(&u("http://localhost:1349/")),
            Some(&dev)
        ));
    }

    #[test]
    fn the_windows_memory_decline_is_declared_guarded_and_handled() {
        assert!(COMMANDS.contains(&"wsl_memory_decline"));
        let handler = include_str!("backend/windows/win/commands.rs");
        assert!(handler.contains("guard(&webview)?;"));
        let app = include_str!("app.rs");
        assert!(app.contains(
            "#[cfg(windows)]\n            crate::backend::windows::win::commands::wsl_memory_decline,"
        ));
    }

    #[test]
    fn the_capability_grants_every_command_to_the_bundled_page_only() {
        let cap: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        assert!(
            cap.get("remote").is_none(),
            "no remote origin gets a capability"
        );
        let granted: Vec<&str> = cap["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|p| p.as_str())
            .filter(|p| p.starts_with("allow-"))
            .collect();
        let wanted: Vec<String> = COMMANDS
            .iter()
            .map(|c| format!("allow-{}", c.replace('_', "-")))
            .collect();
        assert_eq!(granted, wanted);
    }
}
