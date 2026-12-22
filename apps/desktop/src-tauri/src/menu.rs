//! The menu bar. On macOS the standard shortcuts (Cmd+C, V, X, A, Z, H, M)
//! only reach WKWebView and the app through menu items that carry them, so
//! macOS gets the usual App, Edit and Window menus. Linux and Windows keep
//! the one SnapOtter menu: WebKitGTK and WebView2 handle the clipboard keys
//! themselves, and an Edit menu bar there would only take up room.
//!
//! Quit, Diagnostics, Remove SnapOtter Data and the two update items are the
//! shell's own ("quit", "diagnostics", "remove_data", "check_updates",
//! "auto_updates"); the rest are the OS's predefined ones. Quit stays a
//! custom item so it always goes through the shell's clean stop. The shell
//! has no settings page of its own (the runtime's pages get no IPC), so the
//! update setting is a check item here.
//!
//! On Windows the window's accelerator table never sees Ctrl+Q while the page
//! has focus: WebView2 runs the page in its own process and keeps its keys.
//! `route_quit_shortcut` catches the chord where WebView2 reports it instead.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::menu::{
    CheckMenuItem, IsMenuItem, Menu, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu,
    SubmenuBuilder,
};
use tauri::{AppHandle, Wry};

use crate::commands::{NativeStrings, UpdateStrings};

