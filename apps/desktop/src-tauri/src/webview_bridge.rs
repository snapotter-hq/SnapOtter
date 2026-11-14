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
//!
//! The handoff is narrow: it lives about a second, ends on any page load or
//! a failed script, and answers only a chooser that asks for the drop's own
//! one-time MIME marker, on the app's page. Any other chooser, such as the
//! user's next Browse click, gets the normal dialog.
//!
//! A drop is handed over only when every URI in it is a local file and the
//! drag came from another application. A drag that starts in our own page
//! is left to WebKit, so a page can't make a draggable whose uri-list names
//! a file and have the shell read it. Another application can still offer
//! a file: URI the user never picked (a web page in another browser can),
//! and dropping it here hands that file to the page. That is the trust any
//! desktop drop target gives its source: the user dragged it onto this
//! window, and the page only gets what the user could have picked with
//! Browse.

use std::path::PathBuf;
use std::time::{Duration, Instant};

use tauri::Url;

pub const PASTE_BRIDGE_SCRIPT: &str = include_str!("js/paste-bridge.js");
const DROP_BRIDGE_JS: &str = include_str!("js/drop-bridge.js");

/// How long a drop waits for the bridge's file chooser. The chooser opens
/// within milliseconds; past this the drop is forgotten.
pub const DROP_HANDOFF_TTL: Duration = Duration::from_secs(1);

/// The MIME type prefix of the bridge input's one-time `accept` marker.
const DROP_MARKER_PREFIX: &str = "application/x-snapotter-drop-";

/// Whether a dropped text/uri-list is a file manager's: every URI a file:
/// URI. Only those drops are the shell's to hand over.
pub fn is_file_drop<S: AsRef<str>>(uris: &[S]) -> bool {
    !uris.is_empty()
        && uris
            .iter()
            .all(|u| Url::parse(u.as_ref()).is_ok_and(|u| u.scheme() == "file"))
}

/// A fresh marker for one drop's file input, from 16 random bytes.
pub fn new_drop_marker() -> String {
    format!(
        "{DROP_MARKER_PREFIX}{}",
        hex::encode(crate::token::random_bytes::<16>())
    )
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

/// js/drop-bridge.js called with the drop point and the input's marker.
pub fn drop_bridge_script(x: f64, y: f64, marker: &str) -> String {
    let finite = |v: f64| if v.is_finite() { v } else { 0.0 };
    let body = DROP_BRIDGE_JS.trim_end().trim_end_matches(';');
    let quoted = serde_json::to_string(marker).expect("a string always serializes");
    format!("({body}\n)({}, {}, {quoted})", finite(x), finite(y))
}

/// What a file chooser request asks for, as far as the handoff cares.
pub struct ChooserRequest<'a> {
    pub mime_types: &'a [String],
    pub multiple: bool,
    pub on_app_page: bool,
}

struct Armed {
    paths: Vec<PathBuf>,
    marker: String,
    at: Instant,
}

/// The dropped paths between the drop and the bridge's file chooser. The
/// first chooser after a drop ends it, matching or not.
#[derive(Default)]
pub struct DropHandoff(Option<Armed>);

impl DropHandoff {
    pub fn arm(&mut self, paths: Vec<PathBuf>, marker: String, now: Instant) {
        self.0 = (!paths.is_empty()).then_some(Armed {
            paths,
            marker,
            at: now,
        });
    }

    pub fn disarm(&mut self) {
        self.0 = None;
    }

