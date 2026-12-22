//! Asks before the shell throws away work on the page. Quitting asks about
//! unsaved edits in the image editor. An opened file that belongs on another
//! page also asks about files nobody has run yet. Jobs and results stay in the
//! Jobs list, so neither asks about those (js/leaving.js).

use std::sync::atomic::Ordering;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager, Url, WebviewWindow};

use crate::app;
use crate::commands::{AppState, LeaveStrings, NativeStrings};
use crate::reset_dialog::{self, Question};
use crate::webview::{self, AtStake};

/// Held from the question to the page until the answer is known, so only one
/// of these dialogs shows at a time.
static ASKING: Mutex<()> = Mutex::new(());

/// How long the editor gets to write its recovery copy.
const SAVE_WAIT: Duration = Duration::from_secs(5);
const SAVE_ANSWER_WAIT: Duration = Duration::from_secs(1);
const SAVE_POLL: Duration = Duration::from_millis(100);

/// How long the page gets to leave by script before the shell navigates.
const LEAVE_WAIT: Duration = Duration::from_secs(3);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Leave {
    /// Nothing worth asking about.
    Free,
    /// The user was asked and chose to go ahead.
    Confirmed,
    /// The user keeps the page.
    Stay,
}

/// The decision itself. The editor's copy is saved only once the user has
/// decided to go.
fn decide(asks: bool, ask: impl FnOnce() -> bool, save: impl FnOnce()) -> Leave {
    if !asks {
        return Leave::Free;
    }
    if !ask() {
        return Leave::Stay;
    }
    save();
    Leave::Confirmed
}

fn open_question(n: &LeaveStrings) -> Question<'_> {
    Question {
        title: &n.open_title,
        body: &n.open_body,
        keep: &n.keep,
        go: &n.open_confirm,
    }
}

fn quit_question(n: &LeaveStrings) -> Question<'_> {
    Question {
        title: &n.quit_title,
        body: &n.quit_body,
        keep: &n.keep,
        go: &n.quit_confirm,
    }
}

fn is_quitting(app: &AppHandle) -> bool {
    app.try_state::<AppState>()
        .is_some_and(|st| st.quitting.load(Ordering::SeqCst))
}

fn log_line(app: &AppHandle, line: &str) {
    if let Some(st) = app.try_state::<AppState>() {
        st.log.line(line);
    }
}

fn may_leave(
    app: &AppHandle,
    asks: fn(AtStake) -> bool,
    question: fn(&LeaveStrings) -> Question<'_>,
    save: impl FnOnce(),
    _asking: MutexGuard<'_, ()>,
) -> Leave {
    decide(
        asks(app::at_stake(app)),
        || {
            log_line(app, "leaving would lose work on the page: asking first");
            let n = app
                .try_state::<AppState>()
                .map_or_else(NativeStrings::english, |st| {
                    st.native.lock().unwrap().clone()
                });
            // The window can be minimized or hidden, and the dialog with it.
            app::bring_window_forward(app);
            reset_dialog::ask(app, &question(&n.leave))
        },
        save,
    )
}

/// Whether opened files may replace the page. Blocks on the page and maybe on
/// the dialog, so never call it on the UI thread. Waits for a quit dialog
/// that is already up.
pub fn may_leave_for_open(app: &AppHandle) -> Leave {
    let asking = ASKING.lock().unwrap_or_else(PoisonError::into_inner);
    if is_quitting(app) {
        return Leave::Stay;
    }
    may_leave(
        app,
        open_asks,
        open_question,
        || {
            save_editor_copy(app);
        },
        asking,
    )
}

/// A quit loses the page's edits and nothing else worth a question.
fn quit_asks(stake: AtStake) -> bool {
    stake == AtStake::Editor
}

/// An opened file also takes the place of files waiting on a tool page.
fn open_asks(stake: AtStake) -> bool {
    stake != AtStake::Nothing
}

/// The user's own ways to quit: the menu, Cmd+Q, Ctrl+Q, closing the window
/// and Dock > Quit. A signal, a logout and an update don't come through here.
pub fn quit_asking_first(app: &AppHandle) {
    // The bundled page, or a page still loading, holds nothing.
    if is_quitting(app) || !app::app_page_loaded() {
        app::begin_quit(app);
        return;
    }
    let worker = app.clone();
    let spawned = std::thread::Builder::new()
        .name("quit-ask".into())
        .spawn(move || {
            let asking = match ASKING.try_lock() {
                Ok(asking) => asking,
                Err(std::sync::TryLockError::Poisoned(e)) => e.into_inner(),
                // A dialog is already up and waiting for an answer.
                Err(std::sync::TryLockError::WouldBlock) => return,
            };
            // The quit worker saves the editor's copy, whoever asked for the quit.
            if may_leave(&worker, quit_asks, quit_question, || (), asking) != Leave::Stay {
                app::begin_quit(&worker);
            }
        });
    if spawned.is_err() {
        app::begin_quit(app);
    }
}

