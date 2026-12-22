//! Watches the window for the two failures only the OS sees: the process
//! that draws the page dying, and the window no longer answering.

use tauri::WebviewWindow;

pub fn watch(window: &WebviewWindow) {
    watch_page_process(window);
    watch_main_thread(window);
}

/// macOS has its own hook on the app builder (app.rs).
#[cfg(target_os = "macos")]
fn watch_page_process(_window: &WebviewWindow) {}

#[cfg(target_os = "linux")]
fn watch_page_process(window: &WebviewWindow) {
    use webkit2gtk::{WebProcessTerminationReason as Reason, WebViewExt};
    let _ = window.with_webview(|platform| {
        platform
            .inner()
            .connect_web_process_terminated(|_, reason| {
                super::webview_crashed(match reason {
                    Reason::Crashed => "crashed",
                    Reason::ExceededMemoryLimit => "memory_limit",
                    Reason::TerminatedByApi => return,
                    _ => "other",
                });
            });
    });
}

#[cfg(windows)]
fn watch_page_process(window: &WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PROCESS_FAILED_KIND,
        COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED as BROWSER,
        COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED as GPU,
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED as RENDER,
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE as STUCK,
    };
    use webview2_com::ProcessFailedEventHandler;
    let _ = window.with_webview(|platform| {
        let handler = ProcessFailedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            // SAFETY: the out-pointer is a live local of the type the getter
            // writes.
            unsafe { args.ProcessFailedKind(&mut kind)? };
            super::webview_crashed(match kind {
                k if k == BROWSER => "browser",
                k if k == RENDER => "render",
                k if k == STUCK => "render_unresponsive",
                k if k == GPU => "gpu",
                _ => "other",
            });
            Ok(())
        }));
        let mut token = 0i64;
        // SAFETY: the controller is the window's live one and the token is a
        // local; the handler stays registered for the window's life.
        unsafe {
            if let Ok(webview) = platform.controller().CoreWebView2() {
                let _ = webview.add_ProcessFailed(&handler, &mut token);
            }
        }
    });
}

/// Native file panels on macOS run on the main thread for as long as they are
/// open, which looks the same as a hang, so there is no watch there.
#[cfg(target_os = "macos")]
fn watch_main_thread(_window: &WebviewWindow) {}

#[cfg(target_os = "linux")]
fn watch_main_thread(window: &WebviewWindow) {
    let window = window.clone();
    super::watch_hangs(move |wait| {
        let (tx, rx) = std::sync::mpsc::channel();
        let asked = window.run_on_main_thread(move || {
            let _ = tx.send(());
        });
        asked.is_err() || rx.recv_timeout(wait).is_ok()
    });
}

/// Windows decides this itself, and knows an open menu or dialog from a hang.
#[cfg(windows)]
fn watch_main_thread(window: &WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = hwnd.0 as isize;
    super::watch_hangs(move |_| {
        // SAFETY: takes any handle value, a closed window's included.
        unsafe { windows_sys::Win32::UI::WindowsAndMessaging::IsHungAppWindow(hwnd as _) == 0 }
    });
}
