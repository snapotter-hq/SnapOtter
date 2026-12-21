//! Who owns the clean stop and who answers a pending AppKit termination.
//!
//! Quit and update use the same clean stop, but only Quit exits through
//! `app.exit(0)`. On macOS an Apple event quit waits for
//! `replyToApplicationShouldTerminate:` through this state machine, so a
//! termination request only asks AppKit to wait when a responder is guaranteed
//! to run.

use std::sync::Mutex;

/// Which path started the clean stop. Once set it stays until that path
/// finishes, so a second quit request cannot start a second worker.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StopOwner {
    Quit,
    Update,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Start {
    Started,
    AlreadyStopping,
}

/// What an Apple event quit should tell AppKit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Termination {
    /// Nothing is stopping yet; the caller starts the quit worker.
    StartQuit,
    /// A quit or update path owns the stop and will answer AppKit.
    Wait,
    /// No responder is available (already finished, or the state is unusable);
    /// AppKit should terminate at once rather than wait forever.
    Now,
}

/// How a quit worker finishes after the clean stop returned.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum QuitFinish {
    /// Normal quit: exit the process after the stop.
    Exit,
    /// An Apple event quit is waiting: reply to AppKit instead.
    Reply,
}

/// What the updater does after the runtime has stopped, before installing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UpdateStop {
    /// No Apple event is waiting; install the update and restart.
    ContinueUpdate,
    /// An Apple event is waiting; answer it and skip the install.
    ReplyAndAbort,
}

/// What the updater does after installing, before restarting.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UpdateRestart {
    /// No Apple event is waiting; relaunch into the new version.
    Relaunch,
    /// An Apple event is waiting; answer it and let AppKit terminate.
    ReplyAndWait,
}

#[derive(Default)]
struct State {
    owner: Option<StopOwner>,
    terminate_pending: bool,
    done: bool,
}

#[derive(Default)]
pub struct QuitFlow {
    state: Mutex<State>,
}

impl QuitFlow {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        // The guarded state has no fallible code under the lock, so a poison
        // could only come from a panic elsewhere. Recovering keeps a quit from
        // hanging on a poisoned mutex.
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn start(&self, owner: StopOwner) -> Start {
        let mut s = self.lock();
        if s.owner.is_some() || s.done {
            return Start::AlreadyStopping;
        }
        s.owner = Some(owner);
        Start::Started
    }

    /// Called from the Apple event callback. Returns `StartQuit` only after
    /// claiming the quit owner, so the caller must start the worker; `Wait`
    /// means the existing owner will answer through one of the finish methods.
    pub fn request_termination(&self) -> Termination {
        let mut s = self.lock();
        if s.done {
            return Termination::Now;
        }
        if let Some(_owner) = s.owner {
            s.terminate_pending = true;
            return Termination::Wait;
        }
        s.owner = Some(StopOwner::Quit);
        s.terminate_pending = true;
        Termination::StartQuit
    }

    pub fn pending(&self) -> bool {
        self.lock().terminate_pending
    }

    pub fn finish_quit(&self) -> QuitFinish {
        let mut s = self.lock();
        s.owner = None;
        s.done = true;
        if std::mem::take(&mut s.terminate_pending) {
            QuitFinish::Reply
        } else {
            QuitFinish::Exit
        }
    }

    pub fn finish_update_stop(&self) -> UpdateStop {
        let mut s = self.lock();
        if std::mem::take(&mut s.terminate_pending) {
            s.owner = None;
            s.done = true;
            UpdateStop::ReplyAndAbort
        } else {
            UpdateStop::ContinueUpdate
        }
    }

