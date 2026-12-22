//! What the update card says about the engine half of an update, and what its
//! buttons do. The card itself is update_pill.rs's; the statuses come from
//! `supervisor/engine.rs`.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Manager};

use crate::commands::NativeStrings;
use crate::engine_update::EngineStatus;
use crate::supervisor::Command;
use crate::update_pill::{Action, Card, Click, Progress, Source, UpdatePill};
use crate::updater::{card_size, confirm_restart};

const DOWNLOADING: &str = "engine_downloading";
const INSTALLING: &str = "engine_installing";
const READY: &str = "engine_ready";
const NO_SPACE: &str = "engine_no_space";
const FAILED: &str = "engine_failed";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Press {
    /// Restart into the installed engine, once running work is out of the way.
    Finish,
    Retry,
    /// Later on work that carries on: no more progress, but its result shows.
    Quiet,
    Dismiss,
}

fn press(click: Click) -> Press {
    match (click.action, click.kind) {
        (Action::Primary, READY) => Press::Finish,
        (Action::Primary, _) => Press::Retry,
        (Action::Later, DOWNLOADING | INSTALLING) => Press::Quiet,
        (Action::Later, _) => Press::Dismiss,
    }
}

fn kind(s: &EngineStatus) -> Option<&'static str> {
    Some(match s {
        EngineStatus::Idle => return None,
        EngineStatus::Downloading { .. } => DOWNLOADING,
        EngineStatus::Installing { .. } => INSTALLING,
        EngineStatus::Ready { .. } => READY,
        EngineStatus::NoSpace { .. } => NO_SPACE,
        EngineStatus::Failed { .. } => FAILED,
    })
}

fn card(s: &EngineStatus, n: &NativeStrings) -> Card {
    let later = Some(n.update.later.clone());
    match s {
        EngineStatus::Idle => Card::default(),
        EngineStatus::Downloading { done, total, .. } => Card {
            title: n.update.downloading.clone(),
            detail: Some(
                n.update
                    .progress
                    .replace("{done}", &card_size(n, *done.min(total)))
                    .replace("{total}", &card_size(n, *total)),
            ),
            progress: Progress::Value(*done.min(total) as f64 / (*total).max(1) as f64),
            later,
            ..Card::default()
        },
        EngineStatus::Installing { .. } => Card {
            title: n.update.installing.clone(),
            progress: Progress::Busy,
            later,
            ..Card::default()
        },
        EngineStatus::Ready { .. } => Card {
            title: n.update.engine_ready_title.clone(),
            detail: Some(n.update.engine_ready_body.clone()),
            primary: Some(n.update.restart_to_update.clone()),
            later,
            ..Card::default()
        },
        EngineStatus::NoSpace { needed, free } => Card {
            title: n.update.engine_no_space_title.clone(),
            detail: Some(
                n.update
                    .engine_no_space_body
                    .replace("{needed}", &card_size(n, *needed))
                    .replace("{free}", &card_size(n, *free)),
            ),
            primary: Some(n.update.retry.clone()),
            later,
            ..Card::default()
        },
        EngineStatus::Failed { .. } => Card {
            title: n.update.engine_failed_title.clone(),
            detail: Some(n.update.engine_failed_body.clone()),
            primary: Some(n.update.retry.clone()),
            later,
            ..Card::default()
        },
    }
}

/// Shows the statuses and turns presses into supervisor commands.
pub struct EnginePill {
    app: AppHandle,
    quiet: Arc<AtomicBool>,
}

