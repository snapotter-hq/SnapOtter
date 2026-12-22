//! Files the OS asked SnapOtter to open (macOS `RunEvent::Opened`, Linux
//! argv / second launch). The runtime is isolated from host paths, so the
//! shell stages each opened file through the runtime's existing upload route
//! over loopback, then runs js/open-files-bridge.js in the app's page. The
//! bridge fetches the same-origin copies back as File objects and replays a
//! drop on the matching tool page (or its page-level drop container), so the
//! unmodified runtime page needs no IPC. Only the files the user asked to
//! open cross over.

use std::collections::VecDeque;
use std::ffi::{OsStr, OsString};
use std::fs::{self, File};
use std::io::{self, Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Url};

use crate::app::app_port;
use crate::commands::AppState;
use crate::leave_guard::{self, Leave};

const UPLOAD_PATH: &str = "/api/v1/upload";
const SESSION_COOKIE: &str = "snapotter-desktop";
const OPEN_FILES_BRIDGE_JS: &str = include_str!("js/open-files-bridge.js");

/// Caps for one delivery batch: opened files are fetched as in-memory File
/// objects in the page, so a huge Open With selection cannot grow without end.
pub const MAX_OPENED_FILES: usize = 32;
pub const MAX_OPENED_BYTES: u64 = 512 * 1024 * 1024;

/// Transient upload failures are retried this many times before the shell
/// shows the user an error and drops those paths.
const MAX_TRANSIENT_RETRIES: u32 = 2;
const RETRY_DELAY: Duration = Duration::from_millis(1500);
/// Overall request timeout, large enough for the 512 MB batch cap over loopback.
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(300);
/// How long the shell waits for the page bridge to signal a finished drop.
const BRIDGE_WAIT_TIMEOUT: Duration = Duration::from_secs(60);
const BRIDGE_POLL: Duration = Duration::from_millis(50);
const BRIDGE_MARKER_PREFIX: &str = "snapotter-open-";

/// The file paths waiting to be handed to the runtime page. Never logged.
static PENDING: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
static DELIVERING: AtomicBool = AtomicBool::new(false);
static RETRY_ATTEMPTS: AtomicU32 = AtomicU32::new(0);

/// What one `queue` call accepted and left out (cap exceeded, unreadable).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct QueueResult {
    pub added: usize,
    pub rejected: usize,
}

/// Whether `args[0]` is the executable, per the single-instance plugin and
/// `std::env::args`. Files are regular local files, never flags, and relative
/// paths resolve against the launching process's `cwd`.
pub fn paths_from_args(args: &[String], cwd: &Path) -> Vec<PathBuf> {
    let args: Vec<OsString> = args.iter().map(OsString::from).collect();
    paths_from_os_args(&args, cwd)
}

/// The OS-string form used by the first Linux launch, so a path that is not
/// valid UTF-8 still reaches the file check and upload unchanged.
pub fn paths_from_os_args(args: &[OsString], cwd: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let mut literal = false;
    for arg in args.iter().skip(1) {
        if !literal && arg == OsStr::new("--") {
            literal = true;
            continue;
        }
        if !literal && arg.to_str().is_some_and(|s| s.starts_with('-')) {
            continue;
        }
        if arg.is_empty() {
            continue;
        }
        let path = PathBuf::from(arg);
        let path = if path.is_absolute() {
            path
        } else {
            cwd.join(path)
        };
        if path.is_file() {
            files.push(path);
        }
    }
    files
}

/// The tool page that accepts `path` by its extension. Unknown types go to
/// the home page, where the newer web app's upload list takes them. These are
/// stable tool routes present in older runtimes too, so an open event still
/// loads into a matching tool before the home dropzone shipped.
pub fn route_for_path(path: &Path) -> Option<&'static str> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)?;
    let ext = ext.as_str();
    let routes: &[(&[&str], &str)] = &[
        (
            &[
                "jpg", "jpeg", "png", "webp", "gif", "bmp", "tiff", "tif", "avif", "heic", "heif",
                "hif", "svg", "svgz", "ico", "jxl", "jp2", "psd", "tga", "exr", "hdr", "dng",
                "cr2", "cr3", "nef", "nrw", "arw", "orf", "rw2", "rwl", "raf", "pef", "3fr", "iiq",
                "srw", "x3f", "gpr", "fff", "mrw", "mef", "kdc", "dcr", "erf", "ptx", "ppm", "pgm",
                "pbm", "qoi", "dds", "cur", "eps", "apng", "dpx", "fits",
            ],
            "/image/convert",
        ),
        (&["pdf"], "/pdf/compress-pdf"),
        (
            &[
                "mp4", "mov", "webm", "mkv", "avi", "m4v", "mts", "m2ts", "3gp", "flv", "wmv",
                "mpg", "mpeg", "ts", "ogv",
            ],
            "/video/convert-video",
        ),
        (&["srt", "vtt", "ass"], "/video/burn-subtitles"),
        (
            &[
                "mp3", "wav", "flac", "aac", "m4a", "ogg", "opus", "wma", "aiff", "aif", "amr",
                "ac3",
            ],
            "/audio/convert-audio",
        ),
        (
            &["docx", "doc", "odt", "rtf", "txt"],
            "/files/convert-document",
        ),
        (&["eml", "log"], "/files/create-zip"),
        (&["pptx", "ppt", "odp"], "/files/convert-presentation"),
        (&["xlsx", "xls", "ods", "csv"], "/files/convert-spreadsheet"),
        (&["md", "markdown"], "/files/markdown-to-html"),
        (&["html", "htm"], "/files/html-to-pdf"),
        (&["epub"], "/files/epub-convert"),
        (&["zip"], "/files/extract-zip"),
        (&["json", "tsv"], "/files/csv-json"),
        (&["xml"], "/files/json-xml"),
        (&["yaml", "yml"], "/files/yaml-json"),
        (&["ttf", "otf", "woff", "woff2"], "/files/convert-font"),
    ];
    routes
        .iter()
        .find_map(|(exts, route)| exts.contains(&ext).then_some(*route))
}

