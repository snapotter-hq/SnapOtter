import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const demoMainPath = path.resolve(process.cwd(), "apps/demo/src/main.tsx");

function expectBefore(source: string, earlier: string, later: string) {
  const earlierIndex = source.indexOf(earlier);
  const laterIndex = source.indexOf(later);

  expect(earlierIndex, `${earlier} should exist in the demo entry`).toBeGreaterThanOrEqual(0);
  expect(laterIndex, `${later} should exist in the demo entry`).toBeGreaterThanOrEqual(0);
  expect(earlierIndex, `${earlier} should run before ${later}`).toBeLessThan(laterIndex);
}

describe("demo boot", () => {
  it("installs the chunk reload handler after the mocks and before loading the app", () => {
    const source = readFileSync(demoMainPath, "utf8");

    expect(source).toContain('import { installChunkReloadHandler } from "@/lib/chunk-reload";');

    // The mocks must be in place before App's module reads window.location, and
    // the handler must be listening before the first lazy page chunk loads.
    expectBefore(source, "installMocks();", "installChunkReloadHandler();");
    expectBefore(source, "installChunkReloadHandler();", 'await import("@/App")');
  });
});
