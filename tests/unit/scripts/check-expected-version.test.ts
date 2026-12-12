import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = process.cwd();
const scriptPath = path.resolve(root, "scripts/release/check-expected-version.mjs");

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

async function loadScript() {
  return import(pathToFileURL(scriptPath).href);
}

describe("check-expected-version", () => {
  it("accepts an optional leading v and a matching computed version", async () => {
    const { assertExpectedVersion } = await loadScript();
    expect(() => assertExpectedVersion("v2.5.0", "2.5.0")).not.toThrow();
    expect(() => assertExpectedVersion("2.5.0", "2.5.0")).not.toThrow();
  });

  it("names both versions when the computed version differs", async () => {
    const { assertExpectedVersion } = await loadScript();
    expect(() => assertExpectedVersion("2.4.1", "2.5.0")).toThrow(/2\.4\.1.*2\.5\.0/);
  });

  it("rejects a value that is not a semantic version", async () => {
    const { assertExpectedVersion } = await loadScript();
    expect(() => assertExpectedVersion("latest", "2.5.0")).toThrow(/not a semantic version/);
  });

  it("reads the commit-analyzer options from the release config", async () => {
    const { commitAnalyzerOptions } = await loadScript();
    const fixture = mkdtempSync(path.join(tmpdir(), "snapotter-expected-version-"));
    dirs.push(fixture);
    writeFileSync(
      path.join(fixture, ".releaserc.json"),
      JSON.stringify({
        plugins: [
          ["@semantic-release/commit-analyzer", { preset: "conventionalcommits" }],
          "@semantic-release/github",
        ],
      }),
    );

    expect(commitAnalyzerOptions(fixture)).toEqual({ preset: "conventionalcommits" });
  });

  it("refuses a release config without the commit-analyzer entry", async () => {
    const { commitAnalyzerOptions } = await loadScript();
    const fixture = mkdtempSync(path.join(tmpdir(), "snapotter-expected-version-"));
    dirs.push(fixture);
    writeFileSync(
      path.join(fixture, ".releaserc.json"),
      JSON.stringify({ plugins: ["@semantic-release/github"] }),
    );

    expect(() => commitAnalyzerOptions(fixture)).toThrow(/commit-analyzer/);
  });
});
