import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  API_PACKAGE_ROOT,
  API_STATIC_DIR,
  REPO_ROOT,
  resolveApiRoots,
} from "../../../apps/api/src/lib/api-paths.js";
import { bundleApi } from "../../../scripts/bundle-api.mjs";

const root = resolve(import.meta.dirname, "../../..");
const apiDir = resolve(root, "apps/api");

function countJsFiles(dir: string): number {
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) count += countJsFiles(full);
    else if (entry.isFile() && entry.name.endsWith(".js")) count++;
  }
  return count;
}

async function ensureWorkspaceDistForProdCondition(createdDistDirs: string[]): Promise<void> {
  const apiRequire = createRequire(join(apiDir, "package.json"));
  const tsxRequire = createRequire(apiRequire.resolve("tsx/package.json"));
  const esbuild = tsxRequire("esbuild") as {
    build: (opts: Record<string, unknown>) => Promise<unknown>;
  };

  for (const pkg of ["shared", "ai", "enterprise", "image-engine", "media-engine", "doc-engine"]) {
    const pkgDir = resolve(root, "packages", pkg);
    const distDir = join(pkgDir, "dist");
    if (existsSync(join(distDir, "index.js"))) continue;

    createdDistDirs.push(distDir);
    const entryPoints: Record<string, string> = { index: join(pkgDir, "src/index.ts") };
    if (pkg === "shared" && existsSync(join(pkgDir, "src/server/index.ts"))) {
      entryPoints["server/index"] = join(pkgDir, "src/server/index.ts");
    }
    await esbuild.build({
      absWorkingDir: pkgDir,
      entryPoints,
      outdir: distDir,
      bundle: true,
      splitting: true,
      platform: "node",
      format: "esm",
      target: "node22",
      packages: "external",
      logLevel: "silent",
    });
  }
}

function collectTsFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...collectTsFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".ts")) files.push(full);
  }
  return files;
}

