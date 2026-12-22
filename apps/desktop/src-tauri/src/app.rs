//! Tauri wiring: the window and its handlers, the menu, quit and signals,
//! and the supervisor thread.
//!
//! The session token reaches only the window's URL (supervisor::session_url),
//! the fleet session file and Copy Diagnostics' scrubber. It never goes into
//! the shell log, the window title or a command line.

use std::collections::HashMap;
use std::ffi::{OsStr, OsString};
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Emitter, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

use crate::backend::{self, BackendContext};
use crate::commands::{self, AppState, DiagFacts, NativeStrings};
use crate::config;
use crate::idle::{self, ActivityProbe};
use crate::keys;
use crate::leave_guard;
use crate::menu;
use crate::paths::{self, Layout};
#[cfg(target_os = "macos")]
use crate::quit_flow::{QuitFinish, Termination, UpdateStop};
use crate::quit_flow::{QuitFlow, Start, StopOwner, UpdateRestart};
use crate::readiness::ReadyProbe;
use crate::reset_dialog;
use crate::state::{FailedStage, ShellState};
use crate::supervisor::{self, Command, Hooks, Parts, RemoteSource, Supervisor};
use crate::telemetry::{Telemetry, TelemetryEvent};
use crate::token;
use crate::updater::{self, Updates};
use crate::webview::{self, is_bundled, AtStake, DownloadNamer, NavDecision, PageWork};

/// The bundled page's URL, learned from its first load (it differs per OS).
static BUNDLED_URL: OnceLock<Url> = OnceLock::new();

/// `devUrl` in a dev build (`cargo run`, `tauri dev`), where the bundled page
/// is served from Vite instead of the tauri:// protocol. None in a bundle.
static DEV_URL: OnceLock<Option<Url>> = OnceLock::new();

/// The runtime's port while it is Ready, 0 otherwise. Navigation handlers
/// read it; the open_app hook sets it before it navigates, and the emit hook
/// clears it on any other state.
static APP_PORT: AtomicU16 = AtomicU16::new(0);

/// Whether the window has finished loading the runtime's page. Opened files
/// wait for it so the page's listener exists before they are handed over.
static APP_PAGE_LOADED: AtomicBool = AtomicBool::new(false);

/// The app page the window was on when an idle stop took it away (path,
/// query and fragment only). The first load of the app's root after the
/// next open goes back there.
static RETURN_TO: Mutex<Option<String>> = Mutex::new(None);

/// Appends timestamped lines to logs/shell.log. Never holds a token or a
/// file name.
pub struct ShellLog {
    path: PathBuf,
    file: Mutex<Option<File>>,
}

impl ShellLog {
    pub fn open(path: &Path) -> Self {
        let _ = paths::rotate_log(path);
        Self {
            path: path.to_path_buf(),
            file: Mutex::new(OpenOptions::new().create(true).append(true).open(path).ok()),
        }
    }

    pub fn line(&self, msg: &str) {
        let secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        if let Some(f) = self.file.lock().unwrap().as_mut() {
            let _ = writeln!(f, "{secs} {msg}");
        }
    }

    /// Releases the log file so its folder can be deleted (Windows refuses
    /// to remove an open file) while a reset clears the old data.
    pub fn close(&self) {
        *self.file.lock().unwrap() = None;
    }

    /// Starts a fresh log after a reset recreated the layout.
    pub fn reopen(&self, layout: &Layout) {
        let _ = layout.ensure();
        *self.file.lock().unwrap() = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)
            .ok();
    }
}

/// The dev server's URL in a dev build, None in a bundle.
pub(crate) fn dev_url() -> Option<&'static Url> {
    DEV_URL.get().and_then(Option::as_ref)
}

fn is_bundled_now(url: &Url) -> bool {
    is_bundled(url, dev_url())
}

/// Called for every state the supervisor emits: once the runtime is no
/// longer Ready its old origin stops being trusted, so Back can't return to
/// it. open_app stores the new port just before Ready is emitted.
fn forget_port_unless_ready(s: &ShellState, port: &AtomicU16) {
    if !matches!(s, ShellState::Ready) {
        port.store(0, Ordering::SeqCst);
        APP_PAGE_LOADED.store(false, Ordering::SeqCst);
    }
}

pub(crate) fn app_port() -> Option<u16> {
    match APP_PORT.load(Ordering::SeqCst) {
        0 => None,
        p => Some(p),
    }
}

pub(crate) fn app_page_loaded() -> bool {
    APP_PAGE_LOADED.load(Ordering::SeqCst)
}

/// The app's own page, not the session exchange's bare HTML page that
/// immediately replaces itself with `/`. Only the app page has the web app's
/// listener for opened files.
pub(crate) fn is_app_page(url: &Url, port: Option<u16>) -> bool {
    webview::is_app_origin(url, port) && !url.path().starts_with("/__desktop/")
}

/// Brings the one window forward for a second launch or an OS open request.
pub(crate) fn bring_window_forward(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Shows a native warning dialog when an opened file could not be delivered.
pub(crate) fn show_open_failed(app: &AppHandle) {
    let Some(st) = app.try_state::<AppState>() else {
        return;
    };
    let n = st.native.lock().unwrap().clone();
    app.dialog()
        .message(n.open_failed_body)
        .title(n.open_failed_title)
        .kind(MessageDialogKind::Warning)
        .show(|_| {});
}

/// The localized message handed to the page bridge for its own failures.
pub(crate) fn open_failed_message(app: &AppHandle) -> String {
    let n = app
        .try_state::<AppState>()
        .map(|st| st.native.lock().unwrap().clone())
        .unwrap_or_else(NativeStrings::english);
    format!("{}\n{}", n.open_failed_title, n.open_failed_body)
}

/// Files the OS asked us to open (Open With, file manager argv): bring the
/// window forward, queue them, and hand them to the runtime page once it is
/// ready. Only the count is logged, never a path or file name.
#[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
pub(crate) fn open_external_files(app: &AppHandle, paths: &[PathBuf]) {
    if paths.is_empty() {
        return;
    }
    bring_window_forward(app);
    let result = crate::opened_files::queue(paths);
    if result.added > 0 {
        if let Some(st) = app.try_state::<AppState>() {
            st.log
                .line(&format!("queued {} opened file(s)", result.added));
        }
    }
    if result.rejected > 0 {
        if let Some(st) = app.try_state::<AppState>() {
            st.log.line(&format!(
                "left out {} opened file(s) over the batch limit or unreadable",
                result.rejected
            ));
        }
        show_open_failed(app);
    }
    crate::opened_files::deliver(app);
}

/// webview.rs's policy, plus the dev server in a dev build.
fn decide_navigation(url: &Url, port: Option<u16>, dev_url: Option<&Url>) -> NavDecision {
    if is_bundled(url, dev_url) {
        return NavDecision::Allow;
    }
    webview::classify_navigation(url, port)
}

#[derive(Debug, PartialEq, Eq)]
enum NewWindowAction {
    /// A target=_blank link to the app itself: load it in the one window.
    /// A download link this way still downloads without leaving the page.
    LoadInWindow,
    OpenExternally,
    Ignore,
}

fn decide_new_window(url: &Url, port: Option<u16>, dev_url: Option<&Url>) -> NewWindowAction {
    match decide_navigation(url, port, dev_url) {
        // Only the app's own http pages: a blob: or about: page would replace
        // the app and lose what the user was doing, and the bundled page has
        // no reason to open windows.
        NavDecision::Allow
            if matches!(url.scheme(), "http" | "https") && !is_bundled(url, dev_url) =>
        {
            NewWindowAction::LoadInWindow
        }
        NavDecision::Allow | NavDecision::Deny => NewWindowAction::Ignore,
        NavDecision::OpenExternally => NewWindowAction::OpenExternally,
    }
}

/// True when neither X11 nor Wayland is named in the environment. GTK can
/// then only fail with an opaque warning, so the shell says what to set.
pub fn display_missing(get: &dyn Fn(&str) -> Option<String>) -> bool {
    let set = |name: &str| get(name).is_some_and(|v| !v.trim().is_empty());
    !set("DISPLAY") && !set("WAYLAND_DISPLAY")
}

/// Records a finished window download, releases its reserved destination, and
/// tells the user how to fix a failed save. macOS reports success=false both
/// for write errors and when the user denied SnapOtter access to the Downloads
/// folder; the dialog names the Files and Folders setting so the next attempt
/// can succeed. A finished event for an unknown URL, or after quit started, is
/// an aborted download and stays silent.
struct FinishedDownload<'a> {
    pending: &'a Mutex<HashMap<String, PathBuf>>,
    namer: &'a DownloadNamer,
    quitting: bool,
    log: &'a ShellLog,
    strings: &'a NativeStrings,
    notify: &'a mut dyn FnMut(&str, &str),
}

fn record_download_finished(url: &str, success: bool, ctx: &mut FinishedDownload<'_>) {
    let dest = ctx.pending.lock().unwrap().remove(url);
    let was_pending = dest.is_some();
    if let Some(dest) = dest {
        ctx.namer.release(&dest);
    }
    ctx.log
        .line(&format!("download finished, success={success}"));
    if !success && was_pending && !ctx.quitting {
        ctx.log
            .line("download failed, showing the save help dialog");
        (ctx.notify)(
            &ctx.strings.download_failed_title,
            &ctx.strings.download_failed_body,
        );
    }
}

pub fn run() {
    #[cfg(target_os = "linux")]
    if display_missing(&|name| std::env::var(name).ok()) {
        eprintln!(
            "SnapOtter: no display found. Open SnapOtter from your desktop session, or run it with DISPLAY (X11) or WAYLAND_DISPLAY (Wayland) set."
        );
        std::process::exit(1);
    }
    linux_env_defaults();
    let app = tauri::Builder::default()
        // Must be first, so a second launch hands over before anything else
        // starts. Its arguments are not logged: they could hold anything.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            bring_window_forward(app);
            // Linux file managers and Windows Open With launch a second
            // process with the selected files as arguments; the plugin hands
            // them to this window.
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            {
                let paths = crate::opened_files::paths_from_second_launch(&args, &cwd);
                open_external_files(app, &paths);
            }
            #[cfg(not(any(target_os = "linux", target_os = "windows")))]
            let _ = cwd;
            // Windows' RunOnce resume after a WSL install (Plan 5) found
            // this shell already open: check the prerequisites again, as
            // Retry does. A first launch from that entry is setup()'s
            // (resume_setup).
            if wants_resume(&args) {
                if let Some(st) = app.try_state::<AppState>() {
                    commands::send(&st, supervisor::Command::Retry);
                }
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // No capability grants its commands: updater.rs drives it from Rust.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            commands::get_state,
            commands::start_setup,
            commands::retry,
            commands::repair_runtime,
            commands::run_prereq,
            commands::use_new_port,
            commands::open_app,
            commands::copy_diagnostics,
            commands::set_native_strings,
            commands::quit_app,
            #[cfg(windows)]
            crate::backend::windows::win::commands::wsl_memory_decline,
        ])
        .setup(|app| {
            setup(app.handle())?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the Tauri runtime failed to start");
    app.run(|handle, event| match event {
        // `code` is None when the user or the OS asked; Some when begin_quit's
        // own exit(0) is under way.
        RunEvent::ExitRequested {
            code: None, api, ..
        } => {
            api.prevent_exit();
            leave_guard::quit_asking_first(handle);
        }
        // macOS delivers Open With and Dock drops as file URLs to the running
        // or freshly launched app.
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
            let paths = crate::opened_files::paths_from_urls(&urls);
            open_external_files(handle, &paths);
        }
        RunEvent::WindowEvent {
            event: tauri::WindowEvent::CloseRequested { api, .. },
            ..
        } => {
            api.prevent_close();
            leave_guard::quit_asking_first(handle);
        }
        RunEvent::WindowEvent {
            event: tauri::WindowEvent::Focused(focused),
            ..
        } => {
            if let Some(st) = handle.try_state::<AppState>() {
                let _ = st.tx.lock().unwrap().send(Command::Focus(focused));
            }
        }
        _ => {}
    });
}

