//! Tauri wiring.

use tauri::{WebviewUrl, WebviewWindowBuilder};

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("SnapOtter")
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the Tauri runtime failed");
}
