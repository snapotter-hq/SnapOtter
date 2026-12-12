import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { resolvePlaywrightEndpoint, resolvePlaywrightRun } from "./tests/playwright-run.js";

const { runRoot } = resolvePlaywrightRun(__dirname, "docs");
const endpoint = resolvePlaywrightEndpoint("PLAYWRIGHT_DOCS_PORT", "PLAYWRIGHT_DOCS_URL", 23_000);
const MAX_WEB_SERVER_TIMEOUT_MS = 2_147_483_647;
const parsedWebServerTimeout = Number(process.env.PLAYWRIGHT_DOCS_WEBSERVER_TIMEOUT_MS);
const webServerTimeout =
  Number.isFinite(parsedWebServerTimeout) && parsedWebServerTimeout > 0
    ? Math.min(parsedWebServerTimeout, MAX_WEB_SERVER_TIMEOUT_MS)
    : 1_800_000;

export default defineConfig({
  testDir: "./tests/e2e-docs",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  retries: 0,
  workers: 1,
  outputDir: path.join(runRoot, "playwright-output"),
  reporter: [["html", { open: "never", outputFolder: path.join(runRoot, "playwright-report") }]],
  use: {
    baseURL: endpoint.url,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `cd apps/docs && pnpm docs:build && exec node ../../tests/playwright-docs-preview.mjs . --host ${endpoint.host} --port ${endpoint.port} --strictPort`,
    url: endpoint.url,
    reuseExistingServer: false,
    // `vitepress build` renders ~3,800 pages and then runs Pagefind over them,
    // which is about two minutes warm, ~5 minutes on macOS, and over 18 minutes
    // on slower WSL2/Windows hosts (#5739). The default is 30 minutes so a cold
    // Windows run finishes instead of timing out mid-build. Override via
    // PLAYWRIGHT_DOCS_WEBSERVER_TIMEOUT_MS if a host needs a different budget;
    // values above the Node timer ceiling are clamped.
    timeout: webServerTimeout,
  },
});
