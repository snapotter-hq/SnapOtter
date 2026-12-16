import { createReadStream, existsSync } from "node:fs";
import { copyFile, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const LANDING_SPONSORS_DIR = path.resolve(__dirname, "../../landing/public/sponsors");

const SAFE_ASSET = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(svg|png|webp)$/;
const CONTENT_TYPES = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
};

/**
 * Resolve a `/sponsors/<file>` URL path against `srcDir`, returning null if the
 * filename is invalid, attempts path traversal, or does not exist.
 */
export function resolveSponsorAsset(pathname, srcDir = LANDING_SPONSORS_DIR) {
  if (!pathname.startsWith("/sponsors/")) return null;
  let rel;
  try {
    rel = decodeURIComponent(pathname.slice("/sponsors/".length));
  } catch {
    return null;
  }
  if (!SAFE_ASSET.test(rel)) return null;
  const candidate = path.resolve(srcDir, rel);
  const root = path.resolve(srcDir);
  if (!candidate.startsWith(`${root}${path.sep}`)) return null;
  return existsSync(candidate) ? candidate : null;
}

/**
 * Copy committed sponsor logos from `apps/landing/public/sponsors/` into
 * `<outDir>/sponsors/` so docs.snapotter.com serves them from its own origin.
 */
export async function copySponsorLogos(outDir, srcDir = LANDING_SPONSORS_DIR) {
  if (!existsSync(srcDir)) return;
  const entries = await readdir(srcDir, { withFileTypes: true });
  const files = entries.filter(
    (entry) => entry.isFile() && !entry.name.startsWith(".") && SAFE_ASSET.test(entry.name),
  );
  if (files.length === 0) return;

  const destDir = path.join(outDir, "sponsors");
  await mkdir(destDir, { recursive: true });
  await Promise.all(
    files.map((file) => copyFile(path.join(srcDir, file.name), path.join(destDir, file.name))),
  );
}

/** Vite dev plugin so `/sponsors/*` works under `vitepress dev` without duplicating files. */
export function sponsorAssetsPlugin(srcDir = LANDING_SPONSORS_DIR) {
  return {
    name: "snapotter-sponsor-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? "").split("?")[0];
        const file = resolveSponsorAsset(pathname, srcDir);
        if (!file) return next();
        const ext = path.extname(file).toLowerCase();
        res.setHeader("Content-Type", CONTENT_TYPES[ext] ?? "application/octet-stream");
        createReadStream(file).pipe(res);
      });
    },
  };
}
