// Reports Biome lint warnings over exactly the file set `pnpm lint` checks,
// grouped by rule. `tests/unit/infra/lint-warning-ratchet.test.ts` uses the same
// derivation, so the number here and the ratchet baseline cannot drift.
//
// Paths come from the `lint` script in every workspace package.json plus
// `lint:root` at the repository root, not from a hand-written list. A new
// workspace or a new root path joins the report automatically, the same way
// tests/unit/infra/lint-coverage.test.ts follows the gate.
//
// Usage: node scripts/lint-warnings.mjs [--json]

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";

/** Biome's own invocation tokens, which are not paths. */
const BIOME_COMMAND = new Set(["biome", "check", "lint"]);

function scriptPaths(script, prefix) {
  const tokens = script.split(/\s+/).filter(Boolean);
  const args = tokens.filter((token) => !token.startsWith("-") && !BIOME_COMMAND.has(token));
  const paths = [];
  for (const token of args) {
    if (!token.includes("*")) {
      paths.push(`${prefix}${token}`);
      continue;
    }
    const directory = token.slice(0, token.lastIndexOf("/"));
    const pattern = token.slice(token.lastIndexOf("/") + 1);
    const suffix = pattern.slice(pattern.indexOf("*") + 1);
    for (const name of readdirSync(path.join(prefix || ".", directory))) {
      if (!name.includes("/") && name.endsWith(suffix)) {
        paths.push(`${prefix}${directory}/${name}`);
      }
    }
  }
  return paths;
}

function workspaceDirectories(root) {
  const workspace = load(readFileSync(path.join(root, "pnpm-workspace.yaml"), "utf8"));
  const directories = [];
  for (const pattern of workspace.packages) {
    const star = pattern.indexOf("*");
    if (star === -1) {
      directories.push(pattern);
      continue;
    }
    const parent = pattern.slice(0, pattern.lastIndexOf("/"));
    for (const name of readdirSync(path.join(root, parent))) {
      // Local-only scratch directories such as apps/videos have no package.json.
      if (!existsSync(path.join(root, parent, name, "package.json"))) continue;
      if (statSync(path.join(root, parent, name)).isDirectory()) {
        directories.push(`${parent}/${name}`);
      }
    }
  }
  return directories.sort();
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** Every path the lint gate hands to Biome, relative to the repository root. */
export function lintPathList(root) {
  const paths = scriptPaths(readJson(path.join(root, "package.json")).scripts["lint:root"], "");
  for (const directory of workspaceDirectories(root)) {
    const lint = readJson(path.join(root, directory, "package.json")).scripts?.lint;
    if (lint) paths.push(...scriptPaths(lint, `${directory}/`));
  }
  return paths;
}

function biomeBinary(root) {
  return path.join(root, "node_modules", ".bin", "biome");
}

/**
 * Runs Biome over the lint path set.
 * @returns {{ total: number, byRule: Record<string, number>, errors: number, infos: number }}
 */
export function collectLintWarnings(root) {
  const paths = lintPathList(root);
  if (paths.length < 40) {
    throw new Error(
      `lint path derivation found only ${paths.length} paths; the scripts may have changed`,
    );
  }
  const result = spawnSync(
    biomeBinary(root),
    ["lint", "--reporter=json", "--max-diagnostics=none", ...paths],
    { cwd: root, encoding: "utf8", maxBuffer: 256 << 20 },
  );
  if (result.error) throw result.error;
  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new Error(`biome did not return JSON (exit ${result.status}): ${result.stderr}`);
  }
  const byRule = {};
  let errors = 0;
  let infos = 0;
  for (const diagnostic of parsed.diagnostics) {
    if (diagnostic.severity === "warning") {
      byRule[diagnostic.category] = (byRule[diagnostic.category] ?? 0) + 1;
    } else if (diagnostic.severity === "error") {
      errors += 1;
    } else if (diagnostic.severity === "info") {
      infos += 1;
    }
  }
  const total = Object.values(byRule).reduce((sum, count) => sum + count, 0);
  return { total, byRule, errors, infos };
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isCli) {
  const root = path.resolve(import.meta.dirname, "..");
  const report = collectLintWarnings(root);
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(report.byRule, null, 2));
  } else {
    console.log(`Biome lint warnings in pnpm lint scope: ${report.total}`);
    for (const [rule, count] of Object.entries(report.byRule).sort((a, b) => b[1] - a[1])) {
      console.log(`${String(count).padStart(5)}  ${rule}`);
    }
    if (report.errors > 0)
      console.log(`\n${report.errors} errors are separate; pnpm lint fails on them.`);
  }
}
