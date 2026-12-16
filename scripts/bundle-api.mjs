#!/usr/bin/env node
/**
 * Bundle @snapotter/api into a compact ESM chunk set under apps/api/dist/ for
 * production Node startup without tsx's per-file transform and module-resolution
 * overhead (#4805).
 *
 * Workspace packages (@snapotter/*) and node_modules stay external:
 * - OpenTelemetry (--import ./dist/tracing.js) and Sentry (--import ./dist/instrument.js)
 *   patch external packages before they load.
 * - Native addons (sharp, better-sqlite3) and per-package dependencies
 *   (@aws-sdk/client-s3 in @snapotter/enterprise) resolve from their own
 *   node_modules directories.
 * - `splitting: true` across the three co-resident server entrypoints
 *   (index, tracing, instrument) shares one module instance of tracing and
 *   analytics-gate across the --import preloads and dist/index.js while keeping
 *   dynamic imports (meme-text-renderer/opentype.js, sqlite-import, system jobs)
 *   in lazy chunks.
 * - Standalone CLI entrypoints (admin-recovery, preload-features, mfa-recover,
 *   sqlite-import) build without code-splitting so each file's top-level
 *   `process.argv[1] === fileURLToPath(import.meta.url)` guard sees its own
 *   entry path instead of a shared chunk URL.
 */
import { copyFileSync, cpSync, mkdirSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const defaultApiDir = resolve(here, "../apps/api");

function loadEsbuild(apiDir) {
  const apiRequire = createRequire(join(apiDir, "package.json"));
  try {
    return apiRequire("esbuild");
  } catch {
    // esbuild ships as a dependency of tsx in apps/api/package.json; resolve
    // through tsx so pnpm's strict node_modules needs no extra prod package.
    const tsxRequire = createRequire(apiRequire.resolve("tsx/package.json"));
    return tsxRequire("esbuild");
  }
}

export async function bundleApi({ apiDir = defaultApiDir, outDir = join(apiDir, "dist") } = {}) {
  const esbuild = loadEsbuild(apiDir);
  const srcDir = join(apiDir, "src");

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const sharedOptions = {
    absWorkingDir: apiDir,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    sourcemap: true,
    packages: "external",
    logLevel: "warning",
  };

  // Co-resident server entrypoints loaded into one Node process.
  await esbuild.build({
    ...sharedOptions,
    entryPoints: {
      index: join(srcDir, "index.ts"),
      tracing: join(srcDir, "tracing.ts"),
      instrument: join(srcDir, "instrument.ts"),
    },
    outdir: outDir,
    splitting: true,
  });

  // Standalone CLI entrypoints invoked directly via `node dist/...`.
  await Promise.all([
    esbuild.build({
      ...sharedOptions,
      entryPoints: [join(srcDir, "scripts/admin-recovery.ts")],
      outfile: join(outDir, "scripts/admin-recovery.js"),
    }),
    esbuild.build({
      ...sharedOptions,
      entryPoints: [join(srcDir, "scripts/preload-features.ts")],
      outfile: join(outDir, "scripts/preload-features.js"),
    }),
    esbuild.build({
      ...sharedOptions,
      entryPoints: [join(srcDir, "scripts/mfa-recover.ts")],
      outfile: join(outDir, "scripts/mfa-recover.js"),
      // Keep admin-recovery external so its own CLI entry guard does not get
      // inlined alongside mfa-recover's and run twice.
      external: ["./admin-recovery.js"],
    }),
    esbuild.build({
      ...sharedOptions,
      entryPoints: [join(srcDir, "db/sqlite-import.ts")],
      outfile: join(outDir, "db/sqlite-import.js"),
    }),
    esbuild.build({
      ...sharedOptions,
      entryPoints: [join(srcDir, "mcp/cli.ts")],
      outfile: join(outDir, "mcp/cli.js"),
    }),
  ]);

  // Runtime non-TS assets read relative to API_CODE_ROOT (dist/ in production).
  for (const name of readdirSync(srcDir)) {
    if (name.endsWith(".yaml")) {
      copyFileSync(join(srcDir, name), join(outDir, name));
    }
  }
  mkdirSync(join(outDir, "lib"), { recursive: true });
  copyFileSync(join(srcDir, "lib/svgo-worker.mjs"), join(outDir, "lib/svgo-worker.mjs"));
  cpSync(join(srcDir, "assets"), join(outDir, "assets"), { recursive: true });
}

async function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("Usage: node scripts/bundle-api.mjs [--out-dir <dir>]");
    return;
  }
  const outFlagIdx = argv.indexOf("--out-dir");
  const outDir =
    outFlagIdx !== -1 && argv[outFlagIdx + 1]
      ? resolve(process.cwd(), argv[outFlagIdx + 1])
      : join(defaultApiDir, "dist");

  await bundleApi({ apiDir: defaultApiDir, outDir });
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
