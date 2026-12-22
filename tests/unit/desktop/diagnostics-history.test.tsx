// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellState } from "../../../apps/desktop/ui/src/tauri.js";

// The Diagnostics menu item shows the bundled page with #diagnostics, and the
// shell leaves it with location.replace. If opening or closing the overlay
// added a history entry, Back from the app would land on Diagnostics again.
const mocks = vi.hoisted(() => ({
  emit: null as ((s: ShellState) => void) | null,
  openApp: vi.fn(),
  retry: vi.fn(),
  startSetup: vi.fn(),
  repair: vi.fn(),
}));

vi.mock("../../../apps/desktop/ui/src/tauri.js", () => ({
  shell: {
    getState: () => Promise.resolve({ phase: "ready" }),
    onState: (cb: (s: ShellState) => void) => {
      mocks.emit = cb;
      return Promise.resolve(() => undefined);
    },
    setNativeStrings: () => Promise.resolve(),
    diagnostics: () => Promise.resolve(""),
    openApp: mocks.openApp,
    retry: mocks.retry,
    startSetup: mocks.startSetup,
    repair: mocks.repair,
    quit: vi.fn(),
  },
}));

const { App } = await import("../../../apps/desktop/ui/src/App.js");

/** What the shell's menu handler runs on the bundled page. */
const openFromMenu = () => act(() => window.location.replace("#diagnostics"));

beforeEach(() => {
  window.history.replaceState(null, "", "/index.html");
  mocks.openApp.mockClear();
});
afterEach(cleanup);

describe("the Diagnostics overlay and the history", () => {
  it("opens and goes back to the app without adding a history entry", async () => {
    const before = window.history.length;
    render(<App />);
    await screen.findByTestId("app-back");
    openFromMenu();
    fireEvent.click(await screen.findByTestId("diagnostics-back"));
    expect(mocks.openApp).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe("");
    expect(window.history.length).toBe(before);
    expect(await screen.findByTestId("app-back")).toBeTruthy();
  });

  it("is dismissed by a phase change without adding a history entry", async () => {
    const before = window.history.length;
    render(<App />);
    await screen.findByTestId("app-back");
    openFromMenu();
    await screen.findByTestId("diagnostics-back");
    act(() =>
      mocks.emit?.({
        phase: "failed",
        stage: "vm_boot",
        code: "runtime_exited",
        log_tail: [],
        relaunch: false,
      }),
    );
    expect(await screen.findByTestId("setup-error")).toBeTruthy();
    expect(window.location.hash).toBe("");
    expect(window.history.length).toBe(before);
  });

  it("shows the paused card over the app, whose button wakes the runtime", async () => {
    mocks.retry.mockClear();
    render(<App />);
    await screen.findByTestId("app-back");
    act(() => mocks.emit?.({ phase: "paused" }));
    fireEvent.click(await screen.findByTestId("paused-resume"));
    expect(mocks.retry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading").textContent).toBe("SnapOtter is paused");
  });
});

// The menu item works in every phase, so the page it opens can cover a card
// the user still needs.
describe("leaving Diagnostics while the app isn't running", () => {
  const setup: ShellState = {
    phase: "needs_setup",
    download_bytes: 3_000_000_000,
    disk_bytes: 12_000_000_000,
    ram_short: false,
    is_upgrade: false,
    notes: [],
    analytics_saved: null,
  };
  const show = async (state: ShellState) => {
    render(<App />);
    await screen.findByTestId("app-back");
    act(() => mocks.emit?.(state));
  };

  it.each<[string, ShellState, string]>([
    ["setup", setup, "setup-start"],
    ["paused", { phase: "paused" }, "paused-resume"],
    [
      "failed",
      { phase: "failed", stage: "download", code: "network", log_tail: [], relaunch: false },
      "retry",
    ],
  ])("goes back to the %s card", async (_name, state, control) => {
    await show(state);
    await screen.findByTestId(control);
    openFromMenu();
    fireEvent.click(await screen.findByTestId("diagnostics-back"));
    expect(await screen.findByTestId(control)).toBeTruthy();
    expect(window.location.hash).toBe("");
    // There is no app page to open yet.
    expect(mocks.openApp).not.toHaveBeenCalled();
  });

  it("keeps the analytics opt-out across the trip", async () => {
    await show(setup);
    fireEvent.click(await screen.findByTestId("setup-analytics-checkbox"));
    openFromMenu();
    fireEvent.click(await screen.findByTestId("diagnostics-back"));
    const box = await screen.findByTestId<HTMLInputElement>("setup-analytics-checkbox");
    expect(box.checked).toBe(false);
    fireEvent.click(screen.getByTestId("setup-start"));
    expect(mocks.startSetup).toHaveBeenCalledWith(false);
  });
});

// The supervisor handles one command at a time, so a Repair clicked during an
// install used to wait and then delete the runtime that install had finished.
describe("Repair in Diagnostics", () => {
  const repairIn = async (state: ShellState) => {
    render(<App />);
    await screen.findByTestId("app-back");
    act(() => mocks.emit?.(state));
    openFromMenu();
    // The failure card has a Repair button of its own, which goes away once
    // the page opens. Only the page has a Back button.
    await screen.findByTestId("diagnostics-back");
    return screen.getByTestId<HTMLButtonElement>("diagnostics-repair");
  };

  it.each<ShellState>([
    { phase: "checking" },
    { phase: "prereq_running", prereq: { kind: "wsl_install" } },
    { phase: "downloading", done: 1, total: 2, bytes_per_sec: 1 },
    { phase: "verifying" },
    { phase: "unpacking", done: 1, total: 2 },
    { phase: "starting", cold: true },
    { phase: "stopping" },
  ])("is off while $phase", async (state) => {
    mocks.repair.mockClear();
    const button = await repairIn(state);
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(mocks.repair).not.toHaveBeenCalled();
  });

  it.each<ShellState>([
    { phase: "ready" },
    { phase: "paused" },
    { phase: "failed", stage: "vm_boot", code: "x", log_tail: [], relaunch: false },
  ])("works while $phase", async (state) => {
    mocks.repair.mockClear();
    fireEvent.click(await repairIn(state));
    expect(mocks.repair).toHaveBeenCalledTimes(1);
  });
});
