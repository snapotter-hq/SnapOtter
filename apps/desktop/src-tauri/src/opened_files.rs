//! Files the OS asked SnapOtter to open (macOS `RunEvent::Opened`, Linux
//! argv / second launch). The runtime is isolated from host paths, so the
//! shell stages the opened files through the runtime's existing upload route
//! over loopback, then runs js/open-files-bridge.js in the app's page. The
//! bridge fetches the same-origin copies back as File objects and replays a
//! drop on the matching tool page (or the home upload list in newer web
//! builds), so the unmodified runtime page needs no IPC. Only the files the
//! user asked to open cross over.

use std::collections::VecDeque;
use std::fs::File;
use std::io::{self, Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Deserialize;
use tauri::{AppHandle, Manager, Url};

use crate::app::app_port;
use crate::commands::AppState;

const UPLOAD_PATH: &str = "/api/v1/upload";
const SESSION_COOKIE: &str = "snapotter-desktop";
const OPEN_FILES_BRIDGE_JS: &str = include_str!("js/open-files-bridge.js");

/// The file paths waiting to be handed to the runtime page. Never logged.
static PENDING: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
static DELIVERING: AtomicBool = AtomicBool::new(false);

/// Whether `args[0]` is the executable, per the single-instance plugin and
/// `std::env::args`. Files are regular local files, never flags, and relative
/// paths resolve against the launching process's `cwd`.
pub fn paths_from_args(args: &[String], cwd: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let mut literal = false;
    for arg in args.iter().skip(1) {
        if !literal && arg == "--" {
            literal = true;
            continue;
        }
        if !literal && arg.starts_with('-') {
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
                "cr2", "cr3", "nef", "nrw", "arw", "orf", "rw2", "raf", "pef", "3fr", "iiq", "srw",
                "x3f", "rwl", "gpr", "fff", "mrw", "mef", "kdc", "dcr", "erf", "ptx", "ppm", "pgm",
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
#[cfg(target_os = "linux")]
pub fn paths_from_current_args() -> Vec<PathBuf> {
    let args: Vec<String> = std::env::args().collect();
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/"));
    paths_from_args(&args, &cwd)
}

/// The regular local files named by a second launch (Linux file managers pass
/// the selected files as argv through the single-instance handover).
pub fn paths_from_second_launch(args: &[String], cwd: &str) -> Vec<PathBuf> {
    paths_from_args(args, Path::new(cwd))
}

/// Queues files to hand to the app. They stay queued until the runtime is
/// ready and the window is on its page, so a cold launch with an open event
/// still delivers once setup finishes.
pub fn queue(paths: &[PathBuf]) -> usize {
    let mut pending = PENDING.lock().unwrap();
    let mut added = 0;
    for path in paths {
        if !pending.contains(path) {
            pending.push(path.clone());
            added += 1;
        }
    }
    added
}

fn take_pending() -> Vec<PathBuf> {
    PENDING.lock().unwrap().drain(..).collect()
}

fn requeue_front(paths: Vec<PathBuf>) {
    let mut pending = PENDING.lock().unwrap();
    let mut existing = paths;
    existing.extend(pending.drain(..));
    *pending = existing;
}

fn has_pending() -> bool {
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
    let app = app.clone();
    let _ = std::thread::Builder::new()
        .name("open-files".into())
        .spawn(move || loop {
            let paths = take_pending();
            if paths.is_empty() {
                DELIVERING.store(false, Ordering::SeqCst);
                if has_pending()
                    && DELIVERING
                        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                        .is_ok()
                {
                    continue;
                }
                break;
            }
            let route = paths.first().and_then(|p| route_for_path(p)).unwrap_or("/");
            match deliver_target(&app, route) {
                Some((port, token, window)) => {
                    let count = paths.len();
                    match upload_batch(port, &token, &paths) {
                        Ok((job_id, names)) => {
                            match window.eval(open_files_bridge_script(&job_id, &names)) {
                                Ok(()) => log_line(
                                    &app,
                                    &format!("handed {count} opened file(s) to the app"),
                                ),
                                Err(e) => {
                                    log_line(&app, &format!("could not show opened files: {e}"));
                                }
                            }
                        }
                        Err(e) => {
                            log_line(
                                &app,
                                &format!("could not hand opened files to the app: {e}"),
                            );
                        }
                    }
                }
                None => {
                    requeue_front(paths);
                    DELIVERING.store(false, Ordering::SeqCst);
                    navigate_to_route(&app, route);
                    break;
                }
            }
        });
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

/// Navigates to `route` when an opened file arrives on another app page. The
/// page load that follows delivers the queued files. Only the app's own
/// origin is ever navigated to.
fn navigate_to_route(app: &AppHandle, route: &str) {
    if !crate::app::app_page_loaded() {
        return;
    }
    let Some(port) = app_port() else {
        return;
    };
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Ok(url) = window.url() else {
        return;
    };
    if !crate::app::is_app_page(&url, Some(port)) || url.path() == route {
        return;
    }
    let safe_route = if route.starts_with('/') && !route.contains("://") {
        route
    } else {
        "/"
    };
    if let Ok(target) = format!("http://127.0.0.1:{port}{safe_route}").parse::<Url>() {
        let _ = window.navigate(target);
    }
}

fn log_line(app: &AppHandle, line: &str) {
    if let Some(st) = app.try_state::<AppState>() {
        st.log.line(line);
    }
}

/// js/open-files-bridge.js called with the upload job id and its file names.
pub fn open_files_bridge_script(job_id: &str, files: &[String]) -> String {
    let body = OPEN_FILES_BRIDGE_JS.trim_end().trim_end_matches(';');
    let quoted = serde_json::to_string(job_id).expect("a string always serializes");
    let names = serde_json::to_string(files).expect("strings always serialize");
    format!("({body}\n)({quoted}, {names})")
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

fn upload_batch(
    port: u16,
    token: &str,
    paths: &[PathBuf],
) -> Result<(String, Vec<String>), String> {
    let boundary = format!(
        "----snapotter-open-{}",
        hex::encode(crate::token::random_bytes::<16>())
    );
    let (body, length) = multipart_body(paths, &boundary)?;
    let client = reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .no_proxy()
        .build()
        .map_err(|e| format!("client: {}", e.without_url()))?;
    let res = client
        .post(format!("http://127.0.0.1:{port}{UPLOAD_PATH}"))
        .header(reqwest::header::COOKIE, format!("{SESSION_COOKIE}={token}"))
        .header(
            reqwest::header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(reqwest::blocking::Body::sized(body, length))
        .send()
        .map_err(|e| format!("upload: {}", e.without_url()))?;
    if !res.status().is_success() {
        return Err(format!("upload: HTTP {}", res.status().as_u16()));
    }
    let body = res
        .text()
        .map_err(|e| format!("upload response: {}", e.without_url()))?;
    let parsed: UploadResult =
        serde_json::from_str(&body).map_err(|e| format!("upload response: {e}"))?;
    let names: Vec<String> = parsed.files.into_iter().map(|f| f.name).collect();
    if parsed.job_id.is_empty() || names.is_empty() {
        return Err("upload returned no files".into());
    }
    Ok((parsed.job_id, names))
}

/// One multipart/form-data body streamed from disk, with its exact byte
/// length so reqwest sends Content-Length and the runtime can stream it.
fn multipart_body(paths: &[PathBuf], boundary: &str) -> Result<(MultipartBody, u64), String> {
    let mut segments = VecDeque::new();
    let mut length = 0u64;
    for path in paths {
        let metadata = std::fs::metadata(path).map_err(|e| format!("open: {e}"))?;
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
    fn the_bridge_script_calls_the_bridge_with_the_job_and_names() {
        let names = vec!["a b.png".to_string(), "b.pdf".to_string()];
        let js = open_files_bridge_script("job-1", &names);
        assert!(js.starts_with('('), "{js}");
        assert!(
            js.ends_with(")(\"job-1\", [\"a b.png\",\"b.pdf\"])"),
            "{js}"
        );
        assert!(js.contains("/api/v1/download/"));
        assert!(js.contains("home-dropzone"));
        assert!(js.contains("DataTransfer"));
        assert!(
            !js.contains("};\n)"),
            "the file's trailing semicolon is dropped"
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
    fn the_multipart_body_streams_every_file_with_its_size() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a b.png");
        let b = dir.path().join("quote\"name.txt");
        std::fs::write(&a, b"png-bytes").unwrap();
        std::fs::write(&b, b"text").unwrap();
        let boundary = "b0undary";
        let (mut body, length) = multipart_body(&[a, b], boundary).unwrap();
        let mut raw = Vec::new();
        body.read_to_end(&mut raw).unwrap();
        assert_eq!(raw.len() as u64, length);
        let text = String::from_utf8_lossy(&raw);
        assert!(text.contains(boundary), "{text}");
        assert!(text.contains("filename=\"a b.png\""), "{text}");
        assert!(text.contains("filename=\"quote_name.txt\""), "{text}");
        assert!(text.contains("png-bytes"), "{text}");
        assert!(text.contains("text"), "{text}");
        assert!(text.ends_with(&format!("--{boundary}--\r\n")), "{text}");
        assert_eq!(text.matches("Content-Disposition: form-data").count(), 2);
    }

    #[test]
    fn queueing_is_deduplicated_and_keeps_order() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.png");
        let b = dir.path().join("b.png");
        std::fs::write(&a, "x").unwrap();
        std::fs::write(&b, "y").unwrap();
        let took = take_pending();
        let added = queue(&[a.clone(), b.clone(), a.clone()]);
        assert_eq!(added, 2);
        assert_eq!(queue(std::slice::from_ref(&a)), 0);
        assert_eq!(take_pending(), vec![a, b]);
        let _ = took;
    }
}
