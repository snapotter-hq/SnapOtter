import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { resolvePlaywrightRun } from "../playwright-run.js";
import { desktopSession, desktopStorageState } from "./lib/desktop-session.js";

// Editor QA config: drives the isolated QA Docker container (auth off).
// The editor is mostly client-side Konva, so it is light on the container.
//
//   docker compose -f tests/qa/docker-compose.qa.yml up -d
//   pnpm playwright test --config tests/qa/playwright.editor-qa.config.ts --workers=2

const QA_BASE_URL = process.env.QA_BASE_URL || "http://localhost:13499";
const repoRoot = path.join(__dirname, "..", "..");
// Against a desktop app (tests/qa/desktop-run.sh): the window's session cookie.
const desktop = desktopSession();
// The fleet hosts without Google Chrome set QA_BROWSER_CHANNEL= to use the bundled Chromium.
const channel = process.env.QA_BROWSER_CHANNEL ?? "chrome";
const { runRoot } = resolvePlaywrightRun(repoRoot, "production-editor-qa");

export default defineConfig({
  testDir: ".",
  testMatch: /editor\.qa\.spec\.ts$/,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 2,
  retries: 0,
  reporter: [
    ["list"],
    [
      "json",
      {
        outputFile: path.join(runRoot, "results.json"),
      },
    ],
    ["html", { open: "never", outputFolder: path.join(runRoot, "playwright-report") }],
  ],
  outputDir: path.join(runRoot, "playwright-output"),
  use: {
    baseURL: QA_BASE_URL,
    ...(desktop && { storageState: desktopStorageState(QA_BASE_URL, desktop) }),
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1440, height: 900 },
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: "qa-editor-chrome",
      use: { ...devices["Desktop Chrome"], ...(channel && { channel }) },
    },
  ],
});