#[cfg(target_os = "linux")]
fn linux_env_defaults() {
    // WebKitGTK's DMA-BUF renderer gives a blank window on some NVIDIA drivers
    // and under Xvfb (spikes A1 and A4 ran with it off). Runs before GTK and
    // before any other thread exists.
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
}

#[cfg(not(target_os = "linux"))]
fn linux_env_defaults() {}

fn setup(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let dev_url = if tauri::is_dev() {
        app.config().build.dev_url.clone()
    } else {
        None
    };
    let _ = DEV_URL.set(dev_url);

    let root = paths::default_root(&app.path().data_dir()?, &app.path().local_data_dir()?);
    let layout = Layout::new(root.clone());
    layout.ensure()?;
    // A .deb and an AppImage share this root. The single-instance plugin
    // covers one identifier on one session bus; this lock covers the rest.
    // A relaunch the shell started itself (relaunch()) waits for the old
    // process to let go of the lock; any other launch gives way at once,
    // after the single-instance plugin has focused the running window.
    let startup_args: Vec<OsString> = std::env::args_os().collect();
    let lock_wait = lock_wait_for(&startup_args);
    let Some((lock, log)) = lock_and_open_log(&layout, lock_wait, &mut std::thread::sleep)? else {
        eprintln!("another SnapOtter is already running on this root");
        app.exit(0);
        return Ok(());
    };
    let log = Arc::new(log);
    log.line(&format!(
        "SnapOtter desktop {} starting",
        env!("CARGO_PKG_VERSION")
    ));
    let webview_paths = webview_storage_paths(app);
    if let Err(e) = paths::finish_webview_cleanup(&layout, &webview_paths) {
        log.line(&format!("clearing old window data failed: {e}"));
    }
    // A fleet-test build says so in its log, and logging the marker keeps
    // it in the binary for check-release-binary.sh (plan §1.5).
    if let Some(marker) = keys::FLEET_MARKER {
        log.line(marker);
    }

    let telemetry = Telemetry::load(layout.telemetry_queue(), log.clone());
    // Confirm the previous process's update install attempt once the new shell
    // is up. The marker is written before invoking the installer, so a crash
    // before the relaunch still reports honestly on the next launch. Empty,
    // corrupt, or unreadable markers are reported once and removed too.
    let marker_path = layout.pending_update();
    let marker = updater::parse_pending_update(fs::read(&marker_path));
    if let Some(event) = updater::pending_update_event(&marker, env!("CARGO_PKG_VERSION")) {
        telemetry.report(event);
    }
    if marker != updater::PendingUpdate::Missing {
        match fs::remove_file(&marker_path) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => log.line(&format!("removing the pending update marker failed: {e}")),
        }
    }

    let ctx = BackendContext {
        root: root.clone(),
        resource_dir: app.path().resource_dir().ok(),
    };
    // Windows' own command (wsl_memory_decline) needs the same backend the
    // supervisor drives.
    #[cfg(windows)]
    let backend: Result<_, backend::BackendError> = {
        let (b, wsl) = backend::windows::win::backend::create(ctx);
        app.manage(wsl);
        Ok(b)
    };
    #[cfg(not(windows))]
    let backend = backend::create(ctx);
    let source = keys::runtime_source();
    let cfg = config::load_or_create(&layout.shell_config());
    // On by default, also when shell.json can't be read: an update may be
    // what fixes it.
    let check_updates = cfg.as_ref().map(|c| c.check_updates).unwrap_or(true);
    let install_format = backend.as_ref().ok().and_then(|b| b.install_format());

    let state = Arc::new(Mutex::new(ShellState::Checking));
    let session: Arc<Mutex<Option<String>>> = Arc::default();
    let (tx, rx) = mpsc::channel();
    let cancel = Arc::new(AtomicBool::new(false));
    let reset_cancel = Arc::new(AtomicBool::new(false));
    let reset_started = Arc::new(AtomicBool::new(false));
    let facts = DiagFacts {
        backend: backend
            .as_ref()
            .map(|b| b.kind().as_env())
            .unwrap_or("none"),
        install_format: install_format.map(|f| f.as_env()),
        runtime_version: keys::diagnostic_version(&source),
    };
    app.manage(AppState {
        tx: Mutex::new(tx),
        state: state.clone(),
        native: Arc::new(Mutex::new(NativeStrings::english())),
        session: session.clone(),
        layout: layout.clone(),
        cancel: cancel.clone(),
        reset_cancel: reset_cancel.clone(),
        reset_started: reset_started.clone(),
        quitting: AtomicBool::new(false),
        resetting: AtomicBool::new(false),
        quit_flow: QuitFlow::new(),
        log: log.clone(),
        webview_paths,
        facts,
        _lock: lock,
    });

    // A Linux file manager or Windows Open With passes files on the first
    // launch's command line. They wait until the runtime page loads.
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    let opened_at_launch = {
        let paths = crate::opened_files::paths_from_current_args();
        let result = crate::opened_files::queue(&paths);
        if result.added > 0 {
            log.line(&format!("queued {} opened file(s)", result.added));
        }
        if result.rejected > 0 {
            log.line(&format!(
                "left out {} opened file(s) over the batch limit or unreadable",
                result.rejected
            ));
        }
        result.rejected > 0
    };

    build_window(app, log.clone(), check_updates)?;
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    if opened_at_launch {
        show_open_failed(app);
    }
    #[cfg(target_os = "macos")]
    if !macos_terminate::install(app) {
        log.line("could not install the macOS terminate handler");
    }
    watch_signals(app.clone());
    start_updater(
        app,
        install_format,
        check_updates,
        log.clone(),
        telemetry.clone(),
        layout.clone(),
    )?;

    // Fails before the supervisor exists. The page reads this state with
    // get_state when it loads; Retry has nothing to talk to, so quitting
    // and relaunching is the way out (the cards for these codes say so).
    let early = {
        let telemetry = telemetry.clone();
        let state = state.clone();
        let log = log.clone();
        move |stage: FailedStage, code: &str, detail: &str| {
            telemetry.report(TelemetryEvent::setup_failed(stage, code, None, None));
            log.line(&format!("cannot start: {code}: {detail}"));
            let failed = ShellState::failed_early(stage, code);
            *state.lock().unwrap() = failed.clone();
            let _ = app.emit("shell://state", &failed);
        }
    };
    let backend = match backend {
        Ok(b) => b,
        Err(e) => {
            early(FailedStage::Prereq, e.code, &e.detail);
            return Ok(());
        }
    };
    let source = match source {
        Ok(s) => s,
        Err(e) => {
            early(supervisor::source_stage(e.code), e.code, &e.detail);
            return Ok(());
        }
    };
    let cfg = match cfg {
        Ok(c) => c,
        Err(e) => {
            early(FailedStage::VmBoot, e.code, &e.detail);
            return Ok(());
        }
    };

    let hooks = Hooks {
        emit: {
            let app = app.clone();
            let state = state.clone();
            let telemetry = telemetry.clone();
            Box::new(move |s| {
                forget_port_unless_ready(s, &APP_PORT);
                if !matches!(s, ShellState::Ready) {
                    telemetry.clear_endpoint();
                }
                *state.lock().unwrap() = s.clone();
                let _ = app.emit("shell://state", s);
                if !matches!(s, ShellState::Ready) {
                    show_bundled_page(&app, None);
                }
            })
        },
        open_app: {
            let app = app.clone();
            let session = session.clone();
            let telemetry = telemetry.clone();
            Box::new(move |port, token| {
                // Before navigating: the navigation handler allows the app's
                // origin only once it knows the port.
                APP_PORT.store(port, Ordering::SeqCst);
                *session.lock().unwrap() = Some(token.to_string());
                telemetry.set_endpoint(port, token);
                write_session_file(port, token);
                let Some(w) = app.get_webview_window("main") else {
                    return;
                };
                match supervisor::session_url(port, token).parse::<Url>() {
                    Ok(url) => leave_for_app(&w, url),
                    Err(_) => app
                        .state::<AppState>()
                        .log
                        .line("the session URL did not parse"),
                }
            })
        },
        disk_warning: {
            let app = app.clone();
            Box::new(move |free| {
                let n = app.state::<AppState>().native.lock().unwrap().clone();
                let body = n.disk_warn_body.replace("{free}", &n.format_free(free));
                app.dialog()
                    .message(body)
                    .title(n.disk_warn_title)
                    .kind(MessageDialogKind::Warning)
                    .show(|_| {});
            })
        },
        probe: {
            let probe = ReadyProbe::new();
            Box::new(move |port| probe.ready(port))
        },
        log: {
            let log = log.clone();
            Box::new(move |line| log.line(line))
        },
        activity: {
            let probe = ActivityProbe::new();
            Box::new(move |port, token| probe.busy(port, token))
        },
        page_work: {
            let app = app.clone();
            Box::new(move || page_work(&app))
        },
        leave_app: {
            let app = app.clone();
            Box::new(move || leave_app_for_idle(&app))
        },
        focus_now: Box::new(window_focus_now),
        telemetry: {
            let telemetry = telemetry.clone();
            Box::new(move |event| telemetry.report(event))
        },
    };
    let resume_with = resume_setup(&startup_args, cfg.analytics_first_boot);
    let idle = idle::timing();
    log.line(&format!(
        "idle stop after {} s out of focus",
        idle.stop_after.as_secs()
    ));
    let parts = Parts {
        backend,
        source: Box::new(RemoteSource::new(source.clone())),
        layout,
        cfg,
        target_version: source.version,
        hooks,
        rx,
        cancel,
        reset_cancel,
        reset_started,
        tick: supervisor::TICK,
        disk_check_every: supervisor::DISK_CHECK_EVERY,
        idle,
        focused: window_focused_at_start(app),
        random: Box::new(token::random_u16),
    };
    // The supervisor thread lives until shutdown has finished: Linux's
    // --die-with-parent is tied to the thread that spawned bwrap.
    std::thread::Builder::new()
        .name("supervisor".into())
        .spawn(move || Supervisor::new(parts).run())?;
    if let Some(analytics) = resume_with {
        // Queued before the supervisor reads its channel, and run() has
        // reached NeedsSetup by then (StartSetup is ignored in any other
        // state, so an installed runtime still just boots).
        commands::send(
            &app.state::<AppState>(),
            supervisor::Command::StartSetup { analytics },
        );
    }
    Ok(())
}

/// The argument relaunch() adds, so the new process knows the old one may
/// still hold the root's lock for a moment.
pub(crate) const RELAUNCH_ARG: &str = "--relaunched";

/// How long a relaunched shell waits for the old one's lock, and how often
/// it tries. The old process exits right after starting the new one, so
/// this only has to outlast a slow exit.
pub(crate) const RELAUNCH_LOCK_WAIT: Duration = Duration::from_secs(15);
const LOCK_POLL: Duration = Duration::from_millis(100);

/// Whether any argument after the executable equals `flag`. Args stay OS
/// strings so a non-UTF-8 file path can't make startup panic.
fn has_flag<S: AsRef<OsStr>>(args: &[S], flag: &str) -> bool {
    args.iter().skip(1).any(|a| a.as_ref() == OsStr::new(flag))
}

/// RELAUNCH_LOCK_WAIT for a relaunch, zero for every other launch.
fn lock_wait_for<S: AsRef<OsStr>>(args: &[S]) -> Duration {
    if has_flag(args, RELAUNCH_ARG) {
        RELAUNCH_LOCK_WAIT
    } else {
        Duration::ZERO
    }
}

