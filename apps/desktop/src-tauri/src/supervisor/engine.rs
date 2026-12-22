//! The supervisor's side of an engine update: which engine to boot, the
//! background work while one runs, and the switch with its rollback.
//! engine_update.rs has the order of steps that keeps the data safe.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use super::{Launch, Supervisor};
use crate::backend::BackendError;
use crate::config;
use crate::engine_update::{
    lower_priority, newer, EngineStatus, EngineUpdate, Fetched, Job, FIRST_PG_MAJOR, MAX_ATTEMPTS,
};
use crate::preflight;
use crate::state::{FailedStage, ShellState};
use crate::telemetry::TelemetryEvent;

/// How long Quit waits for the background thread. Cancelling a download or an
/// unpack takes one poll; removing a tree can't be cancelled, and is finished
/// by the next cleanup if the exit cuts it off.
const QUIT_JOIN: Duration = Duration::from_secs(5);

pub(super) enum Message {
    Status(EngineStatus),
    Fetched(Fetched),
    Cleaned(Result<(), BackendError>),
}

pub(super) struct Worker {
    cancel: Arc<AtomicBool>,
    rx: Receiver<Message>,
    thread: JoinHandle<()>,
}

impl Supervisor {
    /// The installed engine this shell can boot. It is usually the target;
    /// it's an older one while an update is pending, and a newer one after
    /// the user went back to an older shell.
    pub(super) fn active_runtime(&self) -> Option<String> {
        let v = self.cfg.installed_runtime.as_ref()?;
        if let Some(oldest) = &self.oldest_runtime {
            if newer(oldest, v) {
                self.log(&format!(
                    "engine {v} is older than {oldest}, the oldest this shell runs"
                ));
                return None;
            }
        }
        self.is_installed(v).then(|| v.clone())
    }

    fn is_installed(&self, version: &str) -> bool {
        self.backend
            .installed_runtimes()
            .map(|all| all.iter().any(|v| v == version))
            .unwrap_or(false)
    }

    /// The Postgres major of the data on disk, or None when there is none.
    pub(super) fn data_pg_major(&self) -> Option<u32> {
        self.cfg.data_pg_major.or_else(|| {
            self.cfg
                .installed_runtime
                .is_some()
                .then_some(FIRST_PG_MAJOR)
        })
    }

    /// Whether installing the target moves existing data to another engine.
    pub(super) fn is_switch(&self) -> bool {
        self.cfg
            .installed_runtime
            .as_ref()
            .is_some_and(|v| *v != self.target)
    }

    /// Boots what is installed: finishes a switch that was cut off, starts
    /// one that is ready, or boots the engine in use. False when nothing
    /// installed can boot, so the caller has to install.
    pub(super) fn boot_installed(&mut self, trigger: &'static str) -> bool {
        if let Err(e) = self.stop_runtime() {
            self.fail(FailedStage::VmBoot, "runtime_stop_failed", &e.to_string());
            return true;
        }
        if !self.recover_switch() {
            return true;
        }
        if let Some(EngineUpdate::Staged { to, .. }) = &self.cfg.engine_update {
            if *to == self.target && self.is_switch() && self.is_installed(to) {
                self.switch(trigger);
                return true;
            }
            self.log(&format!("engine update: dropping the staged {to}"));
            self.cfg.engine_update = None;
            self.save_cfg();
        }
        let Some(active) = self.active_runtime() else {
            return false;
        };
        self.boot(&active, false, trigger);
        true
    }

    /// Puts the data back after a switch that never finished. False when
    /// that failed: its card is up, and Retry comes back here.
    pub(super) fn recover_switch(&mut self) -> bool {
        let Some(EngineUpdate::Switching {
            to,
            pg_major,
            attempts,
            ..
        }) = self.cfg.engine_update.clone()
        else {
            return true;
        };
        self.log(&format!(
            "engine update: the switch to {to} didn't finish; putting the data back"
        ));
        self.set(ShellState::Updating);
        if let Err(e) = self.backend.restore_data() {
            self.fail(FailedStage::VmBoot, "rollback_failed", &e.to_string());
            return false;
        }
        if attempts < MAX_ATTEMPTS {
            self.cfg.engine_update = Some(EngineUpdate::Staged {
                to,
                pg_major,
                attempts,
            });
            self.save_cfg();
        } else {
            self.give_up(&to);
        }
        true
    }

    /// Records that `version` doesn't work here. The data is already back.
    fn give_up(&mut self, version: &str) {
        self.cfg.engine_update = Some(EngineUpdate::Failed {
            version: version.to_string(),
            told: false,
        });
        self.save_cfg();
        self.report_update("install_failed", version);
        self.tell(EngineStatus::Failed {
            version: version.to_string(),
        });
    }

    fn report_update(&self, action: &str, version: &str) {
        (self.hooks.telemetry)(TelemetryEvent::update_action(action, Some(version)));
    }

    fn tell(&self, s: EngineStatus) {
        (self.hooks.engine)(&s);
    }

    /// Saves shell.json for a step that must not go ahead unless the journal
    /// is on disk.
    fn save_journal(&self) -> bool {
        match config::save(&self.layout.shell_config(), &self.cfg) {
            Ok(()) => true,
            Err(e) => {
                self.log(&format!("engine update: saving shell.json failed: {e}"));
                false
            }
        }
    }

