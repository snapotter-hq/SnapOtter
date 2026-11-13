// Content of the Windows prerequisite cards (spec 4.2, 7.3). Pure, so it's
// testable without a DOM. Kinds and codes mirror Prereq in
// src-tauri/src/backend/mod.rs and to_prereq() in backend/windows/probe.rs.
// Text values are keys under desktop.windows.

import type { Prereq } from "../tauri.js";

type Control = { testId: string; label: string };

export type WindowsPrereqView = {
  testId: string;
  title: string;
  body: string[];
  /** Commands or config lines shown as-is, never translated. */
  code: string[];
  /** The consented fix: run_prereq. */
  action: Control | null;
  consent: string | null;
  /** Memory only: carry on without the fix. */
  decline: Control | null;
  /** Restart only: quit and let RunOnce reopen SnapOtter after sign-in. */
  later: Control | null;
  /** Blocked cards the user can fix outside the app: check prerequisites again. */
  recheck: Control | null;
  vars: Record<string, string>;
};

const GIB = 2 ** 30;
const NEEDED_GB = "4.5";
const WSLCONFIG = "%USERPROFILE%\\.wslconfig";
const RECHECK: Control = { testId: "wsl-check-again", label: "checkAgain" };

type Blocked = { title: string; body: string[]; code?: string[]; fixable: boolean };

const BLOCKED: Record<string, Blocked> = {
  missing_virt: { title: "virtTitle", body: ["virtBody", "virtFeatureHint"], fixable: true },
  unsupported_arm: { title: "armTitle", body: ["armBody"], fixable: false },
  windows_too_old: { title: "oldWindowsTitle", body: ["oldWindowsBody"], fixable: true },
  localhost_forwarding_off: {
    title: "forwardingTitle",
    body: ["forwardingBody"],
    code: ["[wsl2]", "localhostForwarding=true"],
    fixable: true,
  },
  wsl_install_incomplete: {
    title: "incompleteTitle",
    body: ["incompleteBody"],
    code: ["wsl --install --no-distribution"],
    fixable: true,
  },
};

function card(kind: string, title: string, body: string[]): WindowsPrereqView {
  return {
    testId: `wsl-card-${kind}`,
    title,
    body,
    code: [],
    action: null,
    consent: null,
    decline: null,
    later: null,
    recheck: null,
    vars: {},
  };
}

function gib(bytes: number, digits: number): string {
  const scale = 10 ** digits;
  return (Math.round((bytes / GIB) * scale) / scale).toFixed(digits);
}

/** The card for a Windows prerequisite, or null when it isn't one. */
export function windowsPrereqView(
  prereq: Prereq,
  lastOutcome?: "declined",
): WindowsPrereqView | null {
  switch (prereq.kind) {
    case "wsl_install":
    case "wsl_update": {
      const install = prereq.kind === "wsl_install";
      const view = card(
        prereq.kind,
        install ? "wslMissingTitle" : "wslUpdateTitle",
        install ? ["wslMissingBody"] : ["wslUpdateBody"],
      );
      if (lastOutcome === "declined") view.body.push("wslDeclined");
      return {
        ...view,
        action: install
          ? { testId: "wsl-install", label: "wslInstallAction" }
          : { testId: "wsl-update", label: "wslUpdateAction" },
      };
    }
    case "wsl_reboot":
      return {
        ...card("wsl_reboot", "rebootTitle", ["rebootBody"]),
        action: { testId: "wsl-restart-now", label: "rebootAction" },
        later: { testId: "wsl-restart-later", label: "rebootLater" },
      };
    case "wsl_memory": {
      const offer = prereq.wanted_bytes > 0;
      return {
        ...card(
          "wsl_memory",
          "memoryTitle",
          offer ? ["memoryBody"] : ["memoryBody", "memoryManual"],
        ),
        action: offer ? { testId: "wsl-memory-apply", label: "memoryAction" } : null,
        consent: offer ? "memoryConsent" : null,
        decline: { testId: "wsl-memory-continue", label: "memoryContinue" },
        vars: {
          available: gib(prereq.current_bytes, 1),
          needed: NEEDED_GB,
          suggested: gib(prereq.wanted_bytes, 0),
          path: WSLCONFIG,
        },
      };
    }
    case "blocked": {
      const blocked = BLOCKED[prereq.code];
      if (!blocked) return null;
      return {
        ...card(prereq.code, blocked.title, blocked.body),
        code: blocked.code ?? [],
        recheck: blocked.fixable ? RECHECK : null,
        vars: { path: WSLCONFIG },
      };
    }
    default:
      return null;
  }
}
