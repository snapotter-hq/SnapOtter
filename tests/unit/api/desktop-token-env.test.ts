import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const API_SRC = resolve(import.meta.dirname, "../../../apps/api/src");
const TOKEN = "a".repeat(64);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.ts$/u.test(name) && !/\.test\.ts$/u.test(name) ? [path] : [];
  });
}

describe("the desktop launch token after boot", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    vi.resetModules();
  });

  it("is parsed into env and gone from process.env", async () => {
    vi.resetModules();
    process.env.SNAPOTTER_DESKTOP = "1";
    process.env.SNAPOTTER_DESKTOP_TOKEN = TOKEN;
    const { env } = await import("../../../apps/api/src/config.js");
    expect(env.SNAPOTTER_DESKTOP_TOKEN).toBe(TOKEN);
    expect(process.env.SNAPOTTER_DESKTOP_TOKEN).toBeUndefined();
  });

  // The deletion is safe only while nothing parses the environment a second
  // time (it would fail desktop validation) and nothing starts a child that
  // needs the token from its environment. runInWorker's threads (#5299) are
  // the one exception: they start after the deletion and run plain .mjs
  // modules that can't reach config.ts, so they never read the token.
  it("has one loadEnv call site and no worker threads or forks outside runInWorker", () => {
    // The definition (`function loadEnv(`) is excluded. Comments mention loadEnv() too (desktop-mode.ts does), so look at code lines only.
    const codeLines = (f: string) =>
      readFileSync(f, "utf8")
        .split("\n")
        .filter((line) => !/^\s*(\/\/|\*|\/\*)/u.test(line));
    const files = sourceFiles(API_SRC);
    const callers = files.filter((f) =>
      codeLines(f).some((line) => /(?<!function )\bloadEnv\(/u.test(line)),
    );
    expect(callers.map((f) => f.slice(API_SRC.length + 1))).toEqual(["config.ts"]);
    const runner = join(API_SRC, "lib/run-in-worker.ts");
    for (const f of files) {
      for (const line of codeLines(f)) {
        expect(line, f).not.toMatch(/\bfork\(/u);
        if (f !== runner) expect(line, f).not.toMatch(/new Worker\(|worker_threads/u);
      }
    }
  });

  it("gives runInWorker's thread modules no route back to config.ts", () => {
    const workerModules = readdirSync(join(API_SRC, "lib"))
      .filter((name) => name.endsWith(".mjs"))
      .map((name) => join(API_SRC, "lib", name));
    expect(workerModules.length).toBeGreaterThan(0);
    for (const f of workerModules) {
      const specifiers = [
        ...readFileSync(f, "utf8").matchAll(/\bfrom\s+"([^"]+)"|import\(\s*"([^"]+)"/gu),
      ].map((m) => m[1] ?? m[2]);
      for (const spec of specifiers) expect(spec, f).not.toMatch(/^[./]/u);
      expect(readFileSync(f, "utf8"), f).not.toMatch(/process\.env/u);
    }
  });
});