/// The Close menu item's id and shortcut. app.rs routes this id to the same
/// clean quit as the red close button, so both sides share these constants.
pub const CLOSE_WINDOW_ID: &str = "close_window";
pub const CLOSE_WINDOW_ACCELERATOR: &str = "CmdOrCtrl+W";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Entry {
    About,
    CheckUpdates,
    AutoUpdates,
    Diagnostics,
    RemoveData,
    Hide,
    HideOthers,
    ShowAll,
    Quit,
    Undo,
    Redo,
    Cut,
    Copy,
    Paste,
    SelectAll,
    Minimize,
    Zoom,
    Close,
    Separator,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Group {
    App,
    Edit,
    Window,
}

use Entry::*;

const APP_MENU: &[Entry] = &[
    CheckUpdates,
    AutoUpdates,
    Separator,
    Diagnostics,
    RemoveData,
    Separator,
    Quit,
];

const MACOS_APP_MENU: &[Entry] = &[
    About,
    Separator,
    CheckUpdates,
    AutoUpdates,
    Separator,
    Diagnostics,
    RemoveData,
    Separator,
    Hide,
    HideOthers,
    ShowAll,
    Separator,
    Quit,
];
const MACOS_EDIT_MENU: &[Entry] = &[Undo, Redo, Separator, Cut, Copy, Paste, SelectAll];
const MACOS_WINDOW_MENU: &[Entry] = &[Close, Minimize, Zoom];

/// The menus, in order, for macOS or for the other two.
pub fn layout(macos: bool) -> Vec<(Group, &'static [Entry])> {
    if macos {
        vec![
            (Group::App, MACOS_APP_MENU),
            (Group::Edit, MACOS_EDIT_MENU),
            (Group::Window, MACOS_WINDOW_MENU),
        ]
    } else {
        vec![(Group::App, APP_MENU)]
    }
}

/// None for a separator, which has no label.
pub fn entry_label(entry: Entry, n: &NativeStrings) -> Option<&str> {
    Some(match entry {
        About => &n.about,
        CheckUpdates => &n.check_updates,
        AutoUpdates => &n.auto_updates,
        Diagnostics => &n.diagnostics,
        RemoveData => &n.remove_data,
        Hide => &n.hide,
        HideOthers => &n.hide_others,
        ShowAll => &n.show_all,
        Quit => &n.quit,
        Undo => &n.undo,
        Redo => &n.redo,
        Cut => &n.cut,
        Copy => &n.copy,
        Paste => &n.paste,
        SelectAll => &n.select_all,
        Minimize => &n.minimize,
        Zoom => &n.zoom,
        Close => &n.close,
        Separator => return None,
    })
}

/// macOS shows the app's name for the first menu whatever it is called.
pub fn group_label(group: Group, n: &NativeStrings) -> &str {
    match group {
        Group::App => "SnapOtter",
        Group::Edit => &n.edit_menu,
        Group::Window => &n.window_menu,
    }
}

/// The items the shell builds itself, as (id, accelerator). Predefined OS
/// items return None. build_entry and app.rs's menu event handler use these,
/// so an id or shortcut can't drift between the menu and its action.
pub fn custom_item(entry: Entry) -> Option<(&'static str, Option<&'static str>)> {
    match entry {
        CheckUpdates => Some(("check_updates", None)),
        AutoUpdates => Some(("auto_updates", None)),
        Diagnostics => Some(("diagnostics", None)),
        RemoveData => Some(("remove_data", None)),
        Quit => Some(("quit", Some("CmdOrCtrl+Q"))),
        Close => Some((CLOSE_WINDOW_ID, Some(CLOSE_WINDOW_ACCELERATOR))),
        _ => None,
    }
}

/// The label "Check for Updates…" shows: the download's own while one runs.
pub fn check_updates_label(
    n: &NativeStrings,
    downloading: bool,
    available: Option<&str>,
) -> String {
    if downloading {
        n.update.downloading.clone()
    } else if let Some(version) = available {
        UpdateStrings::fill(&n.update.update_to, version, "")
    } else {
        n.check_updates.clone()
    }
}

/// The built menus, kept so the page's language can relabel them and the
/// updater can show what it's doing.
pub struct Menus {
    groups: Vec<(Group, Submenu<Wry>)>,
    items: Vec<(Entry, MenuItemKind<Wry>)>,
    downloading: AtomicBool,
    /// The newer version this install can get, if a check found one.
    available: Mutex<Option<String>>,
}

impl Menus {
    pub fn relabel(&self, n: &NativeStrings) {
        for (group, submenu) in &self.groups {
            let _ = submenu.set_text(group_label(*group, n));
        }
        for (entry, item) in &self.items {
            let Some(text) = entry_label(*entry, n) else {
                continue;
            };
            let text = match entry {
                CheckUpdates => self.check_label(n),
                _ => text.to_string(),
            };
            let _ = match item {
                MenuItemKind::MenuItem(i) => i.set_text(text),
                MenuItemKind::Predefined(i) => i.set_text(text),
                MenuItemKind::Check(i) => i.set_text(text),
                _ => Ok(()),
            };
        }
    }

    fn check_label(&self, n: &NativeStrings) -> String {
        check_updates_label(
            n,
            self.downloading.load(Ordering::SeqCst),
            self.available.lock().unwrap().as_deref(),
        )
    }

    fn item(&self, entry: Entry) -> Option<&MenuItemKind<Wry>> {
        self.items.iter().find(|(e, _)| *e == entry).map(|(_, i)| i)
    }

    /// While a check or download runs, "Check for Updates…" is greyed out,
    /// and during a download it says so.
    pub fn set_update_activity(&self, n: &NativeStrings, busy: bool, downloading: bool) {
        self.downloading.store(downloading, Ordering::SeqCst);
        if let Some(MenuItemKind::MenuItem(i)) = self.item(CheckUpdates) {
            let _ = i.set_text(self.check_label(n));
            let _ = i.set_enabled(!busy);
        }
    }

    /// Names the newer version on the check item, or takes it off again.
    pub fn set_update_available(&self, n: &NativeStrings, version: Option<&str>) {
        *self.available.lock().unwrap() = version.map(str::to_string);
        if let Some(MenuItemKind::MenuItem(i)) = self.item(CheckUpdates) {
            let _ = i.set_text(self.check_label(n));
        }
    }

    /// The check item's state after a click (muda toggles it itself).
    pub fn auto_updates_checked(&self) -> Option<bool> {
        match self.item(AutoUpdates) {
            Some(MenuItemKind::Check(i)) => i.is_checked().ok(),
            _ => None,
        }
    }

    /// Puts the check mark back after a reset restored the default setting.
    pub fn set_auto_updates_checked(&self, on: bool) {
        if let Some(MenuItemKind::Check(i)) = self.item(AutoUpdates) {
            let _ = i.set_checked(on);
        }
    }
}

fn build_entry(
    app: &AppHandle,
    entry: Entry,
    n: &NativeStrings,
    auto_updates: bool,
) -> tauri::Result<MenuItemKind<Wry>> {
    let text = entry_label(entry, n);
    Ok(match entry {
        CheckUpdates | AutoUpdates | Diagnostics | RemoveData | Quit | Close => {
            let (id, accelerator) = custom_item(entry).expect("custom menu item has a spec");
            if entry == AutoUpdates {
                MenuItemKind::Check(CheckMenuItem::with_id(
                    app,
                    id,
                    &n.auto_updates,
                    true,
                    auto_updates,
                    accelerator,
                )?)
            } else {
                MenuItemKind::MenuItem(MenuItem::with_id(
                    app,
                    id,
                    text.unwrap_or_default(),
                    true,
                    accelerator,
                )?)
            }
        }
        About => MenuItemKind::Predefined(PredefinedMenuItem::about(app, text, None)?),
        Hide => MenuItemKind::Predefined(PredefinedMenuItem::hide(app, text)?),
        HideOthers => MenuItemKind::Predefined(PredefinedMenuItem::hide_others(app, text)?),
        ShowAll => MenuItemKind::Predefined(PredefinedMenuItem::show_all(app, text)?),
        Undo => MenuItemKind::Predefined(PredefinedMenuItem::undo(app, text)?),
        Redo => MenuItemKind::Predefined(PredefinedMenuItem::redo(app, text)?),
        Cut => MenuItemKind::Predefined(PredefinedMenuItem::cut(app, text)?),
        Copy => MenuItemKind::Predefined(PredefinedMenuItem::copy(app, text)?),
        Paste => MenuItemKind::Predefined(PredefinedMenuItem::paste(app, text)?),
        SelectAll => MenuItemKind::Predefined(PredefinedMenuItem::select_all(app, text)?),
        Minimize => MenuItemKind::Predefined(PredefinedMenuItem::minimize(app, text)?),
        // muda's maximize is the macOS Zoom action (performZoom:).
        Zoom => MenuItemKind::Predefined(PredefinedMenuItem::maximize(app, text)?),
        Separator => MenuItemKind::Predefined(PredefinedMenuItem::separator(app)?),
    })
}

/// Builds this OS's menus and sets them app-wide: macOS has only an app
/// menu, and on Linux and Windows this puts the same menu on the window.
/// `auto_updates` is the saved "Check for Updates Automatically".
pub fn install(app: &AppHandle, n: &NativeStrings, auto_updates: bool) -> tauri::Result<Menus> {
    let mut groups = Vec::new();
    let mut items = Vec::new();
    for (group, entries) in layout(cfg!(target_os = "macos")) {
        let built = entries
            .iter()
            .map(|e| build_entry(app, *e, n, auto_updates).map(|item| (*e, item)))
            .collect::<tauri::Result<Vec<_>>>()?;
        let refs: Vec<&dyn IsMenuItem<Wry>> = built
            .iter()
            .map(|(_, item)| item as &dyn IsMenuItem<Wry>)
            .collect();
        let submenu = SubmenuBuilder::new(app, group_label(group, n))
            .items(&refs)
            .build()?;
        groups.push((group, submenu));
        items.extend(built.into_iter().filter(|(e, _)| *e != Separator));
    }
    let refs: Vec<&dyn IsMenuItem<Wry>> = groups
        .iter()
        .map(|(_, s)| s as &dyn IsMenuItem<Wry>)
        .collect();
    app.set_menu(Menu::with_items(app, &refs)?)?;
    Ok(Menus {
        groups,
        items,
        downloading: AtomicBool::new(false),
        available: Mutex::new(None),
    })
}

/// Ctrl+Q with no Alt. AltGr arrives as Ctrl+Alt, and AltGr+Q types a
/// character on some layouts (@ on German), so that one reaches the page.
#[cfg(any(windows, test))]
fn is_quit_chord(virtual_key: u32, ctrl: bool, alt: bool) -> bool {
    const VK_Q: u32 = 0x51;
    virtual_key == VK_Q && ctrl && !alt
}

#[cfg(windows)]
fn key_held(virtual_key: i32) -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn GetKeyState(virtual_key: i32) -> i16;
    }
    // SAFETY: GetKeyState takes any virtual-key code and only reads the
    // calling thread's keyboard state; the high bit means "down".
    unsafe { GetKeyState(virtual_key) < 0 }
}

