//! The one Windows-only Tauri command. Like the core's commands it is listed
//! in command_names.rs, granted only by capabilities/default.json (no remote
//! origin gets it), and runs commands::guard first, so only the bundled page
//! can call it. Other OSes declare it too, to keep one ACL, but register no
//! handler for it.

use super::backend::WindowsBackend;
use crate::commands::{guard, send, AppState};
use crate::supervisor::Command;
use std::sync::Arc;
use tauri::{State, Webview};

/// The memory card's "Continue without OCR and AI": remember the choice,
/// then check prerequisites again, which now passes the memory check.
#[tauri::command]
pub fn wsl_memory_decline(
    webview: Webview,
    wsl: State<'_, Arc<WindowsBackend>>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    guard(&webview)?;
    wsl.decline_memory();
    send(&state, Command::Retry);
    Ok(())
}