/// js/save-editor.js called with the time the save has to be newer than.
fn save_editor_script(since: u128) -> String {
    let body = include_str!("js/save-editor.js").trim_end();
    format!("({}\n)({since})", body.trim_end_matches(';'))
}

/// Has the editor write its recovery copy just before its page goes away, and
/// waits for proof. True when it did, or when there was nothing to write.
/// Never call it on the UI thread.
pub fn save_editor_copy(app: &AppHandle) -> bool {
    if !app::app_page_loaded() {
        return true;
    }
    let saved = write_editor_copy(app);
    if !saved {
        log_line(app, "could not confirm the editor saved its recovery copy");
    }
    saved
}

fn write_editor_copy(app: &AppHandle) -> bool {
    let Some(window) = app.get_webview_window("main") else {
        return false;
    };
    let since = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |t| t.as_millis());
    let script = save_editor_script(since);
    let deadline = Instant::now() + SAVE_WAIT;
    while Instant::now() < deadline {
        match app::page_answer(&window, &script, SAVE_ANSWER_WAIT).as_deref() {
            Some("\"saved\"" | "\"clean\"") => return true,
            Some("\"pending\"") | None => {}
            Some(_) => return false,
        }
        std::thread::sleep(SAVE_POLL);
    }
    false
}

/// Takes the window to `target` after the user agreed to lose the page,
/// without the page's own leave prompt asking a second time. Returns once the
/// page is gone; navigates directly if the page is too stuck to run a script.
pub fn leave_for(window: &WebviewWindow, target: &Url) {
    let from = window.url().ok().map(|u| u.path().to_string());
    if window
        .eval(webview::open_without_prompt_script(target))
        .is_ok()
    {
        let deadline = Instant::now() + LEAVE_WAIT;
        while Instant::now() < deadline {
            if window.url().ok().map(|u| u.path().to_string()) != from {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    let _ = window.navigate(target.clone());
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn nothing_at_stake_means_no_question() {
        let leave = decide(false, || panic!("asked"), || panic!("saved"));
        assert_eq!(leave, Leave::Free);
    }

    #[test]
    fn only_a_yes_saves_and_leaves() {
        let leave = decide(true, || false, || panic!("saved"));
        assert_eq!(leave, Leave::Stay);

        let saved = Cell::new(false);
        let leave = decide(true, || true, || saved.set(true));
        assert_eq!(leave, Leave::Confirmed);
        assert!(saved.get());
    }

    #[test]
    fn quitting_asks_about_the_editor_only() {
        let asks = |answer, on_editor| {
            let stake = AtStake::from_answer(answer, on_editor);
            (quit_asks(stake), open_asks(stake))
        };
        assert_eq!(asks(Some("\"editor\""), true), (true, true));
        // A finished or running job, an untouched page, an unedited editor.
        assert_eq!(asks(Some("\"none\""), false), (false, false));
        assert_eq!(asks(Some("\"none\""), true), (false, false));
        // Files that haven't run are lost when another file opens over them.
        assert_eq!(asks(Some("\"files\""), false), (false, true));
        // No answer: the worst that page could lose.
        for odd in [None, Some("\"unknown\""), Some("null")] {
            assert_eq!(asks(odd, true), (true, true), "{odd:?}");
            assert_eq!(asks(odd, false), (false, true), "{odd:?}");
        }
    }

    #[test]
    fn the_save_script_is_called_with_the_time() {
        let script = save_editor_script(1234);
        // An arrow function can only be called in parentheses.
        assert!(script.starts_with("(//"), "{script}");
        assert!(script.ends_with("}\n)(1234)"), "{script}");
    }

    #[test]
    fn both_questions_keep_the_page_by_default() {
        let n = LeaveStrings::english();
        for q in [open_question(&n), quit_question(&n)] {
            assert_eq!(q.keep, n.keep);
            assert_ne!(q.keep, q.go);
        }
    }

    /// Every way the user has to quit asks first. What the OS decides doesn't,
    /// and nothing stops the runtime before the editor's copy is written.
    #[test]
    fn every_way_out_is_covered() {
        let app = include_str!("app.rs");
        let body = |name: &str| {
            let start = app.find(&format!("\n{name}(")).expect(name);
            let end = app[start..].find("\n}\n").unwrap();
            &app[start..start + end]
        };
        let handlers = app.split("\nmod tests {").next().unwrap();
        // The menu, the close item, ExitRequested, CloseRequested and macOS's
        // Apple event quit.
        assert_eq!(
            handlers.matches("leave_guard::quit_asking_first(").count(),
            5
        );
        assert!(include_str!("menu.rs").contains("leave_guard::quit_asking_first(&app)"));

        let signals = body("fn watch_signals");
        assert!(signals.contains("begin_quit(&app)") && !signals.contains("asking_first"));

        for name in ["fn run_quit_worker", "fn stop_for_update"] {
            let code = body(name);
            let save = code.find("leave_guard::save_editor_copy(").expect(name);
            assert!(
                save < code.find("supervisor::request_quit(").unwrap(),
                "{name}"
            );
        }
        assert!(body("fn runtime_busy").contains("at_stake(app) == AtStake::Editor"));
    }
}