/// The relaunch's arguments: this process's, plus RELAUNCH_ARG once.
fn relaunch_args(args: &[std::ffi::OsString]) -> Vec<std::ffi::OsString> {
    let mut out = args.to_vec();
    if !has_flag(&out, RELAUNCH_ARG) {
        out.push(RELAUNCH_ARG.into());
    }
    out
}

/// Calls `attempt` until it succeeds, sleeping `poll` between tries, and
/// gives up once the sleeps add up to `wait` (one try when `wait` is zero).
fn retry_for<T>(
    wait: Duration,
    poll: Duration,
    sleep: &mut dyn FnMut(Duration),
    mut attempt: impl FnMut() -> Option<T>,
) -> Option<T> {
    let mut slept = Duration::ZERO;
    loop {
        if let Some(v) = attempt() {
            return Some(v);
        }
        if slept >= wait {
            return None;
        }
        let step = poll.min(wait - slept);
        sleep(step);
        slept += step;
    }
}

/// Takes the root's lock, then opens (and rotates) the shell log. None when
/// another shell still holds the lock after `wait`: rotating first would move
/// the running shell's log out from under it.
fn lock_and_open_log(
    layout: &Layout,
    wait: Duration,
    sleep: &mut dyn FnMut(Duration),
) -> std::io::Result<Option<(File, ShellLog)>> {
    let lock = File::create(layout.shell_lock())?;
    if retry_for(wait, LOCK_POLL, sleep, || lock.try_lock().ok()).is_none() {
        return Ok(None);
    }
    Ok(Some((lock, ShellLog::open(&layout.shell_log()))))
}

/// Restarts the shell (after an update) with RELAUNCH_ARG, so the new
/// process waits for this one's root lock instead of exiting. Releases the
/// single-instance lock first (cleanup_before_exit), as Tauri's own restart
/// does, so the new process doesn't hand over to this one.
pub(crate) fn relaunch(app: &AppHandle) -> ! {
    let mut env = app.env();
    env.args_os = relaunch_args(&env.args_os);
    app.cleanup_before_exit();
    tauri::process::restart(&env)
}

fn build_window(app: &AppHandle, log: Arc<ShellLog>, check_updates: bool) -> tauri::Result<()> {
    let menus = menu::install(app, &NativeStrings::english(), check_updates)?;
    app.manage(menus);
    app.on_menu_event(|app, event| match event.id().as_ref() {
        "quit" => leave_guard::quit_asking_first(app),
        menu::CLOSE_WINDOW_ID => leave_guard::quit_asking_first(app),
        "diagnostics" => show_bundled_page(app, Some("diagnostics")),
        "remove_data" => request_remove_data(app),
        "check_updates" => {
            if let Some(u) = app.try_state::<Updates>() {
                u.request(updater::Request::Check { manual: true });
            }
        }
        "auto_updates" => auto_updates_toggled(app),
        _ => {}
    });

    let nav_app = app.clone();
    let new_window_app = app.clone();
    let deliver_app = app.clone();
    let namer = Arc::new(DownloadNamer::default());
    let pending: Arc<Mutex<HashMap<String, PathBuf>>> = Arc::default();
    let log_for_drops = log.clone();
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()));
    #[cfg(all(windows, feature = "fleet-test"))]
    let builder = match crate::backend::windows::test_hooks::webview_debug_port() {
        // additional_browser_args replaces wry's defaults, so repeat them.
        Some(port) => builder.additional_browser_args(&format!(
            "{WRY_DEFAULT_ARGS} --remote-debugging-port={port}"
        )),
        None => builder,
    };
    let builder = builder
        .title(keys::window_title())
        .inner_size(1280.0, 840.0)
        .min_inner_size(900.0, 600.0)
        // Needed for HTML5 drops into the dropzones and the editor (§4.6).
        // Linux drops go through webview_bridge instead: WebKitGTK gives an
        // HTML5 drop no files.
        .disable_drag_drop_handler()
        // Sends target=_blank and window.open web links through
        // on_navigation below; see the script for why.
        .initialization_script(include_str!("external_links.js"))
        // Lets an idle stop ask whether the page holds work.
        .initialization_script(webview::WORK_MARK_SCRIPT);
    #[cfg(target_os = "linux")]
    let builder = builder.initialization_script(crate::webview_bridge::PASTE_BRIDGE_SCRIPT);
    let window = builder
        .on_navigation(move |url| {
            let dev_url = dev_url();
            match decide_navigation(url, app_port(), dev_url) {
                NavDecision::Allow => true,
                NavDecision::OpenExternally => {
                    open_externally(&nav_app, url);
                    false
                }
                NavDecision::Deny => false,
            }
        })
        .on_new_window(move |url, _features| {
            let dev_url = dev_url();
            match decide_new_window(&url, app_port(), dev_url) {
                NewWindowAction::LoadInWindow => {
                    if let Some(w) = new_window_app.get_webview_window("main") {
                        load_later(w, url);
                    }
                }
                NewWindowAction::OpenExternally => {
                    open_externally(&new_window_app, &url);
                }
                NewWindowAction::Ignore => {}
            }
            NewWindowResponse::Deny
        })
        .on_page_load(move |w, payload| {
            if payload.event() == PageLoadEvent::Started {
                if is_bundled_now(payload.url())
                    || webview::is_app_origin(payload.url(), app_port())
                {
                    APP_PAGE_LOADED.store(false, Ordering::SeqCst);
                }
                return;
            }
            if payload.event() != PageLoadEvent::Finished {
                return;
            }
            if is_bundled_now(payload.url()) {
                let mut url = payload.url().clone();
                url.set_fragment(None);
                url.set_query(None);
                let _ = BUNDLED_URL.set(url);
                return;
            }
            match root_load_action(
                payload.url(),
                app_port(),
                &RETURN_TO,
                crate::opened_files::has_pending(),
            ) {
                Some(RootLoadAction::ReplaceTo(target)) => {
                    if w.eval(webview::replace_location_script(&target)).is_ok() {
                        // Wait for the replacement load; delivering to this
                        // root page would race the navigation. If the script
                        // never runs, navigate after a short fallback.
                        let attempt = RETURN_ATTEMPT.fetch_add(1, Ordering::SeqCst) + 1;
                        let w = w.clone();
                        let port = app_port();
                        std::thread::spawn(move || {
                            std::thread::sleep(RETURN_FALLBACK);
                            let current = w.url().ok();
                            let still_ready = port.is_some() && app_port() == port;
                            if should_return_fall_back(
                                current.as_ref(),
                                port,
                                RETURN_ATTEMPT.load(Ordering::SeqCst) == attempt,
                                still_ready,
                            ) {
                                let _ = w.navigate(target);
                            }
                        });
                        return;
                    }
                }
                Some(RootLoadAction::Deliver) => {}
                None => {}
            }
            // Files opened from the OS wait for the runtime page; hand them
            // over as soon as it has finished loading.
            if is_app_page(payload.url(), app_port()) {
                APP_PAGE_LOADED.store(true, Ordering::SeqCst);
                crate::opened_files::deliver(&deliver_app);
            }
        })
        .on_download(move |w, event| {
            match event {
                DownloadEvent::Requested { url, destination } => {
                    let dir = w
                        .path()
                        .download_dir()
                        .unwrap_or_else(|_| std::env::temp_dir());
                    let suggested = destination
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    let dest = namer.reserve(&dir, &suggested);
                    pending
                        .lock()
                        .unwrap()
                        .insert(url.to_string(), dest.clone());
                    *destination = dest;
                    log.line("download started");
                }
                DownloadEvent::Finished { url, success, .. } => {
                    // macOS reports no path here (§4.6), so use the one set above.
                    let app = w.app_handle().clone();
                    let state = app.try_state::<AppState>();
                    let quitting = state
                        .as_ref()
                        .is_some_and(|st| st.quitting.load(Ordering::SeqCst));
                    let strings = state
                        .as_ref()
                        .map(|st| st.native.lock().unwrap().clone())
                        .unwrap_or_else(NativeStrings::english);
                    let mut notify = |title: &str, body: &str| {
                        app.dialog()
                            .message(body)
                            .title(title)
                            .kind(MessageDialogKind::Warning)
                            .show(|_| {});
                    };
                    let mut ctx = FinishedDownload {
                        pending: &pending,
                        namer: &namer,
                        quitting,
                        log: &log,
                        strings: &strings,
                        notify: &mut notify,
                    };
                    record_download_finished(url.as_str(), success, &mut ctx);
                }
                _ => {}
            }
            true
        })
        .build()?;
    #[cfg(target_os = "linux")]
    crate::webview_bridge::attach(
        &window,
        |url| webview::is_app_origin(url, app_port()),
        log_for_drops,
    )?;
    #[cfg(windows)]
    menu::route_quit_shortcut(&window);
    #[cfg(not(target_os = "linux"))]
    let _ = (window, log_for_drops);
    Ok(())
}

/// Starts the updater thread (updater.rs) with what it needs from the app.
fn start_updater(
    app: &AppHandle,
    install_format: Option<backend::InstallFormat>,
    check_updates: bool,
    log: Arc<ShellLog>,
    telemetry: Arc<Telemetry>,
    layout: Layout,
) -> std::io::Result<()> {
    let marker_log = log.clone();
    let host = updater::Host {
        busy: {
            let app = app.clone();
            Box::new(move || runtime_busy(&app))
        },
        stop_runtime: {
            let app = app.clone();
            Box::new(move || stop_for_update(&app))
        },
        telemetry,
        mark_update_pending: Box::new(move |version| {
            let path = layout.pending_update();
            let result = match version {
                Some(v) => fs::write(&path, v),
                None => match fs::remove_file(&path) {
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                    other => other,
                },
            };
            if let Err(e) = result {
                marker_log.line(&format!("saving the pending update marker failed: {e}"));
            }
        }),
        log,
    };
    let updates = updater::start(
        app.clone(),
        updater::update_source(),
        updater::how_to_apply(install_format),
        check_updates,
        host,
    )?;
    app.manage(updates);
    Ok(())
}

/// The menu's "Check for Updates Automatically" was clicked: muda has
/// already flipped the check mark, so its state is the new setting.
fn auto_updates_toggled(app: &AppHandle) {
    let (Some(menus), Some(updates), Some(st)) = (
        app.try_state::<menu::Menus>(),
        app.try_state::<Updates>(),
        app.try_state::<AppState>(),
    ) else {
        return;
    };
    let Some(on) = menus.auto_updates_checked() else {
        return;
    };
    updates.auto.store(on, Ordering::SeqCst);
    updates.request(updater::Request::SettingChanged);
    st.log.line(&format!(
        "updates: automatic checks turned {}",
        if on { "on" } else { "off" }
    ));
    commands::send(&st, Command::SetUpdateChecks(on));
}

/// States where the shell is in the middle of something a restart would
/// cut short, even before the runtime answers activity checks.
fn state_is_working(s: &ShellState) -> bool {
    matches!(
        s,
        ShellState::PrereqRunning { .. }
            | ShellState::Downloading { .. }
            | ShellState::Verifying
            | ShellState::Unpacking { .. }
            | ShellState::Starting { .. }
            | ShellState::Stopping
    )
}

/// Whether restarting now would cut something short: the shell's own work,
/// unsaved edits in the image editor, or a job, upload or bundle install in
/// the runtime (the idle stop's activity check, idle.rs). Waits for the page,
/// so never call it on the UI thread.
fn runtime_busy(app: &AppHandle) -> Result<bool, String> {
    let st = app.state::<AppState>();
    if state_is_working(&st.state.lock().unwrap()) {
        return Ok(true);
    }
    if app_page_loaded() && at_stake(app) == AtStake::Editor {
        return Ok(true);
    }
    let token = st.session.lock().unwrap().clone();
    match (app_port(), token) {
        (Some(port), Some(token)) => ActivityProbe::new().busy(port, &token),
        _ => Ok(false),
    }
}