describe("resolveApiRoots (#4805)", () => {
  it("avoids depth-sensitive import.meta.dirname and __dirname across apps/api/src", () => {
    const offenders: string[] = [];
    for (const file of collectTsFiles(join(apiDir, "src"))) {
      if (file.endsWith("/lib/api-paths.ts")) continue;
      const src = readFileSync(file, "utf8");
      if (
        /\bimport\.meta\.dirname\b/.test(src) ||
        /\b__dirname\b/.test(src) ||
        /new URL\(\s*["']\.\./.test(src)
      ) {
        offenders.push(file.slice(root.length + 1));
      }
    }
    expect(
      offenders,
      "Use API_PACKAGE_ROOT / API_CODE_ROOT / API_STATIC_DIR / REPO_ROOT from apps/api/src/lib/api-paths.ts so esbuild-flattened dist/ chunks resolve paths identically",
    ).toEqual([]);
  });

  it("resolves identical package, repo, and static roots from nested src and flat dist modules", () => {
    const fromNestedSrc = resolveApiRoots(
      pathToFileURL(resolve(apiDir, "src/routes/tools/optimize-svg.ts")).href,
    );
    const fromFlatDist = resolveApiRoots(pathToFileURL(resolve(apiDir, "dist/index.js")).href);
    const fromDistChunk = resolveApiRoots(
      pathToFileURL(resolve(apiDir, "dist/chunk-ABCDEF12.js")).href,
    );
    const fromDistScript = resolveApiRoots(
      pathToFileURL(resolve(apiDir, "dist/scripts/admin-recovery.js")).href,
    );

    expect(API_PACKAGE_ROOT).toBe(apiDir);
    expect(REPO_ROOT).toBe(root);
    expect(API_STATIC_DIR).toBe(resolve(apiDir, "static"));

    expect(fromNestedSrc).toEqual({
      packageRoot: apiDir,
      codeRoot: resolve(apiDir, "src"),
    });
    for (const resolved of [fromFlatDist, fromDistChunk, fromDistScript]) {
      expect(resolved).toEqual({
        packageRoot: apiDir,
        codeRoot: resolve(apiDir, "dist"),
      });
    }
  });
});

describe("esbuild production API bundle (#4805)", () => {
  let outDir: string;
  const createdWorkspaceDists: string[] = [];

  beforeAll(async () => {
    // CI runs unit tests on a fresh checkout before `pnpm build`; materialize
    // any missing workspace dist/ entrypoints so `--conditions=snapotter-prod`
    // resolves cleanly, and clean up only what this suite created.
    await ensureWorkspaceDistForProdCondition(createdWorkspaceDists);
    // Place temporary bundle inside apps/api/.dist-* so Node ESM resolves apps/api/node_modules
    outDir = mkdtempSync(join(apiDir, ".dist-test-4805-"));
    await bundleApi({ apiDir, outDir });
  }, 30_000);

  afterAll(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true });
    for (const dir of createdWorkspaceDists) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("bundles the API into a compact chunk set with runtime assets and source maps", () => {
    for (const rel of [
      "index.js",
      "index.js.map",
      "tracing.js",
      "tracing.js.map",
      "instrument.js",
      "instrument.js.map",
      "scripts/admin-recovery.js",
      "scripts/preload-features.js",
      "scripts/mfa-recover.js",
      "db/sqlite-import.js",
      "mcp/cli.js",
      "openapi.yaml",
      "lib/svgo-worker.mjs",
      "assets/frames",
    ]) {
      expect(existsSync(join(outDir, rel)), `missing ${rel} in bundled dist`).toBe(true);
    }

    // Unbundled tsc emitted ~446 .js files in apps/api/dist; bundling collapses
    // static boot routes into index.js + shared preload/lazy chunks (< 90 .js files)
    // and emits zero .d.ts files.
    const jsCount = countJsFiles(outDir);
    expect(jsCount).toBeLessThan(90);
    expect(readdirSync(outDir).some((name) => name.endsWith(".d.ts"))).toBe(false);
  });

  it.each([
    ["scripts/admin-recovery.js", "offline account and MFA recovery"],
    ["scripts/mfa-recover.js", "offline account and MFA recovery"],
    ["scripts/preload-features.js", "snapotter-features: install AI feature bundles unattended"],
  ])("runs %s --help under plain Node without tsx", (scriptRel, expectedHelp) => {
    const res = spawnSync(
      process.execPath,
      ["--conditions=snapotter-prod", "--enable-source-maps", join(outDir, scriptRel), "--help"],
      {
        cwd: apiDir,
        encoding: "utf8",
      },
    );

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain(expectedHelp);
    // mfa-recover delegates to admin-recovery; ensure the help text is printed once, not twice.
    expect(res.stdout.split(expectedHelp).length - 1).toBe(1);
  });

  it("shares one tracing and analytics-gate chunk across --import preloads and dist/index.js", () => {
    const indexSrc = readFileSync(join(outDir, "index.js"), "utf8");
    const tracingSrc = readFileSync(join(outDir, "tracing.js"), "utf8");
    const instrumentSrc = readFileSync(join(outDir, "instrument.js"), "utf8");

    const tracingChunks = [...tracingSrc.matchAll(/from\s+["'](\.\/chunk-[^"']+\.js)["']/g)].map(
      (m) => m[1],
    );
    expect(tracingChunks.length).toBeGreaterThan(0);
    expect(
      tracingChunks.some((chunk) => indexSrc.includes(chunk)),
      "index.js and tracing.js must share the tracing state chunk",
    ).toBe(true);

    const instrumentChunks = [
      ...instrumentSrc.matchAll(/from\s+["'](\.\/(?:chunk|analytics-gate)-[^"']+\.js)["']/g),
    ].map((m) => m[1]);
    expect(instrumentChunks.length).toBeGreaterThan(0);
    expect(
      instrumentChunks.some((chunk) => indexSrc.includes(chunk)),
      "index.js and instrument.js must share the analytics-gate state chunk",
    ).toBe(true);
  });

  it("keeps optional SSO, proxy, static, and heavy tool dependencies out of top-level index.js imports", () => {
    const indexJs = readFileSync(join(outDir, "index.js"), "utf8");
    const staticTopImports = [
      ...indexJs.matchAll(/^import\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["'];/gm),
    ].map((m) => m[1]);

    for (const deferred of [
      "opentype.js",
      "playwright",
      "mupdf",
      "pdfkit",
      "bwip-js/node",
      "zxing-wasm/reader",
      "exceljs",
      "better-sqlite3",
      "@node-saml/node-saml",
      "openid-client",
      "@fastify/http-proxy",
      "@fastify/static",
      "qrcode",
      "postal-mime",
    ]) {
      expect(
        staticTopImports,
        `${deferred} should stay lazy, not top-level in dist/index.js`,
      ).not.toContain(deferred);
    }
  });
});
