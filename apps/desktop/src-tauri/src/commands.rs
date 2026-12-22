//! Commands the bundled setup page calls (spec §3.2 control 6). Two layers
//! keep the runtime's origin away from them: the ACL (build.rs declares the
//! app's commands and capabilities/default.json grants them to the local
//! origin only, with no `remote` entry), and `guard`, which every command
//! runs first and which refuses unless the calling webview is on the
//! bundled page.

use std::fs::File;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};

use serde::Deserialize;
use tauri::{AppHandle, Manager, State, Url, Webview};

use crate::app::ShellLog;
use crate::diagnostics::{drawer_tail, render_report, ReportInput, Scrubber};
use crate::menu::Menus;
use crate::paths::Layout;
use crate::quit_flow::QuitFlow;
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
    pub remove_data: String,
    /// The rest of the menu labels are used on macOS only (menu.rs).
    pub about: String,
    pub hide: String,
    pub hide_others: String,
    pub show_all: String,
    pub edit_menu: String,
    pub undo: String,
    pub redo: String,
    pub cut: String,
    pub copy: String,
    pub paste: String,
    pub select_all: String,
    pub window_menu: String,
    pub close: String,
    pub minimize: String,
    pub zoom: String,
    pub disk_warn_title: String,
    /// Holds `{free}`.
    pub disk_warn_body: String,
    /// The locale's megabyte and gigabyte templates, holding `{n}`.
    pub disk_unit_mb: String,
    pub disk_unit_gb: String,
    /// The locale's decimal separator.
    pub decimal_separator: String,
    /// The strings' language and its direction, `ltr` or `rtl`.
    pub lang: String,
    pub dir: String,
    pub check_updates: String,
    pub auto_updates: String,
    /// Shown when files opened from the OS could not be handed to the app.
    pub open_failed_title: String,
    pub open_failed_body: String,
    pub reset: ResetStrings,
    /// A saved download failed (for example macOS denied Downloads access).
    pub download_failed_title: String,
    pub download_failed_body: String,
    pub update: UpdateStrings,
}

/// The Remove SnapOtter Data confirmation and failure dialog.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResetStrings {
    pub title: String,
    pub body: String,
    pub confirm: String,
    pub cancel: String,
    pub failed_title: String,
    pub failed_body: String,
}

impl ResetStrings {
    pub fn english() -> Self {
        Self {
            title: "Remove SnapOtter Data?".into(),
            body: "This stops SnapOtter and deletes its runtime, your SnapOtter files, databases, settings and window data on this computer. Files elsewhere on your computer are not touched. This can't be undone.".into(),
            confirm: "Remove Data".into(),
            cancel: "Cancel".into(),
            failed_title: "Couldn't remove all SnapOtter data".into(),
            failed_body: "Some SnapOtter data couldn't be removed. Try again, or quit SnapOtter and delete its data folder yourself.".into(),
        }
    }
}

/// The updater's menu label, card and dialogs (updater.rs). `{version}` is the new
/// version, `{current}` the running one.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStrings {
    pub downloading: String,
    pub available_title: String,
    /// Holds `{version}`.
    pub update_to: String,
    /// Holds `{size}`.
    pub download_size: String,
    /// Holds `{size}` and `{runtime}`.
    pub download_size_runtime: String,
    /// Holds `{done}` and `{total}`.
    pub progress: String,
    /// Holds `{version}`.
    pub ready_title: String,
    pub restart_to_update: String,
    pub installing: String,
    pub retry: String,
    pub later: String,
    pub deb_body: String,
    pub open_downloads: String,
    pub current_title: String,
    pub current_body: String,
    pub unavailable_title: String,
    pub unavailable_body: String,
    pub check_failed_title: String,
    pub check_failed_body: String,
    pub failed_title: String,
    pub download_failed_body: String,
    pub install_failed_body: String,
    pub busy_title: String,
    pub busy_body: String,
    pub restart_anyway: String,
    /// The engine half of an update (engine_pill.rs).
    pub engine_ready_title: String,
    pub engine_ready_body: String,
    pub engine_no_space_title: String,
    /// Holds `{needed}` and `{free}`.
    pub engine_no_space_body: String,
    pub engine_failed_title: String,
    pub engine_failed_body: String,
}

