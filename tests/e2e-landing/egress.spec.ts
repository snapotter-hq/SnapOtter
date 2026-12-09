// tests/e2e-landing/egress.spec.ts
import fs from "node:fs";
import path from "node:path";
import { expect, type Page, type Route, test } from "@playwright/test";

/**
 * Third-party request audit for the landing site.
 *
 * `emitted-output.spec.ts` reads every built page and fails on a fetching tag
 * that points away from our own origin. That covers a hot-linked font or a
 * script tag, but not anything the browser requests only once the page runs:
 * a `url()` inside CSS, a font preload injected by a plugin, or a widget that
 * pulls a second script in at runtime. Nothing in the source scan can see
 * those, so a layout change could add a CDN and stay green until the deploy
 * guard (`scripts/check-live-egress.mjs`, #793) saw it on snapotter.com.
 *
 * This is the runtime half: install the abort-and-record route the analytics
 * egress spec uses (`tests/e2e-analytics/egress-allowlist.spec.ts`), visit a
 * home page, a tool-detail page and a locale page, and fail on any origin the
 * build did not choose. Aborting rather than observing keeps the audit from
 * becoming the leak it is testing for.
 *
 * The harness serves `astro preview`, which never runs the landing worker or
 * Cloudflare's edge, so the only third-party destination a clean build has is
 * PostHog itself, and the placeholder build points that at an unroutable
 * loopback port. Cloudflare Web Analytics stays on the list because the live
 * guard keeps it and a source-level copy of the beacon must not fail here.
 */

const DIST = path.resolve(__dirname, "../../apps/landing/dist");

/** Home, an English-only tool detail page, and a localized page (shared layouts). */
const ROUTES = ["/", "/tools/image/resize/", "/de/"];

/** The one edge feature we keep, injected at Cloudflare, never in our build. */
const CLOUDFLARE_WEB_ANALYTICS = "https://static.cloudflareinsights.com";

function isLoopback(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]";
}

/**
 * Origins the built pages may request. PostHog is read back from the snippet the
 * build actually emitted rather than hard-coded, so the harness (an unroutable
 * loopback host), production (`https://e.snapotter.com`) and a fork with no key
 * all stay correct without editing this list.
 */
function permittedOrigins(siteOrigin: string): Set<string> {
  const permitted = new Set([siteOrigin, CLOUDFLARE_WEB_ANALYTICS]);
  const home = path.join(DIST, "index.html");
  if (!fs.existsSync(home)) return permitted;

  const match = /"api_host":"([^"]*)"/.exec(fs.readFileSync(home, "utf8"));
  if (!match?.[1]) return permitted;
  try {
    const apiHost = new URL(match[1]);
    permitted.add(apiHost.origin);
    // The SDK loader swaps `.i.posthog.com` for `-assets.i.posthog.com`, so the
    // script itself comes from a sibling origin when the SDK host is used.
    if (apiHost.hostname.endsWith(".i.posthog.com")) {
      permitted.add(
        `${apiHost.protocol}//${apiHost.hostname.replace(".i.posthog.com", "-assets.i.posthog.com")}`,
      );
    }
  } catch {
    // A malformed host makes the analytics script ineffective on its own; the
    // audit below is not the place to fail for it.
  }
  return permitted;
}

async function captureExternalRequests(
  page: Page,
  permitted: Set<string>,
  sink: string[],
): Promise<void> {
  await page.route("**/*", (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (isLoopback(url.hostname) || permitted.has(url.origin)) return route.continue();
    sink.push(`${request.method()} ${url.origin}${url.pathname}`);
    return route.abort();
  });
}

test.describe("landing third-party request audit", () => {
  for (const route of ROUTES) {
    test(`${route} requests nothing outside the permitted origins`, async ({ page, baseURL }) => {
      expect(baseURL, "the landing Playwright config always sets baseURL").toBeTruthy();
      const permitted = permittedOrigins(new URL(baseURL as string).origin);

      const external: string[] = [];
      await captureExternalRequests(page, permitted, external);

      // A route that does not resolve would be audited as an error page and
      // prove nothing, so the page has to have been served.
      const response = await page.goto(route);
      expect(response?.status(), `${route} must be served by the preview build`).toBeLessThan(400);
      await page.waitForLoadState("networkidle");

      expect(
        external,
        `third-party requests while loading ${route}; only loopback and ${[...permitted].join(", ")} are permitted`,
      ).toEqual([]);
    });
  }
});
