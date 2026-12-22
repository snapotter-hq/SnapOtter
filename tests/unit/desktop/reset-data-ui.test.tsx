// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NativeStrings, ShellState } from "../../../apps/desktop/ui/src/tauri.js";
import { en } from "../../../packages/shared/src/i18n/index.js";

const mocks = vi.hoisted(() => ({
  emit: null as ((s: ShellState) => void) | null,
  setNativeStrings: vi.fn<(strings: NativeStrings) => Promise<void>>(() => Promise.resolve()),
}));

vi.mock("../../../apps/desktop/ui/src/tauri.js", () => ({
  shell: {
    getState: () => Promise.resolve({ phase: "ready" }),
    onState: (cb: (s: ShellState) => void) => {
      mocks.emit = cb;
      return Promise.resolve(() => undefined);
    },
    setNativeStrings: mocks.setNativeStrings,
    diagnostics: () => Promise.resolve(""),
    openApp: vi.fn(),
    retry: vi.fn(),
    repair: vi.fn(),
    quit: vi.fn(),
  },
}));

const { App } = await import("../../../apps/desktop/ui/src/App.js");

beforeEach(() => {
  mocks.setNativeStrings.mockClear();
});
afterEach(cleanup);

describe("Remove SnapOtter Data in the desktop page", () => {
  it("sends the menu label and confirmation strings to the native shell", async () => {
    render(<App />);
    await screen.findByTestId("app-back");
    await waitFor(() => expect(mocks.setNativeStrings).toHaveBeenCalled());
    const sent = mocks.setNativeStrings.mock.calls[0]?.[0];
    expect(sent?.removeData).toBe(en.desktop.menu.removeData);
    expect(sent?.reset).toEqual(en.desktop.reset);
    expect(sent?.reset.title).toBe("Remove SnapOtter Data?");
    expect(sent?.reset.confirm).toBe("Remove Data");
  });

  it("shows setup again after the shell stops and rechecks during a reset", async () => {
    render(<App />);
    await screen.findByTestId("app-back");
    act(() => mocks.emit?.({ phase: "stopping" }));
    expect(await screen.findByText(en.desktop.progress.stopping)).toBeTruthy();
    act(() => mocks.emit?.({ phase: "checking" }));
    expect(screen.queryByTestId("app-back")).toBeNull();
    act(() =>
      mocks.emit?.({
        phase: "needs_setup",
        download_bytes: 2_000_000_000,
        disk_bytes: 12_000_000_000,
        ram_short: false,
        is_upgrade: false,
        notes: [],
        analytics_saved: null,
        analytics_unknown: false,
      }),
    );
    expect(await screen.findByTestId("setup-start")).toBeTruthy();
  });

  it("asks about analytics again, unticked, when a damaged config lost the choice", async () => {
    render(<App />);
    await screen.findByTestId("app-back");
    act(() =>
      mocks.emit?.({
        phase: "needs_setup",
        download_bytes: 2_000_000_000,
        disk_bytes: 12_000_000_000,
        ram_short: false,
        is_upgrade: true,
        notes: [],
        analytics_saved: null,
        analytics_unknown: true,
      }),
    );
    const box = (await screen.findByTestId("setup-analytics-checkbox")) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(false);
    act(() => box.click());
    expect(box.checked).toBe(true);
  });

  it("shows the reset failure card when a reset cannot stop the runtime", async () => {
    render(<App />);
    await screen.findByTestId("app-back");
    act(() =>
      mocks.emit?.({
        phase: "failed",
        stage: "vm_boot",
        code: "reset_stop_failed",
        log_tail: [],
        relaunch: false,
      }),
    );
    expect(await screen.findByText(en.desktop.reset.failedTitle)).toBeTruthy();
    expect(screen.getByText(en.desktop.reset.failedBody)).toBeTruthy();
    expect(screen.getByTestId("retry")).toBeTruthy();
  });

  it("uses generic stop copy when a non-reset operation cannot stop the runtime", async () => {
    render(<App />);
    await screen.findByTestId("app-back");
    act(() =>
      mocks.emit?.({
        phase: "failed",
        stage: "vm_boot",
        code: "runtime_stop_failed",
        log_tail: [],
        relaunch: false,
      }),
    );
    expect(await screen.findByText(en.desktop.failure.stopTitle)).toBeTruthy();
    expect(screen.getByText(en.desktop.failure.stopBody)).toBeTruthy();
    expect(screen.queryByText(en.desktop.reset.failedTitle)).toBeNull();
    expect(screen.getByTestId("retry")).toBeTruthy();
  });
});
