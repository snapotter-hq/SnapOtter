//! Commands the bundled setup page calls. The runtime's origin gets no
//! capability, so these are reachable only from the bundled page (spec §3.2
//! control 6): Tauri checks the ACL for every IPC call from a non-local
//! origin, and capabilities/default.json grants nothing remote.

use std::fs::File;
use std::sync::atomic::AtomicBool;
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};

use serde::Deserialize;
use tauri::{AppHandle, Manager, State};

use crate::app::{MenuItems, ShellLog};
use crate::diagnostics::{render_report, ReportInput, Scrubber};
use crate::paths::Layout;
use crate::state::ShellState;
use crate::supervisor::Command;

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
}

impl NativeStrings {
    /// Until the page has loaded its locale.
    pub fn english() -> Self {
        Self {
            quit: "Quit SnapOtter".into(),
            diagnostics: "Diagnostics".into(),
            disk_warn_title: "Disk almost full".into(),
            disk_warn_body: "Only {free} is left on this disk. SnapOtter stops when less than 2 GB is free, to protect your files.".into(),
        }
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

fn send(state: &AppState, cmd: Command) {
    if state.tx.lock().unwrap().send(cmd).is_err() {
        state
            .log
            .line("command dropped: the supervisor isn't running");
    }
}

#[tauri::command]
pub fn get_state(state: State<'_, AppState>) -> ShellState {
    state.state.lock().unwrap().clone()
}

#[tauri::command]
pub fn start_setup(analytics: bool, state: State<'_, AppState>) {
    send(&state, Command::StartSetup { analytics });
}

#[tauri::command]
pub fn retry(state: State<'_, AppState>) {
    send(&state, Command::Retry);
}

#[tauri::command]
pub fn repair_runtime(state: State<'_, AppState>) {
    send(&state, Command::Repair);
}

#[tauri::command]
pub fn run_prereq(state: State<'_, AppState>) {
    send(&state, Command::RunPrereq);
}

#[tauri::command]
pub fn use_new_port(state: State<'_, AppState>) {
    send(&state, Command::UseNewPort);
}

#[tauri::command]
pub fn open_app(state: State<'_, AppState>) {
    send(&state, Command::OpenApp);
}

#[tauri::command]
pub fn copy_diagnostics(state: State<'_, AppState>) -> String {
    let summary = state.state.lock().unwrap().summary();
    let mut scrubber = Scrubber::from_env();
    if let Some(session) = state.session.lock().unwrap().as_deref() {
        scrubber = scrubber.with_secret(session);
    }
    render_report(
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
    )
}

#[tauri::command]
pub fn set_native_strings(strings: NativeStrings, app: AppHandle, state: State<'_, AppState>) {
    if let Some(items) = app.try_state::<MenuItems>() {
        let _ = items.quit.set_text(&strings.quit);
        let _ = items.diagnostics.set_text(&strings.diagnostics);
    }
    *state.native.lock().unwrap() = strings;
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    crate::app::begin_quit(&app);
}