    /// Boots the engine in use after an update that didn't go through.
    fn boot_previous(&mut self, trigger: &'static str) {
        match self.active_runtime() {
            Some(v) => self.boot(&v, false, trigger),
            None => self.fail(FailedStage::VmBoot, "engine_update_failed", ""),
        }
    }

    /// Moves the data to the staged engine, or puts everything back. Every
    /// card that can come up before the copy (a permission, a busy port, a
    /// full disk) leaves the journal staged, so its button carries on here.
    pub(super) fn switch(&mut self, trigger: &'static str) {
        let (
            Some(EngineUpdate::Staged {
                to,
                pg_major,
                attempts,
            }),
            Some(from),
        ) = (
            self.cfg.engine_update.clone(),
            self.cfg.installed_runtime.clone(),
        )
        else {
            return;
        };
        if let Err(e) = self.stop_runtime() {
            return self.fail(FailedStage::VmBoot, "runtime_stop_failed", &e.to_string());
        }
        if !self.preconditions(trigger) {
            return;
        }
        let Some(ports) = self.plan_ports() else {
            return;
        };
        self.log(&format!("engine update: {from} to {to}"));
        self.set(ShellState::Updating);
        match self.copy_data() {
            Ok(None) => {}
            Ok(Some(no_space)) => {
                self.tell(no_space);
                return self.boot_previous(trigger);
            }
            Err(_) if self.stopping() => return,
            Err(e) => {
                self.log(&format!("engine update: copying the data failed: {e}"));
                if attempts + 1 < MAX_ATTEMPTS {
                    self.cfg.engine_update = Some(EngineUpdate::Staged {
                        to: to.clone(),
                        pg_major,
                        attempts: attempts + 1,
                    });
                    self.save_cfg();
                } else {
                    self.give_up(&to);
                }
                return self.boot_previous(trigger);
            }
        }
        let switching = |attempts| {
            Some(EngineUpdate::Switching {
                from: from.clone(),
                to: to.clone(),
                pg_major,
                attempts,
            })
        };
        let staged = self.cfg.engine_update.clone();
        self.cfg.engine_update = switching(attempts + 1);
        if !self.save_journal() {
            self.cfg.engine_update = staged;
            if let Err(e) = self.backend.discard_backup() {
                self.log(&format!("discard_backup: {e}"));
            }
            return self.boot_previous(trigger);
        }
        self.report_update("install_started", &to);

        let timeout = self.backend.boot_timeout().max(self.switch_boot_timeout);
        match self.launch(&to, ports, timeout) {
            Launch::Ready(running) => {
                let before = self.cfg.clone();
                self.cfg.installed_runtime = Some(to.clone());
                self.cfg.data_pg_major = Some(pg_major);
                self.cfg.engine_update = Some(EngineUpdate::Cleanup { old: from.clone() });
                if !self.save_journal() {
                    self.cfg = before;
                    self.handle = Some(running.handle);
                    return self.roll_back(&to, switching(MAX_ATTEMPTS), trigger);
                }
                self.log(&format!("engine update: now on {to}"));
                self.report_update("install_completed", &to);
                self.tell(EngineStatus::Idle);
                self.enter_app(running);
            }
            // The quit or the reset is waiting; the next launch puts the data
            // back and starts over, which isn't the new engine's fault.
            Launch::Cancelled => {
                self.cfg.engine_update = switching(attempts);
                self.save_cfg();
            }
            Launch::Unusable(detail) if !self.is_installed(&to) => {
                self.log(&format!(
                    "engine update: {detail}; fetching the usual artifacts"
                ));
                if let Err(e) = self.backend.restore_data() {
                    return self.fail(FailedStage::VmBoot, "rollback_failed", &e.to_string());
                }
                self.cfg.engine_update = None;
                self.save_cfg();
                self.boot_previous(trigger);
            }
            Launch::Unusable(detail) => {
                self.log(&format!("engine update: {to} can't start: {detail}"));
                self.roll_back(&to, switching(MAX_ATTEMPTS), trigger);
            }
            Launch::Failed { code, detail, .. } => {
                self.log(&format!(
                    "engine update: {to} didn't start: {code}: {detail}"
                ));
                self.roll_back(&to, switching(MAX_ATTEMPTS), trigger);
            }
        }
    }

    /// The new engine is no good: `spent` goes into the journal first, so a
    /// kill halfway doesn't try it once more.
    fn roll_back(&mut self, to: &str, spent: Option<EngineUpdate>, trigger: &'static str) {
        self.cfg.engine_update = spent;
        self.save_cfg();
        if let Err(e) = self.stop_runtime() {
            return self.fail(FailedStage::VmBoot, "runtime_stop_failed", &e.to_string());
        }
        self.log(&format!("engine update: going back from {to}"));
        if self.recover_switch() {
            self.boot_previous(trigger);
        }
    }