/// Stops the runtime the way Quit does, but leaves the process to the
/// updater (install, then restart). False when a quit already started or an
/// Apple event quit arrived while the runtime was stopping.
fn stop_for_update(app: &AppHandle) -> bool {
    let Some(st) = app.try_state::<AppState>() else {
        return true;
    };
    if st.resetting.load(Ordering::SeqCst) {
        st.log
            .line("stopping to install an update skipped: a data reset is in progress");
        return false;
    }
    if st.quit_flow.start(StopOwner::Update) != Start::Started {
        return false;
    }
    st.quitting.store(true, Ordering::SeqCst);
    leave_guard::save_editor_copy(app);
    st.log.line("stopping the runtime to install an update");
    let tx = st.tx.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let wait = quit_wait(st.resetting.load(Ordering::SeqCst));
    if !supervisor::request_quit(&tx, &st.cancel, wait) {
        st.log
            .line("no clean stop confirmed (the supervisor timed out or never started)");
    }
    #[cfg(target_os = "macos")]
    if st.quit_flow.finish_update_stop() == UpdateStop::ReplyAndAbort {
        macos_terminate::reply_pending();
        return false;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = st.quit_flow.finish_update_stop();
    true
}

/// The WebView storage paths this build owns, from Tauri's path resolver.
fn webview_storage_paths(app: &AppHandle) -> Vec<PathBuf> {
    let home = app
        .path()
        .home_dir()
        .ok()
        .or_else(|| std::env::var_os("HOME").map(PathBuf::from))
        .unwrap_or_default();
    let data = app.path().data_dir().unwrap_or_default();
    let local = app.path().local_data_dir().unwrap_or_default();
    paths::webview_storage_paths(&home, &data, &local)
}

/// The menu's Remove SnapOtter Data item. Confirms first, then runs the
/// stop and deletion on a worker thread (native dialogs block the calling
/// thread, and the menu handler runs on the UI thread). One reset at a time.
pub fn request_remove_data(app: &AppHandle) {
    let Some(st) = app.try_state::<AppState>() else {
        return;
    };
    if st.quitting.load(Ordering::SeqCst) {
        return;
    }
    if st.resetting.swap(true, Ordering::SeqCst) {
        return;
    }
    let worker_app = app.clone();
    if std::thread::Builder::new()
        .name("reset-data".into())
        .spawn(move || reset_data_worker(worker_app))
        .is_err()
    {
        if let Some(st) = app.try_state::<AppState>() {
            st.resetting.store(false, Ordering::SeqCst);
        }
    }
}

/// Whether the supervisor got past stopping the runtime and ran the reset.
/// A stop failure or a caller-side error deleted nothing, so app-side
/// session, WebView and setting cleanup must not run on those paths. On a
/// timeout the supervisor's explicit signal says whether deletion may have
/// started.
fn reset_deleted_data(
    result: &Result<supervisor::ResetOutcome, String>,
    deletion_started: bool,
) -> bool {
    match result {
        Ok(supervisor::ResetOutcome::Done | supervisor::ResetOutcome::Partial(_)) => true,
        Ok(supervisor::ResetOutcome::StopFailed(_)) => false,
        Err(_) => deletion_started,
    }
}

/// Schedules the next launch's WebView cleanup after a reset. The running
/// WebView can write its files again after deletion, and Windows keeps them
/// locked until the process exits.
fn schedule_webview_cleanup(layout: &Layout, log: &ShellLog) {
    if let Err(e) = layout.mark_webview_cleanup() {
        log.line(&format!(
            "remove data: scheduling window cleanup failed: {e}"
        ));
    }
}

fn reset_failure(result: &Result<supervisor::ResetOutcome, String>) -> Option<String> {
    match result {
        Ok(supervisor::ResetOutcome::Done) => None,
        Ok(supervisor::ResetOutcome::Partial(e) | supervisor::ResetOutcome::StopFailed(e)) => {
            Some(e.clone())
        }
        Err(e) => Some(e.clone()),
    }
}

/// A quit waits for the normal stop grace, or long enough for an in-flight
/// reset to finish its deletion and Windows unregister first.
fn quit_wait(resetting: bool) -> Duration {
    if resetting {
        supervisor::RESET_WAIT + supervisor::QUIT_WAIT
    } else {
        supervisor::QUIT_WAIT
    }
}

fn reset_data_worker(app: AppHandle) {
    let Some(st) = app.try_state::<AppState>() else {
        return;
    };
    let native = st.native.lock().unwrap().clone();
    let confirmed = reset_dialog::confirm(&app, &native);
    if !confirmed || st.quitting.load(Ordering::SeqCst) {
        st.resetting.store(false, Ordering::SeqCst);
        return;
    }
    // Close the log first so Windows lets the supervisor delete its folder.
    st.log.close();
    let tx = st.tx.lock().unwrap().clone();
    st.reset_started.store(false, Ordering::SeqCst);
    let result = supervisor::request_reset(&tx, &st.reset_cancel, supervisor::RESET_WAIT);
    let deletion_started = st.reset_started.load(Ordering::SeqCst);
    st.log.reopen(&st.layout);
    st.log.line("remove data: confirmed");
    let deleted = reset_deleted_data(&result, deletion_started);
    let failure = reset_failure(&result);
    if deleted {
        *st.session.lock().unwrap() = None;
        APP_PORT.store(0, Ordering::SeqCst);
        *RETURN_TO.lock().unwrap() = None;
        if let Some(path) = keys::session_file() {
            let _ = std::fs::remove_file(path);
        }
        if let Some(w) = app.get_webview_window("main") {
            if let Err(e) = w.clear_all_browsing_data() {
                st.log
                    .line(&format!("remove data: clearing browsing data failed: {e}"));
            }
        }
        let failed = paths::remove_paths(&st.webview_paths);
        if !failed.is_empty() {
            st.log.line(&format!(
                "remove data: {} window storage path(s) still in use; retrying next launch",
                failed.len()
            ));
        }
        // The running WebView can write its files again after deletion, and
        // Windows keeps them locked until the process exits. Retry before the
        // next window is created.
        schedule_webview_cleanup(&st.layout, &st.log);
        // A fresh shell.json has update checks on again.
        if let Some(updates) = app.try_state::<Updates>() {
            updates.auto.store(true, Ordering::SeqCst);
            updates.request(updater::Request::SettingChanged);
        }
        if let Some(menus) = app.try_state::<menu::Menus>() {
            menus.set_auto_updates_checked(true);
        }
    }
    match failure {
        None => st.log.line("remove data: done"),
        Some(e) => {
            st.log.line(&format!("remove data: failed: {e}"));
            if !st.quitting.load(Ordering::SeqCst) {
                let n = st.native.lock().unwrap().clone();
                app.dialog()
                    .message(n.reset.failed_body)
                    .title(n.reset.failed_title)
                    .kind(MessageDialogKind::Warning)
                    .blocking_show();
            }
        }
    }
    if deleted && !st.quitting.load(Ordering::SeqCst) {
        show_bundled_page(&app, None);
    }
    st.resetting.store(false, Ordering::SeqCst);
}

/// How long a ReplyAndWait lets AppKit terminate after the reply is queued
/// before falling back to exiting the process.
#[cfg(target_os = "macos")]
const APPKIT_REPLY_WAIT: Duration = Duration::from_secs(10);

/// Claims the updater's terminal state before any install-failure dialog or
/// relaunch. Once claimed, an Apple event quit is answered with
/// NSTerminateNow instead of waiting for a reply behind a modal dialog. Pass
/// the result to finish_update_restart.
pub(crate) fn claim_update_restart(app: &AppHandle) -> UpdateRestart {
    app.try_state::<AppState>()
        .map(|st| st.quit_flow.finish_update_restart())
        .unwrap_or(UpdateRestart::Relaunch)
}

/// Restarts after an update unless an Apple event quit is waiting. When it
/// is, the cleanup was already done by stop_for_update; answer AppKit and let
/// it terminate the process instead of starting a second instance.
pub(crate) fn restart_after_update(app: &AppHandle) -> ! {
    finish_update_restart(app, claim_update_restart(app))
}

/// Finishes the update path after claim_update_restart. ReplyAndWait queues
/// the AppKit reply, waits a bounded time for AppKit to terminate, and exits
/// if the main queue stalls or the reply is lost.
pub(crate) fn finish_update_restart(app: &AppHandle, outcome: UpdateRestart) -> ! {
    #[cfg(target_os = "macos")]
    if outcome == UpdateRestart::ReplyAndWait {
        macos_terminate::reply_pending();
        wait_for_appkit_termination(app);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = outcome;
    relaunch(app)
}

/// Parks until the AppKit reply deadline passes, ignoring spurious wakeups.
/// After the deadline the process exits instead of staying alive with a
/// stopped runtime and no reply.
#[cfg(target_os = "macos")]
fn wait_for_appkit_termination(app: &AppHandle) -> ! {
    let deadline = std::time::Instant::now() + APPKIT_REPLY_WAIT;
    while let Some(left) = remaining_until(deadline, std::time::Instant::now()) {
        std::thread::park_timeout(left);
    }
    if let Some(st) = app.try_state::<AppState>() {
        st.log
            .line("AppKit did not terminate after the update quit reply; exiting");
    }
    std::process::exit(0);
}

/// Time left before `deadline`, or None once it has passed.
#[cfg(target_os = "macos")]
fn remaining_until(deadline: std::time::Instant, now: std::time::Instant) -> Option<Duration> {
    deadline
        .checked_duration_since(now)
        .filter(|left| !left.is_zero())
}

/// Opens one of the shell's own links (the download page) in the browser.
pub(crate) fn open_link(app: &AppHandle, url: &str) {
    match url.parse::<Url>() {
        Ok(u) => open_externally(app, &u),
        Err(_) => {
            if let Some(st) = app.try_state::<AppState>() {
                st.log.line("a link of the shell's own did not parse");
            }
        }
    }
}

/// wry 0.57's WebView2 arguments (webview2/mod.rs `default_args`), which
/// additional_browser_args replaces.
#[cfg(all(windows, feature = "fleet-test"))]
const WRY_DEFAULT_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

/// Whether a second launch came from the RunOnce resume entry.
fn wants_resume<S: AsRef<OsStr>>(args: &[S]) -> bool {
    has_flag(args, "--resume-setup")
}

/// A first launch from the RunOnce entry (Windows' restart after a WSL
/// install, Plan 5) carries on with the setup the user already started,
/// with the analytics choice they made, instead of showing setup's first
/// card again. None when there's nothing to carry on with.
fn resume_setup<S: AsRef<OsStr>>(args: &[S], analytics_first_boot: Option<bool>) -> Option<bool> {
    analytics_first_boot.filter(|_| wants_resume(args))
}

/// How long leave_for_app's script gets to take the window off the setup
/// page before the window navigates instead.
const LEAVE_FALLBACK: Duration = Duration::from_secs(4);

/// Counts leave_for_app calls, so a fallback only acts for the latest one.
static LEAVE_ATTEMPT: AtomicU64 = AtomicU64::new(0);

/// Opens the app's session URL. From the bundled page it replaces the page
/// instead of adding to the history, so Back can't return to the setup
/// screen; from anywhere else, or if the script can't be sent, it
/// navigates. Either way the navigation handler checks the URL.
///
/// A sent script may still never run (the page was mid-load, or WebKit
/// dropped it), so if the window is still on the setup page after
/// LEAVE_FALLBACK, it navigates after all rather than stay stuck there.
fn leave_for_app(w: &WebviewWindow, url: Url) {
    let attempt = LEAVE_ATTEMPT.fetch_add(1, Ordering::SeqCst) + 1;
    let on_bundled = w.url().is_ok_and(|u| is_bundled_now(&u));
    if on_bundled && w.eval(webview::replace_location_script(&url)).is_ok() {
        let w = w.clone();
        std::thread::spawn(move || {
            std::thread::sleep(LEAVE_FALLBACK);
            let current = w.url().ok();
            if should_fall_back(
                current.as_ref(),
                dev_url(),
                LEAVE_ATTEMPT.load(Ordering::SeqCst) == attempt,
                url.port().is_some() && url.port() == app_port(),
            ) {
                let _ = w.navigate(url);
            }
        });
        return;
    }
    let _ = w.navigate(url);
}

/// Whether leave_for_app's fallback should navigate: the window still shows
/// the setup page itself (not a view of it the user opened since, like
/// #diagnostics), no newer open has started, and the runtime is still Ready
/// on the URL's port.
fn should_fall_back(
    current: Option<&Url>,
    dev_url: Option<&Url>,
    latest_attempt: bool,
    still_ready: bool,
) -> bool {
    latest_attempt
        && still_ready
        && current.is_some_and(|u| is_bundled(u, dev_url) && u.fragment().is_none())
}

/// Windows: whether the foreground window is ours and not minimized. Only
/// the top-level window can be foreground, never WebView2's child, so this
/// holds while the page has focus too. A dialog the shell opened counts.
#[cfg(windows)]
fn window_in_front() -> bool {
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowThreadProcessId, IsIconic,
    };
    // SAFETY: plain Win32 queries; the HWND is only passed back to them.
    unsafe {
        let fg = GetForegroundWindow();
        if fg.is_null() {
            return false;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(fg, &mut pid);
        pid == GetCurrentProcessId() && IsIconic(fg) == 0
    }
}

/// Supervisor's Hooks::focus_now. Windows gets no reliable Focused event
/// once WebView2 holds focus (tauri-runtime-wry drops the top-level
/// window's own events and relies on WebView2's GotFocus, which doesn't
/// fire on a restore or Alt+Tab back), so it asks the OS on every tick.
#[cfg(windows)]
fn window_focus_now() -> Option<bool> {
    Some(window_in_front())
}

#[cfg(not(windows))]
fn window_focus_now() -> Option<bool> {
    None
}

#[cfg(windows)]
fn window_focused_at_start(_app: &AppHandle) -> bool {
    window_in_front()
}

/// The window's real focus as the supervisor starts. Any later change
/// arrives as a Focused event, so a window that never got focus starts the
/// idle clock as away instead of waiting for a blur that never comes.
#[cfg(not(windows))]
fn window_focused_at_start(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|w| w.is_focused().ok())
        .unwrap_or(false)
}

/// How long the shell waits for the page to say whether it holds work.
const PAGE_WORK_WAIT: Duration = Duration::from_secs(3);

/// What `script` evaluates to in the page, as JSON. None when it doesn't
/// answer in time. The answer arrives on the UI thread, so never wait there.
pub(crate) fn page_answer(w: &WebviewWindow, script: &str, wait: Duration) -> Option<String> {
    let (tx, rx) = mpsc::channel();
    w.eval_with_callback(script, move |answer| {
        let _ = tx.send(answer);
    })
    .ok()?;
    rx.recv_timeout(wait).ok()
}

/// What leaving the page now would lose.
pub(crate) fn at_stake(app: &AppHandle) -> AtStake {
    let Some(w) = app.get_webview_window("main") else {
        return AtStake::Nothing;
    };
    let answer = page_answer(&w, webview::LEAVING, PAGE_WORK_WAIT);
    let on_editor = w.url().is_ok_and(|u| u.path().starts_with("/editor"));
    AtStake::from_answer(answer.as_deref(), on_editor)
}

/// The supervisor's page_work hook.
fn page_work(app: &AppHandle) -> PageWork {
    let Some(w) = app.get_webview_window("main") else {
        return PageWork::None;
    };
    page_answer(&w, webview::UNSAVED_WORK, PAGE_WORK_WAIT)
        .map_or(PageWork::Unknown, |answer| PageWork::from_answer(&answer))
}

/// How long an idle stop waits for the window to leave the app page.
const LEAVE_FOR_IDLE_WAIT: Duration = Duration::from_secs(3);

/// The supervisor's leave_app hook: remembers the app page and replaces it
/// with the bundled page (location.replace, so Back can't return to a page
/// whose runtime is gone), without the page's leave prompt: the page has
/// already said it holds nothing, and a prompt would hold the window on the
/// old page while the runtime stops. Waits until the window
/// shows the bundled page, navigating directly if the script didn't take.
fn leave_app_for_idle(app: &AppHandle) {
    let Some(w) = app.get_webview_window("main") else {
        return;
    };
    *RETURN_TO.lock().unwrap() = w.url().ok().and_then(|u| return_path(&u, app_port()));
    let Some(base) = BUNDLED_URL.get() else {
        return;
    };
    if w.eval(webview::leave_without_prompt_script(base)).is_ok() {
        let deadline = std::time::Instant::now() + LEAVE_FOR_IDLE_WAIT;
        while std::time::Instant::now() < deadline {
            if w.url().is_ok_and(|u| is_bundled_now(&u)) {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    let _ = w.navigate(base.clone());
}

/// The part of an app page's URL to come back to after an idle stop. None
/// for anything but the app's own origin, for its root (where every open
/// lands anyway), and for the session route, whose query is the token.
fn return_path(url: &Url, port: Option<u16>) -> Option<String> {
    if !webview::is_app_origin(url, port) || url.path().starts_with("/__desktop/") {
        return None;
    }
    let mut rest = url.path().to_string();
    if let Some(q) = url.query() {
        rest.push('?');
        rest.push_str(q);
    }
    if let Some(f) = url.fragment() {
        rest.push('#');
        rest.push_str(f);
    }
    (rest != "/").then_some(rest)
}

/// On a load of the app's root: the remembered page to go back to, taken
/// from `slot` so it is used once, on the same origin as `loaded`.
fn return_target(loaded: &Url, port: Option<u16>, slot: &Mutex<Option<String>>) -> Option<Url> {
    if !webview::is_app_origin(loaded, port) || loaded.path() != "/" {
        return None;
    }
    let rest = slot.lock().unwrap().take()?;
    let target = loaded.join(&rest).ok()?;
    (target.origin() == loaded.origin()).then_some(target)
}

/// What a finished root load should do before opened files are considered.
#[derive(Debug, PartialEq, Eq)]
enum RootLoadAction {
    /// Go back to the page the idle stop took the window away from.
    ReplaceTo(Url),
    /// Opened files are waiting: forget the remembered page and deliver here.
    Deliver,
}

/// How long the idle-return script gets to take the window off the root page
/// before the handler navigates to the remembered page itself.
const RETURN_FALLBACK: Duration = Duration::from_secs(4);

/// Counts idle-return replacements, so a fallback only acts for the latest one.
static RETURN_ATTEMPT: AtomicU64 = AtomicU64::new(0);

/// Whether the idle-return fallback should navigate: the script didn't move
/// the window off the root, a newer replacement hasn't started, and the
/// runtime is still Ready on the same port.
fn should_return_fall_back(
    current: Option<&Url>,
    port: Option<u16>,
    latest: bool,
    still_ready: bool,
) -> bool {
    latest && still_ready && current.is_some_and(|u| is_app_page(u, port) && u.path() == "/")
}

/// A root load returns to its remembered page unless opened files are waiting,
/// in which case their route wins and the remembered page is dropped.
fn root_load_action(
    loaded: &Url,
    port: Option<u16>,
    slot: &Mutex<Option<String>>,
    opened_pending: bool,
) -> Option<RootLoadAction> {
    if !webview::is_app_origin(loaded, port) || loaded.path() != "/" {
        return None;
    }
    if opened_pending {
        *slot.lock().unwrap() = None;
        return Some(RootLoadAction::Deliver);
    }
    return_target(loaded, port, slot).map(RootLoadAction::ReplaceTo)
}

/// Navigates from outside the webview callback that asked for it, so the
/// load goes through the event loop instead of re-entering the webview.
/// The navigation handler checks the URL again when it starts.
fn load_later(w: WebviewWindow, url: Url) {
    std::thread::spawn(move || {
        let _ = w.navigate(url);
    });
}

/// Shows the bundled page when the window is on the runtime's page, for
/// example when the runtime stopped. `view` becomes the page's #fragment.
/// On the bundled page itself the view replaces the current history entry
/// instead of adding one, so Back never returns to it.
fn show_bundled_page(app: &AppHandle, view: Option<&str>) {
    let Some(w) = app.get_webview_window("main") else {
        return;
    };
    let on_bundled = w.url().map(|u| is_bundled_now(&u)).unwrap_or(true);
    if on_bundled && view.is_none() {
        return;
    }
    if let Some(base) = BUNDLED_URL.get() {
        let mut url = base.clone();
        url.set_fragment(view);
        if on_bundled && w.eval(webview::replace_location_script(&url)).is_ok() {
            return;
        }
        let _ = w.navigate(url);
    }
}

/// Hands a link the navigation policy sent outside to the system browser
/// (or mail app). Logs a failure with the link's scheme and host only: a
/// full URL could carry anything.
fn open_externally(app: &AppHandle, url: &Url) {
    if let Err(e) = app.opener().open_url(url.as_str(), None::<&str>) {
        let Some(st) = app.try_state::<AppState>() else {
            return;
        };
        st.log.line(&format!(
            "could not open a {} link to {} outside the app: {e}",
            url.scheme(),
            url.host_str().unwrap_or("(no host)")
        ));
    }
}

/// Quits through the supervisor's clean stop, once, waiting at most
/// supervisor::QUIT_WAIT (the runtime's grace plus slack) before exiting
/// regardless.
pub fn begin_quit(app: &AppHandle) {
    let Some(st) = app.try_state::<AppState>() else {
        app.exit(0);
        return;
    };
    if st.quit_flow.start(StopOwner::Quit) != Start::Started {
        return;
    }
    st.quitting.store(true, Ordering::SeqCst);
    start_quit_worker(app, &st);
}

/// Starts the worker that stops the runtime and finishes the quit. A spawn
/// failure stops inline so the quit still completes.
fn start_quit_worker(app: &AppHandle, st: &AppState) {
    st.log.line("quitting");
    let tx = st.tx.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let cancel = st.cancel.clone();
    let log = st.log.clone();
    let wait = quit_wait(st.resetting.load(Ordering::SeqCst));
    let worker_app = app.clone();
    let worker_tx = tx.clone();
    let worker_cancel = cancel.clone();
    let worker_log = log.clone();
    let spawned = std::thread::Builder::new()
        .name("quit".into())
        .spawn(move || run_quit_worker(worker_app, worker_tx, worker_cancel, worker_log, wait));
    if let Err(e) = spawned {
        log.line(&format!(
            "could not start the quit worker ({e}); stopping inline"
        ));
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            if !supervisor::request_quit(&tx, &cancel, wait) {
                log.line(
                    "no clean stop confirmed (the supervisor timed out or never started); exiting",
                );
            }
        }));
        finish_quit(app);
    }
}

fn run_quit_worker(
    app: AppHandle,
    tx: mpsc::Sender<Command>,
    cancel: Arc<AtomicBool>,
    log: Arc<ShellLog>,
    wait: Duration,
) {
    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        // Here rather than after the dialog, so a logout or a signal, which
        // nobody is asked about, keeps the edit too.
        leave_guard::save_editor_copy(&app);
        if !supervisor::request_quit(&tx, &cancel, wait) {
            log.line(
                "no clean stop confirmed (the supervisor timed out or never started); exiting",
            );
        }
    }));
    finish_quit(&app);
}