    pub fn finish_update_restart(&self) -> UpdateRestart {
        let mut s = self.lock();
        s.owner = None;
        s.done = true;
        if std::mem::take(&mut s.terminate_pending) {
            UpdateRestart::ReplyAndWait
        } else {
            UpdateRestart::Relaunch
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_quit_worker_answers_a_pending_apple_event_and_exits_otherwise() {
        let flow = QuitFlow::new();
        assert_eq!(flow.start(StopOwner::Quit), Start::Started);
        assert_eq!(flow.finish_quit(), QuitFinish::Exit);

        let flow = QuitFlow::new();
        assert_eq!(flow.start(StopOwner::Quit), Start::Started);
        assert_eq!(flow.request_termination(), Termination::Wait);
        assert_eq!(flow.finish_quit(), QuitFinish::Reply);
        assert_eq!(flow.request_termination(), Termination::Now);
    }

    #[test]
    fn an_idle_apple_event_claims_the_quit_and_starts_a_worker() {
        let flow = QuitFlow::new();
        assert_eq!(flow.request_termination(), Termination::StartQuit);
        assert_eq!(flow.start(StopOwner::Quit), Start::AlreadyStopping);
        assert_eq!(flow.request_termination(), Termination::Wait);
        assert_eq!(flow.finish_quit(), QuitFinish::Reply);
        assert_eq!(flow.request_termination(), Termination::Now);
    }

    #[test]
    fn an_apple_event_during_an_update_stop_answers_and_skips_the_install() {
        let flow = QuitFlow::new();
        assert_eq!(flow.start(StopOwner::Update), Start::Started);
        assert_eq!(flow.request_termination(), Termination::Wait);
        assert_eq!(flow.finish_update_stop(), UpdateStop::ReplyAndAbort);
        assert_eq!(flow.request_termination(), Termination::Now);
    }

    #[test]
    fn an_update_stop_without_an_apple_event_continues_and_an_apple_event_before_relaunch_waits() {
        let flow = QuitFlow::new();
        assert_eq!(flow.start(StopOwner::Update), Start::Started);
        assert_eq!(flow.finish_update_stop(), UpdateStop::ContinueUpdate);
        assert_eq!(flow.request_termination(), Termination::Wait);
        assert_eq!(flow.finish_update_restart(), UpdateRestart::ReplyAndWait);
        assert_eq!(flow.request_termination(), Termination::Now);
    }

    #[test]
    fn an_update_restart_without_an_apple_event_relaunches() {
        let flow = QuitFlow::new();
        assert_eq!(flow.start(StopOwner::Update), Start::Started);
        assert_eq!(flow.finish_update_stop(), UpdateStop::ContinueUpdate);
        assert_eq!(flow.finish_update_restart(), UpdateRestart::Relaunch);
    }

    #[test]
    fn an_apple_event_after_the_restart_is_claimed_terminates_now() {
        let flow = QuitFlow::new();
        assert_eq!(flow.start(StopOwner::Update), Start::Started);
        assert_eq!(flow.finish_update_stop(), UpdateStop::ContinueUpdate);
        // The updater claims the terminal state before an install-failure
        // dialog. A quit arriving while the dialog is open must get
        // NSTerminateNow rather than wait on a reply behind the modal.
        assert_eq!(flow.finish_update_restart(), UpdateRestart::Relaunch);
        assert!(!flow.pending());
        assert_eq!(flow.request_termination(), Termination::Now);
    }

    #[test]
    fn a_pending_apple_event_is_consumed_before_the_restart_reply_is_queued() {
        let flow = QuitFlow::new();
        assert_eq!(flow.start(StopOwner::Update), Start::Started);
        assert_eq!(flow.finish_update_stop(), UpdateStop::ContinueUpdate);
        assert_eq!(flow.request_termination(), Termination::Wait);
        assert_eq!(flow.finish_update_restart(), UpdateRestart::ReplyAndWait);
        assert!(!flow.pending());
        assert_eq!(flow.request_termination(), Termination::Now);
    }

    #[test]
    fn a_second_quit_or_update_does_not_take_over_the_stop() {
        for owner in [StopOwner::Quit, StopOwner::Update] {
            let flow = QuitFlow::new();
            assert_eq!(flow.start(owner), Start::Started);
            assert_eq!(flow.start(StopOwner::Quit), Start::AlreadyStopping);
            assert_eq!(flow.start(StopOwner::Update), Start::AlreadyStopping);
        }
    }
}
