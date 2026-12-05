import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ENTERPRISE_REQUIRED_CODE,
  enterpriseRequired,
} from "../../../apps/api/src/lib/enterprise-feature.js";

const ENTERPRISE_ROUTES = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../apps/api/src/routes/enterprise",
);

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

describe("enterprise licence refusal code (#5557)", () => {
  it("builds an error body that keeps the explicit code", () => {
    expect(enterpriseRequired("needs a licence")).toEqual({
      error: "needs a licence",
      code: "ENTERPRISE_REQUIRED",
    });
    expect(ENTERPRISE_REQUIRED_CODE).toBe("ENTERPRISE_REQUIRED");
  });

  // The status stays 403, so a client that only checks the status is unaffected.
  // Every enterprise feature gate must answer with ENTERPRISE_REQUIRED rather
  // than letting the response envelope stamp the generic FORBIDDEN, or a client
  // cannot tell "upgrade your licence" from "you lack this permission". A new
  // gate added without the code fails here instead of silently regressing.
  it("gives every enterprise gate's 403 refusal the explicit code", () => {
    const failures: string[] = [];
    for (const file of routeFiles(ENTERPRISE_ROUTES)) {
      const source = readFileSync(file, "utf8");
      const gate = /isEnterpriseFeatureEnabled\(/g;
      for (const match of source.matchAll(gate)) {
        const after = source.slice(match.index ?? 0);
        const refusalAt = after.indexOf(".status(403)");
        if (refusalAt === -1) {
          failures.push(`${file}: a gate has no 403 refusal`);
          continue;
        }
        // The refusal body follows the status call immediately. A wider window
        // would let one gate's code satisfy a neighbouring gate that lacks it.
        const refusal = after.slice(refusalAt, refusalAt + 400);
        if (!/enterpriseRequired\(|ENTERPRISE_REQUIRED_CODE/.test(refusal)) {
          failures.push(`${file}: a gate's 403 refusal has no ENTERPRISE_REQUIRED code`);
        }
      }
    }
    expect(failures).toEqual([]);
  });
});
