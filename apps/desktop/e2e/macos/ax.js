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
  const labels = (el) => {
    const out = [];
    for (const k of ["name", "description", "title", "value"]) {
      try {
        const v = el[k]();
        if (typeof v === "string" && v.trim()) out.push(v.trim());
      } catch (_) {}
    }
    try {
      const p = el.attributes.byName("AXPlaceholderValue").value();
      if (p) out.push(String(p).trim());
    } catch (_) {}
    return out;
  };
  const role = (el) => {
    try {
      return el.role();
    } catch (_) {
      return "";
    }
  };
  const all = () => proc().windows[0].entireContents();
  const find = (roles, wanted) => {
    const els = all().filter((el) => roles.test(role(el)));
    const exact = els.find((el) => labels(el).some((l) => wanted.includes(l)));
    return exact ?? els.find((el) => labels(el).some((l) => wanted.some((w) => l.startsWith(w))));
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
      el.actions.byName("AXPress").perform();
      return `${role(el)} ${labels(el)[0]}`;
    }
    case "value": {
      const el = until(Number(rest[1]), () => find(CONTROLS, rest[0].split("|")));
      if (!el) throw new Error(`no control labelled ${rest[0]}`);
      return String(el.value());
    }
    case "type-into": {
      const el = until(Number(rest[2]), () => find(FIELDS, [rest[0]]));
      if (!el) throw new Error(`no field labelled ${rest[0]}`);
      proc().frontmost = true;
      el.focused = true;
      se.keystroke(rest[1]);
      return "typed";
    }
    case "choose": {
      // NSOpenPanel: a sheet on the window or a window of its own. Go-to-folder
      // (Cmd+Shift+G) takes a path; Return goes there, then Return opens. With
      // "all", the path is a folder and Cmd+A selects everything in it.
      const p = proc();
      p.frontmost = true;
      const panelUp = () => p.windows[0].sheets.length > 0 || p.windows.length > 1;
      if (!until(15, panelUp)) throw new Error("no open panel");
      se.keystroke("g", { using: ["command down", "shift down"] });
      const focusedField = () => {
        const f = p.attributes.byName("AXFocusedUIElement").value();
        return f && FIELDS.test(f.role());
      };
      if (!until(5, focusedField)) throw new Error("go-to-folder field never took focus");
      se.keystroke(rest[0]);
      se.keyCode(36);
      if (!until(5, () => !focusedField())) throw new Error("go-to-folder didn't close");
      if (rest[1] === "all") se.keystroke("a", { using: ["command down"] });
      se.keyCode(36);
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
