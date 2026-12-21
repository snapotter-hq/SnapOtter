#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(all(windows, feature = "fleet-test"))]
    if let Some(code) =
        snapotter_desktop_lib::backend::windows::test_hooks::maybe_run_stub(std::env::args_os())
    {
        std::process::exit(code);
    }
    #[cfg(target_os = "linux")]
    {
        let args: Vec<std::ffi::OsString> = std::env::args_os().skip(1).collect();
        if let Some(code) = snapotter_desktop_lib::backend::linux::cli(&args) {
            std::process::exit(code);
        }
    }
    snapotter_desktop_lib::run();
}