    /// The paths, when `request` is the bridge's own chooser: fresh, on the
    /// app's page, multi-file, and asking for exactly this drop's marker.
    pub fn take(&mut self, request: &ChooserRequest, now: Instant) -> Option<Vec<PathBuf>> {
        let armed = self.0.take()?;
        let ours = request.on_app_page
            && request.multiple
            && request.mime_types.len() == 1
            && request.mime_types[0] == armed.marker
            && now.saturating_duration_since(armed.at) <= DROP_HANDOFF_TTL;
        ours.then_some(armed.paths)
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

    use super::{
        css_point, drop_bridge_script, dropped_files, is_file_drop, new_drop_marker,
        ChooserRequest, DropHandoff,
    };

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
            let on_app_page = Rc::new(move |wv: &webkit2gtk::WebView| {
                wv.uri()
                    .and_then(|u| Url::parse(&u).ok())
                    .is_some_and(|u| is_app_page(&u))
            });

            // A new page never inherits a drop meant for the old one.
            let s = state.clone();
            webview.connect_load_changed(move |_, event| {
                if event == webkit2gtk::LoadEvent::Started {
                    s.borrow_mut().handoff.disarm();
                }
            });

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
            let on_app = on_app_page.clone();
            webview.connect_drag_drop(move |wv, ctx, x, y, time| {
                let uris = match s.borrow_mut().uris.take() {
                    Some((c, uris)) if &c == ctx => uris,
                    _ => return false,
                };
                // A drag from our own page (a draggable whose uri-list names
                // a file) stays WebKit's, which gives the page no files.
                if !is_file_drop(&uris) || ctx.drag_get_source_widget().is_some() {
                    return false;
                }
                // Returning true keeps WebKit's own drop (which would give
                // the page an empty file list) from running.
                ctx.drag_finish(true, false, time);
                let paths = dropped_files(&uris);
                if !on_app(wv) || paths.is_empty() {
                    log.line("a file drop was ignored (not on the app page, or no regular file)");
                    return true;
                }
                let count = paths.len();
                let marker = new_drop_marker();
                s.borrow_mut()
                    .handoff
                    .arm(paths, marker.clone(), Instant::now());
                let text_only = WebViewExt::settings(wv).is_some_and(|st| st.is_zoom_text_only());
                let zoom = if text_only { 1.0 } else { wv.zoom_level() };
                let (cx, cy) = css_point(x, y, zoom);
                let failed = log.clone();
                let disarm = s.clone();
                #[allow(deprecated)]
                wv.run_javascript(
                    &drop_bridge_script(cx, cy, &marker),
                    None::<&gtk::gio::Cancellable>,
                    move |r| {
                        if let Err(e) = r {
                            disarm.borrow_mut().handoff.disarm();
                            failed.line(&format!("the drop bridge script failed: {e}"));
                        }
                    },
                );
                log.line(&format!("handed {count} dropped file(s) to the page"));
                true
            });

            let s = state;
            webview.connect_run_file_chooser(move |wv, request| {
                let mime_types: Vec<String> =
                    request.mime_types().iter().map(|m| m.to_string()).collect();
                let asked = ChooserRequest {
                    mime_types: &mime_types,
                    multiple: request.selects_multiple(),
                    on_app_page: on_app_page(wv),
                };
                let Some(paths) = s.borrow_mut().handoff.take(&asked, Instant::now()) else {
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
    fn a_file_drop_is_one_with_only_file_uris() {
        assert!(is_file_drop(&["file:///home/u/a.png"]));
        assert!(is_file_drop(&["file:///home/u/a.png", "file:///tmp/b"]));
        assert!(!is_file_drop(&["https://example.com/x", "file:///tmp/b"]));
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
        let js = drop_bridge_script(12.5, 40.0, "application/x-snapotter-drop-ab");
        assert!(js.starts_with('('), "{js}");
        assert!(
            js.ends_with(r#")(12.5, 40, "application/x-snapotter-drop-ab")"#),
            "{js}"
        );
        assert!(js.contains("input.click()"));
        assert!(
            !js.contains("};\n)"),
            "the file's trailing semicolon is dropped"
        );
        assert!(drop_bridge_script(f64::NAN, f64::INFINITY, "m").ends_with(r#")(0, 0, "m")"#));
    }

    #[test]
    fn each_drop_gets_its_own_marker() {
        let a = new_drop_marker();
        assert!(a.starts_with(DROP_MARKER_PREFIX));
        assert_eq!(a.len(), DROP_MARKER_PREFIX.len() + 32);
        assert_ne!(a, new_drop_marker());
    }

    fn request(mime: &[String], multiple: bool, on_app_page: bool) -> ChooserRequest<'_> {
        ChooserRequest {
            mime_types: mime,
            multiple,
            on_app_page,
        }
    }

    #[test]
    fn a_handoff_answers_only_the_bridges_own_chooser_once_and_expires() {
        let t0 = Instant::now();
        let soon = t0 + Duration::from_millis(200);
        let m = "application/x-snapotter-drop-1".to_string();
        let ours = [m.clone()];
        let paths = vec![PathBuf::from("/a")];
        let mut h = DropHandoff::default();
        assert_eq!(h.take(&request(&ours, true, true), t0), None);

        h.arm(paths.clone(), m.clone(), t0);
        assert_eq!(
            h.take(&request(&ours, true, true), soon),
            Some(paths.clone())
        );
        assert_eq!(
            h.take(&request(&ours, true, true), soon),
            None,
            "taken once"
        );

        // The user's own Browse: no marker, or another one. It gets the
        // dialog, and the drop is over.
        for other in [
            vec![],
            vec!["image/*".to_string()],
            vec![m.clone(), "image/png".to_string()],
        ] {
            h.arm(paths.clone(), m.clone(), t0);
            assert_eq!(
                h.take(&request(&other, true, true), soon),
                None,
                "{other:?}"
            );
            assert_eq!(h.take(&request(&ours, true, true), soon), None, "{other:?}");
        }
        h.arm(paths.clone(), m.clone(), t0);
        assert_eq!(
            h.take(&request(&ours, false, true), soon),
            None,
            "single-file input"
        );
        h.arm(paths.clone(), m.clone(), t0);
        assert_eq!(
            h.take(&request(&ours, true, false), soon),
            None,
            "off the app page"
        );
        h.arm(paths.clone(), m.clone(), t0);
        let late = t0 + DROP_HANDOFF_TTL + Duration::from_millis(1);
        assert_eq!(h.take(&request(&ours, true, true), late), None, "expired");
        h.arm(paths.clone(), m.clone(), t0);
        h.disarm();
        assert_eq!(h.take(&request(&ours, true, true), soon), None, "disarmed");
        h.arm(vec![], m, t0);
        assert_eq!(
            h.take(&request(&ours, true, true), soon),
            None,
            "nothing to hand over"
        );
    }
}
