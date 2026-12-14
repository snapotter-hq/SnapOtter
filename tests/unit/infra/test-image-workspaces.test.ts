import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function read(file: string): string {
  return readFileSync(resolve(root, file), "utf8");
}

/** Every workspace directory the `dir/*` globs in pnpm-workspace.yaml match. */
function workspaces(): string[] {
  const globs = [...read("pnpm-workspace.yaml").matchAll(/^\s*-\s*["']?([\w.-]+)\/\*["']?\s*$/gm)];
  expect(globs.length, "pnpm-workspace.yaml should list dir/* globs").toBeGreaterThan(0);
  return globs.flatMap(([, dir]) =>
    readdirSync(resolve(root, dir), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${dir}/${entry.name}`)
      .filter((workspace) => existsSync(resolve(root, workspace, "package.json"))),
  );
}

/** Dockerfile.test's COPY lines that run before its pnpm install, comments dropped. */
function copiesBeforeInstall(): string[] {
  const lines = read("docker/Dockerfile.test")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => !line.startsWith("#"));
  const install = lines.findIndex((line) => line.startsWith("RUN pnpm install"));
  expect(install, "docker/Dockerfile.test should run pnpm install").toBeGreaterThan(-1);
  return lines.slice(0, install).filter((line) => line.startsWith("COPY "));
}

// #6262: pnpm only installs dependencies for workspaces whose package.json is
// present at install time. The test image listed six of twelve by hand, so when
// doc-engine gained fflate (#4840) every route import failed in the image and
// 541 test files went red in the nightly Docker lane.
describe("test image workspaces", () => {
  it("copies every workspace's package.json before pnpm install", () => {
    const copies = copiesBeforeInstall();
    const missing = workspaces().filter(
      (workspace) =>
        !copies.some((line) => line.split(/\s+/).includes(`${workspace}/package.json`)),
    );
    expect(missing).toEqual([]);
  });
});
