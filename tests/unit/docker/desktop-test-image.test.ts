import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const RECIPE = path.join(root, "docker/desktop/build-test-image.sh");
const RUN = path.join(root, "docker/s6/s6-rc.d/snapotter/run");
const recipe = readFileSync(RECIPE, "utf8");
const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch() {
  const dir = mkdtempSync(path.join(tmpdir(), "so-test-image-"));
  made.push(dir);
  return dir;
}

describe("desktop test image recipe", () => {
  it("parses as bash", () => {
    const res = spawnSync("bash", ["-n", RECIPE], { encoding: "utf8" });
    expect(res.status, res.stderr).toBe(0);
  });

  // #6605: the s6 run script starts node with --import ./dist/tracing.js and
  // ./dist/instrument.js, then dist/index.js. The 2.3.0 image had no dist/,
  // so every boot died with ERR_MODULE_NOT_FOUND.
  it("builds and copies the API dist entrypoints the s6 run script imports", () => {
    const run = readFileSync(RUN, "utf8");
    const imports = [...run.matchAll(/--import\s+\.\/(dist\/[^\s"]+)/gu)].map((m) => m[1]);
    expect(imports).toEqual(["dist/tracing.js", "dist/instrument.js"]);
    expect(run).toMatch(/dist\/index\.js/u);

    expect(recipe).toContain("pnpm --filter @snapotter/api... build");
    expect(recipe).toContain("COPY scripts/bundle-api.mjs ./scripts/");
    expect(recipe).toContain("COPY --from=builder /app/apps/api/dist /app/apps/api/dist");
    for (const entry of ["index.js", "tracing.js", "instrument.js"]) {
      expect(recipe, `verifies apps/api/dist/${entry}`).toContain(`apps/api/dist/${entry}`);
    }
  });

  // The API bundle keeps @snapotter/* external and resolves them through the
  // snapotter-prod export condition, which points at packages/*/dist.
  it("copies every workspace package dist and the manifest that selects it", () => {
    for (const pkg of [
      "shared",
      "image-engine",
      "media-engine",
      "doc-engine",
      "ai",
      "enterprise",
    ]) {
      expect(recipe).toContain(
        `COPY --from=builder /app/packages/${pkg}/dist /app/packages/${pkg}/dist`,
      );
      expect(recipe).toContain(`packages/${pkg}/dist/index.js`);
    }
    expect(recipe).toContain("packages/shared/package.json");
    expect(recipe).toContain('"snapotter-prod"');
  });

  it("installs this tree's production dependencies from the lockfile", () => {
    expect(recipe).toContain("pnpm install --frozen-lockfile --prod --ignore-scripts");
    expect(recipe).toContain("supportedArchitectures");
    expect(recipe).toContain("COPY --from=runtime-deps /app /app");
  });

  it("keeps the final stage COPY only so arm64 builds without emulation", () => {
    const final = recipe.slice(recipe.indexOf("FROM $base"));
    const lines = final
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
    expect(lines[0]).toBe("FROM $base");
    expect(lines.filter((line) => line.startsWith("RUN "))).toEqual([]);
    expect(recipe).toMatch(
      /FROM --platform=\\\$BUILDPLATFORM .* AS runtime-deps[\s\S]*?ARG TARGETARCH/u,
    );
  });

  it("pins a base image at least as new as this tree's package.json version", () => {
    const treeVersion = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"))
      .version as string;
    const matches = [...recipe.matchAll(/base_version=(\d+\.\d+\.\d+)/gu)].map((m) => m[1]);
    expect(matches).toHaveLength(2);
    for (const version of matches) {
      const base = version.split(".").map(Number);
      const tree = treeVersion.split(".").map(Number);
      const notOlder =
        base[0] > tree[0] ||
        (base[0] === tree[0] && (base[1] > tree[1] || (base[1] === tree[1] && base[2] >= tree[2])));
      expect(notOlder, `base ${version} is older than package.json ${treeVersion}`).toBe(true);
    }
    for (const digest of [...recipe.matchAll(/snapotter@sha256:([0-9a-f]{64})/gu)]) {
      expect(digest[1]).toHaveLength(64);
    }
  });

  it("refuses to build over a base older than the tree's package.json", () => {
    const dir = scratch();
    const stale = recipe.replace(/base_version=\d+\.\d+\.\d+/g, "base_version=0.0.1");
    expect(stale).not.toBe(recipe);
    writeFileSync(path.join(dir, "build-test-image.sh"), stale);
    cpSync(path.join(root, "package.json"), path.join(dir, "package.json"));
    const res = spawnSync("bash", [path.join(dir, "build-test-image.sh"), "amd64", "test:stale"], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("older than this tree's package.json version");
  });
});
