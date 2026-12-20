import { statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  COMPARE_DEMO,
  formatBytes,
  savedPercent,
} from "../../../apps/landing/src/lib/compare-demo.js";

const PUBLIC = path.resolve(import.meta.dirname, "../../../apps/landing/public");

describe("compare demo", () => {
  it.each([
    ["original", COMPARE_DEMO.original],
    ["compressed", COMPARE_DEMO.compressed],
  ])("the recorded %s size matches the file on disk", (_name, file) => {
    expect(statSync(path.join(PUBLIC, file.src)).size).toBe(file.bytes);
  });

  it("the compressed file is the smaller one", () => {
    expect(COMPARE_DEMO.compressed.bytes).toBeLessThan(COMPARE_DEMO.original.bytes);
  });

  it("formats sizes in decimal units", () => {
    expect(formatBytes(1_311_913)).toBe("1.3 MB");
    expect(formatBytes(109_916)).toBe("110 KB");
  });

  it("rounds the saving to a whole percent", () => {
    expect(savedPercent(1000, 80)).toBe(92);
  });
});
