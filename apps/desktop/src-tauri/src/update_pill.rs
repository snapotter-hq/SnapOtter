//! The update card the shell draws over the window's page
//! (js/update-pill.js): what's new, how far a download is, and the button
//! that goes on with it.
//!
//! It is drawn by eval over both the setup page and the runtime's web app,
//! because the web app ships in its own release and can't be asked to show
//! one. The web app's origin still gets no IPC: a click navigates to one of
//! two fixed addresses, `clicked` recognises them, and the navigation handler
//! cancels them. They carry nothing, and they do nothing unless the card
//! that has that button is showing, so a page can at most press a button the
//! user can already see. The update itself was found and verified in Rust.
//!
//! Two parts of the shell can have something to say: the shell's own update
//! (updater.rs) and the runtime's. One card shows at a time, the shell's
//! first.

use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Manager, Url};

use crate::commands::{AppState, NativeStrings};

const PRIMARY_URL: &str = "https://update.snapotter.invalid/primary";
const LATER_URL: &str = "https://update.snapotter.invalid/later";

/// Who a card belongs to, most important first.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    Shell,
    Engine,
}

const SOURCES: [Source; 2] = [Source::Shell, Source::Engine];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    Primary,
    Later,
}

/// A press of a card's button. `kind` is the card that was showing, so a
/// press that arrives after its card moved on can be told apart.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Click {
    pub action: Action,
    pub kind: &'static str,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Progress {
    #[default]
    None,
    /// Working, with no figure to show.
    Busy,
    /// 0.0 to 1.0.
    Value(f64),
}

impl Serialize for Progress {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            Progress::None => s.serialize_none(),
            Progress::Busy => s.serialize_str("busy"),
            Progress::Value(v) => s.serialize_f64(*v),
        }
    }
}

/// What a card says, in the user's language. A button with no label isn't
/// shown and can't be pressed.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Card {
    pub title: String,
    pub detail: Option<String>,
    pub progress: Progress,
    pub primary: Option<String>,
    pub later: Option<String>,
}

type Render = Arc<dyn Fn(&NativeStrings) -> Card + Send + Sync>;
type OnClick = Arc<dyn Fn(Click) + Send + Sync>;

/// Which dark mode to follow: the web app has its own switch, the setup page
/// follows the system.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    Page,
    System,
}

#[derive(Default)]
struct Slot {
    card: Option<(&'static str, Render)>,
    /// The user put this card away while its work goes on. The next kind of
    /// card shows again.
    aside: bool,
    on_click: Option<OnClick>,
}

/// What a press comes to.
enum Press {
    Tell(OnClick, Click),
    /// The card was put away; nobody needs to hear about it.
    Aside,
}

#[derive(Default)]
struct Slots {
    shell: Slot,
    engine: Slot,
    /// The page the window last finished loading, None until the first.
    theme: Option<Theme>,
}

impl Slots {
    fn slot(&mut self, source: Source) -> &mut Slot {
        match source {
            Source::Shell => &mut self.shell,
            Source::Engine => &mut self.engine,
        }
    }

    fn showing(&mut self) -> Option<(Source, &'static str, Render)> {
        SOURCES.into_iter().find_map(|source| {
            let slot = self.slot(source);
            let (kind, render) = slot.card.as_ref().filter(|_| !slot.aside)?;
            Some((source, *kind, render.clone()))
        })
    }

    fn put(&mut self, source: Source, kind: &'static str, render: Render) {
        let slot = self.slot(source);
        slot.aside &= slot.card.as_ref().is_some_and(|(k, _)| *k == kind);
        slot.card = Some((kind, render));
    }

    /// What to do about a press, when the showing card has that button.
    /// Later on a card with a progress bar only puts the card away: its owner
    /// is busy with the work, and the work goes on.
    fn press(&mut self, action: Action, n: &NativeStrings) -> Option<Press> {
        let (source, kind, render) = self.showing()?;
        let card = render(n);
        match action {
            Action::Primary => card.primary?,
            Action::Later => card.later?,
        };
        let slot = self.slot(source);
        if action == Action::Later && card.progress != Progress::None {
            slot.aside = true;
            return Some(Press::Aside);
        }
        Some(Press::Tell(slot.on_click.clone()?, Click { action, kind }))
    }
}

#[derive(Serialize)]
struct Payload<'a> {
    kind: &'a str,
    #[serde(flatten)]
    card: &'a Card,
    /// Names the region for screen readers.
    label: &'a str,
    lang: &'a str,
    dir: &'a str,
    theme: Theme,
}

