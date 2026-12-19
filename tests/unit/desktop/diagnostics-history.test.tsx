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
    repair: vi.fn(),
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
