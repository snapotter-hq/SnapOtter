// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Turbo's default task hash covers a workspace's own files plus the manifests
 * and the lockfile. A root config that every workspace's lint or typecheck
 * script reads is outside that set, so an edit to it can be served a cache hit
 * from before the change: `pnpm lint` prints a clean result while the new rule
 * was never run (#6093). `globalDependencies` is the hook that puts those
 * files in the same implicit hash set for every task.
 *
 * The entry list is derived where it can be (root tsconfigs that a workspace
 * extends) so a future config split fails here instead of going stale.
 */
const ROOT = path.resolve(__dirname, "../../..");

type TurboConfig = { globalDependencies?: string[] };

function turboConfig(): TurboConfig {
  return JSON.parse(readFileSync(path.join(ROOT, "turbo.json"), "utf8")) as TurboConfig;
}

function globalDependencies(): string[] {
  return turboConfig().globalDependencies ?? [];
}

function workspaceDirs(): string[] {
  const dirs: string[] = [];
  for (const group of ["apps", "packages"]) {
    for (const entry of readdirSync(path.join(ROOT, group), { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(path.join(ROOT, group, entry.name, "tsconfig.json"))) {
        dirs.push(path.join(ROOT, group, entry.name));
      }
    }
  }
  return dirs;
}

/** Root-relative paths a workspace tsconfig pulls in from outside its own dir. */
function rootTsconfigExtends(): string[] {
  const targets = new Set<string>();
  for (const dir of workspaceDirs()) {
    const config = JSON.parse(readFileSync(path.join(dir, "tsconfig.json"), "utf8")) as {
      extends?: string;
    };
    if (!config.extends) continue;
    const resolved = path.resolve(dir, config.extends);
    const fromWorkspace = path.relative(dir, resolved);
    if (!fromWorkspace.startsWith("..")) continue;
    const fromRoot = path.relative(ROOT, resolved);
    if (fromRoot.startsWith("..")) continue;
    targets.add(fromRoot.split(path.sep).join("/"));
  }
  return [...targets];
}

describe("turbo global input hashing", () => {
  it("hashes the root Biome config into every task", () => {
    // Every workspace's lint script is `biome check`, and Biome resolves the
    // root biome.jsonc while walking up from the workspace. A rule change here
    // has to invalidate the cached lint of every workspace.
    expect(globalDependencies()).toContain("biome.jsonc");
  });

  it("hashes every root tsconfig that a workspace extends", () => {
    const extendsTargets = rootTsconfigExtends();
    expect(extendsTargets.length).toBeGreaterThan(0);
    for (const target of extendsTargets) {
      expect(globalDependencies()).toContain(target);
    }
  });

  it("lists only repo-relative paths that exist", () => {
    for (const entry of globalDependencies()) {
      expect(path.isAbsolute(entry), entry).toBe(false);
      expect(entry.startsWith("../"), entry).toBe(false);
      // Globs are allowed; a plain path has to exist, because a typo silently
      // contributes nothing to the hash and reads as a passing guard.
      if (entry.includes("*")) continue;
      expect(existsSync(path.join(ROOT, entry)), entry).toBe(true);
    }
  });

  it("keeps globalDependencies free of duplicates", () => {
    const declared = globalDependencies();
    expect(new Set(declared).size).toBe(declared.length);
  });
});