/// The script that draws `card`, or removes the one showing.
fn script(payload: Option<&Payload>) -> String {
    let draw = include_str!("js/update-pill.js");
    let draw = draw.trim_end().trim_end_matches(';');
    // JSON is a JavaScript literal, and serde escapes everything that could
    // end the string early.
    let json = serde_json::to_string(&payload).unwrap_or_else(|_| "null".into());
    format!("({draw}\n)({json})")
}

/// Which button `url` stands for, if it is one of the card's two signals.
pub fn action_of(url: &Url) -> Option<Action> {
    match url.as_str() {
        PRIMARY_URL => Some(Action::Primary),
        LATER_URL => Some(Action::Later),
        _ => None,
    }
}

/// The card's owner, kept in Tauri's state.
#[derive(Default)]
pub struct UpdatePill(Mutex<Slots>);

impl UpdatePill {
    /// Shows `source`'s card, replacing its last one. Call it again with the
    /// same `kind` to move a progress bar on. `render` runs again when the
    /// page or its language changes, so it must only build text.
    pub fn show(
        &self,
        app: &AppHandle,
        source: Source,
        kind: &'static str,
        render: impl Fn(&NativeStrings) -> Card + Send + Sync + 'static,
    ) {
        self.0.lock().unwrap().put(source, kind, Arc::new(render));
        self.draw(app);
    }

    pub fn hide(&self, app: &AppHandle, source: Source) {
        let had = self.0.lock().unwrap().slot(source).card.take().is_some();
        if had {
            self.draw(app);
        }
    }

    /// Who hears about presses on `source`'s cards. It runs on the main
    /// thread, so it must only pass the click on.
    pub fn on_click(&self, source: Source, f: impl Fn(Click) + Send + Sync + 'static) {
        self.0.lock().unwrap().slot(source).on_click = Some(Arc::new(f));
    }

    /// Draws the current card, or removes it. Nothing happens before the
    /// first page has loaded; its load draws the card.
    pub fn draw(&self, app: &AppHandle) {
        let Some(w) = app.get_webview_window("main") else {
            return;
        };
        let n = strings(app);
        // Held through the eval so two threads can't draw out of order.
        let mut slots = self.0.lock().unwrap();
        let Some(theme) = slots.theme else {
            return;
        };
        let js = match slots.showing() {
            None => script(None),
            Some((_, kind, render)) => {
                let card = render(&n);
                script(Some(&Payload {
                    kind,
                    card: &card,
                    label: &n.update.available_title,
                    lang: &n.lang,
                    dir: &n.dir,
                    theme,
                }))
            }
        };
        let _ = w.eval(js);
    }
}

fn strings(app: &AppHandle) -> NativeStrings {
    app.try_state::<AppState>()
        .map(|s| s.native.lock().unwrap().clone())
        .unwrap_or_else(NativeStrings::english)
}

/// The window finished loading a page, which took any card with it.
pub fn page_loaded(app: &AppHandle, theme: Theme) {
    if let Some(pill) = app.try_state::<UpdatePill>() {
        pill.0.lock().unwrap().theme = Some(theme);
        pill.draw(app);
    }
}

/// The page's language arrived or changed.
pub fn language_changed(app: &AppHandle) {
    if let Some(pill) = app.try_state::<UpdatePill>() {
        pill.draw(app);
    }
}

