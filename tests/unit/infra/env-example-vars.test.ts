import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every variable documented in `.env.example` promises a knob an operator can
 * turn. `APP_NAME=snapotter` sat there while no code path read it (#5939), so
 * setting it did nothing. Keep `.env.example` honest by requiring every listed
 * variable to be referenced in runtime or container sources, or named below as
 * an external SDK variable read by a dependency directly.
 */
const EXTERNAL_SDK_VARS = new Set([
  "OTEL_SERVICE_NAME",
  "OTEL_TRACES_SAMPLER",
  "OTEL_TRACES_EXPORTER",
]);

const root = resolve(import.meta.dirname, "../../..");

function documentedEnvVars(): string[] {
  const text = readFileSync(resolve(root, ".env.example"), "utf8");
  const seen = new Set<string>();
  for (const match of text.matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)) {
    seen.add(match[1]);
  }
  return [...seen];
}

function runtimeSourceFiles(): string[] {
  const roots = [
    resolve(root, "apps/api/src"),
    resolve(root, "apps/web/src"),
    resolve(root, "docker"),
  ];
  const packagesDir = resolve(root, "packages");
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const sub of ["src", "python"]) {
      const candidate = join(packagesDir, entry.name, sub);
      if (existsSync(candidate)) roots.push(candidate);
    }
  }

  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (
        entry.name === "node_modules" ||
        entry.name === "dist" ||
        entry.name === ".venv" ||
        entry.name === "tests"
      ) {
        continue;
      }
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (
        /\.(ts|tsx|js|mjs|cjs|py|sh)$/.test(entry.name) ||
        entry.name.startsWith("Dockerfile")
      ) {
        files.push(full);
      }
    }
  };
  for (const dir of roots) walk(dir);
  return files;
}

describe(".env.example variables are read by runtime code (#5939)", () => {
  const vars = documentedEnvVars();

  it("does not advertise the unused APP_NAME knob", () => {
    expect(vars).not.toContain("APP_NAME");
  });

  it("only documents variables referenced in runtime code or external SDKs", () => {
    expect(vars.length).toBeGreaterThan(50);
    const corpus = runtimeSourceFiles()
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    const unread = vars.filter(
      (name) => !EXTERNAL_SDK_VARS.has(name) && !new RegExp(`\\b${name}\\b`).test(corpus),
    );
    expect(unread).toEqual([]);
  });
});