/// Finishes the quit once the runtime stopped: answers a waiting Apple event
/// through AppKit, otherwise exits the process.
fn finish_quit(app: &AppHandle) {
    let outcome = app
        .try_state::<AppState>()
        .map(|st| st.quit_flow.finish_quit());
    #[cfg(target_os = "macos")]
    if outcome == Some(QuitFinish::Reply) {
        macos_terminate::reply_pending();
        return;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = outcome;
    app.exit(0);
}

/// Apple event quit handler entry. The user's own quit asks the page first
/// when the editor may hold unsaved edits; `by_system` (logout, restart,
/// shutdown) never does.
/// False means AppKit has no responder to wait for and should terminate now.
#[cfg(target_os = "macos")]
fn request_macos_quit(app: &AppHandle, by_system: bool) -> bool {
    let asks = !by_system
        && app_page_loaded()
        && app
            .try_state::<AppState>()
            .is_some_and(|st| !st.quitting.load(Ordering::SeqCst));
    if asks {
        let worker = app.clone();
        let spawned = std::thread::Builder::new()
            .name("quit-check".into())
            .spawn(move || {
                if at_stake(&worker) != AtStake::Editor {
                    if !claim_macos_quit(&worker) {
                        macos_terminate::reply_pending();
                    }
                    return;
                }
                // Call the termination off before asking: AppKit runs a modal
                // loop until it has its answer, and a logout would wait on
                // the dialog. A yes quits the way the menu does.
                macos_terminate::cancel_and_wait();
                leave_guard::quit_asking_first(&worker);
            });
        if spawned.is_ok() {
            return true;
        }
    }
    claim_macos_quit(app)
}

/// Claims the quit and starts a worker, or joins the clean stop already in
/// progress. False means there is no responder.
#[cfg(target_os = "macos")]
fn claim_macos_quit(app: &AppHandle) -> bool {
    let Some(st) = app.try_state::<AppState>() else {
        return false;
    };
    match st.quit_flow.request_termination() {
        Termination::Now => false,
        Termination::Wait => true,
        Termination::StartQuit => {
            st.quitting.store(true, Ordering::SeqCst);
            start_quit_worker(app, &st);
            true
        }
    }
}

#[cfg(unix)]
fn watch_signals(app: AppHandle) {
    use signal_hook::consts::{SIGHUP, SIGINT, SIGTERM};
    // A logout sends SIGTERM; without this the sandbox would get SIGKILL from
    // --die-with-parent instead of a clean stop.
    if let Ok(mut signals) = signal_hook::iterator::Signals::new([SIGTERM, SIGINT, SIGHUP]) {
        std::thread::spawn(move || {
            if signals.forever().next().is_some() {
                begin_quit(&app);
            }
        });
    }
}

#[cfg(not(unix))]
fn watch_signals(_app: AppHandle) {}

/// AppKit's Apple event quit (Dock > Quit, AppleScript, logout) calls
/// `applicationShouldTerminate:` on the app delegate instead of Tauri's
/// `RunEvent::ExitRequested`. Without a handler AppKit terminates at once,
/// leaving vfkit, gvproxy and the VM behind, so put the clean quit on the
/// delegate Tao installs.
#[cfg(target_os = "macos")]
mod macos_terminate {
    use std::ffi::{c_char, c_void, CStr};
    use std::panic::AssertUnwindSafe;
    use std::sync::OnceLock;
    use tauri::AppHandle;

    /// The delegate method selector and its Objective-C encoding.
    /// NSApplicationTerminateReply is NS_ENUM(NSUInteger, ...), so the return
    /// encoding is Q (unsigned long) and the function returns usize.
    const SELECTOR: &CStr = c"applicationShouldTerminate:";
    const SIGNATURE: &CStr = c"Q@:@";
    pub(super) const NST_TERMINATE_NOW: usize = 1;
    /// Returning later keeps AppKit waiting while the clean stop runs; the
    /// quit or update path answers through reply_pending().
    pub(super) const NST_TERMINATE_LATER: usize = 2;

    static APP: OnceLock<AppHandle> = OnceLock::new();

    #[link(name = "objc")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn object_getClass(obj: *mut c_void) -> *mut c_void;
        fn class_replaceMethod(
            cls: *mut c_void,
            name: *mut c_void,
            imp: *const c_void,
            types: *const c_char,
        ) -> *mut c_void;
        fn objc_msgSend();
    }

    /// The AppKit reply for whether a quit or update path will answer later.
    pub(super) fn termination_reply(wait: bool) -> usize {
        if wait {
            NST_TERMINATE_LATER
        } else {
            NST_TERMINATE_NOW
        }
    }

    extern "C-unwind" fn should_terminate(
        _this: *mut c_void,
        _cmd: *mut c_void,
        _sender: *mut c_void,
    ) -> usize {
        let answer = std::panic::catch_unwind(AssertUnwindSafe(|| {
            let Some(app) = APP.get() else {
                return termination_reply(false);
            };
            termination_reply(crate::app::request_macos_quit(app, quit_is_by_system()))
        }));
        answer.unwrap_or_else(|_| {
            eprintln!(
                "SnapOtter: the macOS terminate handler panicked; letting AppKit terminate now"
            );
            NST_TERMINATE_NOW
        })
    }

    unsafe fn send_id(receiver: *mut c_void, selector: &CStr) -> *mut c_void {
        type SendId = unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void;
        let send: SendId = std::mem::transmute(objc_msgSend as *const ());
        send(receiver, sel_registerName(selector.as_ptr()))
    }

    unsafe fn shared_application() -> *mut c_void {
        send_id(
            objc_getClass(c"NSApplication".as_ptr()),
            c"sharedApplication",
        )
    }

    /// Whether the quit event being handled comes from a logout, restart or
    /// shutdown. Those carry a reason (kAEQuitReason); Dock > Quit and
    /// AppleScript don't.
    fn quit_is_by_system() -> bool {
        const QUIT_REASON: u32 = u32::from_be_bytes(*b"why?");
        // SAFETY: called on the main thread inside AppKit's quit handler.
        // Messages to nil return nil, and the selectors take these arguments.
        unsafe {
            let manager = send_id(
                objc_getClass(c"NSAppleEventManager".as_ptr()),
                c"sharedAppleEventManager",
            );
            let event = send_id(manager, c"currentAppleEvent");
            let sel = sel_registerName(c"attributeDescriptorForKeyword:".as_ptr());
            type Attribute = unsafe extern "C" fn(*mut c_void, *mut c_void, u32) -> *mut c_void;
            let attribute: Attribute = std::mem::transmute(objc_msgSend as *const ());
            !attribute(event, sel, QUIT_REASON).is_null()
        }
    }

    fn reply_now(terminate: bool) {
        // SAFETY: called by libdispatch on the main queue, where AppKit wants
        // replyToApplicationShouldTerminate: and where NSApplication exists.
        // The closure keeps a panic from unwinding into the C callback.
        let _ = std::panic::catch_unwind(AssertUnwindSafe(|| unsafe {
            let nsapp = shared_application();
            let sel = sel_registerName(c"replyToApplicationShouldTerminate:".as_ptr());
            type Reply = unsafe extern "C" fn(*mut c_void, *mut c_void, u8);
            let reply: Reply = std::mem::transmute(objc_msgSend as *const ());
            reply(nsapp, sel, u8::from(terminate));
        }));
    }

    /// Answers a pending AppKit termination after the clean stop. The flow
    /// state already consumed the pending flag, so this only queues the reply.
    pub fn reply_pending() {
        // The SDK's dispatch_get_main_queue() is a static inline returning
        // _dispatch_main_q and exports no function symbol of that name;
        // DispatchQueue::main() is the public wrapper around it.
        dispatch2::DispatchQueue::main().exec_async(|| reply_now(true));
    }

    /// Tells AppKit the quit is off, and waits until it knows.
    pub fn cancel_and_wait() {
        let (tx, rx) = std::sync::mpsc::channel();
        dispatch2::DispatchQueue::main().exec_async(move || {
            reply_now(false);
            let _ = tx.send(());
        });
        let _ = rx.recv_timeout(std::time::Duration::from_secs(5));
    }

    /// Installs the delegate method on whatever app delegate AppKit has now.
    /// False when there isn't one, so setup can log it instead of silently
    /// losing the clean quit. Called once from setup on the main thread.
    pub fn install(app: &AppHandle) -> bool {
        let _ = APP.set(app.clone());
        // SAFETY: the selector and encoding are static NUL-terminated strings;
        // `should_terminate` matches `Q@:@`. NSApplication and its delegate
        // exist by the time Tauri calls setup.
        unsafe {
            let delegate = send_id(shared_application(), c"delegate");
            if delegate.is_null() {
                return false;
            }
            let cls = object_getClass(delegate);
            let sel = sel_registerName(SELECTOR.as_ptr());
            let imp = should_terminate as *const () as *const c_void;
            class_replaceMethod(cls, sel, imp, SIGNATURE.as_ptr());
            true
        }
    }
}

