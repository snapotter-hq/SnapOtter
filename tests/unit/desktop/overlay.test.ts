import { describe, expect, it } from "vitest";
import { CLOSED, nextOverlay, type Overlay } from "../../../apps/desktop/ui/src/overlay.js";

function run(steps: [view: string, phase: string | null][]): Overlay[] {
  const out: Overlay[] = [];
  let o = CLOSED;
  for (const [view, phase] of steps) {
    o = nextOverlay(o, view, phase);
    out.push(o);
  }
  return out;
}

describe("diagnostics overlay", () => {
  it("opens over the current state and stays while that state holds", () => {
    const seen = run([
      ["diagnostics", null],
      ["diagnostics", "ready"],
      ["diagnostics", "ready"],
    ]);
    expect(seen.map((o) => o.kind)).toEqual(["closed", "open", "open"]);
  });

  it("is dismissed by Repair moving the shell on, and stays dismissed until the hash clears", () => {
    const seen = run([
      ["diagnostics", "ready"],
      ["diagnostics", "stopping"],
      ["diagnostics", "checking"],
      ["diagnostics", "downloading"],
      ["", "downloading"],
    ]);
    expect(seen.map((o) => o.kind)).toEqual([
      "open",
      "dismissed",
      "dismissed",
      "dismissed",
      "closed",
    ]);
  });

  it("is dismissed when a failure card replaces the state it opened over", () => {
    const seen = run([
      ["diagnostics", "downloading"],
      ["diagnostics", "downloading"],
      ["diagnostics", "failed"],
    ]);
    expect(seen.map((o) => o.kind)).toEqual(["open", "open", "dismissed"]);
  });

  it("opens again from the menu after a dismissal", () => {
    const seen = run([
      ["diagnostics", "ready"],
      ["diagnostics", "failed"],
      ["", "failed"],
      ["diagnostics", "failed"],
    ]);
    expect(seen.at(-1)).toEqual({ kind: "open", phase: "failed" });
  });

  it("closes as soon as the hash leaves diagnostics", () => {
    expect(nextOverlay({ kind: "open", phase: "ready" }, "", "ready")).toEqual(CLOSED);
  });
});
