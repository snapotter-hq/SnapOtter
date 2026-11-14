//! Linux file drops and image pastes. WebKitGTK gives the
//! page no File objects for either: an HTML5 drop of OS files has been
//! file-less since the CVE-2025-13947 fix (https://webkit.org/b/271957), and
//! 2.52's paste of an image is empty (https://webkit.org/b/325114, fixed after
//! 2.52). macOS and Windows deliver both natively and use none of this.
//!
//! A drop: the shell takes a native drop of local files, runs
//! js/drop-bridge.js in the app's page, and answers the file chooser that
//! script opens with the dropped paths. The page gets real, disk-backed
//! files, only the ones the user dropped, with no IPC and no file-reading
//! command. A paste: js/paste-bridge.js reads the image with the async
//! clipboard API and re-fires the paste.

use std::path::PathBuf;
use std::time::{Duration, Instant};

use tauri::Url;

pub const PASTE_BRIDGE_SCRIPT: &str = include_str!("js/paste-bridge.js");
const DROP_BRIDGE_JS: &str = include_str!("js/drop-bridge.js");

/// How long a drop waits for the bridge's file chooser. The chooser opens
/// within milliseconds; past this the drop is forgotten, so a chooser the
/// user opens later gets the normal dialog.
pub const DROP_HANDOFF_TTL: Duration = Duration::from_secs(5);

/// Whether a dropped text/uri-list came from a file manager (any file:
/// URI). Those drops are the shell's: WebKitGTK would hand the page nothing.
pub fn is_file_drop<S: AsRef<str>>(uris: &[S]) -> bool {
    uris.iter()
        .any(|u| Url::parse(u.as_ref()).is_ok_and(|u| u.scheme() == "file"))
}

/// The regular local files in a dropped text/uri-list. A folder, a missing
/// file, a remote file: URI or a non-file URI is skipped.
pub fn dropped_files<S: AsRef<str>>(uris: &[S]) -> Vec<PathBuf> {
    uris.iter()
        .filter_map(|u| Url::parse(u.as_ref()).ok())
        .filter(|u| u.scheme() == "file")
        .filter_map(|u| u.to_file_path().ok())
        .filter(|p| p.is_file())
        .collect()
}

/// A widget-space drop point in the page's CSS pixels: page zoom scales CSS
/// pixels against the widget's (wry's synthetic mouse events do the same).
pub fn css_point(x: i32, y: i32, zoom: f64) -> (f64, f64) {
    let zoom = if zoom.is_finite() && zoom > 0.0 {
        zoom
    } else {
        1.0
    };
    (f64::from(x) / zoom, f64::from(y) / zoom)
}

/// js/drop-bridge.js called with the drop point.
pub fn drop_bridge_script(x: f64, y: f64) -> String {
    let finite = |v: f64| if v.is_finite() { v } else { 0.0 };
    let body = DROP_BRIDGE_JS.trim_end().trim_end_matches(';');
    format!("({body}\n)({}, {})", finite(x), finite(y))
}

/// The dropped paths between the drop and the bridge's file chooser. Taken
/// once: a second chooser gets the normal dialog.
#[derive(Default)]
pub struct DropHandoff(Option<(Vec<PathBuf>, Instant)>);

impl DropHandoff {
    pub fn arm(&mut self, paths: Vec<PathBuf>, now: Instant) {
        self.0 = (!paths.is_empty()).then_some((paths, now));
    }

    pub fn take(&mut self, now: Instant) -> Option<Vec<PathBuf>> {
        let (paths, at) = self.0.take()?;
        (now.saturating_duration_since(at) <= DROP_HANDOFF_TTL).then_some(paths)
    }
}

#[cfg(target_os = "linux")]
pub use gtk_wiring::attach;

#[cfg(target_os = "linux")]
mod gtk_wiring {
    use std::cell::RefCell;
    use std::rc::Rc;
    use std::sync::Arc;
    use std::time::Instant;

    use gtk::prelude::*;
    use tauri::{Url, WebviewWindow};
    use webkit2gtk::{FileChooserRequestExt, SettingsExt, WebViewExt};

    use crate::app::ShellLog;

    use super::{css_point, drop_bridge_script, dropped_files, is_file_drop, DropHandoff};

    #[derive(Default)]
    struct State {
        /// The last drag's uri-list, keyed by its drag context.
        uris: Option<(gtk::gdk::DragContext, Vec<String>)>,
        handoff: DropHandoff,
    }

