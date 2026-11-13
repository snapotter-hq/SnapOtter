#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "linux")]
    {
        let args: Vec<String> = std::env::args().skip(1).collect();
        if let Some(code) = snapotter_desktop_lib::backend::linux::cli(&args) {
            std::process::exit(code);
        }
    }
    snapotter_desktop_lib::run();
}