    /// Copies the data, or says how much room it would need.
    fn copy_data(&mut self) -> Result<Option<EngineStatus>, BackendError> {
        let needed = self
            .backend
            .backup_bytes()?
            .saturating_add(preflight::HEADROOM_BYTES);
        let free = self.backend.free_disk_bytes()?;
        if free < needed {
            self.log(&format!("engine update: no room, {free} free of {needed}"));
            return Ok(Some(EngineStatus::NoSpace { needed, free }));
        }
        let (quit, reset) = (self.cancel.clone(), self.reset_cancel.clone());
        let started = Instant::now();
        let copied = self
            .backend
            .backup_data(&|| quit.load(Ordering::SeqCst) || reset.load(Ordering::SeqCst));
        match copied {
            Ok(()) => {
                self.log(&format!(
                    "engine update: data copied in {} ms",
                    started.elapsed().as_millis()
                ));
                Ok(None)
            }
            Err(e) if e.code == "disk_full" => Ok(Some(EngineStatus::NoSpace { needed, free })),
            Err(e) => Err(e),
        }
    }

    /// The window's "Restart to finish updating". The app has already asked
    /// about running work.
    pub(super) fn finish_engine_update(&mut self) {
        let staged = matches!(self.cfg.engine_update, Some(EngineUpdate::Staged { .. }));
        if !staged || !matches!(self.state, ShellState::Ready | ShellState::Paused) {
            return;
        }
        if self.state == ShellState::Ready {
            (self.hooks.leave_app)();
        }
        self.start_installed("upgrade");
    }

    pub(super) fn retry_engine_update(&mut self) {
        if matches!(self.cfg.engine_update, Some(EngineUpdate::Failed { .. })) {
            self.cfg.engine_update = None;
            self.save_cfg();
        }
        // There was no room for the data copy: the engine itself is ready.
        if let Some(EngineUpdate::Staged { to, .. }) = &self.cfg.engine_update {
            return self.tell(EngineStatus::Ready {
                version: to.clone(),
            });
        }
        self.next_fetch = Instant::now();
        self.tell(EngineStatus::Idle);
        self.start_worker();
    }

    pub(super) fn dismiss_engine_notice(&mut self) {
        if let Some(EngineUpdate::Failed { told, .. }) = &mut self.cfg.engine_update {
            *told = true;
            self.save_cfg();
        }
        self.tell(EngineStatus::Idle);
    }

    /// The notice for where the journal stands, when the app comes up.
    pub(super) fn tell_journal(&self) {
        if let Some(EngineUpdate::Failed {
            version,
            told: false,
        }) = &self.cfg.engine_update
        {
            self.tell(EngineStatus::Failed {
                version: version.clone(),
            });
        }
    }

    pub(super) fn worker_running(&self) -> bool {
        self.worker.is_some()
    }

    /// While Ready: hears from the background thread and starts the next one.
    pub(super) fn watch_engine(&mut self) {
        self.poll_worker();
        self.start_worker();
    }

    fn job(&self, active: String, cancel: Arc<AtomicBool>) -> Job {
        Job {
            backend: self.backend.clone(),
            source: self.source.clone(),
            downloads: self.layout.downloads(),
            to: self.target.clone(),
            active,
            data_pg_major: self.data_pg_major().unwrap_or(FIRST_PG_MAJOR),
            cancel: vec![self.cancel.clone(), self.reset_cancel.clone(), cancel],
        }
    }

    fn start_worker(&mut self) {
        if self.state != ShellState::Ready || self.worker.is_some() || self.stopping() {
            return;
        }
        let Some(active) = self.cfg.installed_runtime.clone() else {
            return;
        };
        let cleanup = std::mem::take(&mut self.cleanup_due);
        if !cleanup && !self.fetch_due(&active) {
            return;
        }
        let cancel = Arc::new(AtomicBool::new(false));
        let job = self.job(active, cancel.clone());
        let (tx, rx) = mpsc::channel();
        if !cleanup {
            self.log(&format!(
                "engine update: fetching {} in the background",
                self.target
            ));
            self.report_update("download_started", &self.target);
        }
        let spawned = std::thread::Builder::new()
            .name("engine-update".into())
            .spawn(move || {
                lower_priority();
                let _ = tx.send(if cleanup {
                    Message::Cleaned(job.cleanup())
                } else {
                    Message::Fetched(job.fetch(&|s| {
                        let _ = tx.send(Message::Status(s));
                    }))
                });
            });
        match spawned {
            Ok(thread) => self.worker = Some(Worker { cancel, rx, thread }),
            Err(e) => {
                self.log(&format!("engine update: no thread: {e}"));
                self.next_fetch = Instant::now() + self.engine_retry_every;
            }
        }
    }

    fn fetch_due(&self, active: &str) -> bool {
        newer(&self.target, active)
            && Instant::now() >= self.next_fetch
            && match &self.cfg.engine_update {
                Some(EngineUpdate::Staged { to, .. }) => *to != self.target,
                Some(EngineUpdate::Failed { version, .. }) => *version != self.target,
                Some(EngineUpdate::Switching { .. }) => false,
                Some(EngineUpdate::Cleanup { .. }) | None => true,
            }
    }

