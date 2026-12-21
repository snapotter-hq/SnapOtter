/* global $, Application, ObjC, delay */
// JXA helpers for the macOS acceptance run: real input through System Events.
// The app that runs the harness (Terminal, or VS Code when an agent runs it)
// needs Accessibility, and Automation for System Events (plan Task O3).
//   osascript -l JavaScript ax.js grants
//   osascript -l JavaScript ax.js wait-window <bundle id> <seconds>
//   osascript -l JavaScript ax.js present <bundle id> <label[|label...]> <seconds>
//   osascript -l JavaScript ax.js press <bundle id> <label[|label...]> <seconds>
//   osascript -l JavaScript ax.js value <bundle id> <label[|label...]> <seconds>
//   osascript -l JavaScript ax.js type-into <bundle id> <label> <text> <seconds>
//   osascript -l JavaScript ax.js choose <bundle id> <path> [all]
//   osascript -l JavaScript ax.js key <bundle id> <key> [command,shift,option,control]
//   osascript -l JavaScript ax.js dump <bundle id>
// A label matches an element's name, description, title, value or placeholder
// exactly, or as the start of it (a checkbox's name runs on into its hint).
ObjC.import("ApplicationServices");
ObjC.import("AppKit");
ObjC.import("Foundation");

// Never prompts: askUserIfNeeded is false. 0 granted, -1743 denied,
// -1744 not asked yet, -600 the target isn't running.
function automationStatus(bundleId) {
  ObjC.bindFunction("AEDeterminePermissionToAutomateTarget", [
    "int",
    ["void *", "unsigned int", "unsigned int", "bool"],
  ]);
  const target = $.NSAppleEventDescriptor.descriptorWithBundleIdentifier(bundleId);
  // typeWildCard ('****') for both the event class and id.
  return $.AEDeterminePermissionToAutomateTarget(target.aeDesc, 0x2a2a2a2a, 0x2a2a2a2a, false);
}

