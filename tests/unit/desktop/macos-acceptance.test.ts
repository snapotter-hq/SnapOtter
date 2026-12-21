import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ax = readFileSync(
  path.resolve(import.meta.dirname, "../../../apps/desktop/e2e/macos/ax.js"),
  "utf8",
);

describe("macOS acceptance open panel", () => {
  it("retries the go-to-folder shortcut and typing when key focus is dropped", () => {
    const goTo = ax.slice(ax.indexOf("const goTo ="), ax.indexOf("goTo(path);"));
    expect(goTo).toMatch(/for \(let attempt = 0; attempt < 4 && !focusedField; attempt\+\+\)/u);
    expect(goTo).toContain('se.keystroke("g", { using: ["command down", "shift down"] });');
    expect(goTo).toMatch(/for \(let attempt = 0; attempt < 4 && !typed; attempt\+\+\)/u);
    expect(goTo).toMatch(/until\(3, \(\) => focusedValue\(\) !== null\)/u);
  });

  it("retries Shift+Down until every row is selected or resets the pick", () => {
    expect(ax).toMatch(/for \(let round = 0; round < 4 && !allSelected; round\+\+\)/u);
    expect(ax).toMatch(
      /for \(let attempt = 0; attempt < 4 && !wantUpTo\(i\); attempt\+\+\)[\s\S]*?se\.keyCode\(125, \{ using: \["shift down"\] \}\);/u,
    );
    expect(ax).toContain("if (!selectedNames().has(want[0])) goTo(path);");
  });
});