    fn poll_worker(&mut self) {
        let Some(w) = self.worker.take() else {
            return;
        };
        loop {
            match w.rx.try_recv() {
                Ok(Message::Status(s)) => self.tell(s),
                Ok(done) => {
                    let _ = w.thread.join();
                    return self.worker_done(done);
                }
                Err(TryRecvError::Empty) => {
                    self.worker = Some(w);
                    return;
                }
                // It panicked: the thread is gone without an answer.
                Err(TryRecvError::Disconnected) => {
                    let _ = w.thread.join();
                    return self.worker_done(Message::Fetched(Fetched::Failed {
                        code: "engine_worker_lost".into(),
                        detail: String::new(),
                    }));
                }
            }
        }
    }

    fn worker_done(&mut self, done: Message) {
        self.next_fetch = Instant::now() + self.engine_retry_every;
        let version = self.target.clone();
        match done {
            Message::Status(_) | Message::Fetched(Fetched::Cancelled) => {}
            Message::Fetched(Fetched::Staged { pg_major }) => {
                self.log(&format!(
                    "engine update: {version} is installed and waits for a restart"
                ));
                self.cfg.engine_update = Some(EngineUpdate::Staged {
                    to: version.clone(),
                    pg_major,
                    attempts: 0,
                });
                self.save_cfg();
                self.report_update("download_completed", &version);
                self.tell(EngineStatus::Ready { version });
            }
            Message::Fetched(Fetched::NoSpace { needed, free }) => {
                self.log(&format!("engine update: no room, {free} free of {needed}"));
                self.report_update("download_failed", &version);
                self.tell(EngineStatus::NoSpace { needed, free });
            }
            Message::Fetched(Fetched::PgMajor { found }) => {
                self.log(&format!(
                    "engine update: {version} has Postgres {found}, the data has {:?}; staying",
                    self.data_pg_major()
                ));
                self.report_update("download_failed", &version);
                self.tell(EngineStatus::Idle);
            }
            // Offline is normal; the engine in use carries on, so the window
            // says nothing and the next try is quiet too.
            Message::Fetched(Fetched::Failed { code, detail }) => {
                self.log(&format!(
                    "engine update: {code}: {detail}; trying again later"
                ));
                self.report_update("download_failed", &version);
                self.tell(EngineStatus::Idle);
            }
            Message::Cleaned(Ok(())) => {
                self.log("engine update: removed the previous engine and the data copy");
                if matches!(self.cfg.engine_update, Some(EngineUpdate::Cleanup { .. })) {
                    self.cfg.engine_update = None;
                    self.save_cfg();
                }
                self.next_fetch = Instant::now();
            }
            Message::Cleaned(Err(e)) => {
                self.log(&format!(
                    "engine update: cleaning up failed, next launch tries again: {e}"
                ));
                self.next_fetch = Instant::now();
            }
        }
    }