/// Fleet builds only (plan §1.5): where a harness reads the port and token.
/// Owner-only, also when the file was already there with a wider mode.
fn write_session_file(port: u16, token: &str) {
    let Some(path) = keys::session_file() else {
        return;
    };
    let mut opts = OpenOptions::new();
    opts.create(true).write(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    if let Ok(mut f) = opts.open(path) {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = f.set_permissions(std::fs::Permissions::from_mode(0o600));
        }
        let _ = writeln!(f, "{}", serde_json::json!({ "port": port, "token": token }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn the_dev_server_counts_as_the_bundled_page_only_in_a_dev_build() {
        let dev = u("http://localhost:5174");
        let page = u("http://localhost:5174/index.html#diagnostics");
        assert!(is_bundled(&page, Some(&dev)));
        assert_eq!(
            decide_navigation(&page, None, Some(&dev)),
            NavDecision::Allow
        );
        // Without a dev server it is just another web page.
        assert!(!is_bundled(&page, None));
        assert_eq!(
            decide_navigation(&page, None, None),
            NavDecision::OpenExternally
        );
        // Another port on the same host is not the dev server.
        assert!(!is_bundled(&u("http://localhost:5175/"), Some(&dev)));
    }

    #[test]
    fn a_script_exit_that_stalls_falls_back_only_while_still_on_setup() {
        let setup = u("tauri://localhost/index.html");
        let diag = u("tauri://localhost/index.html#diagnostics");
        let app = u("http://127.0.0.1:1349/");
        assert!(should_fall_back(Some(&setup), None, true, true));
        assert!(!should_fall_back(Some(&app), None, true, true), "it left");
        assert!(
            !should_fall_back(Some(&diag), None, true, true),
            "the user opened a view"
        );
        assert!(
            !should_fall_back(Some(&setup), None, false, true),
            "a newer open runs"
        );
        assert!(
            !should_fall_back(Some(&setup), None, true, false),
            "no longer Ready"
        );
        assert!(!should_fall_back(None, None, true, true), "no window URL");
        let dev = u("http://localhost:5174/");
        assert!(should_fall_back(Some(&dev), Some(&dev), true, true));
    }

    #[test]
    fn navigation_follows_the_webview_policy() {
        let session = u(&supervisor::session_url(1349, &"a".repeat(64)));
        assert_eq!(
            decide_navigation(&session, Some(1349), None),
            NavDecision::Allow
        );
        // Before readiness the runtime's origin is not trusted.
        assert_eq!(
            decide_navigation(&session, None, None),
            NavDecision::OpenExternally
        );
        assert_eq!(
            decide_navigation(&u("file:///etc/passwd"), Some(1349), None),
            NavDecision::Deny
        );
        assert_eq!(
            decide_navigation(&u("tauri://localhost/index.html"), None, None),
            NavDecision::Allow
        );
    }

    #[test]
    fn new_windows_never_open_and_only_app_pages_load_in_the_window() {
        assert_eq!(
            decide_new_window(&u("http://127.0.0.1:1349/files"), Some(1349), None),
            NewWindowAction::LoadInWindow
        );
        assert_eq!(
            decide_new_window(&u("https://snapotter.com/docs"), Some(1349), None),
            NewWindowAction::OpenExternally
        );
        // The runtime's origin before readiness, or on another port, is a
        // web page like any other.
        assert_eq!(
            decide_new_window(&u("http://127.0.0.1:1349/files"), None, None),
            NewWindowAction::OpenExternally
        );
        for ignored in [
            "blob:http://127.0.0.1:1349/2f1c",
            "about:blank",
            "tauri://localhost/index.html",
            "file:///etc/passwd",
            "javascript:alert(1)",
        ] {
            assert_eq!(
                decide_new_window(&u(ignored), Some(1349), None),
                NewWindowAction::Ignore,
                "{ignored}"
            );
        }
        let dev = u("http://localhost:5174");
        assert_eq!(
            decide_new_window(&u("http://localhost:5174/"), None, Some(&dev)),
            NewWindowAction::Ignore
        );
    }

    #[test]
    fn the_opened_files_handoff_waits_for_the_app_page_not_the_session_page() {
        let p = Some(1349);
        assert!(is_app_page(&u("http://127.0.0.1:1349/"), p));
        assert!(is_app_page(&u("http://127.0.0.1:1349/image/compress"), p));
        assert!(!is_app_page(
            &u("http://127.0.0.1:1349/__desktop/session?t=secret"),
            p
        ));
        assert!(!is_app_page(&u("tauri://localhost/index.html"), p));
        assert!(!is_app_page(&u("http://127.0.0.1:1349/"), None));
    }

    #[test]
    fn only_the_resume_argument_asks_for_a_new_check() {
        let args = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(wants_resume(&args(&["snapotter.exe", "--resume-setup"])));
        assert!(!wants_resume(&args(&["snapotter.exe"])));
        assert!(!wants_resume(&args(&["--resume-setup"])));
        assert!(!wants_resume(&args(&["snapotter.exe", "--resume-setup=1"])));
    }

    #[test]
    fn the_resume_launch_carries_on_only_with_a_started_setup() {
        let args = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let resume = args(&["snapotter.exe", "--resume-setup"]);
        assert_eq!(resume_setup(&resume, Some(false)), Some(false));
        assert_eq!(resume_setup(&resume, Some(true)), Some(true));
        // Setup never started: the analytics choice is still to be made.
        assert_eq!(resume_setup(&resume, None), None);
        assert_eq!(resume_setup(&args(&["snapotter.exe"]), Some(true)), None);
    }

    #[test]
    fn an_idle_stop_remembers_the_app_page_but_never_the_session_route() {
        let p = Some(1349);
        assert_eq!(
            return_path(&u("http://127.0.0.1:1349/editor?x=1#layer"), p).as_deref(),
            Some("/editor?x=1#layer")
        );
        assert_eq!(return_path(&u("http://127.0.0.1:1349/"), p), None);
        assert_eq!(
            return_path(&u("http://127.0.0.1:1349/__desktop/session?t=secret"), p),
            None
        );
        assert_eq!(return_path(&u("tauri://localhost/index.html"), p), None);
        assert_eq!(return_path(&u("http://127.0.0.1:1350/editor"), p), None);
        assert_eq!(return_path(&u("http://127.0.0.1:1349/editor"), None), None);
    }

    #[test]
    fn the_first_root_load_after_a_wake_goes_back_once() {
        let slot = Mutex::new(Some("/editor#layer".to_string()));
        let root = u("http://127.0.0.1:1349/");
        assert_eq!(
            return_target(&u("http://127.0.0.1:1349/files"), Some(1349), &slot),
            None,
            "only the root load the session hand-off ends on"
        );
        assert_eq!(
            return_target(&root, Some(1349), &slot),
            Some(u("http://127.0.0.1:1349/editor#layer"))
        );
        assert_eq!(return_target(&root, Some(1349), &slot), None, "used once");
        let slot = Mutex::new(Some("//evil.example/x".to_string()));
        assert_eq!(return_target(&root, Some(1349), &slot), None);
        let slot = Mutex::new(Some("/editor".to_string()));
        assert_eq!(return_target(&root, None, &slot), None, "not Ready");
    }

    #[test]
    fn a_stalled_idle_return_falls_back_only_while_still_on_the_root() {
        let p = Some(1349);
        let root = u("http://127.0.0.1:1349/");
        let tool = u("http://127.0.0.1:1349/editor#layer");
        assert!(should_return_fall_back(Some(&root), p, true, true));
        assert!(!should_return_fall_back(Some(&tool), p, true, true));
        assert!(!should_return_fall_back(Some(&root), p, false, true));
        assert!(!should_return_fall_back(Some(&root), p, true, false));
        assert!(!should_return_fall_back(None, p, true, true));
        assert!(!should_return_fall_back(Some(&root), None, true, true));
    }

    #[test]
    fn opened_files_win_over_the_idle_return_page() {
        let p = Some(1349);
        let root = u("http://127.0.0.1:1349/");
        let slot = Mutex::new(Some("/editor#layer".to_string()));
        let action = root_load_action(&root, p, &slot, false);
        assert_eq!(
            action,
            Some(RootLoadAction::ReplaceTo(u(
                "http://127.0.0.1:1349/editor#layer"
            )))
        );
        assert_eq!(slot.lock().unwrap().as_deref(), None, "taken once");

        let slot = Mutex::new(Some("/editor#layer".to_string()));
        assert_eq!(
            root_load_action(&root, p, &slot, true),
            Some(RootLoadAction::Deliver)
        );
        assert_eq!(slot.lock().unwrap().as_deref(), None, "idle page dropped");
        assert_eq!(
            root_load_action(&root, p, &slot, true),
            Some(RootLoadAction::Deliver)
        );
        assert_eq!(root_load_action(&root, p, &slot, false), None);
        assert_eq!(
            root_load_action(&u("http://127.0.0.1:1349/image/convert"), p, &slot, true),
            None
        );
        assert_eq!(
            root_load_action(&u("http://127.0.0.1:1349/"), None, &slot, true),
            None,
            "not Ready"
        );
    }

    #[test]
    fn a_linux_launch_without_x11_or_wayland_fails_before_gtk() {
        let env = |pairs: &[(&str, &str)]| {
            let map: HashMap<String, String> = pairs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect();
            move |k: &str| map.get(k).cloned()
        };
        assert!(display_missing(&env(&[])));
        assert!(display_missing(&env(&[("DISPLAY", "  ")])));
        assert!(!display_missing(&env(&[("DISPLAY", ":0")])));
        assert!(!display_missing(&env(&[("WAYLAND_DISPLAY", "wayland-0")])));
        assert!(!display_missing(&env(&[
            ("DISPLAY", ":0"),
            ("WAYLAND_DISPLAY", "wayland-0")
        ])));
        // The check has to run before GTK is initialized: reverting the call
        // in run() must fail this test, not just the helper's unit tests.
        let source = include_str!("app.rs");
        let call = concat!("if display_missing", "(&|name| std::env::var(name).ok())");
        assert_eq!(source.matches(call).count(), 1);
        let check = source.find(call).unwrap();
        let gtk = source.find("let app = tauri::Builder::default()").unwrap();
        assert!(check < gtk, "display check must run before GTK init");
    }

    #[test]
    fn a_restart_for_an_update_asks_first_while_the_shell_is_working() {
        for s in [
            ShellState::Downloading {
                done: 1,
                total: 2,
                bytes_per_sec: 3,
            },
            ShellState::Verifying,
            ShellState::Unpacking { done: 1, total: 2 },
            ShellState::Starting { cold: true },
            ShellState::Stopping,
        ] {
            assert!(state_is_working(&s), "{s:?}");
        }
        for s in [
            ShellState::Ready,
            ShellState::Paused,
            ShellState::Checking,
            ShellState::RebootRequired,
        ] {
            assert!(!state_is_working(&s), "{s:?}");
        }
    }

    #[test]
    fn any_state_but_ready_forgets_the_app_port() {
        let port = AtomicU16::new(1349);
        forget_port_unless_ready(&ShellState::Ready, &port);
        assert_eq!(port.load(Ordering::SeqCst), 1349);
        forget_port_unless_ready(&ShellState::Stopping, &port);
        assert_eq!(port.load(Ordering::SeqCst), 0);
        port.store(1349, Ordering::SeqCst);
        forget_port_unless_ready(&ShellState::Starting { cold: false }, &port);
        assert_eq!(port.load(Ordering::SeqCst), 0);
    }
    #[test]
    fn startup_args_with_a_non_utf8_path_do_not_panic() {
        let mut args = vec![OsString::from("snapotter")];
        #[cfg(unix)]
        {
            use std::os::unix::ffi::OsStringExt;
            args.push(OsString::from_vec(b"photo-\xff.png".to_vec()));
        }
        #[cfg(not(unix))]
        args.push(OsString::from("photo.png"));
        assert_eq!(lock_wait_for(&args), Duration::ZERO);
        assert!(!wants_resume(&args));
        assert_eq!(resume_setup(&args, Some(true)), None);
        let mut relaunch = args.clone();
        relaunch.push(OsString::from(RELAUNCH_ARG));
        assert_eq!(lock_wait_for(&relaunch), RELAUNCH_LOCK_WAIT);
        let mut resume = args;
        resume.push(OsString::from("--resume-setup"));
        assert!(wants_resume(&resume));
        assert_eq!(resume_setup(&resume, Some(true)), Some(true));
    }

    #[test]
    fn only_a_relaunch_waits_for_the_lock() {
        let args = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(
            lock_wait_for(&args(&["snapotter", RELAUNCH_ARG])),
            RELAUNCH_LOCK_WAIT
        );
        // A double launch gives way at once (the running window gets focus).
        assert_eq!(lock_wait_for(&args(&["snapotter"])), Duration::ZERO);
        assert_eq!(
            lock_wait_for(&args(&["snapotter", "--resume-setup"])),
            Duration::ZERO
        );
        assert_eq!(lock_wait_for(&args(&[RELAUNCH_ARG])), Duration::ZERO);
    }

    #[test]
    fn a_relaunch_adds_its_marker_once_and_keeps_the_rest() {
        let os = |v: &[&str]| v.iter().map(std::ffi::OsString::from).collect::<Vec<_>>();
        assert_eq!(
            relaunch_args(&os(&["snapotter", "--resume-setup"])),
            os(&["snapotter", "--resume-setup", RELAUNCH_ARG])
        );
        let again = relaunch_args(&os(&["snapotter", RELAUNCH_ARG]));
        assert_eq!(again, os(&["snapotter", RELAUNCH_ARG]));
    }

    #[test]
    fn retry_stops_at_the_first_success_or_when_the_wait_is_used_up() {
        let poll = Duration::from_millis(100);
        let mut slept = Vec::new();
        let mut tries = 0;
        let got = retry_for(
            Duration::from_secs(15),
            poll,
            &mut |d| slept.push(d),
            || {
                tries += 1;
                (tries == 4).then_some("locked")
            },
        );
        assert_eq!(got, Some("locked"));
        assert_eq!(slept, vec![poll; 3]);

        let mut slept = Vec::new();
        let mut tries = 0;
        let got: Option<()> = retry_for(
            Duration::from_millis(250),
            poll,
            &mut |d| slept.push(d),
            || {
                tries += 1;
                None
            },
        );
        assert_eq!(got, None);
        // 100 + 100 + 50: never past the wait, with a last try at the end.
        assert_eq!(slept.iter().sum::<Duration>(), Duration::from_millis(250));
        assert_eq!(tries, 4);

        let mut slept = Vec::new();
        let got: Option<()> = retry_for(Duration::ZERO, poll, &mut |d| slept.push(d), || None);
        assert_eq!(got, None);
        assert!(slept.is_empty(), "no wait means one try and no sleep");
    }

    #[test]
    fn a_relaunch_gets_the_lock_once_the_old_shell_lets_go() {
        let dir = tempfile::tempdir().unwrap();
        let layout = Layout::new(dir.path().to_path_buf());
        layout.ensure().unwrap();
        let (old, _log) = lock_and_open_log(&layout, Duration::ZERO, &mut |_| {})
            .unwrap()
            .unwrap();
        let mut old = Some(old);
        let mut sleeps = 0;
        // The old shell exits during the new one's second wait.
        let got = lock_and_open_log(&layout, RELAUNCH_LOCK_WAIT, &mut |_| {
            sleeps += 1;
            if sleeps == 2 {
                old.take();
            }
        })
        .unwrap();
        assert!(got.is_some());
        assert_eq!(sleeps, 2);
    }

    #[test]
    fn a_relaunch_gives_up_when_the_old_shell_never_exits() {
        let dir = tempfile::tempdir().unwrap();
        let layout = Layout::new(dir.path().to_path_buf());
        layout.ensure().unwrap();
        let (_old, _log) = lock_and_open_log(&layout, Duration::ZERO, &mut |_| {})
            .unwrap()
            .unwrap();
        let mut waited = Duration::ZERO;
        let got = lock_and_open_log(&layout, RELAUNCH_LOCK_WAIT, &mut |d| waited += d).unwrap();
        assert!(got.is_none());
        assert_eq!(waited, RELAUNCH_LOCK_WAIT);
    }

    #[test]
    fn a_stop_abort_skips_all_app_side_cleanup_but_a_partial_reset_runs_it() {
        use supervisor::ResetOutcome;
        let stop_failed: Result<ResetOutcome, String> = Ok(ResetOutcome::StopFailed(
            "stopping the runtime: fake".into(),
        ));
        assert!(!reset_deleted_data(&stop_failed, false));
        assert!(!reset_deleted_data(&stop_failed, true));
        assert!(reset_failure(&stop_failed).is_some_and(|e| e.contains("stopping the runtime")));
        let timed_out: Result<ResetOutcome, String> = Err("the reset timed out".into());
        assert!(!reset_deleted_data(&timed_out, false));
        assert!(reset_deleted_data(&timed_out, true));
        let partial: Result<ResetOutcome, String> =
            Ok(ResetOutcome::Partial("removing runtimes: fake".into()));
        assert!(reset_deleted_data(&partial, false));
        assert!(reset_failure(&partial).is_some());
        let done: Result<ResetOutcome, String> = Ok(ResetOutcome::Done);
        assert!(reset_deleted_data(&done, false));
        assert_eq!(reset_failure(&done), None);
    }

    #[test]
    fn a_timed_out_reset_that_started_deleting_schedules_the_cleanup_marker() {
        use supervisor::ResetOutcome;
        let dir = tempfile::tempdir().unwrap();
        let layout = Layout::new(dir.path().join("root"));
        layout.ensure().unwrap();
        let log = ShellLog::open(&layout.shell_log());

        let stop_failed: Result<ResetOutcome, String> = Ok(ResetOutcome::StopFailed(
            "stopping the runtime: fake".into(),
        ));
        if reset_deleted_data(&stop_failed, false) {
            schedule_webview_cleanup(&layout, &log);
        }
        assert!(!layout.webview_cleanup_marker().exists());

        let timed_out: Result<ResetOutcome, String> = Err("the reset timed out".into());
        if reset_deleted_data(&timed_out, true) {
            schedule_webview_cleanup(&layout, &log);
        }
        assert!(layout.webview_cleanup_marker().exists());
    }

    #[test]
    fn quitting_during_a_reset_waits_for_the_reset_window() {
        assert_eq!(quit_wait(false), supervisor::QUIT_WAIT);
        assert_eq!(
            quit_wait(true),
            supervisor::RESET_WAIT + supervisor::QUIT_WAIT
        );
        assert!(quit_wait(true) > supervisor::QUIT_WAIT);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_terminate_handler_waits_only_when_the_flow_has_a_responder() {
        assert_eq!(
            macos_terminate::termination_reply(true),
            macos_terminate::NST_TERMINATE_LATER
        );
        assert_eq!(
            macos_terminate::termination_reply(false),
            macos_terminate::NST_TERMINATE_NOW
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_update_restart_reply_wait_is_bounded_and_exits() {
        let t0 = std::time::Instant::now();
        assert_eq!(remaining_until(t0, t0), None);
        assert_eq!(remaining_until(t0, t0 + Duration::from_millis(1)), None);
        assert_eq!(
            remaining_until(t0 + Duration::from_secs(3), t0),
            Some(Duration::from_secs(3))
        );
        assert!(APPKIT_REPLY_WAIT > Duration::ZERO);
        let source = include_str!("app.rs");
        let start = source
            .find("fn wait_for_appkit_termination(app: &AppHandle) -> ! {")
            .expect("wait_for_appkit_termination exists");
        let rest = &source[start..];
        let body = &rest[..rest
            .find("\n}\n")
            .expect("wait_for_appkit_termination ends")];
        assert!(
            body.contains("std::thread::park_timeout(left)"),
            "the wait must use a bounded park"
        );
        assert!(
            body.contains("std::process::exit(0)"),
            "the wait must exit when the reply is lost"
        );
        assert!(
            !body.contains("std::thread::park()"),
            "the wait must not park forever"
        );
    }

    #[test]
    fn an_update_stop_refuses_during_a_reset_and_waits_for_the_reset_window() {
        let source = include_str!("app.rs");
        let start = source
            .find("fn stop_for_update(app: &AppHandle) -> bool {")
            .expect("stop_for_update exists");
        let rest = &source[start..];
        let body = &rest[..rest.find("\n}\n").expect("stop_for_update ends")];
        let reset_check = body
            .find("if st.resetting.load(Ordering::SeqCst) {")
            .expect("stop_for_update must check resetting first");
        let claim = body
            .find("st.quit_flow.start(StopOwner::Update)")
            .expect("stop_for_update must claim the update stop");
        assert!(
            reset_check < claim,
            "check resetting before claiming the update stop"
        );
        assert!(
            body[reset_check..claim].contains("return false;"),
            "an in-progress reset must make the updater refuse the install"
        );
        assert!(
            body.contains("let wait = quit_wait(st.resetting.load(Ordering::SeqCst));"),
            "stop_for_update must size the quit wait from resetting"
        );
        assert!(
            body.contains("supervisor::request_quit(&tx, &st.cancel, wait)"),
            "stop_for_update must pass the reset-aware wait to request_quit"
        );
        assert!(
            !body.contains("supervisor::QUIT_WAIT"),
            "stop_for_update must not use the hardcoded quit wait"
        );
        // The quit worker reads resetting before spawning, so a reset that
        // begins while it runs cannot shorten the quit's grace.
        let worker = source
            .find("fn start_quit_worker(app: &AppHandle, st: &AppState) {")
            .expect("start_quit_worker exists");
        let worker_rest = &source[worker..];
        let worker_body =
            &worker_rest[..worker_rest.find("\n}\n").expect("start_quit_worker ends")];
        let read = worker_body
            .find("let wait = quit_wait(st.resetting.load(Ordering::SeqCst));")
            .expect("start_quit_worker must read resetting before spawning");
        let spawn = worker_body
            .find("std::thread::Builder::new()")
            .expect("start_quit_worker must spawn the quit worker");
        assert!(read < spawn, "read resetting before spawning the worker");
        assert!(
            !worker_body.contains("supervisor::QUIT_WAIT"),
            "start_quit_worker must not use the hardcoded quit wait"
        );
        let run = source
            .find("fn run_quit_worker(")
            .expect("run_quit_worker exists");
        let run_rest = &source[run..];
        let run_body = &run_rest[..run_rest.find("\n}\n").expect("run_quit_worker ends")];
        assert!(
            run_body.contains("supervisor::request_quit(&tx, &cancel, wait)"),
            "run_quit_worker must use the wait passed by start_quit_worker"
        );
        assert!(
            !run_body.contains("supervisor::QUIT_WAIT"),
            "run_quit_worker must not use the hardcoded quit wait"
        );
    }

    #[test]
    fn the_shell_log_reopens_into_a_fresh_folder_after_a_reset() {
        let dir = tempfile::tempdir().unwrap();
        let layout = Layout::new(dir.path().to_path_buf());
        layout.ensure().unwrap();
        let log = ShellLog::open(&layout.shell_log());
        log.line("before");
        log.close();
        layout.clear_data().unwrap();
        assert!(!layout.logs().exists());
        log.reopen(&layout);
        log.line("after");
        let text = std::fs::read_to_string(layout.shell_log()).unwrap();
        assert!(text.contains("after"), "{text}");
        assert!(!text.contains("before"), "{text}");
    }

    #[test]
    fn a_second_shell_leaves_the_running_one_s_log_alone() {
        let dir = tempfile::tempdir().unwrap();
        let layout = Layout::new(dir.path().to_path_buf());
        layout.ensure().unwrap();
        let (_lock, log) = lock_and_open_log(&layout, Duration::ZERO, &mut |_| {})
            .unwrap()
            .unwrap();
        log.line("first shell");
        assert!(lock_and_open_log(&layout, Duration::ZERO, &mut |_| {})
            .unwrap()
            .is_none());
        let rotated = layout.shell_log().with_extension("log.1");
        assert!(!rotated.exists());
        assert!(std::fs::read_to_string(layout.shell_log())
            .unwrap()
            .contains("first shell"));
    }

    #[test]
    fn a_failed_pending_download_shows_the_save_help_with_the_next_step() {
        let dir = tempfile::tempdir().unwrap();
        let log = ShellLog::open(&dir.path().join("shell.log"));
        let strings = NativeStrings::english();
        let pending: Mutex<HashMap<String, PathBuf>> = Mutex::new(HashMap::new());
        let namer = DownloadNamer::default();
        let url = "https://example.test/file.png";
        let reserved = namer.reserve(dir.path(), "file.png");
        pending
            .lock()
            .unwrap()
            .insert(url.to_string(), reserved.clone());
        let mut shown: Vec<(String, String)> = Vec::new();
        let mut notify = |title: &str, body: &str| {
            shown.push((title.to_string(), body.to_string()));
        };
        let mut ctx = FinishedDownload {
            pending: &pending,
            namer: &namer,
            quitting: false,
            log: &log,
            strings: &strings,
            notify: &mut notify,
        };
        record_download_finished(url, false, &mut ctx);
        assert_eq!(shown.len(), 1);
        assert_eq!(shown[0].0, "The download didn't finish");
        assert!(shown[0]
            .1
            .contains("Privacy & Security > Files and Folders"));
        assert!(shown[0].1.contains("SnapOtter"));
        assert!(!pending.lock().unwrap().contains_key(url));
        assert_eq!(
            namer.reserve(dir.path(), "file.png"),
            reserved,
            "the finished download releases its reserved name"
        );
        let text = std::fs::read_to_string(dir.path().join("shell.log")).unwrap();
        assert!(text.contains("download finished, success=false"));
        assert!(text.contains("showing the save help dialog"));

        let check = |url: &str, success: bool, quitting: bool, pending_url: bool| {
            pending.lock().unwrap().clear();
            if pending_url {
                pending
                    .lock()
                    .unwrap()
                    .insert(url.to_string(), dir.path().join("file.png"));
            }
            let mut calls = 0;
            let mut notify = |_: &str, _: &str| calls += 1;
            let mut ctx = FinishedDownload {
                pending: &pending,
                namer: &namer,
                quitting,
                log: &log,
                strings: &strings,
                notify: &mut notify,
            };
            record_download_finished(url, success, &mut ctx);
            calls
        };
        assert_eq!(check(url, true, false, true), 0, "success stays silent");
        assert_eq!(
            check(url, false, false, false),
            0,
            "unknown URL is not a pending download"
        );
        assert_eq!(
            check(url, false, true, true),
            0,
            "an aborted download during quit stays silent"
        );
        assert_eq!(
            check(url, false, false, true),
            1,
            "a real failure shows help"
        );
        assert!(include_str!("app.rs").contains("record_download_finished("));
    }
}
