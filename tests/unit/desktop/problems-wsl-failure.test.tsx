// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Problem } from "../../../apps/desktop/ui/src/Problems.js";
import type { ShellState } from "../../../apps/desktop/ui/src/tauri.js";
import { en } from "../../../packages/shared/src/i18n/en.js";

vi.mock("../../../apps/desktop/ui/src/tauri.js", () => ({
  shell: {
    diagnostics: () => Promise.resolve(""),
    retry: vi.fn(),
    repair: vi.fn(),
    quit: vi.fn(),
  },
}));

afterEach(cleanup);

function failed(code: string, relaunch = false): ShellState {
  return { phase: "failed", stage: "prereq", code, log_tail: [], relaunch };
}

describe("the failed prerequisite card", () => {
  it("names WSL setup, not Linux's permission, when a WSL step fails", () => {
    render(<Problem state={failed("wsl_error")} t={en.desktop} locale="en" />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      en.desktop.windows.failedTitle,
    );
    expect(screen.getByText(en.desktop.windows.failedBody)).toBeTruthy();
    expect(screen.queryByText(en.desktop.failure.prereqTitle)).toBeNull();
    expect(screen.getByText("Error code: wsl_error")).toBeTruthy();
    expect(screen.getByTestId("retry")).toBeTruthy();
  });

  it("keeps the permission title for Linux's sandbox step", () => {
    render(<Problem state={failed("sandbox_still_unavailable")} t={en.desktop} locale="en" />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      en.desktop.failure.prereqTitle,
    );
  });

  it("asks to quit and reopen when WSL failed before the supervisor started", () => {
    render(<Problem state={failed("wsl_error", true)} t={en.desktop} locale="en" />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      en.desktop.failure.relaunchTitle,
    );
    expect(screen.getByTestId("quit")).toBeTruthy();
  });
});
