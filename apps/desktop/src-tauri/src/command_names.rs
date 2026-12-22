// Read by build.rs (include!) for the app's ACL manifest and by
// commands.rs's tests, so the manifest, the capability and the handlers
// can't drift apart. Keep it in step with generate_handler! in app.rs.
pub const COMMANDS: &[&str] = &[
    "get_state",
    "start_setup",
    "retry",
    "repair_runtime",
    "run_prereq",
    "use_new_port",
    "open_app",
    "copy_diagnostics",
    "set_native_strings",
    "quit_app",
    "report_page_error",
    // Windows only (backend/windows/win/commands.rs); other OSes register
    // no handler for it.
    "wsl_memory_decline",
];