impl EnginePill {
    pub fn new(
        app: AppHandle,
        tx: Sender<Command>,
        busy: impl Fn(&AppHandle) -> Result<bool, String> + Send + Sync + 'static,
    ) -> Self {
        let quiet = Arc::new(AtomicBool::new(false));
        let (clicks, on_quiet) = (Mutex::new(tx), quiet.clone());
        let (handle, busy) = (app.clone(), Arc::new(busy));
        app.state::<UpdatePill>()
            .on_click(Source::Engine, move |click| {
                let send = |cmd| {
                    let _ = clicks.lock().unwrap().send(cmd);
                };
                match press(click) {
                    Press::Quiet => {
                        on_quiet.store(true, Ordering::SeqCst);
                        handle.state::<UpdatePill>().hide(&handle, Source::Engine);
                    }
                    Press::Dismiss => send(Command::DismissEngineNotice),
                    Press::Retry => send(Command::RetryEngineUpdate),
                    Press::Finish => {
                        let (app, busy) = (handle.clone(), busy.clone());
                        let tx = clicks.lock().unwrap().clone();
                        // Asks the runtime and maybe the user, so not here on
                        // the main thread.
                        std::thread::spawn(move || {
                            if confirm_restart(&app, &busy(&app)) {
                                let _ = tx.send(Command::FinishEngineUpdate);
                            } else {
                                // Its buttons went dead with the press.
                                app.state::<UpdatePill>().draw(&app);
                            }
                        });
                    }
                }
            });
        Self { app, quiet }
    }

    pub fn show(&self, s: &EngineStatus) {
        let pill = self.app.state::<UpdatePill>();
        let working = matches!(
            s,
            EngineStatus::Downloading { .. } | EngineStatus::Installing { .. }
        );
        if !working {
            self.quiet.store(false, Ordering::SeqCst);
        }
        match kind(s) {
            Some(kind) if !(working && self.quiet.load(Ordering::SeqCst)) => {
                let s = s.clone();
                pill.show(&self.app, Source::Engine, kind, move |n| card(&s, n));
            }
            _ => pill.hide(&self.app, Source::Engine),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all() -> Vec<EngineStatus> {
        let version = "2.4.1-r1".to_string();
        vec![
            EngineStatus::Downloading {
                version: version.clone(),
                done: 700_000_000,
                total: 2_800_000_000,
            },
            EngineStatus::Installing {
                version: version.clone(),
            },
            EngineStatus::Ready {
                version: version.clone(),
            },
            EngineStatus::NoSpace {
                needed: 9_600_000_000,
                free: 3_000_000_000,
            },
            EngineStatus::Failed { version },
        ]
    }

    #[test]
    fn every_card_can_be_put_away_and_leaves_no_placeholder() {
        let n = NativeStrings::english();
        for s in all() {
            let c = card(&s, &n);
            assert!(!c.title.is_empty(), "{s:?}");
            assert!(c.later.is_some(), "{s:?}");
            assert!(!c.detail.unwrap_or_default().contains('{'), "{s:?}");
        }
        assert_eq!(kind(&EngineStatus::Idle), None);
    }

    #[test]
    fn progress_and_room_are_given_in_figures() {
        let n = NativeStrings::english();
        let c = card(&all()[0], &n);
        assert_eq!(c.detail.as_deref(), Some("700 MB of 2.8 GB"));
        assert_eq!(c.progress, Progress::Value(0.25));
        let c = card(&all()[3], &n);
        let detail = c.detail.unwrap();
        assert!(
            detail.contains("9.6 GB") && detail.contains("3.0 GB"),
            "{detail}"
        );
        let empty = EngineStatus::Downloading {
            version: "2.4.1-r1".into(),
            done: 0,
            total: 0,
        };
        assert_eq!(card(&empty, &n).progress, Progress::Value(0.0));
    }

    #[test]
    fn a_press_means_what_its_card_said() {
        let on = |action, kind| press(Click { action, kind });
        assert_eq!(on(Action::Primary, READY), Press::Finish);
        assert_eq!(on(Action::Primary, FAILED), Press::Retry);
        assert_eq!(on(Action::Primary, NO_SPACE), Press::Retry);
        assert_eq!(on(Action::Later, DOWNLOADING), Press::Quiet);
        assert_eq!(on(Action::Later, INSTALLING), Press::Quiet);
        assert_eq!(on(Action::Later, READY), Press::Dismiss);
        assert_eq!(on(Action::Later, FAILED), Press::Dismiss);
    }
}