/// Sends Ctrl+Q from a focused page to the same clean stop as the Quit item,
/// and keeps it from the page. The handler runs on the UI thread, which owns
/// the keyboard state GetKeyState reads.
#[cfg(windows)]
pub fn route_quit_shortcut(window: &tauri::WebviewWindow) {
    use tauri::Manager;
    use webview2_com::AcceleratorKeyPressedEventHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_KEY_EVENT_KIND, COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN,
    };
    const VK_CONTROL: i32 = 0x11;
    const VK_MENU: i32 = 0x12;

    let app = window.app_handle().clone();
    let _ = window.with_webview(move |platform| {
        let handler = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
            let mut key = 0u32;
            // SAFETY: both out-pointers are live locals of the types the
            // getters write.
            unsafe {
                args.KeyEventKind(&mut kind)?;
                args.VirtualKey(&mut key)?;
            }
            if kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                && is_quit_chord(key, key_held(VK_CONTROL), key_held(VK_MENU))
            {
                // SAFETY: args is the live event argument WebView2 passed in.
                unsafe { args.SetHandled(true)? };
                crate::app::begin_quit(&app);
            }
            Ok(())
        }));
        let mut token = 0i64;
        // SAFETY: the controller is the window's live one, and the token is
        // a local the call writes; the handler stays registered for the
        // window's life.
        unsafe {
            let _ = platform
                .controller()
                .add_AcceleratorKeyPressed(&handler, &mut token);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ctrl_q_quits_but_altgr_q_still_types() {
        assert!(is_quit_chord(0x51, true, false));
        assert!(!is_quit_chord(0x51, true, true), "AltGr+Q");
        assert!(!is_quit_chord(0x51, false, false), "plain q");
        assert!(!is_quit_chord(0x57, true, false), "Ctrl+W");
    }

    fn entries(macos: bool, group: Group) -> Vec<Entry> {
        layout(macos)
            .into_iter()
            .find(|(g, _)| *g == group)
            .map(|(_, e)| e.to_vec())
            .unwrap_or_default()
    }

    #[test]
    fn linux_and_windows_keep_the_one_snapotter_menu() {
        assert_eq!(layout(false), vec![(Group::App, APP_MENU)]);
        assert_eq!(
            APP_MENU,
            &[
                CheckUpdates,
                AutoUpdates,
                Separator,
                Diagnostics,
                RemoveData,
                Separator,
                Quit
            ]
        );
    }

    #[test]
    fn every_os_has_both_update_items_together() {
        for macos in [true, false] {
            let app = entries(macos, Group::App);
            let at = app.iter().position(|e| *e == CheckUpdates).unwrap();
            assert_eq!(app.get(at + 1), Some(&AutoUpdates), "macos={macos}");
        }
    }

    #[test]
    fn the_check_item_says_what_a_click_leads_to() {
        let en = NativeStrings::english();
        let label = |downloading, available| check_updates_label(&en, downloading, available);
        assert_eq!(label(false, None), "Check for Updates…");
        assert_eq!(label(false, Some("2.5.0")), "Update to 2.5.0");
        assert_eq!(label(true, Some("2.5.0")), "Downloading Update…");
    }

    #[test]
    fn macos_gets_the_standard_app_edit_and_window_menus() {
        let groups: Vec<Group> = layout(true).into_iter().map(|(g, _)| g).collect();
        assert_eq!(groups, vec![Group::App, Group::Edit, Group::Window]);
        let app = entries(true, Group::App);
        for e in [
            About,
            CheckUpdates,
            AutoUpdates,
            Diagnostics,
            RemoveData,
            Hide,
            HideOthers,
            ShowAll,
            Quit,
        ] {
            assert!(app.contains(&e), "{e:?}");
        }
        assert_eq!(app.first(), Some(&About));
        assert_eq!(app.last(), Some(&Quit));
        let edit = entries(true, Group::Edit);
        for e in [Undo, Redo, Cut, Copy, Paste, SelectAll] {
            assert!(edit.contains(&e), "{e:?}");
        }
        assert_eq!(entries(true, Group::Window), vec![Close, Minimize, Zoom]);
        assert_eq!(entry_label(Close, &NativeStrings::english()), Some("Close"));
    }

    #[test]
    fn the_close_menu_item_uses_the_shared_id_and_shortcut() {
        assert_eq!(CLOSE_WINDOW_ID, "close_window");
        assert_eq!(CLOSE_WINDOW_ACCELERATOR, "CmdOrCtrl+W");
        assert_eq!(
            custom_item(Close),
            Some((CLOSE_WINDOW_ID, Some(CLOSE_WINDOW_ACCELERATOR)))
        );
        assert_eq!(custom_item(Quit), Some(("quit", Some("CmdOrCtrl+Q"))));
        assert_eq!(custom_item(Close).unwrap().0, "close_window");
        assert_eq!(custom_item(Close).unwrap().1, Some("CmdOrCtrl+W"));
        assert!(include_str!("app.rs").contains("menu::CLOSE_WINDOW_ID => begin_quit(app),"));
    }

    #[test]
    fn no_item_appears_twice() {
        for macos in [true, false] {
            let all: Vec<Entry> = layout(macos)
                .into_iter()
                .flat_map(|(_, e)| e.iter().copied())
                .filter(|e| *e != Separator)
                .collect();
            for e in &all {
                assert_eq!(all.iter().filter(|x| *x == e).count(), 1, "{e:?}");
            }
        }
    }

    #[test]
    fn every_item_and_menu_has_an_english_label() {
        let en = NativeStrings::english();
        for (group, entries) in layout(true) {
            assert!(!group_label(group, &en).is_empty());
            for e in entries {
                match entry_label(*e, &en) {
                    None => assert_eq!(*e, Separator),
                    Some(text) => assert!(!text.is_empty(), "{e:?}"),
                }
            }
        }
        assert_eq!(entry_label(Copy, &en), Some("Copy"));
        assert_eq!(entry_label(RemoveData, &en), Some("Remove SnapOtter Data…"));
        assert_eq!(group_label(Group::Edit, &en), "Edit");
    }

    #[test]
    fn remove_data_sits_beside_diagnostics_on_every_platform() {
        let en = NativeStrings::english();
        assert_eq!(entry_label(RemoveData, &en), Some("Remove SnapOtter Data…"));
        for macos in [true, false] {
            let app = entries(macos, Group::App);
            let at = app.iter().position(|e| *e == Diagnostics).unwrap();
            assert_eq!(app.get(at + 1), Some(&RemoveData), "macos={macos}");
        }
    }

    #[test]
    fn labels_follow_the_page_s_language() {
        let fr = NativeStrings {
            paste: "Coller".into(),
            edit_menu: "Édition".into(),
            quit: "Quitter SnapOtter".into(),
            ..NativeStrings::english()
        };
        assert_eq!(entry_label(Paste, &fr), Some("Coller"));
        assert_eq!(entry_label(Quit, &fr), Some("Quitter SnapOtter"));
        assert_eq!(group_label(Group::Edit, &fr), "Édition");
        assert_eq!(group_label(Group::App, &fr), "SnapOtter");
    }
}
