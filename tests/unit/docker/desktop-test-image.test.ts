import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

  // The 2.4.0 base also lacks newer runtime assets such as the bundled overlay
  // font, the AI Python sidecar files and the feature manifest.
  it("copies this tree's static, AI python, manifest and helper files", () => {
    for (const line of [
      "COPY apps/api/static /app/apps/api/static",
      "COPY packages/ai/python /app/packages/ai/python",
      "COPY docker/feature-manifest.json /app/docker/feature-manifest.json",
      "COPY docker/wait-for-postgres.mjs /app/docker/wait-for-postgres.mjs",
      "COPY --chmod=0755 docker/reseed-ai-venv.sh /usr/local/bin/reseed-ai-venv.sh",
      "COPY --chmod=0755 docker/snapotter-features /usr/local/bin/snapotter-features",
    ]) {
      expect(recipe).toContain(line);
    }
    for (const file of [
      "apps/api/static/fonts/LiberationSans-Regular.ttf",
      "packages/ai/python/install_feature.py",
      "docker/feature-manifest.json",
      "docker/wait-for-postgres.mjs",
    ]) {
      expect(existsSync(path.join(root, file)), file).toBe(true);
    }
    for (const checked of [
      "/app/apps/api/static/fonts/LiberationSans-Regular.ttf",
      "/app/packages/ai/python/install_feature.py",
      "/app/docker/feature-manifest.json",
      "/usr/local/bin/snapotter-features",
      "/usr/local/bin/reseed-ai-venv.sh",
    ]) {
      expect(recipe, `verifies ${checked}`).toContain(checked);
    }
    expect(recipe).toContain('cmp -s "$src" "$tmp/tree-file"');
  });

  it("installs this tree's production dependencies from the lockfile", () => {
    expect(recipe).toContain("pnpm install --frozen-lockfile --prod --ignore-scripts");
    expect(recipe).toContain("supportedArchitectures");
    expect(recipe).toContain("COPY --from=runtime-deps /app /app");
  });

  it("asserts target-arch native bindings for both amd64 and arm64", () => {
    expect(recipe).toMatch(/amd64\) native_cpu=x64 ;; arm64\) native_cpu=arm64/u);
    expect(recipe).toContain(String.raw`@img+sharp-linux-\$native_cpu`);
    expect(recipe).toContain(String.raw`@img+sharp-libvips-linux-\$native_cpu`);
    expect(recipe).toContain(String.raw`@neplex+vectorizer-linux-\$native_cpu-gnu`);
    expect(recipe).toContain(String.raw`find "\$dir" -type f`);
  });

  it("checks the target-arch better-sqlite3 native binary in the final image", () => {
    expect(recipe).toContain("sqlite_version=$(sed -n");
    expect(recipe).toContain("better_sqlite3.node");
    expect(recipe).toContain("7f454c46");
    expect(recipe).toContain("want_machine=3e");
    expect(recipe).toContain("want_machine=b7");
    expect(recipe).toContain("od -An -tx1 -j18 -N2");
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

  function runVersionCase(options: {
    baseVersion: string;
    packageVersion?: string;
    stubDocker?: boolean;
  }) {
    const dir = scratch();
    const script = recipe.replace(
      /base_version=\d+\.\d+\.\d+/g,
      `base_version=${options.baseVersion}`,
    );
    writeFileSync(path.join(dir, "build-test-image.sh"), script);
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
      version: string;
    };
    if (options.packageVersion) pkg.version = options.packageVersion;
    writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg));
    copyFileSync(path.join(root, "pnpm-lock.yaml"), path.join(dir, "pnpm-lock.yaml"));
    mkdirSync(path.join(dir, "scripts/desktop"), { recursive: true });
    copyFileSync(
      path.join(root, "scripts/desktop/fleet-test-analytics.mjs"),
      path.join(dir, "scripts/desktop/fleet-test-analytics.mjs"),
    );
    const env: NodeJS.ProcessEnv = { ...process.env };
    env.SNAPOTTER_TEST_ANALYTICS_KEY = "phc_fleet_test";
    env.SNAPOTTER_TEST_ANALYTICS_HOST = "http://127.0.0.1:8123";
    if (options.stubDocker) {
      const bin = path.join(dir, "bin");
      mkdirSync(bin, { recursive: true });
      writeFileSync(path.join(bin, "docker"), "#!/bin/sh\nexit 77\n");
      chmodSync(path.join(bin, "docker"), 0o755);
      env.PATH = `${bin}:${process.env.PATH ?? ""}`;
    }
    return spawnSync("bash", [path.join(dir, "build-test-image.sh"), "amd64", "test:version"], {
      cwd: dir,
      env,
      encoding: "utf8",
    });
  }

  it("refuses to build over a base older than the tree's package.json", () => {
    const res = runVersionCase({ baseVersion: "0.0.1" });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("older than this tree's package.json version");
  });

  it("reports a malformed version as a parse failure, not an old base", () => {
    const res = runVersionCase({ baseVersion: "2.5" });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("cannot compare base image version");
    expect(res.stderr).not.toContain("older than this tree's package.json version");
  });

  it("accepts prerelease suffixes when comparing versions", () => {
    const res = runVersionCase({
      baseVersion: "2.4.0",
      packageVersion: "2.4.0-rc.1",
      stubDocker: true,
    });
    expect(res.status).toBe(77);
    expect(res.stderr).not.toMatch(/older than|cannot compare/u);
  });

  it("treats a newer prerelease tree version as newer than the base", () => {
    const res = runVersionCase({ baseVersion: "2.4.0", packageVersion: "2.5.0-rc.1" });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("older than this tree's package.json version");
    expect(res.stderr).not.toContain("cannot compare base image version");
  });
});