impl UpdateStrings {
    pub fn english() -> Self {
        Self {
            downloading: "Downloading Update…".into(),
            available_title: "Update available".into(),
            update_to: "Update to {version}".into(),
            download_size: "Download size: {size}.".into(),
            download_size_runtime: "Download size: {size}, then {runtime} more after the restart.".into(),
            progress: "{done} of {total}".into(),
            ready_title: "SnapOtter {version} is ready".into(),
            restart_to_update: "Restart to Update".into(),
            installing: "Installing Update…".into(),
            retry: "Try again".into(),
            later: "Later".into(),
            deb_body: "SnapOtter {version} is available. You have {current}. This copy was installed from a .deb package, so get the new version from the download page.".into(),
            open_downloads: "Open Download Page".into(),
            current_title: "You're up to date".into(),
            current_body: "SnapOtter {current} is the newest version.".into(),
            unavailable_title: "Updates are off in this build".into(),
            unavailable_body: "This test build of SnapOtter can't install updates. Get the latest version from snapotter.com.".into(),
            check_failed_title: "Couldn't check for updates".into(),
            check_failed_body: "SnapOtter couldn't reach the update server. Check your internet connection and try again later.".into(),
            failed_title: "The update didn't install".into(),
            download_failed_body: "The update couldn't be downloaded or verified. Nothing was changed. Try again later.".into(),
            install_failed_body: "SnapOtter will restart with the version you have now.".into(),
            busy_title: "SnapOtter is still working".into(),
            busy_body: "Something is still running, such as a job, an upload or a download. Restarting now stops it. Restart anyway?".into(),
            restart_anyway: "Restart Anyway".into(),
            engine_ready_title: "Restart to finish updating".into(),
            engine_ready_body: "The rest of the update is ready. Restarting takes a minute or two, and your files and settings stay.".into(),
            engine_no_space_title: "Not enough space to finish updating".into(),
            engine_no_space_body: "SnapOtter needs {needed} free on this disk and has {free}. Free up some space, then try again.".into(),
            engine_failed_title: "The update didn't work".into(),
            engine_failed_body: "SnapOtter went back to the previous version. Your files and settings are unchanged.".into(),
        }
    }

    /// Fills `{version}` and `{current}`.
    pub fn fill(template: &str, version: &str, current: &str) -> String {
        template
            .replace("{version}", version)
            .replace("{current}", current)
    }
}

impl NativeStrings {
    /// Until the page has loaded its locale.
    pub fn english() -> Self {
        Self {
            quit: "Quit SnapOtter".into(),
            diagnostics: "Diagnostics".into(),
            remove_data: "Remove SnapOtter Data…".into(),
            about: "About SnapOtter".into(),
            hide: "Hide SnapOtter".into(),
            hide_others: "Hide Others".into(),
            show_all: "Show All".into(),
            edit_menu: "Edit".into(),
            undo: "Undo".into(),
            redo: "Redo".into(),
            cut: "Cut".into(),
            copy: "Copy".into(),
            paste: "Paste".into(),
            select_all: "Select All".into(),
            window_menu: "Window".into(),
            close: "Close".into(),
            minimize: "Minimize".into(),
            zoom: "Zoom".into(),
            disk_warn_title: "Disk almost full".into(),
            disk_warn_body: "Only {free} is left on this disk. SnapOtter stops when less than 2 GB is free, to protect your files.".into(),
            disk_unit_mb: "{n} MB".into(),
            disk_unit_gb: "{n} GB".into(),
            decimal_separator: ".".into(),
            lang: "en".into(),
            dir: "ltr".into(),
            check_updates: "Check for Updates…".into(),
            auto_updates: "Check for Updates Automatically".into(),
            open_failed_title: "Couldn't open the file".into(),
            open_failed_body: "SnapOtter couldn't hand the opened file to the app. Try again, or open it from inside SnapOtter.".into(),
            reset: ResetStrings::english(),
            download_failed_title: "The download didn't finish".into(),
            download_failed_body: "The file couldn't be saved. Check that the folder is writable and has free space, then try again. On macOS, if you denied access to the Downloads folder, allow SnapOtter in System Settings > Privacy & Security > Files and Folders.".into(),
            update: UpdateStrings::english(),
        }
    }

    /// Decimal GB with one decimal, in the page's locale.
    pub fn format_free(&self, bytes: u64) -> String {
        let n = format!("{:.1}", bytes as f64 / 1e9).replace('.', &self.decimal_separator);
        self.disk_unit_gb.replace("{n}", &n)
    }

