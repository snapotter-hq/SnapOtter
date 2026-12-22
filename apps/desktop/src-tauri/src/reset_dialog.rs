//! The shell's own yes-or-no dialogs: the Remove SnapOtter Data confirmation,
//! and leaving a page that holds work (leave_guard.rs). They don't use
//! tauri-plugin-dialog: the plugin reports a dismissal (Esc, the close
//! button, Alt+F4) or a failed dialog as the second button's label, so with
//! Cancel first, dismissing it would confirm. Here the safe button stays the
//! default Return action and only a click on the other one is a yes.

use std::sync::mpsc;

use tauri::{AppHandle, Manager};

use crate::commands::NativeStrings;

pub struct Question<'a> {
    pub title: &'a str,
    pub body: &'a str,
    /// The safe button: the default, and what a dismissal means.
    pub keep: &'a str,
    pub go: &'a str,
}

fn reset_question(n: &NativeStrings) -> Question<'_> {
    Question {
        title: &n.reset.title,
        body: &n.reset.body,
        keep: &n.reset.cancel,
        go: &n.reset.confirm,
    }
}

pub fn confirm(app: &AppHandle, n: &NativeStrings) -> bool {
    ask(app, &reset_question(n))
}

/// Shows the dialog and waits for the answer, so never call it on the UI
/// thread. Anything but the `go` button is a no.
pub fn ask(app: &AppHandle, q: &Question<'_>) -> bool {
    let (tx, rx) = mpsc::channel();
    let handle = app.clone();
    let [title, body, keep, go] = [q.title, q.body, q.keep, q.go].map(str::to_owned);
    if app
        .run_on_main_thread(move || {
            let q = Question {
                title: &title,
                body: &body,
                keep: &keep,
                go: &go,
            };
            native::show(&handle, &q, tx)
        })
        .is_err()
    {
        return false;
    }
    // A dialog that goes away without an answer drops the sender.
    rx.recv().is_ok_and(|answer| native::confirmed(&answer, q))
}

#[cfg(not(target_os = "linux"))]
mod native {
    use rfd::{AsyncMessageDialog, MessageButtons, MessageDialogResult, MessageLevel};

    use super::*;

    pub fn buttons(q: &Question<'_>) -> MessageButtons {
        MessageButtons::OkCancelCustom(q.keep.to_owned(), q.go.to_owned())
    }

    /// rfd reports a button as its label and a dismissal or failure as
    /// `Cancel`. Equal labels can't be told apart, so they never confirm.
    pub fn confirmed(answer: &MessageDialogResult, q: &Question<'_>) -> bool {
        q.go != q.keep && matches!(answer, MessageDialogResult::Custom(label) if *label == q.go)
    }

    pub fn show(app: &AppHandle, q: &Question<'_>, tx: mpsc::Sender<MessageDialogResult>) {
        let mut dialog = AsyncMessageDialog::new()
            .set_level(MessageLevel::Warning)
            .set_title(q.title)
            .set_description(q.body)
            .set_buttons(buttons(q));
        if let Some(w) = app.get_webview_window("main") {
            dialog = dialog.set_parent(&w);
        }
        let answer = dialog.show();
        tauri::async_runtime::spawn(async move {
            let _ = tx.send(answer.await);
        });
    }
}

/// rfd's non-blocking GTK dialog can't tell a dismissal from the second
/// button, and its blocking one would stall the app's event loop.
#[cfg(target_os = "linux")]
mod native {
    use gtk::prelude::*;
    use gtk::{ButtonsType, DialogFlags, MessageDialog, MessageType, ResponseType};

    use super::*;

    const CONFIRM: ResponseType = ResponseType::Other(1);

    pub fn buttons<'a>(q: &Question<'a>) -> [(&'a str, ResponseType); 2] {
        [(q.keep, ResponseType::Cancel), (q.go, CONFIRM)]
    }

    pub fn confirmed(answer: &ResponseType, _: &Question<'_>) -> bool {
        *answer == CONFIRM
    }

    pub fn show(app: &AppHandle, q: &Question<'_>, tx: mpsc::Sender<ResponseType>) {
        let parent = app
            .get_webview_window("main")
            .and_then(|w| w.gtk_window().ok());
        let dialog = MessageDialog::new(
            parent.as_ref(),
            DialogFlags::MODAL | DialogFlags::DESTROY_WITH_PARENT,
            MessageType::Warning,
            ButtonsType::None,
            q.title,
        );
        dialog.set_title(q.title);
        dialog.set_secondary_text(Some(q.body));
        for (label, response) in buttons(q) {
            dialog.add_button(label, response);
        }
        dialog.set_default_response(ResponseType::Cancel);
        dialog.connect_response(move |dialog, response| {
            let _ = tx.send(response);
            // SAFETY: on the GTK thread, and the dialog isn't used again.
            unsafe { dialog.destroy() };
        });
        dialog.show_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What rfd 0.17.2 returns on Windows and macOS: a button is its label,
    /// and Esc, the close button or a failed dialog is `Cancel`.
    #[cfg(not(target_os = "linux"))]
    #[test]
    fn only_the_confirm_button_deletes() {
        use rfd::{MessageButtons, MessageDialogResult};

        let mut n = NativeStrings::english();
        let MessageButtons::OkCancelCustom(first, second) = native::buttons(&reset_question(&n))
        else {
            panic!("unexpected buttons");
        };
        assert_eq!(first, n.reset.cancel, "the first button is the default");
        assert!(native::confirmed(
            &MessageDialogResult::Custom(second),
            &reset_question(&n)
        ));
        for answer in [
            MessageDialogResult::Cancel,
            MessageDialogResult::Ok,
            MessageDialogResult::Yes,
            MessageDialogResult::No,
            MessageDialogResult::Custom(first),
            MessageDialogResult::Custom(String::new()),
        ] {
            assert!(
                !native::confirmed(&answer, &reset_question(&n)),
                "{answer:?}"
            );
        }

        n.reset.confirm = n.reset.cancel.clone();
        let same = MessageDialogResult::Custom(n.reset.cancel.clone());
        assert!(!native::confirmed(&same, &reset_question(&n)));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn only_the_confirm_button_deletes() {
        use gtk::ResponseType;

        let n = NativeStrings::english();
        let [(first, cancel), (second, confirm)] = native::buttons(&reset_question(&n));
        assert_eq!(first, n.reset.cancel);
        assert_eq!(second, n.reset.confirm);
        assert!(native::confirmed(&confirm, &reset_question(&n)));
        for answer in [
            cancel,
            // Esc and the close button.
            ResponseType::DeleteEvent,
            ResponseType::None,
            ResponseType::Ok,
            ResponseType::Yes,
            ResponseType::Accept,
            ResponseType::Other(0),
        ] {
            assert!(
                !native::confirmed(&answer, &reset_question(&n)),
                "{answer:?}"
            );
        }
    }
}