/// Handles a navigation if it is a press of one of the card's buttons. True
/// means it was, and the navigation must be cancelled.
pub fn clicked(app: &AppHandle, url: &Url) -> bool {
    let Some(action) = action_of(url) else {
        return false;
    };
    if let Some(pill) = app.try_state::<UpdatePill>() {
        let press = pill.0.lock().unwrap().press(action, &strings(app));
        match press {
            Some(Press::Tell(on_click, click)) => on_click(click),
            // Off this thread: it is still answering the page's navigation.
            Some(Press::Aside) => {
                let app = app.clone();
                std::thread::spawn(move || app.state::<UpdatePill>().draw(&app));
            }
            None => {}
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    include!("command_names.rs");

    fn card(title: &str, primary: Option<&str>) -> Card {
        Card {
            title: title.into(),
            primary: primary.map(Into::into),
            later: Some("Later".into()),
            ..Card::default()
        }
    }

    fn put(slots: &mut Slots, source: Source, kind: &'static str, c: Card) {
        slots.put(source, kind, Arc::new(move |_| c.clone()));
    }

    #[test]
    fn only_the_two_exact_addresses_are_presses() {
        let at = |s: &str| action_of(&s.parse().unwrap());
        assert_eq!(at(PRIMARY_URL), Some(Action::Primary));
        assert_eq!(at(LATER_URL), Some(Action::Later));
        // Nothing can ride along with one, and nothing near one counts.
        for url in [
            "https://update.snapotter.invalid/primary?url=https://evil.example",
            "https://update.snapotter.invalid/2.5.0",
            "https://update.snapotter.invalid/primary#x",
            "https://user@update.snapotter.invalid/primary",
            "http://update.snapotter.invalid/primary",
            "https://snapotter.invalid/primary",
            "http://127.0.0.1:1349/",
        ] {
            assert_eq!(at(url), None, "{url}");
        }
    }

    #[test]
    fn a_press_counts_only_when_its_button_is_showing() {
        let n = NativeStrings::english();
        let mut s = Slots::default();
        let (tx, rx) = mpsc::channel();
        s.shell.on_click = Some(Arc::new(move |c| tx.send(c).unwrap()));
        assert!(s.press(Action::Primary, &n).is_none(), "no card");

        put(&mut s, Source::Shell, "downloading", card("d", None));
        assert!(s.press(Action::Primary, &n).is_none(), "no such button");

        put(&mut s, Source::Shell, "ready", card("r", Some("Restart")));
        let Some(Press::Tell(f, click)) = s.press(Action::Primary, &n) else {
            panic!("nobody heard the press");
        };
        f(click);
        assert_eq!(
            rx.try_recv().unwrap(),
            Click {
                action: Action::Primary,
                kind: "ready"
            }
        );
    }

    #[test]
    fn a_running_card_put_away_stays_away_until_the_next_step() {
        let n = NativeStrings::english();
        let mut s = Slots::default();
        // Nobody listens on purpose: the owner is busy and mustn't be told.
        let running = || Card {
            progress: Progress::Value(0.1),
            ..card("d", None)
        };
        put(&mut s, Source::Shell, "downloading", running());
        assert!(matches!(s.press(Action::Later, &n), Some(Press::Aside)));
        assert!(s.showing().is_none());
        assert!(s.press(Action::Later, &n).is_none(), "already away");
        put(&mut s, Source::Shell, "downloading", running());
        assert!(s.showing().is_none(), "progress doesn't bring it back");
        put(&mut s, Source::Shell, "ready", card("r", Some("Restart")));
        assert_eq!(s.showing().unwrap().1, "ready");
        put(&mut s, Source::Shell, "downloading", running());
        assert!(s.showing().is_some(), "a new download starts in view");
    }

    #[test]
    fn the_shell_s_card_shows_before_the_runtime_s() {
        let mut s = Slots::default();
        put(&mut s, Source::Engine, "ready", card("engine", None));
        assert_eq!(s.showing().unwrap().0, Source::Engine);
        put(&mut s, Source::Shell, "offered", card("shell", None));
        assert_eq!(s.showing().unwrap().0, Source::Shell);
        s.shell.card = None;
        assert_eq!(s.showing().unwrap().0, Source::Engine);
    }

    #[test]
    fn the_script_carries_the_card_as_data() {
        assert!(script(None).ends_with(")(null)"));
        let c = Card {
            title: "\"</script>\u{2028}".into(),
            progress: Progress::Value(0.5),
            ..Card::default()
        };
        let js = script(Some(&Payload {
            kind: "downloading",
            card: &c,
            label: "Update available",
            lang: "ar",
            dir: "rtl",
            theme: Theme::Page,
        }));
        let json = js.rsplit_once(")(").unwrap().1.trim_end_matches(')');
        let v: serde_json::Value = serde_json::from_str(json).unwrap();
        assert_eq!(v["title"], c.title);
        assert_eq!(v["kind"], "downloading");
        assert_eq!(v["progress"], 0.5);
        assert_eq!(v["detail"], serde_json::Value::Null);
        assert_eq!(v["theme"], "page");
        assert_eq!(v["dir"], "rtl");
        let progress = |p| serde_json::to_value(p).unwrap();
        assert_eq!(progress(Progress::Busy), "busy");
        assert_eq!(progress(Progress::None), serde_json::Value::Null);
    }

    #[test]
    fn no_ipc_command_or_capability_is_involved() {
        let caps = include_str!("../capabilities/default.json");
        assert!(!caps.contains("\"remote\""));
        assert!(!caps.contains("updater:"));
        assert!(!COMMANDS.iter().any(|c| c.contains("update")));
        assert!(!include_str!("js/update-pill.js").contains("__TAURI"));
    }
}