    /// Ends the background work before anything that stops, starts or removes
    /// a runtime. A download resumes from its `.part` later.
    pub(super) fn end_worker(&mut self, quitting: bool) {
        self.poll_worker();
        let Some(w) = self.worker.take() else {
            return;
        };
        w.cancel.store(true, Ordering::SeqCst);
        let deadline = Instant::now() + QUIT_JOIN;
        while quitting && !w.thread.is_finished() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        if quitting && !w.thread.is_finished() {
            self.log("engine update: leaving the background work unfinished");
            return;
        }
        let _ = w.thread.join();
        // It may have finished just before it saw the flag.
        while let Ok(m) = w.rx.try_recv() {
            if !matches!(m, Message::Status(_)) {
                self.worker_done(m);
                return;
            }
        }
        self.next_fetch = Instant::now();
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::sync::{Arc, Mutex};

    use super::super::tests::{quit, rig, rig_with_parts, wait_for, Rig, V};
    use super::super::{Command, Parts};
    use super::*;
    use crate::backend::fake::{FakeBackend, StartBehavior};
    use crate::config::ShellConfig;

    const OLD: &str = "2.2.0-r1";
    const GB: u64 = 1_000_000_000;

    fn old_installed(c: &mut ShellConfig) {
        c.installed_runtime = Some(OLD.into());
        c.analytics_first_boot = Some(true);
    }

    fn staged(c: &mut ShellConfig) {
        old_installed(c);
        c.engine_update = Some(EngineUpdate::Staged {
            to: V.into(),
            pg_major: 17,
            attempts: 0,
        });
    }

    fn switching(attempts: u32) -> impl FnOnce(&mut ShellConfig) {
        move |c| {
            old_installed(c);
            c.engine_update = Some(EngineUpdate::Switching {
                from: OLD.into(),
                to: V.into(),
                pg_major: 17,
                attempts,
            });
        }
    }

    /// The new engine is installed next to the old one.
    fn both(b: &mut FakeBackend) {
        b.installed.lock().unwrap().push(V.into());
    }

    fn new_wont_start(b: &mut FakeBackend) {
        both(b);
        b.start_of
            .lock()
            .unwrap()
            .insert(V.into(), StartBehavior::ExitsEarly(1));
    }

    /// No engine answers until the flag is set. In place before the supervisor
    /// runs, unlike the rig's own switch.
    fn never_ready() -> (Arc<AtomicBool>, impl FnOnce(&mut Parts)) {
        let up = Arc::new(AtomicBool::new(false));
        let probe = up.clone();
        (up, move |p| {
            p.hooks.probe = Box::new(move |_| probe.load(Ordering::SeqCst))
        })
    }

    /// Data and backup as a switch leaves them when it is cut off after the
    /// new engine has touched the data.
    fn cut_off(root: &Path) {
        std::fs::create_dir_all(root.join("data")).unwrap();
        std::fs::write(FakeBackend::data(root), format!("{OLD}\n{V}\nhalf")).unwrap();
        std::fs::write(FakeBackend::backup(root), format!("{OLD}\n")).unwrap();
    }

    fn until(what: &str, r: &Rig, pred: impl Fn() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(10);
        while !pred() {
            assert!(
                Instant::now() < deadline,
                "never: {what}; {:?}; {:?}; {:?}",
                log(r),
                r.states.lock().unwrap(),
                r.shell_log.lock().unwrap()
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn told(r: &Rig, what: &str, pred: impl Fn(&EngineStatus) -> bool) {
        until(what, r, || r.engine.lock().unwrap().iter().any(&pred));
    }

    fn ready(r: &Rig) {
        wait_for(r, "ready", |s| *s == ShellState::Ready);
    }

    fn log(r: &Rig) -> Vec<String> {
        r.calls.lock().unwrap().log.clone()
    }

    /// The calls that move data or runtimes, without ports and file counts.
    fn steps(r: &Rig) -> Vec<String> {
        log(r)
            .iter()
            .filter(|l| {
                [
                    "start ",
                    "install ",
                    "remove ",
                    "backup",
                    "restore",
                    "discard_backup",
                ]
                .iter()
                .any(|p| l.starts_with(p))
            })
            .map(|l| l.split(' ').take(2).collect::<Vec<_>>().join(" "))
            .collect()
    }

    fn data(r: &Rig) -> String {
        std::fs::read_to_string(FakeBackend::data(r.dir.path())).unwrap()
    }

    fn has_backup(r: &Rig) -> bool {
        FakeBackend::backup(r.dir.path()).exists()
    }

    /// shell.json. Only for after Quit.
    fn saved(r: &Rig) -> ShellConfig {
        config::load_or_create(&r.cfg_path).unwrap()
    }

    fn start(v: &str) -> String {
        format!("start {v}")
    }

    fn failed_code(s: &ShellState) -> &str {
        match s {
            ShellState::Failed { code, .. } => code,
            _ => "",
        }
    }

    #[test]
    fn the_old_engine_boots_at_once_and_the_new_one_installs_beside_it() {
        let r = rig(|_| {}, old_installed, true);
        ready(&r);
        told(&r, "staged", |s| {
            *s == EngineStatus::Ready { version: V.into() }
        });
        assert_eq!(steps(&r), [start(OLD), format!("install {V}")]);
        assert_eq!(r.calls.lock().unwrap().stops, 0);
        assert_eq!(r.opened.lock().unwrap().len(), 1);
        quit(&r);
        let c = saved(&r);
        assert_eq!(c.installed_runtime.as_deref(), Some(OLD));
        assert_eq!(
            c.engine_update,
            Some(EngineUpdate::Staged {
                to: V.into(),
                pg_major: 17,
                attempts: 0
            })
        );
        assert!(std::fs::read_dir(&r.downloads).unwrap().next().is_none());
    }

    #[test]
    fn finishing_the_update_copies_the_data_and_keeps_the_way_back_until_the_next_launch() {
        let r = rig(|_| {}, old_installed, true);
        told(&r, "staged", |s| matches!(s, EngineStatus::Ready { .. }));
        r.tx.send(Command::FinishEngineUpdate).unwrap();
        until("the app on the new engine", &r, || {
            r.opened.lock().unwrap().len() == 2
        });
        assert_eq!(*r.left.lock().unwrap(), 1);
        assert_eq!(
            steps(&r),
            [
                start(OLD),
                format!("install {V}"),
                "backup".into(),
                start(V)
            ]
        );
        assert_eq!(data(&r), format!("{OLD}\n{V}\n"));
        quit(&r);
        assert!(has_backup(&r));
        let c = saved(&r);
        assert_eq!(c.installed_runtime.as_deref(), Some(V));
        assert_eq!(c.data_pg_major, Some(17));
        assert_eq!(
            c.engine_update,
            Some(EngineUpdate::Cleanup { old: OLD.into() })
        );
    }

    #[test]
    fn a_later_launch_removes_the_old_engine_and_the_copy_once_the_new_one_is_up() {
        let r = rig(
            |b| {
                b.installed.lock().unwrap().push(OLD.into());
                cut_off(b.root());
            },
            |c| {
                old_installed(c);
                c.installed_runtime = Some(V.into());
                c.engine_update = Some(EngineUpdate::Cleanup { old: OLD.into() });
            },
            true,
        );
        until("cleanup", &r, || steps(&r).len() == 3);
        assert_eq!(
            steps(&r),
            [start(V), format!("remove {OLD}"), "discard_backup".into()]
        );
        quit(&r);
        assert_eq!(saved(&r).engine_update, None);
        // The copy never replaces data the new engine has been accepted with.
        assert_eq!(data(&r), format!("{OLD}\n{V}\nhalf{V}\n"));
    }

    #[test]
    fn a_new_engine_that_never_comes_up_after_acceptance_removes_nothing() {
        let r = rig(
            |b| {
                b.installed.lock().unwrap().push(OLD.into());
                b.start = StartBehavior::ExitsEarly(1);
            },
            |c| {
                old_installed(c);
                c.installed_runtime = Some(V.into());
                c.engine_update = Some(EngineUpdate::Cleanup { old: OLD.into() });
            },
            true,
        );
        wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        quit(&r);
        assert_eq!(steps(&r), [start(V)]);
        assert!(saved(&r).engine_update.is_some());
    }

    #[test]
    fn a_staged_engine_is_switched_to_at_the_next_launch() {
        let r = rig(both, staged, true);
        ready(&r);
        assert_eq!(steps(&r), ["backup".into(), start(V)]);
        assert!(r.states.lock().unwrap().contains(&ShellState::Updating));
        quit(&r);
        assert_eq!(saved(&r).installed_runtime.as_deref(), Some(V));
    }

    #[test]
    fn an_unhealthy_engine_gives_the_data_back_and_isnt_tried_again() {
        let r = rig(new_wont_start, staged, true);
        ready(&r);
        assert_eq!(
            steps(&r),
            ["backup".into(), start(V), "restore".into(), start(OLD)]
        );
        assert_eq!(data(&r), format!("{OLD}\n"));
        assert!(!has_backup(&r));
        told(&r, "failed", |s| {
            *s == EngineStatus::Failed { version: V.into() }
        });
        quit(&r);
        assert_eq!(*r.download_count.lock().unwrap(), 0);
        let c = saved(&r);
        assert_eq!(c.installed_runtime.as_deref(), Some(OLD));
        assert_eq!(
            c.engine_update,
            Some(EngineUpdate::Failed {
                version: V.into(),
                told: false
            })
        );

        // The next launch goes straight to the old engine and says so again.
        let r = rig(both, |cfg| *cfg = c, true);
        ready(&r);
        until("cleanup", &r, || steps(&r).len() == 3);
        assert_eq!(steps(&r)[0], start(OLD));
        told(&r, "failed", |s| matches!(s, EngineStatus::Failed { .. }));
        assert_eq!(steps(&r)[1], format!("remove {V}"));
        quit(&r);
        assert_eq!(*r.download_count.lock().unwrap(), 0);
        // Nothing was written, so the record of the failure stays as it was.
        assert!(!r.cfg_path.exists());
    }

    #[test]
    fn the_failed_notice_can_be_dismissed_and_the_update_retried() {
        let failed = |c: &mut ShellConfig| {
            old_installed(c);
            c.engine_update = Some(EngineUpdate::Failed {
                version: V.into(),
                told: false,
            });
        };
        let r = rig(|_| {}, failed, true);
        ready(&r);
        r.tx.send(Command::DismissEngineNotice).unwrap();
        quit(&r);
        assert_eq!(
            saved(&r).engine_update,
            Some(EngineUpdate::Failed {
                version: V.into(),
                told: true
            })
        );

        let r = rig(|_| {}, failed, true);
        ready(&r);
        r.tx.send(Command::RetryEngineUpdate).unwrap();
        told(&r, "staged", |s| matches!(s, EngineStatus::Ready { .. }));
        quit(&r);
    }

    #[test]
    fn a_switch_cut_off_by_a_crash_puts_the_data_back_and_goes_again() {
        let r = rig(
            |b| {
                both(b);
                cut_off(b.root());
            },
            switching(1),
            true,
        );
        ready(&r);
        assert_eq!(steps(&r), ["restore".into(), "backup".into(), start(V)]);
        assert_eq!(data(&r), format!("{OLD}\n{V}\n"));
        quit(&r);
        assert_eq!(saved(&r).installed_runtime.as_deref(), Some(V));
    }

    #[test]
    fn a_switch_that_keeps_getting_cut_off_ends_on_the_old_engine() {
        let r = rig(
            |b| {
                both(b);
                cut_off(b.root());
            },
            switching(MAX_ATTEMPTS),
            true,
        );
        ready(&r);
        assert_eq!(steps(&r)[..2], ["restore".into(), start(OLD)]);
        assert_eq!(data(&r), format!("{OLD}\n{OLD}\n"));
        quit(&r);
        assert!(matches!(
            saved(&r).engine_update,
            Some(EngineUpdate::Failed { .. })
        ));
    }

    #[test]
    fn data_that_cant_be_put_back_boots_nothing_until_it_can() {
        let fails = Arc::new(AtomicBool::new(true));
        let f = fails.clone();
        let r = rig(
            move |b| {
                both(b);
                cut_off(b.root());
                b.restore_fails = f;
            },
            switching(MAX_ATTEMPTS),
            true,
        );
        let s = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        assert_eq!(failed_code(&s), "rollback_failed");
        assert_eq!(steps(&r), ["restore"]);
        fails.store(false, Ordering::SeqCst);
        r.tx.send(Command::Retry).unwrap();
        ready(&r);
        assert_eq!(data(&r), format!("{OLD}\n{OLD}\n"));
        quit(&r);
    }

    #[test]
    fn an_engine_that_wont_stop_is_never_restored_under() {
        let (up, answers) = never_ready();
        let r = rig_with_parts(
            |b| {
                both(b);
                b.boot_timeout = Duration::from_millis(500);
                *b.stop_fails.lock().unwrap() = true;
            },
            staged,
            answers,
            true,
            true,
            true,
        );
        let s = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        assert_eq!(failed_code(&s), "runtime_stop_failed");
        assert_eq!(steps(&r), ["backup".into(), start(V)]);
        assert!(has_backup(&r));
        *r.stop_fails.lock().unwrap() = false;
        up.store(true, Ordering::SeqCst);
        r.tx.send(Command::Retry).unwrap();
        ready(&r);
        quit(&r);
        assert_eq!(data(&r), format!("{OLD}\n"));
    }

    fn retry_soon(p: &mut Parts) {
        p.engine_retry_every = Duration::from_millis(50);
    }

    #[test]
    fn offline_leaves_the_old_engine_running_and_tries_again_later() {
        let r = rig_with_parts(|_| {}, old_installed, retry_soon, false, true, true);
        ready(&r);
        until("a failed try", &r, || {
            r.shell_log
                .lock()
                .unwrap()
                .iter()
                .any(|l| l.contains("network"))
        });
        assert_eq!(*r.states.lock().unwrap().last().unwrap(), ShellState::Ready);
        r.manifest_down.store(false, Ordering::SeqCst);
        told(&r, "staged", |s| matches!(s, EngineStatus::Ready { .. }));
        quit(&r);
    }

    #[test]
    fn a_broken_download_doesnt_disturb_the_old_engine() {
        let r = rig_with_parts(|_| {}, old_installed, retry_soon, true, true, true);
        *r.download_error.lock().unwrap() = Some("network".into());
        ready(&r);
        until("two tries", &r, || *r.download_count.lock().unwrap() >= 2);
        *r.download_error.lock().unwrap() = None;
        told(&r, "staged", |s| matches!(s, EngineStatus::Ready { .. }));
        assert_eq!(r.calls.lock().unwrap().stops, 0);
        quit(&r);
    }

    #[test]
    fn quitting_during_the_download_is_quick_and_keeps_what_arrived() {
        let r = rig(|_| {}, old_installed, true);
        r.download_hangs.store(true, Ordering::SeqCst);
        told(&r, "a download", |s| {
            matches!(s, EngineStatus::Downloading { .. })
        });
        assert!(quit(&r) < Duration::from_secs(5));
        assert_eq!(saved(&r).engine_update, None);
        assert!(std::fs::read_dir(&r.downloads)
            .unwrap()
            .flatten()
            .any(|e| e.file_name().to_string_lossy().ends_with(".part")));
    }

    #[test]
    fn a_full_disk_is_reported_before_anything_is_downloaded() {
        let r = rig(|b| b.backup_size = 40 * GB, old_installed, true);
        *r.free_disk.lock().unwrap() = 40 * GB;
        told(
            &r,
            "no space",
            |s| matches!(s, EngineStatus::NoSpace { free, .. } if *free == 40 * GB),
        );
        assert_eq!(*r.download_count.lock().unwrap(), 0);
        *r.free_disk.lock().unwrap() = 400 * GB;
        r.tx.send(Command::RetryEngineUpdate).unwrap();
        told(&r, "staged", |s| matches!(s, EngineStatus::Ready { .. }));
        quit(&r);
    }

    #[test]
    fn no_room_for_the_copy_keeps_the_old_engine_and_the_staged_one() {
        for full_while_copying in [false, true] {
            let r = rig(
                |b| {
                    both(b);
                    if full_while_copying {
                        *b.backup_error.lock().unwrap() = Some("disk_full");
                    } else {
                        b.backup_size = u64::MAX / 2;
                    }
                },
                staged,
                true,
            );
            ready(&r);
            told(&r, "no space", |s| {
                matches!(s, EngineStatus::NoSpace { .. })
            });
            quit(&r);
            assert_eq!(data(&r), format!("{OLD}\n"));
            assert_eq!(
                saved(&r).engine_update,
                Some(EngineUpdate::Staged {
                    to: V.into(),
                    pg_major: 17,
                    attempts: 0
                })
            );
        }
    }

    #[test]
    fn a_copy_that_keeps_failing_gives_up_on_the_update() {
        let r = rig(
            |b| {
                both(b);
                *b.backup_error.lock().unwrap() = Some("backup_failed");
            },
            staged,
            true,
        );
        ready(&r);
        quit(&r);
        let c = saved(&r);
        assert!(matches!(
            c.engine_update,
            Some(EngineUpdate::Staged { attempts: 1, .. })
        ));
        let r = rig(
            |b| {
                both(b);
                *b.backup_error.lock().unwrap() = Some("backup_failed");
            },
            |cfg| *cfg = c,
            true,
        );
        ready(&r);
        quit(&r);
        assert!(matches!(
            saved(&r).engine_update,
            Some(EngineUpdate::Failed { .. })
        ));
    }

    #[test]
    fn quitting_while_the_data_is_copied_changes_nothing() {
        let r = rig(
            |b| {
                both(b);
                b.backup_hangs = true;
            },
            staged,
            true,
        );
        until("the copy", &r, || steps(&r) == ["backup"]);
        quit(&r);
        assert_eq!(steps(&r), ["backup"]);
        assert!(matches!(
            saved(&r).engine_update,
            Some(EngineUpdate::Staged { attempts: 0, .. })
        ));
    }

    #[test]
    fn quitting_while_the_new_engine_boots_leaves_the_restore_to_the_next_launch() {
        let (_, answers) = never_ready();
        let r = rig_with_parts(both, staged, answers, true, true, true);
        until("the new engine", &r, || steps(&r).contains(&start(V)));
        quit(&r);
        assert!(has_backup(&r));
        assert!(matches!(
            saved(&r).engine_update,
            Some(EngineUpdate::Switching { attempts: 0, .. })
        ));
    }

    #[test]
    fn another_postgres_major_is_refused_and_the_old_engine_stays() {
        let r = rig(
            |_| {},
            |c| {
                old_installed(c);
                c.data_pg_major = Some(16);
            },
            true,
        );
        ready(&r);
        until("the refusal", &r, || {
            r.shell_log
                .lock()
                .unwrap()
                .iter()
                .any(|l| l.contains("has Postgres 17"))
        });
        assert_eq!(*r.download_count.lock().unwrap(), 0);

        r.tx.send(Command::Repair).unwrap();
        let s = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        assert_eq!(failed_code(&s), "pg_major_unsupported");
        r.tx.send(Command::Retry).unwrap();
        until("the old engine again", &r, || {
            *r.states.lock().unwrap().last().unwrap() == ShellState::Ready
        });
        quit(&r);
        assert_eq!(steps(&r).last(), Some(&start(OLD)));
        assert_eq!(saved(&r).installed_runtime.as_deref(), Some(OLD));
    }

    #[test]
    fn an_engine_this_shell_cant_drive_is_replaced_first_with_a_way_back_for_the_data() {
        let r = rig_with_parts(
            |_| {},
            old_installed,
            |p| p.oldest_runtime = Some(V.into()),
            true,
            true,
            true,
        );
        ready(&r);
        assert_eq!(
            steps(&r),
            [format!("install {V}"), "backup".into(), start(V)]
        );
        quit(&r);
    }

    #[test]
    fn an_older_shell_keeps_the_newer_engine() {
        const NEWER: &str = "9.0.0-r1";
        let r = rig(
            |_| {},
            |c| {
                old_installed(c);
                c.installed_runtime = Some(NEWER.into());
            },
            true,
        );
        ready(&r);
        r.tx.send(Command::Repair).unwrap();
        let s = wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        assert_eq!(failed_code(&s), "engine_older_than_data");
        quit(&r);
        assert_eq!(*r.download_count.lock().unwrap(), 0);
        assert_eq!(saved(&r).installed_runtime.as_deref(), Some(NEWER));
    }

    #[test]
    fn repairing_a_broken_old_engine_goes_through_the_copy() {
        let r = rig(
            |b| {
                b.start_of
                    .lock()
                    .unwrap()
                    .insert(OLD.into(), StartBehavior::ExitsEarly(1));
            },
            old_installed,
            true,
        );
        wait_for(&r, "failed", |s| matches!(s, ShellState::Failed { .. }));
        r.tx.send(Command::Repair).unwrap();
        ready(&r);
        let s = steps(&r);
        assert_eq!(
            s[s.len() - 3..],
            [format!("install {V}"), "backup".into(), start(V)]
        );
        quit(&r);
    }

    #[test]
    fn a_background_download_holds_off_the_idle_stop() {
        let r = rig_with_parts(|_| {}, old_installed, |_| {}, true, false, true);
        r.download_hangs.store(true, Ordering::SeqCst);
        told(&r, "a download", |s| {
            matches!(s, EngineStatus::Downloading { .. })
        });
        // Several times the rig's idle limit.
        std::thread::sleep(Duration::from_millis(400));
        assert_eq!(*r.states.lock().unwrap().last().unwrap(), ShellState::Ready);
        quit(&r);
    }

    #[test]
    fn telemetry_uses_the_existing_update_actions() {
        let r = rig(|_| {}, old_installed, true);
        told(&r, "staged", |s| matches!(s, EngineStatus::Ready { .. }));
        r.tx.send(Command::FinishEngineUpdate).unwrap();
        until("the new engine", &r, || r.opened.lock().unwrap().len() == 2);
        quit(&r);
        let sent: Mutex<Vec<String>> = Mutex::default();
        for e in r.events.lock().unwrap().iter() {
            let text = format!("{e:?}");
            for a in [
                "download_started",
                "download_completed",
                "install_started",
                "install_completed",
            ] {
                if text.contains(a) {
                    sent.lock().unwrap().push(a.into());
                }
            }
        }
        assert_eq!(
            *sent.lock().unwrap(),
            [
                "download_started",
                "download_completed",
                "install_started",
                "install_completed"
            ]
        );
    }
}
