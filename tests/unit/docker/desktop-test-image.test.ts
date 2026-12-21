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
const BASE_PINS = {
  amd64: {
    version: "2.4.0",
    digest: "d3666b8f8d4fca4e9b0cfd945ea361772f1fbee11d5d9dcc64b4f8891ce33585",
  },
  arm64: {
    version: "2.4.0",
    digest: "16e1e9240c182830d6d4104dad31e52d025be5f7e52e07aa0a7cbdece69cf050",
  },
} as const;

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch() {
  const dir = mkdtempSync(path.join(tmpdir(), "so-test-image-"));
  made.push(dir);
  return dir;
}

function bashSnippet(code: string, env: Record<string, string> = {}, cwd = root) {
  return spawnSync("bash", ["-euo", "pipefail", "-c", code], {
    cwd,
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
}

function parseVersion(value: string): [number, number, number] {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/u.exec(value);
  if (!match) throw new Error(`not a semver version: ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  }
  return 0;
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
      "COPY --chmod=0755 docker/entrypoint.sh /usr/local/bin/entrypoint.sh",
      "COPY --chmod=0755 docker/entrypoint-lib.sh /usr/local/bin/entrypoint-lib.sh",
      "COPY --chmod=0755 docker/embedded-lib.sh /usr/local/bin/embedded-lib.sh",
      "COPY --chmod=0755 docker/embedded/postgres-bootstrap.sh /usr/local/bin/embedded-postgres-bootstrap.sh",
      "COPY --chmod=0755 docker/snapotter-admin /usr/local/bin/snapotter-admin",
      "COPY LICENSE /app/LICENSE",
      "COPY docker/fontconfig/35-snapotter-aptos.conf /etc/fonts/conf.d/",
      "COPY docker/s6/s6-rc.d /etc/s6-overlay/s6-rc.d",
    ]) {
      expect(recipe).toContain(line);
    }
    for (const file of [
      "apps/api/static/fonts/LiberationSans-Regular.ttf",
      "packages/ai/python/install_feature.py",
      "docker/feature-manifest.json",
      "docker/wait-for-postgres.mjs",
      "docker/entrypoint.sh",
      "docker/entrypoint-lib.sh",
      "docker/embedded-lib.sh",
      "docker/embedded/postgres-bootstrap.sh",
      "docker/snapotter-admin",
      "LICENSE",
      "docker/fontconfig/35-snapotter-aptos.conf",
      "docker/s6/s6-rc.d/snapotter/run",
    ]) {
      expect(existsSync(path.join(root, file)), file).toBe(true);
    }
  });

  it("existence-checks and byte-compares every runtime helper, script, license, fontconfig and s6 file", () => {
    const existenceMatch = recipe.match(/for f in \\\n([\s\S]*?); do\n {2}docker cp "\$cid:\$f"/u);
    expect(existenceMatch, "existence loop").not.toBeNull();
    if (!existenceMatch) throw new Error("existence loop missing from recipe");
    const existencePaths = existenceMatch[1].split(/\s+/u).filter(Boolean);
    const compareMatch = recipe.match(/for pair in \\\n([\s\S]*?); do/u);
    expect(compareMatch, "byte-compare loop").not.toBeNull();
    if (!compareMatch) throw new Error("byte-compare loop missing from recipe");
    const comparePairs = [...compareMatch[1].matchAll(/"([^"]+):([^"]+)"/gu)].map((m) => ({
      src: m[1],
      dst: m[2],
    }));
    const expected: Array<[string, string]> = [
      [
        "apps/api/static/fonts/LiberationSans-Regular.ttf",
        "/app/apps/api/static/fonts/LiberationSans-Regular.ttf",
      ],
      ["packages/ai/python/install_feature.py", "/app/packages/ai/python/install_feature.py"],
      ["docker/feature-manifest.json", "/app/docker/feature-manifest.json"],
      ["docker/wait-for-postgres.mjs", "/app/docker/wait-for-postgres.mjs"],
      ["docker/reseed-ai-venv.sh", "/usr/local/bin/reseed-ai-venv.sh"],
      ["docker/snapotter-features", "/usr/local/bin/snapotter-features"],
      ["docker/entrypoint.sh", "/usr/local/bin/entrypoint.sh"],
      ["docker/entrypoint-lib.sh", "/usr/local/bin/entrypoint-lib.sh"],
      ["docker/embedded-lib.sh", "/usr/local/bin/embedded-lib.sh"],
      ["docker/embedded/postgres-bootstrap.sh", "/usr/local/bin/embedded-postgres-bootstrap.sh"],
      ["docker/snapotter-admin", "/usr/local/bin/snapotter-admin"],
      ["LICENSE", "/app/LICENSE"],
      ["docker/fontconfig/35-snapotter-aptos.conf", "/etc/fonts/conf.d/35-snapotter-aptos.conf"],
    ];
    for (const [src, dst] of expected) {
      expect(existencePaths, `existence check for ${dst}`).toContain(dst);
      expect(comparePairs, `byte-compare for ${dst}`).toContainEqual({ src, dst });
    }
    expect(existencePaths).toContain("/etc/s6-overlay/s6-rc.d/snapotter/run");
    const s6Loop = recipe.match(
      /s6_root=docker\/s6\/s6-rc\.d\n[\s\S]*?done <<< "\$s6_files"/u,
    )?.[0];
    expect(s6Loop, "s6 compare loop").toBeTruthy();
    if (!s6Loop) throw new Error("s6 compare loop missing from recipe");
    expect(s6Loop).toContain('s6_files=$(find "$s6_root" -type f | sort)');
    expect(s6Loop).toContain("found no s6 service files under $s6_root");
    const s6Fixture = (
      imageFiles: Record<string, string | null>,
      localFiles?: Record<string, string>,
    ) => {
      const dir = scratch();
      const local = localFiles ?? { "a/run": "#!/bin/sh\necho a\n", "b/type": "oneshot\n" };
      mkdirSync(path.join(dir, "docker/s6/s6-rc.d"), { recursive: true });
      for (const [rel, content] of Object.entries(local)) {
        const file = path.join(dir, "docker/s6/s6-rc.d", rel);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, content);
      }
      const imageRoot = path.join(dir, "image");
      for (const [rel, content] of Object.entries(imageFiles)) {
        if (content === null) continue;
        const file = path.join(imageRoot, "etc/s6-overlay/s6-rc.d", rel);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, content);
      }
      const bin = path.join(dir, "bin");
      mkdirSync(bin, { recursive: true });
      writeFileSync(
        path.join(bin, "docker"),
        `#!/bin/sh
[ "$1" = cp ] || exit 2
src=$2
dst=$3
case $src in "fake:"*) rel=$(printf '%s' "$src" | cut -d: -f2-) ;; *) exit 3 ;; esac
cp "$S6_IMAGE_ROOT$rel" "$dst"
`,
      );
      chmodSync(path.join(bin, "docker"), 0o755);
      return { dir, imageRoot, bin };
    };
    const runS6Loop = (fixture: ReturnType<typeof s6Fixture>) => {
      const tmp = path.join(fixture.dir, "tmp");
      mkdirSync(tmp, { recursive: true });
      return bashSnippet(
        s6Loop,
        {
          PATH: `${fixture.bin}:${process.env.PATH ?? ""}`,
          S6_IMAGE_ROOT: fixture.imageRoot,
          cid: "fake",
          tmp,
          tag: "test:s6",
        },
        fixture.dir,
      );
    };
    const matching = s6Fixture({
      "a/run": "#!/bin/sh\necho a\n",
      "b/type": "oneshot\n",
    });
    const ok = runS6Loop(matching);
    expect(ok.status, ok.stderr).toBe(0);
    const different = s6Fixture({
      "a/run": "#!/bin/sh\necho other\n",
      "b/type": "oneshot\n",
    });
    const changed = runS6Loop(different);
    expect(changed.status).toBe(1);
    expect(changed.stderr).toContain("has a different /etc/s6-overlay/s6-rc.d/a/run");
    const missing = s6Fixture({ "a/run": null, "b/type": "oneshot\n" });
    const gone = runS6Loop(missing);
    expect(gone.status).toBe(1);
    expect(gone.stderr).toContain("is missing /etc/s6-overlay/s6-rc.d/a/run");
    const empty = s6Fixture({}, {});
    const none = runS6Loop(empty);
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("found no s6 service files under docker/s6/s6-rc.d");
  });

  it("installs this tree's production dependencies from the lockfile", () => {
    expect(recipe).toContain("pnpm install --frozen-lockfile --prod --ignore-scripts");
    expect(recipe).toContain("supportedArchitectures");
    expect(recipe).toContain("COPY --from=runtime-deps /app /app");
  });

  it("maps TARGETARCH to the native package names checked in runtime-deps", () => {
    for (const arch of ["amd64", "arm64"] as const) {
      const { res, dockerfile } = runRecipeCase({
        arch,
        baseVersion: "2.4.0",
        stubDocker: true,
      });
      expect(res.status, res.stderr).toBe(77);
      expect(dockerfile).toBeDefined();
      if (!dockerfile) throw new Error(`docker build was not reached for ${arch}`);
      for (const pkg of [
        "@img+sharp-linux-$native_cpu",
        "@img+sharp-libvips-linux-$native_cpu",
        "@neplex+vectorizer-linux-$native_cpu-gnu",
      ]) {
        expect(dockerfile).toContain(pkg);
      }
      expect(dockerfile).toContain('find "$dir" -type f');
      const cases = [...dockerfile.matchAll(/case "\$TARGETARCH" in [^\n]*? esac/gu)].map(
        (m) => m[0],
      );
      for (const [variable, expected] of [
        ["pnpm_cpu", arch === "amd64" ? "x64" : "arm64"],
        ["native_cpu", arch === "amd64" ? "x64" : "arm64"],
      ] as const) {
        const caseText = cases.find((text) => text.includes(`${variable}=`));
        expect(caseText, `case for ${variable}`).toBeDefined();
        const mapped = bashSnippet(`${caseText}\nprintf %s "$${variable}"`, {
          TARGETARCH: arch,
        });
        expect(mapped.status, mapped.stderr).toBe(0);
        expect(mapped.stdout).toBe(expected);
        const unsupported = bashSnippet(`${caseText}\nprintf %s "$${variable}"`, {
          TARGETARCH: "riscv64",
        });
        expect(unsupported.status).toBe(1);
        expect(unsupported.stderr).toContain("unsupported TARGETARCH=riscv64");
      }
    }
  });

  it("reads the better-sqlite3 version from the lockfile and maps arch to ELF machine", () => {
    const lookup = recipe.match(
      /sqlite_version=\$\(sed -n '([^']+)' pnpm-lock\.yaml \| head -n 1\)/u,
    )?.[1];
    expect(lookup, "lockfile lookup expression").toBeTruthy();
    const dir = scratch();
    writeFileSync(
      path.join(dir, "pnpm-lock.yaml"),
      [
        "lockfileVersion: '9.0'",
        "",
        "packages:",
        "",
        "  '@types/better-sqlite3@7.6.13':",
        "    version: 11.10.0",
        "  better-sqlite3@12.1.0:",
        "    resolution: {integrity: sha512-test}",
        "",
      ].join("\n"),
    );
    const fixture = bashSnippet(`sed -n '${lookup}' pnpm-lock.yaml | head -n 1`, {}, dir);
    expect(fixture.status, fixture.stderr).toBe(0);
    expect(fixture.stdout.trim()).toBe("12.1.0");
    const realLock = bashSnippet(`sed -n '${lookup}' pnpm-lock.yaml | head -n 1`);
    expect(realLock.status, realLock.stderr).toBe(0);
    expect(realLock.stdout.trim()).toMatch(/^\d+\.\d+\.\d+(?:[-+].*)?$/u);

    const machineCase = recipe.match(/case \$arch in [^\n]*want_machine[^\n]*esac/u)?.[0];
    expect(machineCase, "ELF machine case").toBeTruthy();
    for (const [arch, machine] of [
      ["amd64", "3e"],
      ["arm64", "b7"],
    ] as const) {
      const mapped = bashSnippet(`${machineCase}\nprintf %s "$want_machine"`, { arch });
      expect(mapped.status, mapped.stderr).toBe(0);
      expect(mapped.stdout).toBe(machine);
    }
    expect(recipe).toContain("better_sqlite3.node");
    expect(recipe).toContain("7f454c46");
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

  it("pins one distinct versioned digest per arch and keeps the base at least as new as package.json", () => {
    const treeVersion = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"))
      .version as string;
    expect(() => parseVersion(treeVersion), `package.json version ${treeVersion}`).not.toThrow();
    const pins = [
      ...recipe.matchAll(
        /^\s*(amd64|arm64)\) base_version=(\d+\.\d+\.\d+); base=docker\.io\/snapotter\/snapotter@sha256:([0-9a-f]{64}) ;;$/gmu,
      ),
    ].map((m) => ({ arch: m[1], version: m[2], digest: m[3] }));
    expect(pins).toHaveLength(2);
    expect(
      Object.fromEntries(pins.map(({ arch, version, digest }) => [arch, { version, digest }])),
    ).toEqual(BASE_PINS);
    expect(new Set(pins.map((pin) => pin.digest)).size).toBe(2);
    expect([...recipe.matchAll(/snapotter@sha256:[0-9a-f]{64}/gu)]).toHaveLength(2);
    for (const pin of pins) {
      expect(
        compareVersions(pin.version, treeVersion),
        `base ${pin.version} is older than package.json ${treeVersion}`,
      ).toBeGreaterThanOrEqual(0);
    }
  });

  function runRecipeCase(options: {
    arch?: "amd64" | "arm64";
    baseVersion: string;
    packageVersion?: string;
    lockfile?: string;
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
    if (options.lockfile !== undefined) {
      writeFileSync(path.join(dir, "pnpm-lock.yaml"), options.lockfile);
    } else {
      copyFileSync(path.join(root, "pnpm-lock.yaml"), path.join(dir, "pnpm-lock.yaml"));
    }
    mkdirSync(path.join(dir, "scripts/desktop"), { recursive: true });
    copyFileSync(
      path.join(root, "scripts/desktop/fleet-test-analytics.mjs"),
      path.join(dir, "scripts/desktop/fleet-test-analytics.mjs"),
    );
    const env: NodeJS.ProcessEnv = { ...process.env };
    env.SNAPOTTER_TEST_ANALYTICS_KEY = "phc_fleet_test";
    env.SNAPOTTER_TEST_ANALYTICS_HOST = "http://127.0.0.1:8123";
    let dockerfilePath: string | undefined;
    if (options.stubDocker) {
      const bin = path.join(dir, "bin");
      mkdirSync(bin, { recursive: true });
      dockerfilePath = path.join(dir, "dockerfile");
      writeFileSync(
        path.join(bin, "docker"),
        `#!/bin/sh\ncat > ${JSON.stringify(dockerfilePath)}\nexit 77\n`,
      );
      chmodSync(path.join(bin, "docker"), 0o755);
      env.PATH = `${bin}:${process.env.PATH ?? ""}`;
    }
    const res = spawnSync(
      "bash",
      [path.join(dir, "build-test-image.sh"), options.arch ?? "amd64", "test:version"],
      { cwd: dir, env, encoding: "utf8" },
    );
    const dockerfile =
      dockerfilePath && existsSync(dockerfilePath)
        ? readFileSync(dockerfilePath, "utf8")
        : undefined;
    return { res, dockerfile };
  }

  it("refuses to build over a base older than the tree's package.json", () => {
    const { res, dockerfile } = runRecipeCase({ baseVersion: "0.0.1", stubDocker: true });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("older than this tree's package.json version");
    expect(dockerfile).toBeUndefined();
  });

  it("reports a malformed base version as a parse failure, not an old base", () => {
    const { res, dockerfile } = runRecipeCase({ baseVersion: "2.5", stubDocker: true });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("cannot compare base image version");
    expect(res.stderr).not.toContain("older than this tree's package.json version");
    expect(dockerfile).toBeUndefined();
  });

  it("reports a malformed tree version as a parse failure, not an old base", () => {
    for (const packageVersion of ["2.4", "not-a-version"]) {
      const { res, dockerfile } = runRecipeCase({
        baseVersion: "2.4.0",
        packageVersion,
        stubDocker: true,
      });
      expect(res.status).toBe(2);
      expect(res.stderr).toContain("cannot compare base image version");
      expect(res.stderr).toContain(packageVersion);
      expect(res.stderr).not.toContain("older than this tree's package.json version");
      expect(dockerfile).toBeUndefined();
    }
  });

  it("accepts prerelease suffixes when comparing versions", () => {
    const { res, dockerfile } = runRecipeCase({
      baseVersion: "2.4.0",
      packageVersion: "2.4.0-rc.1",
      stubDocker: true,
    });
    expect(res.status).toBe(77);
    expect(res.stderr).not.toMatch(/older than|cannot compare/u);
    expect(dockerfile).toContain("FROM docker.io/snapotter/snapotter@sha256:");
  });

  it("treats a newer prerelease tree version as newer than the base", () => {
    const { res, dockerfile } = runRecipeCase({
      baseVersion: "2.4.0",
      packageVersion: "2.5.0-rc.1",
      stubDocker: true,
    });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("older than this tree's package.json version");
    expect(res.stderr).not.toContain("cannot compare base image version");
    expect(dockerfile).toBeUndefined();
  });

  it("accepts a base strictly newer than the tree and reaches docker build", () => {
    const { res, dockerfile } = runRecipeCase({
      baseVersion: "2.5.0",
      packageVersion: "2.4.0",
      stubDocker: true,
    });
    expect(res.status).toBe(77);
    expect(res.stderr).not.toMatch(/older than|cannot compare/u);
    expect(dockerfile).toContain("FROM docker.io/snapotter/snapotter@sha256:");
  });

  it("fails before docker when the lockfile has no better-sqlite3 entry", () => {
    const { res, dockerfile } = runRecipeCase({
      baseVersion: "2.4.0",
      lockfile: "lockfileVersion: '9.0'\n",
      stubDocker: true,
    });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("cannot find better-sqlite3 in pnpm-lock.yaml");
    expect(dockerfile).toBeUndefined();
  });
});
