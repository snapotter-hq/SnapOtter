import { describe, expect, it } from "vitest";
import { windowsPrereqView } from "../../../apps/desktop/ui/src/windows/prereq-view.js";
import { en } from "../../../packages/shared/src/i18n/en.js";

const keys = en.desktop.windows as Record<string, string>;
const BLOCKED = [
  "missing_virt",
  "unsupported_arm",
  "windows_too_old",
  "localhost_forwarding_off",
  "wsl_install_incomplete",
];

describe("windowsPrereqView", () => {
  it("returns null for prerequisites that aren't Windows ones", () => {
    expect(windowsPrereqView({ kind: "apparmor_policy" })).toBeNull();
    expect(windowsPrereqView({ kind: "blocked", code: "sandbox_policy_missing" })).toBeNull();
    expect(windowsPrereqView({ kind: "blocked", code: "unsupported_arch" })).toBeNull();
  });

  it("offers install, update and restart as the consented action", () => {
    expect(windowsPrereqView({ kind: "wsl_install" })?.action).toEqual({
      testId: "wsl-install",
      label: "wslInstallAction",
    });
    expect(windowsPrereqView({ kind: "wsl_update" })?.action).toEqual({
      testId: "wsl-update",
      label: "wslUpdateAction",
    });
    expect(windowsPrereqView({ kind: "wsl_reboot" })?.action).toEqual({
      testId: "wsl-restart-now",
      label: "rebootAction",
    });
  });

  it("lets the restart wait", () => {
    expect(windowsPrereqView({ kind: "wsl_reboot" })?.later).toEqual({
      testId: "wsl-restart-later",
      label: "rebootLater",
    });
    expect(windowsPrereqView({ kind: "wsl_install" })?.later).toBeNull();
  });

  it("shows the declined line after a closed UAC prompt", () => {
    expect(windowsPrereqView({ kind: "wsl_install" }, "declined")?.body).toContain("wslDeclined");
    expect(windowsPrereqView({ kind: "wsl_update" }, "declined")?.body).toContain("wslDeclined");
    expect(windowsPrereqView({ kind: "wsl_install" })?.body).not.toContain("wslDeclined");
  });

  it("names each card by its kind or code", () => {
    expect(windowsPrereqView({ kind: "wsl_install" })?.testId).toBe("wsl-card-wsl_install");
    for (const code of BLOCKED) {
      expect(windowsPrereqView({ kind: "blocked", code })?.testId).toBe(`wsl-card-${code}`);
    }
  });

  it("has no action on the blocked cards, and a recheck on the ones a user can fix", () => {
    for (const code of BLOCKED) {
      const view = windowsPrereqView({ kind: "blocked", code });
      expect(view, code).not.toBeNull();
      expect(view?.action, code).toBeNull();
      expect(view?.recheck, code).toEqual(
        code === "unsupported_arm" ? null : { testId: "wsl-check-again", label: "checkAgain" },
      );
    }
    expect(windowsPrereqView({ kind: "blocked", code: "missing_virt" })?.body).toEqual([
      "virtBody",
      "virtFeatureHint",
    ]);
  });

  it("shows the exact fix for forwarding and an incomplete install", () => {
    expect(windowsPrereqView({ kind: "blocked", code: "localhost_forwarding_off" })?.code).toEqual([
      "[wsl2]",
      "localhostForwarding=true",
    ]);
    expect(windowsPrereqView({ kind: "blocked", code: "wsl_install_incomplete" })?.code).toEqual([
      "wsl --install --no-distribution",
    ]);
  });

  it("builds the memory card from bytes", () => {
    const view = windowsPrereqView({
      kind: "wsl_memory",
      current_bytes: 3_984_000 * 1024,
      wanted_bytes: 5 * 2 ** 30,
    });
    expect(view?.vars).toEqual({
      available: "3.8",
      needed: "4.5",
      suggested: "5",
      path: "%USERPROFILE%\\.wslconfig",
    });
    expect(view?.consent).toBe("memoryConsent");
    expect(view?.action).toEqual({ testId: "wsl-memory-apply", label: "memoryAction" });
    expect(view?.decline).toEqual({ testId: "wsl-memory-continue", label: "memoryContinue" });
    const noOffer = windowsPrereqView({
      kind: "wsl_memory",
      current_bytes: 3 * 2 ** 30,
      wanted_bytes: 0,
    });
    expect(noOffer?.action).toBeNull();
    expect(noOffer?.consent).toBeNull();
    expect(noOffer?.body).toContain("memoryManual");
  });

  it("names only keys that exist in en.ts, with every placeholder filled", () => {
    const samples = [
      windowsPrereqView({ kind: "wsl_install" }, "declined"),
      windowsPrereqView({ kind: "wsl_update" }),
      windowsPrereqView({ kind: "wsl_reboot" }),
      windowsPrereqView({ kind: "wsl_memory", current_bytes: 1, wanted_bytes: 5 * 2 ** 30 }),
      windowsPrereqView({ kind: "wsl_memory", current_bytes: 1, wanted_bytes: 0 }),
      ...BLOCKED.map((code) => windowsPrereqView({ kind: "blocked", code })),
    ];
    for (const view of samples) {
      const named = [
        view?.title,
        ...(view?.body ?? []),
        view?.action?.label,
        view?.consent,
        view?.decline?.label,
        view?.later?.label,
        view?.recheck?.label,
      ].filter((k): k is string => typeof k === "string");
      for (const key of named) {
        expect(keys[key], key).toBeTypeOf("string");
        for (const [, name] of keys[key].matchAll(/\{(\w+)\}/gu)) {
          expect(view?.vars, `${key} {${name}}`).toHaveProperty(name);
        }
      }
    }
    expect(keys.working).toBeTypeOf("string");
    expect(en.desktop.notes.wslDistro).toBeTypeOf("string");
  });
});
