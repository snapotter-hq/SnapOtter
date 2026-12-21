import { readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Every .ts file under apps/api/src/routes/tools, relative to it: the
 * top-level route files and the files of a route split into its own
 * directory (`edit-pdf/save.ts`). Drift scans read through this so a route
 * that moves into a directory stays covered.
 */
export function toolRouteFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? readdirSync(join(dir, entry.name))
            .filter((f) => f.endsWith(".ts"))
            .map((f) => `${entry.name}/${f}`)
        : entry.name.endsWith(".ts")
          ? [entry.name]
          : [],
    )
    .sort();
}