/// Takes the next route's batch from `pending`, leaving other routes queued.
/// Each route is delivered on its own page and in turn.
fn plan_next_route(pending: &mut Vec<PathBuf>) -> Option<(&'static str, Vec<PathBuf>)> {
    let route = route_for_path(pending.first()?).unwrap_or("/");
    let mut batch = Vec::new();
    let mut rest = Vec::new();
    for path in pending.drain(..) {
        if route_for_path(&path).unwrap_or("/") == route {
            batch.push(path);
        } else {
            rest.push(path);
        }
    }
    *pending = rest;
    Some((route, batch))
}

/// The regular local files among `file://` URLs from a macOS open event.
/// Remote URLs and folders are skipped.
pub fn paths_from_urls(urls: &[Url]) -> Vec<PathBuf> {
    urls.iter()
        .filter(|u| u.scheme() == "file")
        .filter_map(|u| u.to_file_path().ok())
        .filter(|p| p.is_file())
        .collect()
}

/// The regular local files named on this process's command line.
#[cfg(any(target_os = "linux", target_os = "windows"))]
pub fn paths_from_current_args() -> Vec<PathBuf> {
    let args: Vec<OsString> = std::env::args_os().collect();
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/"));
    paths_from_os_args(&args, &cwd)
}

/// The regular local files named by a second launch. The single-instance
/// plugin converts the second process's args with `to_string_lossy`, so a
/// non-UTF-8 path passed by a file manager cannot be recovered here.
pub fn paths_from_second_launch(args: &[String], cwd: &str) -> Vec<PathBuf> {
    paths_from_args(args, Path::new(cwd))
}

fn batch_allows(count: usize, bytes: u64, size: u64) -> bool {
    count < MAX_OPENED_FILES && bytes.saturating_add(size) <= MAX_OPENED_BYTES
}

/// Queues files to hand to the app. They stay queued until the runtime is
/// ready and the window is on its page, so a cold launch with an open event
/// still delivers once setup finishes.
pub fn queue(paths: &[PathBuf]) -> QueueResult {
    let mut pending = PENDING.lock().unwrap();
    let mut bytes: u64 = pending
        .iter()
        .filter_map(|p| fs::metadata(p).ok().map(|m| m.len()))
        .sum();
    let mut result = QueueResult::default();
    for path in paths {
        if pending.contains(path) {
            continue;
        }
        let Ok(metadata) = fs::metadata(path) else {
            result.rejected += 1;
            continue;
        };
        if !metadata.is_file() || !batch_allows(pending.len(), bytes, metadata.len()) {
            result.rejected += 1;
            continue;
        }
        pending.push(path.clone());
        bytes += metadata.len();
        result.added += 1;
    }
    if result.added > 0 {
        RETRY_ATTEMPTS.store(0, Ordering::SeqCst);
    }
    result
}

fn take_pending() -> Vec<PathBuf> {
    PENDING.lock().unwrap().drain(..).collect()
}

fn take_next_batch() -> Option<(&'static str, Vec<PathBuf>)> {
    let mut pending = PENDING.lock().unwrap();
    plan_next_route(&mut pending)
}

fn requeue_front(paths: Vec<PathBuf>) {
    let mut pending = PENDING.lock().unwrap();
    // A path queued again while its batch was being delivered is already in
    // `pending`; keep one copy so the retry uploads it once.
    let mut existing = Vec::with_capacity(paths.len());
    for path in paths {
        if !existing.contains(&path) && !pending.contains(&path) {
            existing.push(path);
        }
    }
    existing.extend(pending.drain(..));
    *pending = existing;
}

pub(crate) fn has_pending() -> bool {
    !PENDING.lock().unwrap().is_empty()
}

/// Uploads queued files and hands them to the page on a worker thread. One
/// delivery runs at a time; new files queued meanwhile are picked up on the
/// next pass.
pub fn deliver(app: &AppHandle) {
    if !has_pending() {
        return;
    }
    if DELIVERING.swap(true, Ordering::SeqCst) {
        return;
    }
    let worker_app = app.clone();
    let error_app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("open-files".into())
        .spawn(move || run_delivery(worker_app));
    if spawned.is_err() {
        DELIVERING.store(false, Ordering::SeqCst);
        log_line(&error_app, "could not start the open-files worker");
        crate::app::show_open_failed(&error_app);
    }
}

