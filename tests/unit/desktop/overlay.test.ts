import { describe, expect, it } from "vitest";
import {
  CLOSED,
  NO_PHASE,
  nextOverlay,
  notePhase,
  type Overlay,
  type Phases,
} from "../../../apps/desktop/ui/src/overlay.js";

/** Feeds shell events in order; `render` marks where React renders. */
function run(steps: (string | { view: string; render: true })[]): Overlay[] {
  const out: Overlay[] = [];
  let phases: Phases = NO_PHASE;
  let o = CLOSED;
  for (const step of steps) {
    if (typeof step === "string") {
      phases = notePhase(phases, step);
    } else {
      o = nextOverlay(o, step.view, phases.phase === null ? null : phases.changes);
      out.push(o);
    }
  }
  return out;
}

const diag = { view: "diagnostics", render: true } as const;
const app = { view: "", render: true } as const;

describe("phase changes", () => {
  it("count only a new phase, not progress within one", () => {
    let p = notePhase(NO_PHASE, "downloading");
    p = notePhase(p, "downloading");
    expect(p.changes).toBe(1);
    expect(notePhase(p, "verifying").changes).toBe(2);
  });
});

describe("diagnostics overlay", () => {
  it("waits for the first state, then opens and stays while the phase holds", () => {
    const seen = run([diag, "ready", diag, "ready", diag]);
    expect(seen.map((o) => o.kind)).toEqual(["closed", "open", "open"]);
  });

  it("stays open through progress events of the same phase", () => {
    const seen = run(["downloading", diag, "downloading", "downloading", diag]);
    expect(seen.map((o) => o.kind)).toEqual(["open", "open"]);
  });

  it("is dismissed by Repair moving the shell on, and stays dismissed until the hash clears", () => {
    const seen = run(["ready", diag, "stopping", diag, "checking", diag, "downloading", diag, app]);
    expect(seen.map((o) => o.kind)).toEqual([
      "open",
      "dismissed",
      "dismissed",
      "dismissed",
      "closed",
    ]);
  });

  it("is dismissed when events batched into one render come back to the same phase", () => {
    const seen = run(["failed", diag, "checking", "failed", diag]);
    expect(seen.map((o) => o.kind)).toEqual(["open", "dismissed"]);
  });

  it("opens again from the menu after a dismissal", () => {
    const seen = run(["ready", diag, "failed", diag, app, diag]);
    expect(seen.at(-1)?.kind).toBe("open");
  });
});