    /// A download's size as the setup page shows it (ui/src/text.ts
    /// `formatSize`): whole MB below 1 GB, then GB rounded down.
    pub fn format_size(&self, bytes: u64) -> String {
        if bytes >= 1_000_000_000 {
            return self.format_free(bytes / 100_000_000 * 100_000_000);
        }
        let n = (bytes as f64 / 1e6).round().to_string();
        self.disk_unit_mb.replace("{n}", &n)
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
    /// Quit's cancel flag. Set once and never cleared while the app runs.
    pub cancel: Arc<AtomicBool>,
    /// Reset's interrupt flag, separate from quit so neither can erase the
    /// other when both happen together.
    pub reset_cancel: Arc<AtomicBool>,
    /// Set by the supervisor once reset stopped the runtime and began
    /// deleting, so a timeout still runs app-side cleanup.
    pub reset_started: Arc<AtomicBool>,
    pub quitting: AtomicBool,
    /// True while the Remove SnapOtter Data worker runs (dialog included).
    pub resetting: AtomicBool,
    pub quit_flow: QuitFlow,
    pub log: Arc<ShellLog>,
    /// The OS-specific WebView storage paths to clear on a reset.
    pub webview_paths: Vec<PathBuf>,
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
    if let Some(menus) = app.try_state::<Menus>() {
        menus.relabel(&strings);
    }
    *state.native.lock().unwrap() = strings;
    crate::update_pill::language_changed(&app);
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
    fn update_dialogs_fill_both_versions() {
        let en = UpdateStrings::english();
        assert_eq!(
            UpdateStrings::fill(&en.deb_body, "2.4.0", "2.3.0"),
            "SnapOtter 2.4.0 is available. You have 2.3.0. This copy was installed from a .deb package, so get the new version from the download page."
        );
        assert_eq!(
            UpdateStrings::fill(&en.current_body, "2.4.0", "2.3.0"),
            "SnapOtter 2.3.0 is the newest version."
        );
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
        assert_eq!(fr.format_size(2_790_000_000), "2,7 Go");
        assert_eq!(en.format_size(96_400_000), "96 MB");
        assert_eq!(en.format_size(1_000_000_000), "1.0 GB");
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

    #[test]
    fn native_strings_take_the_page_s_camel_case_names() {
        let json = r#"{"quit":"q","diagnostics":"d","removeData":"rd","about":"a","hide":"h",
            "hideOthers":"ho","showAll":"sa","editMenu":"e","undo":"u","redo":"r",
            "cut":"c","copy":"co","paste":"p","selectAll":"sel","windowMenu":"w",
            "close":"cl","minimize":"m","zoom":"z","diskWarnTitle":"t","diskWarnBody":"b",
            "diskUnitMb":"{n} MB","diskUnitGb":"{n} GB","decimalSeparator":".","lang":"de","dir":"ltr",
            "checkUpdates":"cu","autoUpdates":"au","openFailedTitle":"oft","openFailedBody":"ofb",
            "reset":{"title":"rt","body":"rb",
            "confirm":"rc","cancel":"rx","failedTitle":"rft","failedBody":"rfb"},
            "downloadFailedTitle":"Der Download wurde nicht abgeschlossen","downloadFailedBody":"Die Datei konnte nicht gespeichert werden. Erlauben Sie SnapOtter unter Datenschutz & Sicherheit > Dateien und Ordner.","update":{
            "downloading":"d","availableTitle":"at","updateTo":"ut2","downloadSize":"ds",
            "downloadSizeRuntime":"dsr","progress":"pr","readyTitle":"rdt","restartToUpdate":"rtu",
            "installing":"in","retry":"re",
            "later":"l","debBody":"db","openDownloads":"od","currentTitle":"ct",
            "currentBody":"cb","unavailableTitle":"ut","unavailableBody":"ub",
            "checkFailedTitle":"cft","checkFailedBody":"cfb","failedTitle":"ft",
            "downloadFailedBody":"dfb","installFailedBody":"ifb","busyTitle":"bt",
            "busyBody":"bb","restartAnyway":"ra",
            "engineReadyTitle":"ert","engineReadyBody":"erb","engineNoSpaceTitle":"ent",
            "engineNoSpaceBody":"enb","engineFailedTitle":"eft","engineFailedBody":"efb"}}"#;
        let n: NativeStrings = serde_json::from_str(json).unwrap();
        assert_eq!(n.close, "cl");
        assert_eq!(
            n.download_failed_title,
            "Der Download wurde nicht abgeschlossen"
        );
        assert!(n.download_failed_body.contains("Dateien und Ordner"));
        assert_eq!(
            (
                n.hide_others.as_str(),
                n.edit_menu.as_str(),
                n.select_all.as_str(),
                n.remove_data.as_str()
            ),
            ("ho", "e", "sel", "rd")
        );
        assert_eq!(
            (
                n.reset.title.as_str(),
                n.reset.confirm.as_str(),
                n.reset.cancel.as_str(),
                n.reset.failed_title.as_str()
            ),
            ("rt", "rc", "rx", "rft")
        );
        assert_eq!(
            (
                n.auto_updates.as_str(),
                n.open_failed_title.as_str(),
                n.open_failed_body.as_str(),
                n.update.download_size_runtime.as_str(),
                n.update.restart_anyway.as_str()
            ),
            ("au", "oft", "ofb", "dsr", "ra")
        );
    }
}