// biome-ignore lint/correctness/noUnusedVariables: osascript calls run(argv) itself
function run(argv) {
  const [cmd, bundleId, ...rest] = argv;
  if (cmd === "grants") {
    return JSON.stringify({
      accessibility: $.AXIsProcessTrusted(),
      systemEvents: automationStatus("com.apple.systemevents"),
      finder: automationStatus("com.apple.finder"),
    });
  }
  const se = Application("System Events");
  const proc = () => se.applicationProcesses.whose({ bundleIdentifier: bundleId })[0];
  const until = (secs, fn) => {
    const end = Date.now() + secs * 1000;
    for (;;) {
      try {
        const v = fn();
        if (v) return v;
      } catch (_) {
        // the window or element isn't there yet
      }
      if (Date.now() > end) return null;
      delay(0.25);
    }
  };
  // The element tree comes from the AX API in this process, not from System
  // Events: a loaded tool page has hundreds of elements, and one Apple event
  // per attribute made a single lookup take minutes.
  const axAttr = (el, name) => {
    const ref = Ref();
    if ($.AXUIElementCopyAttributeValue(el, $(name), ref) !== 0) return null;
    return ref[0];
  };
  const text = (v) => {
    if (v === null || v === undefined) return "";
    try {
      const u = ObjC.unwrap(ObjC.castRefToObject(v));
      return typeof u === "string" || typeof u === "number" || typeof u === "boolean"
        ? String(u)
        : "";
    } catch (_) {
      return "";
    }
  };
  const list = (v) => {
    if (!v) return [];
    const arr = ObjC.castRefToObject(v);
    const out = [];
    for (let i = 0; i < arr.count; i++) out.push(arr.objectAtIndex(i));
    return out;
  };
  const appElement = () => {
    const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundleId);
    if (apps.count === 0) throw new Error(`${bundleId} isn't running`);
    return $.AXUIElementCreateApplication(apps.objectAtIndex(0).processIdentifier);
  };
  const role = (el) => text(axAttr(el, "AXRole"));
  const labels = (el) =>
    ["AXTitle", "AXDescription", "AXValue", "AXPlaceholderValue"]
      .map((k) => text(axAttr(el, k)).trim())
      .filter(Boolean);
  const all = () => {
    const win = list(axAttr(appElement(), "AXWindows"))[0];
    if (!win) throw new Error(`no window for ${bundleId}`);
    const out = [];
    const walk = (el) => {
      out.push(el);
      for (const kid of list(axAttr(el, "AXChildren"))) walk(kid);
    };
    walk(win);
    return out;
  };
  // A wanted label may hold a {placeholder} from en.ts (the home page's
  // "Search {count} tools..."); it matches any text there.
  const matcher = (w) => {
    if (!w.includes("{")) return (l) => l === w;
    const parts = w.split(/\{[^}]*\}/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const re = new RegExp(`^${parts.join(".*")}`);
    return (l) => re.test(l);
  };
  const find = (roles, wanted) => {
    const els = all().filter((el) => roles.test(role(el)));
    const exact = wanted.map(matcher);
    const hit = els.find((el) => labels(el).some((l) => exact.some((m) => m(l))));
    return hit ?? els.find((el) => labels(el).some((l) => wanted.some((w) => l.startsWith(w))));
  };
  const pressEl = (el) => {
    const err = $.AXUIElementPerformAction(el, $("AXPress"));
    if (err !== 0) throw new Error(`AXPress failed (${err})`);
  };
  const CONTROLS = /AXButton|AXLink|AXCheckBox|AXMenuItem|AXRadioButton/;
  const FIELDS = /AXTextField|AXSearchField|AXComboBox/;

  switch (cmd) {
    case "wait-window": {
      const title = until(
        Number(rest[0]),
        () => proc().windows.length > 0 && proc().windows[0].name(),
      );
      if (!title) throw new Error(`no window for ${bundleId}`);
      return title;
    }
    case "present": {
      const el = until(Number(rest[1]), () => find(/./, rest[0].split("|")));
      if (!el) throw new Error(`nothing labelled ${rest[0]}`);
      return `${role(el)} ${labels(el)[0]}`;
    }
    case "press": {
      const el = until(Number(rest[1]), () => find(CONTROLS, rest[0].split("|")));
      if (!el) throw new Error(`no control labelled ${rest[0]}`);
      pressEl(el);
      return `${role(el)} ${labels(el)[0]}`;
    }
    case "value": {
      const el = until(Number(rest[1]), () => find(CONTROLS, rest[0].split("|")));
      if (!el) throw new Error(`no control labelled ${rest[0]}`);
      return text(axAttr(el, "AXValue"));
    }
    case "type-into": {
      const el = until(Number(rest[2]), () => find(FIELDS, [rest[0]]));
      if (!el) throw new Error(`no field labelled ${rest[0]}`);
      proc().frontmost = true;
      $.AXUIElementSetAttributeValue(el, $("AXFocused"), $.kCFBooleanTrue);
      // Replace whatever the field held, so a stale query can't ride along.
      se.keystroke("a", { using: ["command down"] });
      se.keystroke(rest[1]);
      return "typed";
    }
    case "choose": {
      // NSOpenPanel: a sheet on the window or a window of its own. Go-to-folder
      // (Cmd+Shift+G) takes a path; Return goes there, then Return opens. With
      // "all", the path is a folder and every file in it is selected. The
      // panel selects asynchronously, and a Return before it has the file
      // opens nothing, so each step waits for the panel to show its result.
      // State comes from the AX API: System Events took seconds per query
      // here, long enough to miss the go-to field entirely.
      proc().frontmost = true;
      const windows = () => list(axAttr(appElement(), "AXWindows"));
      const panelUp = () => {
        const wins = windows();
        return (
          wins.length > 1 ||
          wins.some((w) => list(axAttr(w, "AXChildren")).some((c) => role(c) === "AXSheet"))
        );
      };
      if (!until(15, panelUp)) throw new Error("no open panel");
      let path = rest[0].replace(/\/+$/, "");
      // With "all", go to the folder's first file instead: going to the
      // folder leaves focus on its parent's column, among the folder's
      // siblings.
      let want = [path.split("/").pop()];
      if (rest[1] === "all") {
        const items =
          ObjC.deepUnwrap(
            $.NSFileManager.defaultManager.contentsOfDirectoryAtPathError(path, null),
          ) || [];
        want = items.filter((n) => !n.startsWith(".")).sort();
        if (want.length === 0) throw new Error(`${path} is empty`);
        path = `${path}/${want[0]}`;
      }
      // A lone element ref has to pass through an NSArray to be usable.
      const element = (ref) =>
        $.NSArray.arrayWithObject(ObjC.castRefToObject(ref)).objectAtIndex(0);
      const focused = () => {
        const ref = axAttr(appElement(), "AXFocusedUIElement");
        return ref ? element(ref) : null;
      };
      const focusedValue = () => {
        const f = focused();
        return f && FIELDS.test(role(f)) ? text(axAttr(f, "AXValue")) : null;
      };
      // The panel can come up without keyboard focus, which stays on the
      // page's upload button: keys would press that again. Raise the panel
      // and wait for focus to move into it before typing anything.
      const isPanel = (win) => !text(axAttr(win, "AXTitle")).startsWith("SnapOtter");
      const panel = windows().find(isPanel);
      if (panel) {
        // AXRaise through System Events makes the panel key; the same action
        // through the AX API raises it but leaves focus on the page.
        for (const w of proc().windows()) {
          if (!w.name().startsWith("SnapOtter")) w.actions.byName("AXRaise").perform();
        }
        // The panel's own elements report no AXWindow.
        const inPanel = () => {
          const f = focused();
          if (!f) return false;
          const win = axAttr(f, "AXWindow");
          return !win || isPanel(element(win));
        };
        if (!until(10, inPanel)) throw new Error("the open panel never took keyboard focus");
      }
      const goTo = (target) => {
        const raise = () => {
          proc().frontmost = true;
          for (const w of proc().windows()) {
            if (!w.name().startsWith("SnapOtter")) w.actions.byName("AXRaise").perform();
          }
        };
        let focusedField = false;
        for (let attempt = 0; attempt < 4 && !focusedField; attempt++) {
          if (attempt > 0) {
            raise();
            delay(0.25);
          }
          se.keystroke("g", { using: ["command down", "shift down"] });
          focusedField = until(3, () => focusedValue() !== null);
        }
        if (!focusedField) throw new Error("go-to-folder field never took focus");
        let typed = false;
        for (let attempt = 0; attempt < 4 && !typed; attempt++) {
          // The field remembers the last path, selected, so typing replaces it.
          se.keystroke("a", { using: ["command down"] });
          se.keystroke(target);
          typed = until(4, () => focusedValue() === target);
        }
        if (!typed) throw new Error(`go-to-folder field doesn't hold ${target}`);
        // A Return while the field is still filling its suggestion list can
        // be dropped, so press again until the field closes.
        for (let i = 0; i < 5; i++) {
          se.keyCode(36);
          if (until(2, () => focusedValue() === null)) return;
        }
        throw new Error("go-to-folder didn't close");
      };
      goTo(path);
      // Focus is now on the panel's file list; its selected rows hold the
      // names. (Walking the whole panel is slow: column view lists every
      // folder up the path.)
      const selectedNames = () => {
        const names = new Set();
        const ref = axAttr(appElement(), "AXFocusedUIElement");
        if (!ref) return names;
        const focused = $.NSArray.arrayWithObject(ObjC.castRefToObject(ref)).objectAtIndex(0);
        for (const row of list(axAttr(focused, "AXSelectedChildren"))) {
          for (const kid of list(axAttr(row, "AXChildren"))) {
            if (role(kid) === "AXTextField") names.add(text(axAttr(kid, "AXValue")));
          }
        }
        return names;
      };
      if (!until(15, () => selectedNames().has(want[0])))
        throw new Error(`the open panel never selected ${want[0]}`);
      // Cmd+A does nothing in the panel's list; Shift+Down extends the
      // selection one row at a time (the list is sorted by name, like want).
      // The go-to sheet can close before the panel is key again, so the
      // first key event is sometimes dropped; retry until the rows select.
      const wantUpTo = (i) => want.slice(0, i + 1).every((n) => selectedNames().has(n));
      let allSelected = false;
      for (let round = 0; round < 4 && !allSelected; round++) {
        if (!selectedNames().has(want[0])) goTo(path);
        delay(0.3);
        for (let i = 1; i < want.length; i++) {
          for (let attempt = 0; attempt < 4 && !wantUpTo(i); attempt++) {
            proc().frontmost = true;
            se.keyCode(125, { using: ["shift down"] });
            until(1, () => wantUpTo(i));
            delay(0.15);
          }
          if (!wantUpTo(i)) break;
        }
        allSelected = want.every((n) => selectedNames().has(n));
        if (!allSelected) delay(0.3);
      }
      if (!allSelected) throw new Error(`the open panel never selected ${want.join(", ")}`);
      // Press the panel's OK button (AXIdentifier OKButton, "Open") rather
      // than Return: a Return can land on the page's upload button instead.
      const okButton = () => {
        let hit = null;
        const walk = (el) => {
          if (hit) return;
          const r = role(el);
          if (/AXBrowser|AXOutline|AXList|AXTable/.test(r)) return;
          if (r === "AXButton" && text(axAttr(el, "AXIdentifier")) === "OKButton") hit = el;
          for (const kid of list(axAttr(el, "AXChildren"))) walk(kid);
        };
        for (const win of windows().filter(isPanel)) walk(win);
        return hit && text(axAttr(hit, "AXEnabled")) === "true" ? hit : null;
      };
      const ok = until(15, okButton);
      if (!ok) throw new Error("the open panel's Open button never enabled");
      pressEl(ok);
      if (!until(15, () => !panelUp())) throw new Error("the open panel didn't close");
      return "chosen";
    }
    case "key": {
      const p = proc();
      p.frontmost = true;
      if (!until(5, () => p.frontmost())) throw new Error(`${bundleId} won't come to the front`);
      const using = (rest[1] || "")
        .split(",")
        .filter(Boolean)
        .map((m) => `${m} down`);
      se.keystroke(rest[0], { using });
      return "pressed";
    }
    case "dump":
      return all()
        .map((el) => `${role(el)}\t${labels(el).join(" | ")}`)
        .join("\n");
    default:
      throw new Error(`unknown command ${cmd}`);
  }
}
