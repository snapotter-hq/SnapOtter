import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

const COMPONENT = path.resolve(
  import.meta.dirname,
  "../../../apps/landing/src/components/StatusIndicator.astro",
);
const source = readFileSync(COMPONENT, "utf8");

/**
 * `is:inline` skips Astro's bundling, so this text reaches the browser exactly
 * as written: no transpile step and no polyfill. Running the extracted string
 * against an `Object` without `hasOwn` is what reproduces Chrome 92 and older.
 */
const script = source.match(/<script is:inline>([\s\S]*?)<\/script>/)?.[1] ?? "";
if (!script) throw new Error("StatusIndicator.astro has no is:inline badge script");

const labels = {
  checking: "Checking status",
  operational: "All systems operational",
  partial: "Partial outage",
  down: "Service disruption",
};

const MARKUP = `<!doctype html>
<span data-status-indicator data-status="checking">
  <span data-status-dot aria-hidden="true"></span>
  <span data-status-label>${labels.checking}</span>
</span>`;

/** Chrome 93 added `Object.hasOwn`; anything older resolves it to undefined. */
const CHROME_92_OBJECT = { prototype: Object.prototype };

type FetchStub = (input: string) => Promise<unknown>;

async function runOnOldEngine(payload: unknown) {
  const dom = new JSDOM(MARKUP);
  const root = dom.window.document.querySelector("[data-status-indicator]") as HTMLElement;
  root.dataset.labels = JSON.stringify(labels);

  // The script's only global dependencies are these three. Passing the old
  // `Object` in as a parameter shadows the real one, which is how the test
  // recreates an engine that predates the helper without an eval.
  const fetchStatus: FetchStub = () =>
    Promise.resolve({ ok: true, json: () => Promise.resolve(payload) });
  const run = new Function("Object", "document", "fetch", script) as (
    objectImpl: typeof CHROME_92_OBJECT,
    documentImpl: Document,
    fetchImpl: FetchStub,
  ) => void;
  run(CHROME_92_OBJECT, dom.window.document, fetchStatus);

  // give the fetch -> json -> handler chain a few macrotasks to settle
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  return root;
}

describe("landing status badge on pre-Chrome-93 engines", () => {
  it("resolves the verdict without relying on Object.hasOwn", async () => {
    const root = await runOnOldEngine({ status: "operational" });
    expect(root.dataset.status).toBe("operational");
    expect(root.querySelector("[data-status-label]")?.textContent).toBe(labels.operational);
  });

  it("keeps inherited names such as toString off the badge", async () => {
    // The own-property check exists because "toString" resolves up the
    // prototype chain. It has to keep working without Object.hasOwn.
    const root = await runOnOldEngine({ status: "toString" });
    expect(root.dataset.status).toBe("checking");
    expect(root.querySelector("[data-status-label]")?.textContent).toBe(labels.checking);
  });

  it("does not call the unsupported Object.hasOwn helper", () => {
    expect(source).not.toMatch(/\bObject\.hasOwn\s*\(/);
  });
});
