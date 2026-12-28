// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShellState } from "../../../apps/desktop/ui/src/tauri.js";
import { en } from "../../../packages/shared/src/i18n/en.js";

const mocks = vi.hoisted(() => ({ checkForUpdates: vi.fn() }));

vi.mock("../../../apps/desktop/ui/src/tauri.js", () => ({
  shell: {
    diagnostics: () => Promise.resolve(""),
    checkForUpdates: mocks.checkForUpdates,
    retry: vi.fn(),
    repair: vi.fn(),
    quit: vi.fn(),
  },
}));

const { Problem } = await import("../../../apps/desktop/ui/src/Problems.js");

afterEach(cleanup);

const failed = (code: string): ShellState => ({
  phase: "failed",
  stage: "download",
  code,
  log_tail: [],
  relaunch: false,
});

describe("the card for an app too old for its runtime", () => {
  it("leads with the update it asks for", () => {
    render(<Problem state={failed("shell_too_old")} t={en.desktop} locale="en" />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      en.desktop.failure.shellTooOldTitle,
    );
    const button = screen.getByTestId("check-updates");
    expect(button.textContent).toBe(en.desktop.menu.checkUpdates);
    fireEvent.click(button);
    expect(mocks.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("retry").className).toBe("secondary");
  });

  it("has no update button on other failures", () => {
    render(<Problem state={failed("sig_invalid")} t={en.desktop} locale="en" />);
    expect(screen.getByTestId("retry").className).toBe("primary");
    expect(screen.queryByTestId("check-updates")).toBeNull();
  });
});
