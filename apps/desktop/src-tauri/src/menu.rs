//! The menu bar. On macOS the standard shortcuts (Cmd+C, V, X, A, Z, H, M)
//! only reach WKWebView and the app through menu items that carry them, so
//! macOS gets the usual App, Edit and Window menus. Linux and Windows keep
//! the one SnapOtter menu: WebKitGTK and WebView2 handle the clipboard keys
//! themselves, and an Edit menu bar there would only take up room.
//!
//! Quit and Diagnostics are the shell's own items ("quit", "diagnostics");
//! the rest are the OS's predefined ones. Quit stays a custom item so it
//! always goes through the shell's clean stop.

use tauri::menu::{
    IsMenuItem, Menu, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu, SubmenuBuilder,
};
use tauri::{AppHandle, Wry};

use crate::commands::NativeStrings;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Entry {
    About,
    Diagnostics,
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
    Separator,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Group {
    App,
    Edit,
    Window,
}

use Entry::*;

const APP_MENU: &[Entry] = &[Diagnostics, Separator, Quit];

const MACOS_APP_MENU: &[Entry] = &[
    About,
    Separator,
    Diagnostics,
    Separator,
    Hide,
    HideOthers,
    ShowAll,
    Separator,
    Quit,
];
const MACOS_EDIT_MENU: &[Entry] = &[Undo, Redo, Separator, Cut, Copy, Paste, SelectAll];
const MACOS_WINDOW_MENU: &[Entry] = &[Minimize, Zoom];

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
        Diagnostics => &n.diagnostics,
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

/// The built menus, kept so the page's language can relabel them.
pub struct Menus {
    groups: Vec<(Group, Submenu<Wry>)>,
    items: Vec<(Entry, MenuItemKind<Wry>)>,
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
            let _ = match item {
                MenuItemKind::MenuItem(i) => i.set_text(text),
                MenuItemKind::Predefined(i) => i.set_text(text),
                _ => Ok(()),
            };
        }
    }
}

fn build_entry(
    app: &AppHandle,
    entry: Entry,
    n: &NativeStrings,
) -> tauri::Result<MenuItemKind<Wry>> {
    let text = entry_label(entry, n);
    Ok(match entry {
        Diagnostics => MenuItemKind::MenuItem(MenuItem::with_id(
            app,
            "diagnostics",
            &n.diagnostics,
            true,
            None::<&str>,
        )?),
        Quit => MenuItemKind::MenuItem(MenuItem::with_id(
            app,
            "quit",
            &n.quit,
            true,
            Some("CmdOrCtrl+Q"),
        )?),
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
pub fn install(app: &AppHandle, n: &NativeStrings) -> tauri::Result<Menus> {
    let mut groups = Vec::new();
    let mut items = Vec::new();
    for (group, entries) in layout(cfg!(target_os = "macos")) {
        let built = entries
            .iter()
            .map(|e| build_entry(app, *e, n).map(|item| (*e, item)))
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
    Ok(Menus { groups, items })
}

#[cfg(test)]
mod tests {
    use super::*;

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
        assert_eq!(APP_MENU, &[Diagnostics, Separator, Quit]);
    }

    #[test]
    fn macos_gets_the_standard_app_edit_and_window_menus() {
        let groups: Vec<Group> = layout(true).into_iter().map(|(g, _)| g).collect();
        assert_eq!(groups, vec![Group::App, Group::Edit, Group::Window]);
        let app = entries(true, Group::App);
        for e in [About, Diagnostics, Hide, HideOthers, ShowAll, Quit] {
            assert!(app.contains(&e), "{e:?}");
        }
        assert_eq!(app.first(), Some(&About));
        assert_eq!(app.last(), Some(&Quit));
        let edit = entries(true, Group::Edit);
        for e in [Undo, Redo, Cut, Copy, Paste, SelectAll] {
            assert!(edit.contains(&e), "{e:?}");
        }
        assert_eq!(entries(true, Group::Window), vec![Minimize, Zoom]);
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
        assert_eq!(group_label(Group::Edit, &en), "Edit");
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
