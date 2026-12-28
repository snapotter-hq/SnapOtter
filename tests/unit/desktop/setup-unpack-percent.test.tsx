// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShellState } from "../../../apps/desktop/ui/src/tauri.js";
import { en } from "../../../packages/shared/src/i18n/en.js";

vi.mock("../../../apps/desktop/ui/src/tauri.js", () => ({ shell: {} }));

const { Setup } = await import("../../../apps/desktop/ui/src/Setup.js");

afterEach(cleanup);

function show(state: ShellState, locale = "en") {
  render(
    <Setup
      state={state}
      t={en.desktop}
      locale={locale}
      analytics={null}
      onAnalytics={() => undefined}
      onStart={() => undefined}
    />,
  );
}

const unpacking = (done: number, total: number): ShellState => ({
  phase: "unpacking",
  done,
  total,
});

describe("the unpack percentage", () => {
  it.each([
    [0, 1000, "0%"],
    [429, 1000, "42%"],
    [999, 1000, "99%"],
    // Every byte is written, but the flush or mount after it isn't done.
    [1000, 1000, "99%"],
  ])("shows %i of %i as %s", (done, total, text) => {
    show(unpacking(done, total));
    expect(screen.getByTestId("unpack-percent").textContent).toContain(text);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      text.replace("%", ""),
    );
  });

  it.each(["de", "tr", "ar"])("is written the way %s writes it", (locale) => {
    show(unpacking(42, 100), locale);
    expect(screen.getByTestId("unpack-percent").textContent).toContain(
      new Intl.NumberFormat(locale, { style: "percent" }).format(0.42),
    );
  });

  // The card is aria-live, so visible text that changes gets read out.
  it("isn't read out at every step", () => {
    show(unpacking(42, 100));
    expect(screen.getByTestId("unpack-percent").getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByRole("progressbar").getAttribute("aria-label")).toBe(
      en.desktop.progress.unpacking,
    );
  });

  it("is left out when the size isn't known", () => {
    show(unpacking(500, 0));
    expect(screen.queryByTestId("unpack-percent")).toBeNull();
    expect(screen.getByRole("progressbar").hasAttribute("aria-valuenow")).toBe(false);
  });

  it("is left out of the other steps", () => {
    show({ phase: "starting", cold: true } as ShellState);
    expect(screen.queryByTestId("unpack-percent")).toBeNull();
  });
});
