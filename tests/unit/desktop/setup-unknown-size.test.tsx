// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShellState } from "../../../apps/desktop/ui/src/tauri.js";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";

vi.mock("../../../apps/desktop/ui/src/tauri.js", () => ({ shell: {} }));

const { Setup } = await import("../../../apps/desktop/ui/src/Setup.js");

const modules = import.meta.glob("../../../packages/shared/src/i18n/*.ts", {
  eager: true,
}) as Record<string, Record<string, never>>;

function desktopOf(code: string) {
  const mod = modules[`../../../packages/shared/src/i18n/${code}.ts`];
  const name = code.replace(/-([a-zA-Z])/gu, (_, c: string) => c.toUpperCase());
  return (mod[name] ?? mod[code])["desktop"];
}

afterEach(cleanup);

/** The paragraph under the setup card's heading. */
function intro(code: string, download_bytes: number, disk_bytes: number): string {
  const state: ShellState = {
    phase: "needs_setup",
    download_bytes,
    disk_bytes,
    ram_short: false,
    is_upgrade: false,
    notes: [],
    analytics_saved: null,
  };
  const { container } = render(
    <Setup state={state} t={desktopOf(code)} locale={code} onStart={() => undefined} />,
  );
  return container.querySelector("h1 + p")?.textContent ?? "";
}

// Removing SnapOtter's data without a network, before any size was saved,
// sends zeros (supervisor.rs reset_data).
describe("the setup card without known sizes", () => {
  it.each(SUPPORTED_LOCALES.map((l) => l.code))("quotes no figure in %s", (code) => {
    const text = intro(code, 0, 0);
    expect(text).not.toBe("");
    expect(text).not.toMatch(/\p{Nd}|[{}]/u);
  });

  it("quotes both figures once they are known", () => {
    const text = intro("en", 3_000_000_000, 12_000_000_000);
    expect(text).toContain("3.0 GB");
    expect(text).toContain("12.0 GB");
  });
});