fn run_delivery(app: AppHandle) {
    loop {
        let Some((route, batch)) = take_next_batch() else {
            DELIVERING.store(false, Ordering::SeqCst);
            if has_pending()
                && DELIVERING
                    .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                    .is_ok()
            {
                continue;
            }
            break;
        };
        let Some((port, token, window)) = deliver_target(&app, route) else {
            let leave = if other_page(&app, route).is_some() {
                leave_guard::may_leave_for_open(&app)
            } else {
                Leave::Free
            };
            if leave == Leave::Stay {
                // The answer covers everything opened by now. Left queued, the
                // files would land on some later page out of nowhere.
                let count = batch.len() + take_pending().len();
                log_line(
                    &app,
                    &format!("kept the page; {count} opened file(s) dropped"),
                );
                continue;
            }
            requeue_front(batch);
            // Looked up again: the page can change while the dialog is up.
            let next = other_page(&app, route);
            if let (Leave::Confirmed, Some((window, target))) = (leave, &next) {
                leave_guard::leave_for(window, target);
            }
            DELIVERING.store(false, Ordering::SeqCst);
            if leave == Leave::Confirmed {
                // A page load that finished meanwhile found this worker busy.
                if deliver_target(&app, route).is_some() {
                    deliver(&app);
                }
            } else if let Some((window, target)) = next {
                let _ = window.navigate(target);
            }
            break;
        };
        let outcome = upload_each(port, &token, &batch);
        for error in &outcome.errors {
            log_line(
                &app,
                &format!("could not hand an opened file to the app: {error}"),
            );
        }
        let mut show_error = outcome.permanent_errors > 0;
        let mut retry_paths = outcome.retry;
        let mut uploaded = outcome.uploaded;
        if !uploaded.is_empty() {
            let files: Vec<UploadedRef> = uploaded.iter().map(|(_, file)| file.clone()).collect();
            let message = crate::app::open_failed_message(&app);
            let marker = format!(
                "{BRIDGE_MARKER_PREFIX}{}",
                hex::encode(crate::token::random_bytes::<12>())
            );
            match window.eval(open_files_bridge_script(&files, &message, &marker)) {
                Ok(()) => {
                    let wait = wait_for_bridge(&window, route, &marker);
                    if matches!(wait, BridgeWait::Done { .. }) {
                        clear_bridge_marker(&window, route);
                    }
                    match &wait {
                        BridgeWait::Done { ok: true } => {
                            log_line(
                                &app,
                                &format!("handed {} opened file(s) to the app", uploaded.len()),
                            );
                        }
                        BridgeWait::Done { ok: false } => {
                            log_line(
                                &app,
                                "the opened-files bridge reported an error in the page",
                            );
                        }
                        BridgeWait::LeftPage => {
                            log_line(
                                &app,
                                "the page changed before the opened-files bridge finished",
                            );
                        }
                        BridgeWait::Timeout => {
                            log_line(&app, "the opened-files bridge did not finish in time");
                        }
                    }
                    let plan = bridge_wait_plan(&wait);
                    if plan.delivered {
                        RETRY_ATTEMPTS.store(0, Ordering::SeqCst);
                    }
                    if plan.show_error {
                        show_error = true;
                    }
                    if plan.requeue_uploads {
                        retry_paths.extend(uploaded.drain(..).map(|(path, _)| path));
                    }
                }
                Err(e) => {
                    log_line(&app, &format!("could not show opened files: {e}"));
                    show_error = true;
                    retry_paths.extend(uploaded.drain(..).map(|(path, _)| path));
                }
            }
        }
        if !retry_paths.is_empty() {
            let attempts = RETRY_ATTEMPTS.fetch_add(1, Ordering::SeqCst) + 1;
            match retry_action(attempts, retry_paths) {
                RetryAction::Retry(paths) => {
                    requeue_front(paths);
                    DELIVERING.store(false, Ordering::SeqCst);
                    let retry_app = app.clone();
                    let spawned = std::thread::Builder::new()
                        .name("open-files-retry".into())
                        .spawn(move || {
                            std::thread::sleep(RETRY_DELAY);
                            deliver(&retry_app);
                        });
                    if spawned.is_err() {
                        log_line(&app, "could not schedule an opened-files retry");
                        show_error = true;
                    }
                    if show_error {
                        crate::app::show_open_failed(&app);
                    }
                    return;
                }
                RetryAction::GiveUp => {
                    // Drop the paths that exhausted retries and carry on with
                    // any other routes still queued.
                    RETRY_ATTEMPTS.store(0, Ordering::SeqCst);
                    show_error = true;
                }
            }
        }
        if show_error {
            crate::app::show_open_failed(&app);
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
enum BridgeSignal {
    Done { ok: bool },
    LeftPage,
}

fn bridge_signal(url: &Url, route: &str, marker: &str) -> Option<BridgeSignal> {
    if let Some(frag) = url.fragment() {
        if frag == marker || frag == format!("{marker}-ok") {
            return Some(BridgeSignal::Done { ok: true });
        }
        if frag == format!("{marker}-error") {
            return Some(BridgeSignal::Done { ok: false });
        }
    }
    if url.path() != route {
        return Some(BridgeSignal::LeftPage);
    }
    None
}

enum BridgeWait {
    Done { ok: bool },
    LeftPage,
    Timeout,
}

/// What the shell does after the page bridge finishes or loses its page. A
/// page-side failure is surfaced but not retried, since the page already
/// turned the files down; a timeout or navigation retries the uploaded paths.
#[derive(Debug, PartialEq, Eq)]
struct BridgeWaitPlan {
    delivered: bool,
    show_error: bool,
    requeue_uploads: bool,
}

fn bridge_wait_plan(wait: &BridgeWait) -> BridgeWaitPlan {
    match wait {
        BridgeWait::Done { ok: true } => BridgeWaitPlan {
            delivered: true,
            show_error: false,
            requeue_uploads: false,
        },
        BridgeWait::Done { ok: false } => BridgeWaitPlan {
            delivered: false,
            show_error: true,
            requeue_uploads: false,
        },
        BridgeWait::LeftPage | BridgeWait::Timeout => BridgeWaitPlan {
            delivered: false,
            show_error: true,
            requeue_uploads: true,
        },
    }
}

fn wait_for_bridge(window: &tauri::WebviewWindow, route: &str, marker: &str) -> BridgeWait {
    let deadline = Instant::now() + BRIDGE_WAIT_TIMEOUT;
    loop {
        if let Ok(url) = window.url() {
            match bridge_signal(&url, route, marker) {
                Some(BridgeSignal::Done { ok }) => return BridgeWait::Done { ok },
                Some(BridgeSignal::LeftPage) => return BridgeWait::LeftPage,
                None => {}
            }
        }
        if Instant::now() >= deadline {
            return BridgeWait::Timeout;
        }
        std::thread::sleep(BRIDGE_POLL);
    }
}

fn clear_bridge_marker(window: &tauri::WebviewWindow, route: &str) {
    let on_route = window.url().is_ok_and(|u| {
        u.path() == route
            && u.fragment()
                .is_some_and(|f| f.starts_with(BRIDGE_MARKER_PREFIX))
    });
    if on_route {
        let _ = window
            .eval("history.replaceState(history.state, '', location.pathname + location.search)");
    }
}

#[derive(Debug, PartialEq, Eq)]
enum RetryAction {
    Retry(Vec<PathBuf>),
    GiveUp,
}

fn retry_action(attempts: u32, paths: Vec<PathBuf>) -> RetryAction {
    if attempts <= MAX_TRANSIENT_RETRIES {
        RetryAction::Retry(paths)
    } else {
        RetryAction::GiveUp
    }
}

/// The runtime port, token and window, only when the window is showing the
/// tool page `route` (or the home page for "/"). Before readiness, on the
/// bundled page or on another page the files stay queued for the next load.
fn deliver_target(app: &AppHandle, route: &str) -> Option<(u16, String, tauri::WebviewWindow)> {
    if !crate::app::app_page_loaded() {
        return None;
    }
    let port = app_port()?;
    let token = app
        .try_state::<AppState>()
        .and_then(|st| st.session.lock().unwrap().clone())?;
    let window = app.get_webview_window("main")?;
    let on_route = window
        .url()
        .is_ok_and(|u| crate::app::is_app_page(&u, Some(port)) && u.path() == route);
    on_route.then_some((port, token, window))
}

/// The window and where to send it when an opened file for `route` arrives on
/// another app page. The page load that follows delivers the queued files.
/// Only the app's own origin is ever navigated to.
fn other_page(app: &AppHandle, route: &str) -> Option<(tauri::WebviewWindow, Url)> {
    if !crate::app::app_page_loaded() {
        return None;
    }
    let port = app_port()?;
    let window = app.get_webview_window("main")?;
    let url = window.url().ok()?;
    if !crate::app::is_app_page(&url, Some(port)) || url.path() == route {
        return None;
    }
    let safe_route = if route.starts_with('/') && !route.contains("://") {
        route
    } else {
        "/"
    };
    let target = format!("http://127.0.0.1:{port}{safe_route}")
        .parse()
        .ok()?;
    Some((window, target))
}

fn log_line(app: &AppHandle, line: &str) {
    if let Some(st) = app.try_state::<AppState>() {
        st.log.line(line);
    }
}

/// Escapes a JSON value for embedding in a JavaScript expression: JSON leaves
/// U+2028 and U+2029 raw, and older engines treat them as line terminators.
fn js_json<T: Serialize + ?Sized>(value: &T) -> String {
    serde_json::to_string(value)
        .expect("serializable values always serialize")
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029")
}

/// js/open-files-bridge.js called with the uploaded file refs, the localized
/// error message for any failure the page can report, and the completion
/// marker it sets in the URL fragment once the drop is done.
pub(crate) fn open_files_bridge_script(
    files: &[UploadedRef],
    message: &str,
    marker: &str,
) -> String {
    let body = OPEN_FILES_BRIDGE_JS.trim_end().trim_end_matches(';');
    format!(
        "({body}\n)({}, {}, {})",
        js_json(files),
        js_json(message),
        js_json(marker)
    )
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UploadedRef {
    job_id: String,
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UploadResult {
    job_id: String,
    files: Vec<UploadedFile>,
}

#[derive(Deserialize)]
struct UploadedFile {
    name: String,
}

#[derive(Debug)]
enum UploadFailure {
    /// Network error, expired session token, or a server fault worth retrying.
    Transient(String),
    /// This file cannot be delivered as-is (gone, too large, rejected).
    Permanent(String),
}

fn status_failure(code: u16) -> UploadFailure {
    let msg = format!("upload: HTTP {code}");
    if matches!(code, 401 | 403 | 404 | 408 | 429) || code >= 500 {
        UploadFailure::Transient(msg)
    } else {
        UploadFailure::Permanent(msg)
    }
}

struct UploadOutcome {
    uploaded: Vec<(PathBuf, UploadedRef)>,
    retry: Vec<PathBuf>,
    errors: Vec<String>,
    permanent_errors: usize,
}

fn upload_client(timeout: Duration) -> Result<reqwest::blocking::Client, reqwest::Error> {
    reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(timeout)
        .no_proxy()
        .build()
}

/// Uploads each path as its own request, so two opened files with the same
/// basename get separate job ids and neither overwrites the other. A file
/// that disappeared or is rejected is skipped while the rest of the batch
/// still goes through.
fn upload_each(port: u16, token: &str, paths: &[PathBuf]) -> UploadOutcome {
    let mut outcome = UploadOutcome {
        uploaded: Vec::new(),
        retry: Vec::new(),
        errors: Vec::new(),
        permanent_errors: 0,
    };
    let client = match upload_client(UPLOAD_TIMEOUT) {
        Ok(client) => client,
        Err(e) => {
            outcome.errors.push(format!("client: {}", e.without_url()));
            outcome.retry.extend(paths.iter().cloned());
            return outcome;
        }
    };
    for path in paths {
        match upload_file(&client, port, token, path) {
            Ok(file) => outcome.uploaded.push((path.clone(), file)),
            Err(UploadFailure::Transient(e)) => {
                outcome.retry.push(path.clone());
                outcome.errors.push(e);
            }
            Err(UploadFailure::Permanent(e)) => {
                outcome.permanent_errors += 1;
                outcome.errors.push(e);
            }
        }
    }
    outcome
}

fn upload_file(
    client: &reqwest::blocking::Client,
    port: u16,
    token: &str,
    path: &Path,
) -> Result<UploadedRef, UploadFailure> {
    let boundary = format!(
        "----snapotter-open-{}",
        hex::encode(crate::token::random_bytes::<16>())
    );
    let (body, length) = {
        let single = [path.to_path_buf()];
        multipart_body(&single, &boundary).map_err(UploadFailure::Permanent)?
    };
    let res = client
        .post(format!("http://127.0.0.1:{port}{UPLOAD_PATH}"))
        .header(reqwest::header::COOKIE, format!("{SESSION_COOKIE}={token}"))
        .header(
            reqwest::header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(reqwest::blocking::Body::sized(body, length))
        .send()
        .map_err(|e| UploadFailure::Transient(format!("upload: {}", e.without_url())))?;
    let status = res.status();
    if !status.is_success() {
        return Err(status_failure(status.as_u16()));
    }
    let body = res
        .text()
        .map_err(|e| UploadFailure::Transient(format!("upload response: {}", e.without_url())))?;
    let parsed: UploadResult = serde_json::from_str(&body)
        .map_err(|e| UploadFailure::Permanent(format!("upload response: {e}")))?;
    let Some(file) = parsed.files.into_iter().next() else {
        return Err(UploadFailure::Permanent("upload returned no files".into()));
    };
    if parsed.job_id.is_empty() {
        return Err(UploadFailure::Permanent("upload returned no job id".into()));
    }
    Ok(UploadedRef {
        job_id: parsed.job_id,
        name: file.name,
    })
}

/// One multipart/form-data body streamed from disk, with its exact byte
/// length so reqwest sends Content-Length and the runtime can stream it.
fn multipart_body(paths: &[PathBuf], boundary: &str) -> Result<(MultipartBody, u64), String> {
    let mut segments = VecDeque::new();
    let mut length = 0u64;
    for path in paths {
        let metadata = fs::metadata(path).map_err(|e| format!("open: {e}"))?;
        if !metadata.is_file() {
            continue;
        }
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "file".into());
        let safe_name: String = name
            .chars()
            .map(|c| match c {
                '"' | '\\' | '\r' | '\n' => '_',
                other => other,
            })
            .collect();
        let header = format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{safe_name}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
        );
        let header_len = header.len() as u64;
        segments.push_back(Segment::Bytes(Cursor::new(header.into_bytes())));
        length += header_len;
        let file = File::open(path).map_err(|e| format!("open: {e}"))?;
        segments.push_back(Segment::File {
            file,
            remaining: metadata.len(),
        });
        length += metadata.len();
        segments.push_back(Segment::Bytes(Cursor::new(b"\r\n".to_vec())));
        length += 2;
    }
    if segments.is_empty() {
        return Err("no files".into());
    }
    let end = format!("--{boundary}--\r\n");
    length += end.len() as u64;
    segments.push_back(Segment::Bytes(Cursor::new(end.into_bytes())));
    Ok((MultipartBody { segments }, length))
}

enum Segment {
    Bytes(Cursor<Vec<u8>>),
    File { file: File, remaining: u64 },
}

struct MultipartBody {
    segments: VecDeque<Segment>,
}

impl Read for MultipartBody {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if buf.is_empty() {
            return Ok(0);
        }
        loop {
            let Some(front) = self.segments.front_mut() else {
                return Ok(0);
            };
            match front {
                Segment::Bytes(cursor) => {
                    let n = cursor.read(buf)?;
                    if n > 0 {
                        return Ok(n);
                    }
                    self.segments.pop_front();
                }
                Segment::File { file, remaining } => {
                    if *remaining == 0 {
                        self.segments.pop_front();
                        continue;
                    }
                    let want = buf.len().min(*remaining as usize);
                    let n = file.read(&mut buf[..want])?;
                    if n == 0 {
                        return Err(io::Error::new(
                            io::ErrorKind::UnexpectedEof,
                            "opened file ended early",
                        ));
                    }
                    *remaining -= n as u64;
                    if *remaining == 0 {
                        self.segments.pop_front();
                    }
                    return Ok(n);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::{TcpListener, TcpStream};
    use std::sync::mpsc;
    use std::sync::Mutex as StdMutex;

    static QUEUE_TEST_LOCK: StdMutex<()> = StdMutex::new(());

    #[test]
    fn command_line_files_skip_flags_the_program_and_non_files() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a b.png");
        let b = dir.path().join("b.pdf");
        std::fs::write(&a, "x").unwrap();
        std::fs::write(&b, "y").unwrap();
        std::fs::create_dir(dir.path().join("folder")).unwrap();
        let args = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let got = paths_from_args(
            &args(&[
                "/usr/bin/snapotter",
                "--resume-setup",
                a.to_str().unwrap(),
                "folder",
                "missing.png",
                b.to_str().unwrap(),
            ]),
            dir.path(),
        );
        assert_eq!(got, vec![a.clone(), b.clone()]);
        // Relative paths resolve against the launching process's cwd.
        assert_eq!(
            paths_from_args(&args(&["snapotter", "a b.png"]), dir.path()),
            vec![a]
        );
        assert!(paths_from_args(&args(&["snapotter", "--flag"]), dir.path()).is_empty());
        assert!(paths_from_args(&args(&["snapotter"]), dir.path()).is_empty());
    }

    #[test]
    fn a_literal_dash_file_after_the_separator_is_accepted() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("-odd");
        std::fs::write(&p, "x").unwrap();
        let args = vec![
            "snapotter".to_string(),
            "--".to_string(),
            p.to_str().unwrap().to_string(),
        ];
        assert_eq!(paths_from_args(&args, dir.path()), vec![p]);
    }

    #[cfg(unix)]
    #[test]
    fn non_utf8_argv_paths_are_kept() {
        use std::os::unix::ffi::OsStringExt;
        let dir = tempfile::tempdir().unwrap();
        let name = OsString::from_vec(b"scan-\xff.png".to_vec());
        let path = dir.path().join(&name);
        let args = vec!["snapotter".into(), path.as_os_str().to_os_string()];
        if std::fs::write(&path, "x").is_ok() {
            assert_eq!(paths_from_os_args(&args, dir.path()), vec![path]);
        } else {
            // Some filesystems (APFS here) refuse the name; parsing still
            // accepts the argument without a UTF-8 panic.
            assert!(paths_from_os_args(&args, dir.path()).is_empty());
        }
    }

    #[test]
    fn opened_files_map_to_a_matching_tool_route() {
        assert_eq!(
            route_for_path(Path::new("/x/a.PNG")),
            Some("/image/convert")
        );
        assert_eq!(
            route_for_path(Path::new("/x/a.pdf")),
            Some("/pdf/compress-pdf")
        );
        assert_eq!(
            route_for_path(Path::new("/x/a.mp4")),
            Some("/video/convert-video")
        );
        assert_eq!(
            route_for_path(Path::new("/x/a.srt")),
            Some("/video/burn-subtitles")
        );
        assert_eq!(
            route_for_path(Path::new("/x/a.mp3")),
            Some("/audio/convert-audio")
        );
        assert_eq!(
            route_for_path(Path::new("/x/a.docx")),
            Some("/files/convert-document")
        );
        assert_eq!(
            route_for_path(Path::new("/x/a.zip")),
            Some("/files/extract-zip")
        );
        assert_eq!(route_for_path(Path::new("/x/a.unknown")), None);
        assert_eq!(route_for_path(Path::new("/x/noext")), None);
    }

    #[test]
    fn a_mixed_selection_delivers_every_route_in_turn() {
        let a = PathBuf::from("/x/a.png");
        let b = PathBuf::from("/x/b.pdf");
        let c = PathBuf::from("/x/c.png");
        let mut pending = vec![a.clone(), b.clone(), c.clone()];
        let (route, batch) = plan_next_route(&mut pending).unwrap();
        assert_eq!(route, "/image/convert");
        assert_eq!(batch, vec![a, c.clone()]);
        assert_eq!(pending, vec![b.clone()], "other route stays queued");
        let (route, batch) = plan_next_route(&mut pending).unwrap();
        assert_eq!(route, "/pdf/compress-pdf");
        assert_eq!(batch, vec![b]);
        assert!(pending.is_empty());
        assert!(plan_next_route(&mut pending).is_none());
    }

    #[cfg(windows)]
    #[test]
    fn windows_startup_args_open_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("photo.png");
        std::fs::write(&path, "x").unwrap();
        let args = vec![
            OsString::from("snapotter-desktop.exe"),
            OsString::from("--resume-setup"),
            path.as_os_str().to_os_string(),
        ];
        assert_eq!(paths_from_os_args(&args, dir.path()), vec![path]);
    }

    #[test]
    fn open_event_urls_keep_only_local_files() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a b.png");
        std::fs::write(&a, "x").unwrap();
        std::fs::create_dir(dir.path().join("folder")).unwrap();
        let url = |p: &Path| Url::from_file_path(p).unwrap();
        let urls = vec![
            url(&a),
            url(&dir.path().join("folder")),
            url(&dir.path().join("missing.png")),
            Url::parse("https://example.com/a.png").unwrap(),
        ];
        assert_eq!(paths_from_urls(&urls), vec![a]);
    }

    #[test]
    fn the_bridge_script_escapes_line_separators_and_carries_the_message() {
        let files = vec![UploadedRef {
            job_id: "job\u{2028}1".into(),
            name: "a\u{2029}b.png".into(),
        }];
        let js = open_files_bridge_script(
            &files,
            "line1\u{2028}line2\u{2029}end",
            "snapotter-open-abc",
        );
        assert!(js.starts_with('('), "{js}");
        assert!(js.contains("/api/v1/download/"));
        assert!(js.contains("home-dropzone"));
        assert!(js.contains("DataTransfer"));
        assert!(js.contains("snapotterOpenDropResult"));
        assert!(js.contains("snapotter-drop-result"), "{js}");
        assert!(!js.contains('\u{2028}'), "raw U+2028 in script");
        assert!(!js.contains('\u{2029}'), "raw U+2029 in script");
        assert!(js.contains("\\u2028"), "{js}");
        assert!(js.contains("\\u2029"), "{js}");
        assert!(js.contains("\"snapotter-open-abc\""), "{js}");
        assert!(
            !js.contains("};\n)"),
            "the file's trailing semicolon is dropped"
        );
    }

    #[test]
    fn bridge_signals_are_read_from_the_fragment_or_a_page_change() {
        let marker = "snapotter-open-abc";
        let route = "/image/convert";
        let base = "http://127.0.0.1:1349";
        let at = |path: &str| Url::parse(&format!("{base}{path}")).unwrap();
        assert_eq!(bridge_signal(&at(route), route, marker), None);
        assert_eq!(
            bridge_signal(&at("/image/convert#snapotter-open-abc-ok"), route, marker),
            Some(BridgeSignal::Done { ok: true })
        );
        assert_eq!(
            bridge_signal(
                &at("/image/convert#snapotter-open-abc-error"),
                route,
                marker
            ),
            Some(BridgeSignal::Done { ok: false })
        );
        assert_eq!(
            bridge_signal(&at("/pdf/compress-pdf"), route, marker),
            Some(BridgeSignal::LeftPage)
        );
        assert_eq!(
            bridge_signal(&at("/image/convert#other"), route, marker),
            None
        );
    }

    #[test]
    fn bridge_waits_surface_errors_and_retry_interrupted_uploads() {
        assert_eq!(
            bridge_wait_plan(&BridgeWait::Done { ok: true }),
            BridgeWaitPlan {
                delivered: true,
                show_error: false,
                requeue_uploads: false,
            }
        );
        assert_eq!(
            bridge_wait_plan(&BridgeWait::Done { ok: false }),
            BridgeWaitPlan {
                delivered: false,
                show_error: true,
                requeue_uploads: false,
            }
        );
        for wait in [BridgeWait::LeftPage, BridgeWait::Timeout] {
            assert_eq!(
                bridge_wait_plan(&wait),
                BridgeWaitPlan {
                    delivered: false,
                    show_error: true,
                    requeue_uploads: true,
                }
            );
        }
    }

    #[test]
    fn requeueing_dedupes_against_paths_queued_while_delivering() {
        let _guard = QUEUE_TEST_LOCK.lock().unwrap();
        take_pending();
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.png");
        let b = dir.path().join("b.png");
        std::fs::write(&a, "x").unwrap();
        std::fs::write(&b, "y").unwrap();
        assert_eq!(queue(std::slice::from_ref(&b)).added, 1);
        requeue_front(vec![a.clone(), b.clone(), a.clone()]);
        assert_eq!(take_pending(), vec![a, b]);
    }

    #[test]
    fn retry_exhaustion_drops_the_paths_instead_of_requeueing_them() {
        let paths = vec![PathBuf::from("/x/a.png")];
        assert_eq!(
            retry_action(1, paths.clone()),
            RetryAction::Retry(paths.clone())
        );
        assert_eq!(
            retry_action(MAX_TRANSIENT_RETRIES, paths.clone()),
            RetryAction::Retry(paths.clone())
        );
        assert_eq!(
            retry_action(MAX_TRANSIENT_RETRIES + 1, paths),
            RetryAction::GiveUp
        );
    }

    #[test]
    fn the_upload_result_reads_the_runtime_s_response() {
        let parsed: UploadResult = serde_json::from_str(
            r#"{"jobId":"j1","files":[{"name":"a.png","size":3,"format":"png"}]}"#,
        )
        .unwrap();
        assert_eq!(parsed.job_id, "j1");
        assert_eq!(parsed.files.len(), 1);
        assert_eq!(parsed.files[0].name, "a.png");
    }

    #[test]
    fn transient_statuses_are_separated_from_permanent_ones() {
        for code in [401, 403, 404, 408, 429, 500, 503] {
            assert!(
                matches!(status_failure(code), UploadFailure::Transient(_)),
                "{code}"
            );
        }
        for code in [400, 413, 415, 422] {
            assert!(
                matches!(status_failure(code), UploadFailure::Permanent(_)),
                "{code}"
            );
        }
    }

    fn read_http_request(stream: &mut TcpStream) -> String {
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut data = Vec::new();
        let mut buf = [0u8; 4096];
        let mut header_end = None;
        loop {
            let n = stream.read(&mut buf).unwrap();
            if n == 0 {
                break;
            }
            data.extend_from_slice(&buf[..n]);
            if header_end.is_none() {
                header_end = data
                    .windows(4)
                    .position(|w| w == b"\r\n\r\n")
                    .map(|pos| pos + 4);
            }
            if let Some(end) = header_end {
                let headers = String::from_utf8_lossy(&data[..end]);
                let len = headers
                    .lines()
                    .find_map(|line| {
                        let (k, v) = line.split_once(':')?;
                        k.eq_ignore_ascii_case("content-length")
                            .then(|| v.trim().parse::<usize>().ok())?
                    })
                    .unwrap_or(0);
                if data.len() >= end + len {
                    break;
                }
            }
        }
        String::from_utf8_lossy(&data).into_owned()
    }

    #[test]
    fn same_named_files_upload_as_separate_requests_and_jobs() {
        let dir = tempfile::tempdir().unwrap();
        let a_dir = dir.path().join("a");
        let b_dir = dir.path().join("b");
        std::fs::create_dir_all(&a_dir).unwrap();
        std::fs::create_dir_all(&b_dir).unwrap();
        let a = a_dir.join("photo.png");
        let b = b_dir.join("photo.png");
        std::fs::write(&a, "first").unwrap();
        std::fs::write(&b, "second").unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let mut requests = Vec::new();
            for i in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                let request = read_http_request(&mut stream);
                assert!(
                    request
                        .to_ascii_lowercase()
                        .contains("cookie: snapotter-desktop=tok"),
                    "{request}"
                );
                assert_eq!(
                    request.matches("Content-Disposition: form-data").count(),
                    1,
                    "{request}"
                );
                assert!(request.contains("filename=\"photo.png\""), "{request}");
                let body = format!(
                    r#"{{"jobId":"job{i}","files":[{{"name":"photo.png","size":1,"format":"png"}}]}}"#
                );
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                stream.write_all(response.as_bytes()).unwrap();
                stream.flush().unwrap();
                requests.push(request);
            }
            requests
        });

        let missing = dir.path().join("gone.png");
        let outcome = upload_each(port, "tok", &[a, missing, b]);
        assert!(outcome.retry.is_empty());
        assert_eq!(outcome.errors.len(), 1, "missing file is skipped");
        assert_eq!(outcome.uploaded.len(), 2);
        let ids: Vec<&str> = outcome
            .uploaded
            .iter()
            .map(|(_, file)| file.job_id.as_str())
            .collect();
        assert_ne!(ids[0], ids[1]);
        assert_eq!(
            outcome
                .uploaded
                .iter()
                .map(|(_, file)| file.name.as_str())
                .collect::<Vec<_>>(),
            vec!["photo.png", "photo.png"]
        );
        let requests = server.join().unwrap();
        assert_eq!(requests.len(), 2);
        assert!(requests[0].contains("first"));
        assert!(requests[1].contains("second"));
    }

    #[test]
    fn a_transient_upload_failure_keeps_the_file_for_retry() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("photo.png");
        std::fs::write(&file, "x").unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = read_http_request(&mut stream);
            let body = "server unavailable";
            let response = format!(
                "HTTP/1.1 503 Service Unavailable\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(response.as_bytes()).unwrap();
            stream.flush().unwrap();
        });
        let outcome = upload_each(port, "tok", std::slice::from_ref(&file));
        assert_eq!(outcome.uploaded.len(), 0);
        assert_eq!(outcome.retry, vec![file]);
        assert_eq!(outcome.errors.len(), 1);
        server.join().unwrap();
    }

    #[test]
    fn an_upload_that_never_answers_times_out_as_transient() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("photo.png");
        std::fs::write(&file, "x").unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (accepted_tx, accepted_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _request = read_http_request(&mut stream);
            accepted_tx.send(()).unwrap();
            let _ = release_rx.recv();
            drop(stream);
        });
        let client = upload_client(Duration::from_millis(200)).unwrap();
        let result = upload_file(&client, port, "tok", &file);
        assert!(
            matches!(result, Err(UploadFailure::Transient(_))),
            "{result:?}"
        );
        accepted_rx.recv().unwrap();
        release_tx.send(()).unwrap();
        server.join().unwrap();
    }

    #[test]
    fn the_multipart_body_streams_the_file_with_its_size() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a b.png");
        std::fs::write(&a, b"png-bytes").unwrap();
        let boundary = "b0undary";
        let (mut body, length) = multipart_body(std::slice::from_ref(&a), boundary).unwrap();
        let mut raw = Vec::new();
        body.read_to_end(&mut raw).unwrap();
        assert_eq!(raw.len() as u64, length);
        let text = String::from_utf8_lossy(&raw);
        assert!(text.contains(boundary), "{text}");
        assert!(text.contains("filename=\"a b.png\""), "{text}");
        assert!(text.contains("png-bytes"), "{text}");
        assert!(text.ends_with(&format!("--{boundary}--\r\n")), "{text}");
        assert_eq!(text.matches("Content-Disposition: form-data").count(), 1);
    }

    #[test]
    fn queueing_is_deduplicated_and_keeps_order() {
        let _guard = QUEUE_TEST_LOCK.lock().unwrap();
        take_pending();
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.png");
        let b = dir.path().join("b.png");
        std::fs::write(&a, "x").unwrap();
        std::fs::write(&b, "y").unwrap();
        let result = queue(&[a.clone(), b.clone(), a.clone()]);
        assert_eq!(
            result,
            QueueResult {
                added: 2,
                rejected: 0
            }
        );
        assert_eq!(
            queue(std::slice::from_ref(&a)),
            QueueResult {
                added: 0,
                rejected: 0
            }
        );
        assert_eq!(take_pending(), vec![a, b]);
    }

    #[test]
    fn queueing_caps_the_batch_and_reports_rejected_files() {
        let _guard = QUEUE_TEST_LOCK.lock().unwrap();
        take_pending();
        let dir = tempfile::tempdir().unwrap();
        let mut paths = Vec::new();
        for i in 0..(MAX_OPENED_FILES + 3) {
            let path = dir.path().join(format!("f{i}.png"));
            std::fs::write(&path, "x").unwrap();
            paths.push(path);
        }
        let result = queue(&paths);
        assert_eq!(result.added, MAX_OPENED_FILES);
        assert_eq!(result.rejected, 3);
        assert_eq!(take_pending().len(), MAX_OPENED_FILES);

        let missing = dir.path().join("missing.png");
        let result = queue(&[missing]);
        assert_eq!(
            result,
            QueueResult {
                added: 0,
                rejected: 1
            }
        );
        take_pending();
    }

    #[test]
    fn the_batch_limits_check_count_and_total_bytes() {
        assert!(batch_allows(0, 0, MAX_OPENED_BYTES));
        assert!(!batch_allows(0, 0, MAX_OPENED_BYTES + 1));
        assert!(!batch_allows(0, MAX_OPENED_BYTES, 1));
        assert!(!batch_allows(MAX_OPENED_FILES, 0, 0));
        assert!(batch_allows(MAX_OPENED_FILES - 1, 0, 0));
    }
}
