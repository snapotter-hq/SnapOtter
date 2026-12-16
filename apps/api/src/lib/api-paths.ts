import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface ApiRoots {
  /** `<repo>/apps/api`, containing `package.json`, `drizzle/`, and `static/`. */
  packageRoot: string;
  /** `<repo>/apps/api/src` under tsx/tests, or `<repo>/apps/api/dist` in compiled builds. */
  codeRoot: string;
}

/**
 * Locate `apps/api` and its active code directory (`src` or `dist`) regardless
 * of how deep the calling module sits or whether esbuild flattened it into a
 * top-level `dist/` chunk (#4805).
 */
export function resolveApiRoots(metaUrl: string = import.meta.url): ApiRoots {
  let current = dirname(fileURLToPath(metaUrl));
  for (let depth = 0; depth < 8; depth++) {
    const parent = dirname(current);
    const dirName = basename(current);
    if (
      (dirName === "src" || dirName === "dist" || dirName.startsWith(".dist-")) &&
      existsSync(join(parent, "package.json"))
    ) {
      return { packageRoot: parent, codeRoot: current };
    }
    if (existsSync(join(current, "package.json")) && existsSync(join(current, "drizzle"))) {
      return { packageRoot: current, codeRoot: join(current, "src") };
    }
    if (parent === current) break;
    current = parent;
  }
  throw new Error(`Could not resolve @snapotter/api package root from ${metaUrl}`);
}

const roots = resolveApiRoots();

export const API_PACKAGE_ROOT = roots.packageRoot;
export const API_CODE_ROOT = roots.codeRoot;
export const REPO_ROOT = resolve(API_PACKAGE_ROOT, "../..");
export const API_STATIC_DIR = join(API_PACKAGE_ROOT, "static");
