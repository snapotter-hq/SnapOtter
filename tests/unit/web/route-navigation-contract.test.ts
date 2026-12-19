import fs from "node:fs";
import path from "node:path";
import type { RouteObject } from "react-router";
import { describe, expect, test } from "vitest";
import { routes } from "../../../apps/web/src/routes.js";

/**
 * The e2e harness contract test used to learn routes by scraping App.tsx.
 * It now imports the router's own table, and that import lives here because
 * tests/unit/web is the project typechecked with jsx on (typecheck.tests-web.json).
 */

const root = process.cwd();
const e2eDir = path.join(root, "tests", "e2e");

// Paths that are meant to land on the catch-all. Anything else that does not
// resolve is a spec asserting against a 404 page it never intended to load,
// which passes vacuously and reports coverage the suite does not have.
const INTENTIONAL_NOT_FOUND = new Set([
  "/image/nonexistent-tool-abc123",
  "/image/nonexistent-tool-xyz",
  "/image/this-tool-does-not-exist",
  "/some/deep/nested/invalid/path",
  "/this-route-does-not-exist-404",
  "/this-tool-does-not-exist-xyz",
  "/tools/resize",
  "/zzz-nonexistent-tool-xyz",
  // /batch is not a section and has no page: section-routes.spec.ts asserts
  // it keeps landing on the 404 page (#4432).
  "/batch",
]);

function declaredStaticRoutes(): Set<string> {
  const paths: string[] = [];
  const visit = (entries: readonly RouteObject[]): void => {
    for (const entry of entries) {
      if (typeof entry.path === "string") paths.push(entry.path);
      if (entry.children) visit(entry.children);
    }
  };
  visit(routes);
  expect(paths, "routes.tsx declared no routes; the route table is empty").not.toHaveLength(0);
  return new Set(paths.filter((value) => value !== "*" && !value.includes(":")));
}

describe("E2E navigation targets", () => {
  test("every literal e2e navigation resolves to a declared route", async () => {
    const { TOOLS } = await import("@snapotter/shared");
    const staticRoutes = declaredStaticRoutes();
    const toolRoutes = new Set(TOOLS.map((tool) => tool.route));
    const unresolved = new Map<string, string[]>();

    for (const entry of fs.readdirSync(e2eDir)) {
      if (!entry.endsWith(".ts")) continue;
      const source = fs.readFileSync(path.join(e2eDir, entry), "utf8");
      for (const match of source.matchAll(/\.goto\("(\/[^"]*)"/g)) {
        const target = match[1].split("?")[0];
        if (staticRoutes.has(target) || toolRoutes.has(target)) continue;
        if (INTENTIONAL_NOT_FOUND.has(target)) continue;
        // The a11y suite reaches the catch-all through a sentinel path.
        if (target.startsWith("/__a11y-")) continue;
        unresolved.set(target, [...(unresolved.get(target) ?? []), entry]);
      }
    }

    expect(
      Object.fromEntries(unresolved),
      "these e2e navigations hit the catch-all route, so their assertions run against the 404 page",
    ).toEqual({});
  });
});
