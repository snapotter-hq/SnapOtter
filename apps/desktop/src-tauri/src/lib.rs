//! SnapOtter's desktop shell. `backend/mod.rs` is the OS boundary and
//! `supervisor.rs` the setup and boot state machine; `app.rs` wires both into
//! Tauri.

pub mod app;
pub mod backend;
pub mod commands;
pub mod config;
pub mod decode;
pub mod diagnostics;
pub mod download;
pub mod engine_pill;
pub mod engine_update;
pub mod extract;
pub mod idle;
pub mod keys;
pub mod launch_env;
pub mod manifest;
pub mod menu;
pub mod opened_files;
pub mod paths;
pub mod ports;
pub mod preflight;
pub mod quit_flow;
pub mod readiness;
pub mod release_rules;
pub mod state;
pub mod supervisor;
pub mod telemetry;
pub mod token;
pub mod update_pill;
pub mod updater;
pub mod webview;
pub mod webview_bridge;

pub use app::run;