    /// Connects the drop handling to the window's webview. `is_app_page`
    /// says whether a URL is the runtime's page, the only page that gets
    /// dropped files; a file drop anywhere else is swallowed. `log` gets no
    /// path or file name.
    pub fn attach(
        window: &WebviewWindow,
        is_app_page: impl Fn(&Url) -> bool + Send + 'static,
        log: Arc<ShellLog>,
    ) -> tauri::Result<()> {
        window.with_webview(move |platform| {
            let webview = platform.inner();
            let state = Rc::new(RefCell::new(State::default()));

            // WebKit asks for the drag's data while the pointer moves; this
            // sees the same answers and leaves WebKit's handling alone.
            let s = state.clone();
            webview.connect_drag_data_received(move |_, ctx, _, _, data, _, _| {
                let uris: Vec<String> = data.uris().iter().map(|u| u.to_string()).collect();
                if !uris.is_empty() {
                    s.borrow_mut().uris = Some((ctx.clone(), uris));
                }
            });

            let s = state.clone();
            webview.connect_drag_drop(move |wv, ctx, x, y, time| {
                let uris = match s.borrow_mut().uris.take() {
                    Some((c, uris)) if &c == ctx => uris,
                    _ => return false,
                };
                if !is_file_drop(&uris) {
                    return false;
                }
                // Returning true keeps WebKit's own drop (which would give
                // the page an empty file list) from running.
                ctx.drag_finish(true, false, time);
                let on_app = wv
                    .uri()
                    .and_then(|u| Url::parse(&u).ok())
                    .is_some_and(|u| is_app_page(&u));
                let paths = dropped_files(&uris);
                if !on_app || paths.is_empty() {
                    log.line("a file drop was ignored (not on the app page, or no regular file)");
                    return true;
                }
                let count = paths.len();
                s.borrow_mut().handoff.arm(paths, Instant::now());
                let text_only = WebViewExt::settings(wv).is_some_and(|st| st.is_zoom_text_only());
                let zoom = if text_only { 1.0 } else { wv.zoom_level() };
                let (cx, cy) = css_point(x, y, zoom);
                let failed = log.clone();
                #[allow(deprecated)]
                wv.run_javascript(
                    &drop_bridge_script(cx, cy),
                    None::<&gtk::gio::Cancellable>,
                    move |r| {
                        if let Err(e) = r {
                            failed.line(&format!("the drop bridge script failed: {e}"));
                        }
                    },
                );
                log.line(&format!("handed {count} dropped file(s) to the page"));
                true
            });

            let s = state;
            webview.connect_run_file_chooser(move |_, request| {
                let Some(paths) = s.borrow_mut().handoff.take(Instant::now()) else {
                    return false;
                };
                let paths: Vec<&str> = paths.iter().filter_map(|p| p.to_str()).collect();
                if paths.is_empty() {
                    request.cancel();
                } else {
                    request.select_files(&paths);
                }
                true
            });
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_drop_is_one_with_any_file_uri() {
        assert!(is_file_drop(&["file:///home/u/a.png"]));
        assert!(is_file_drop(&["https://example.com/x", "file:///tmp/b"]));
        assert!(!is_file_drop(&["https://example.com/x.png"]));
        assert!(!is_file_drop(&["not a uri"]));
        assert!(!is_file_drop::<&str>(&[]));
    }

    #[cfg(unix)]
    #[test]
    fn only_regular_local_files_are_handed_over() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a b ä.png");
        std::fs::write(&a, "x").unwrap();
        let sub = dir.path().join("folder");
        std::fs::create_dir(&sub).unwrap();
        let uri = |p: &std::path::Path| Url::from_file_path(p).unwrap().to_string();
        let missing = dir.path().join("gone.png");
        let got = dropped_files(&[
            uri(&a),
            uri(&sub),
            uri(&missing),
            "file://remote-host/etc/hosts".to_string(),
            "https://example.com/a.png".to_string(),
        ]);
        assert_eq!(got, vec![a]);
        assert!(uri(&dir.path().join("a b ä.png")).contains("%20"));
    }

    #[test]
    fn the_drop_point_is_in_css_pixels() {
        assert_eq!(css_point(300, 120, 1.0), (300.0, 120.0));
        assert_eq!(css_point(300, 120, 1.5), (200.0, 80.0));
        assert_eq!(css_point(300, 120, 0.0), (300.0, 120.0));
        assert_eq!(css_point(300, 120, f64::NAN), (300.0, 120.0));
    }

    #[test]
    fn the_drop_script_calls_the_bridge_with_the_point() {
        let js = drop_bridge_script(12.5, 40.0);
        assert!(js.starts_with('('), "{js}");
        assert!(js.ends_with(")(12.5, 40)"), "{js}");
        assert!(js.contains("input.click()"));
        assert!(
            !js.contains("};\n)"),
            "the file's trailing semicolon is dropped"
        );
        assert!(drop_bridge_script(f64::NAN, f64::INFINITY).ends_with(")(0, 0)"));
    }

    #[test]
    fn a_handoff_is_taken_once_and_expires() {
        let t0 = Instant::now();
        let mut h = DropHandoff::default();
        assert_eq!(h.take(t0), None);
        h.arm(vec![PathBuf::from("/a")], t0);
        assert_eq!(
            h.take(t0 + Duration::from_secs(1)),
            Some(vec![PathBuf::from("/a")])
        );
        assert_eq!(h.take(t0 + Duration::from_secs(1)), None);
        h.arm(vec![PathBuf::from("/a")], t0);
        assert_eq!(
            h.take(t0 + DROP_HANDOFF_TTL + Duration::from_millis(1)),
            None
        );
        assert_eq!(h.take(t0), None, "an expired handoff is gone, not kept");
        h.arm(vec![], t0);
        assert_eq!(h.take(t0), None, "nothing to hand over arms nothing");
    }
}
