import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, test, vi } from "vitest";
import vitestConfig from "../../vitest.config.js";

const root = process.cwd();
const createDbPath = path.join(root, "tests", "e2e-pg-create-db.cjs");
const e2eDir = path.join(root, "tests", "e2e");
const authSetupPath = path.join(e2eDir, "auth.setup.ts");
const helpersPath = path.join(root, "tests", "e2e", "helpers.ts");
const dockerPlaywrightConfigPath = path.join(root, "playwright.analytics.config.ts");
const analyticsLocalConfigPath = path.join(root, "playwright.analytics-local.config.ts");
const dockerAuthSetupPath = path.join(root, "tests", "e2e-docker", "auth.setup.ts");
const dockerAnalyticsApiPath = path.join(root, "tests", "e2e-docker", "analytics-api.spec.ts");
const analyticsLocalAuthSetupPath = path.join(root, "tests", "e2e-analytics", "auth.setup.ts");
const embeddedModePath = path.join(root, "tests", "e2e-docker", "embedded-mode.mjs");
const packagePath = path.join(root, "package.json");
const e2eRunnerPath = path.join(root, "scripts", "run-main-e2e.mjs");
const turboPath = path.join(root, "turbo.json");

const isolationEnvKeys = [
  "API_URL",
  "BASE_URL",
  "PLAYWRIGHT_API_PORT",
  "PLAYWRIGHT_API_URL",
  "PLAYWRIGHT_AUTH_FILE",
  "PLAYWRIGHT_RUN_ID",
  "PLAYWRIGHT_RUN_ROOT",
  "PLAYWRIGHT_WEB_PORT",
  "PLAYWRIGHT_WEB_URL",
] as const;

const originalEnv = new Map(isolationEnvKeys.map((key) => [key, process.env[key]]));

afterEach(() => {
  vi.resetModules();
  for (const key of isolationEnvKeys) {
    const value = originalEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function loadConfig(overrides: Record<string, string>) {
  for (const key of isolationEnvKeys) delete process.env[key];
  for (const [key, value] of Object.entries(overrides)) process.env[key] = value;
  vi.resetModules();
  return (await import("../../playwright.config.js")).default;
}

async function loadDockerConfig(overrides: Record<string, string>) {
  for (const key of isolationEnvKeys) delete process.env[key];
  for (const [key, value] of Object.entries(overrides)) process.env[key] = value;
  vi.resetModules();
  return (await import("../../playwright.analytics.config.js")).default;
}

async function loadAnalyticsLocalConfig(overrides: Record<string, string>) {
  for (const key of isolationEnvKeys) delete process.env[key];
  for (const [key, value] of Object.entries(overrides)) process.env[key] = value;
  vi.resetModules();
  return (await import("../../playwright.analytics-local.config.js")).default;
}

function collectPlaywright(
  configPath: string,
  args: string[] = [],
  env: Record<string, string> = {},
): string {
  return execFileSync(
    "pnpm",
    ["exec", "playwright", "test", "--config", configPath, ...args, "--list"],
    {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        PLAYWRIGHT_RUN_ID: "collection_contract",
        ...env,
      },
      maxBuffer: 20 * 1024 * 1024,
      stdio: "pipe",
    },
  );
}

function mutablePaths(config: Awaited<ReturnType<typeof loadConfig>>) {
  const [apiServer] = config.webServer as Array<{ env: Record<string, string> }>;
  const chromium = config.projects?.find((project) => project.name === "chromium");
  const reporter = config.reporter as Array<[string, { outputFolder?: string }]>;

  return {
    authFile: chromium?.use?.storageState,
    dataDir: apiServer.env.DATA_DIR,
    filesStoragePath: apiServer.env.FILES_STORAGE_PATH,
    outputDir: config.outputDir,
    reportDir: reporter[0]?.[1]?.outputFolder,
    runRoot: process.env.PLAYWRIGHT_RUN_ROOT,
    workspacePath: apiServer.env.WORKSPACE_PATH,
  };
}

describe("main Playwright harness isolation", () => {
  test("binds exact backing state to the validated run and tears it down after API shutdown", async () => {
    const config = await loadConfig({
      PLAYWRIGHT_API_PORT: "18121",
      PLAYWRIGHT_API_URL: "http://127.0.0.1:18121",
      PLAYWRIGHT_RUN_ID: "main_backing_contract",
      PLAYWRIGHT_WEB_PORT: "28121",
      PLAYWRIGHT_WEB_URL: "http://127.0.0.1:28121",
    });
    const [apiServer] = config.webServer as Array<{
      command: string;
      env: Record<string, string>;
      gracefulShutdown?: { signal: string; timeout: number };
    }>;
    const databaseName = new URL(apiServer.env.DATABASE_URL).pathname.slice(1);

    expect(databaseName).toMatch(/^snapotter_e2e_main_[a-f0-9]{24}$/);
    expect(apiServer.env.BULLMQ_PREFIX).toBe(databaseName);
    expect(apiServer.command).toContain(
      "node tests/playwright-api-lifecycle.mjs main_backing_contract main -- pnpm",
    );
    expect(apiServer.command).not.toContain("e2e-pg-create-db.cjs");
    expect(apiServer.gracefulShutdown).toEqual({ signal: "SIGTERM", timeout: 30_000 });
  });

  test("propagates the exact isolated API and web endpoints through every process", async () => {
    const apiUrl = "http://127.0.0.1:18123";
    const webUrl = "http://127.0.0.1:28123";
    const config = await loadConfig({
      PLAYWRIGHT_API_PORT: "18123",
      PLAYWRIGHT_API_URL: apiUrl,
      PLAYWRIGHT_WEB_PORT: "28123",
      PLAYWRIGHT_WEB_URL: webUrl,
    });

    expect(config.use?.baseURL).toBe(webUrl);
    expect(process.env.API_URL).toBe(apiUrl);

    const [apiServer, webServer] = config.webServer as Array<{
      command: string;
      env: Record<string, string>;
      reuseExistingServer: boolean;
      url?: string;
    }>;

    expect(apiServer.url).toBe(`${apiUrl}/api/v1/health`);
    expect(apiServer.reuseExistingServer).toBe(false);
    expect(apiServer.env.PORT).toBe("18123");
    expect(apiServer.command).not.toContain("@snapotter/api dev");

    expect(webServer.url).toBe(webUrl);
    expect(webServer.reuseExistingServer).toBe(false);
    expect(webServer.env.PORT).toBe("28123");
    expect(webServer.env.VITE_API_URL).toBe(apiUrl);
    expect(webServer.command).toContain("--port 28123");
    expect(webServer.command).toContain("--strictPort");
  });

  test("scopes the web build output to the run so concurrent runs cannot empty it", async () => {
    const config = await loadConfig({
      PLAYWRIGHT_API_PORT: "18130",
      PLAYWRIGHT_API_URL: "http://127.0.0.1:18130",
      PLAYWRIGHT_RUN_ID: "web_dist_contract",
      PLAYWRIGHT_WEB_PORT: "28130",
      PLAYWRIGHT_WEB_URL: "http://127.0.0.1:28130",
    });
    const [, webServer] = config.webServer as Array<{ command: string }>;
    const distDir = path.join(root, "test-results", "e2e-runs", "web_dist_contract", "web-dist");

    // vite empties the output directory before writing it. Sharing the default
    // apps/web/dist means a second run deletes the chunks the first run's
    // preview server is still serving, and the first run then reports error
    // boundaries that look like product defects.
    expect(webServer.command).toContain(`vite build --outDir ${distDir} --emptyOutDir`);
    expect(webServer.command).toContain(`vite preview --outDir ${distDir}`);
    // pnpm does not forward extra args into a compound npm script, so routing
    // the build through `pnpm --filter @snapotter/web build` would silently
    // drop --outDir and write to the shared default again.
    expect(webServer.command).not.toContain("@snapotter/web build");
  });

  test("generates distinct endpoint pairs when no endpoint override is supplied", async () => {
    const first = await loadConfig({});
    const firstApiUrl = process.env.API_URL;
    const firstWebUrl = first.use?.baseURL;

    const second = await loadConfig({});

    expect(firstApiUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(firstWebUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect([process.env.API_URL, second.use?.baseURL]).not.toEqual([firstApiUrl, firstWebUrl]);
  });

  test("keeps default API and web ports disjoint and below the Linux ephemeral range (32768)", async () => {
    const actualCrypto = await import("node:crypto");
    const randomIntCalls: Array<[number, number]> = [];
    vi.doMock("node:crypto", () => ({
      ...actualCrypto,
      randomInt: (min: number, max: number) => {
        randomIntCalls.push([min, max]);
        return max - 1;
      },
    }));
    try {
      const boundaryConfig = await loadConfig({});
      expect(randomIntCalls).toEqual([
        [15_000, 22_000],
        [23_000, 30_000],
      ]);
      expect(process.env.PLAYWRIGHT_API_PORT).toBe("21999");
      expect(process.env.PLAYWRIGHT_WEB_PORT).toBe("29999");
      expect(boundaryConfig.use?.baseURL).toBe("http://127.0.0.1:29999");
    } finally {
      vi.doUnmock("node:crypto");
    }

    for (let i = 0; i < 25; i += 1) {
      const config = await loadConfig({});
      const apiPort = Number(process.env.PLAYWRIGHT_API_PORT);
      const webPort = Number(process.env.PLAYWRIGHT_WEB_PORT);

      expect(webPort).toBeLessThan(32_768);
      expect(webPort).toBeGreaterThanOrEqual(23_000);
      expect(webPort).toBeLessThan(30_000);
      expect(apiPort).toBeGreaterThanOrEqual(15_000);
      expect(apiPort).toBeLessThan(22_000);
      expect(process.env.PLAYWRIGHT_API_URL).toBe(`http://127.0.0.1:${apiPort}`);
      expect(process.env.PLAYWRIGHT_WEB_URL).toBe(`http://127.0.0.1:${webPort}`);
      expect(config.use?.baseURL).toBe(`http://127.0.0.1:${webPort}`);
    }
  });

  test("derives endpoint ports from URL overrides and rejects malformed endpoint overrides", async () => {
    const portOnlyConfig = await loadConfig({
      PLAYWRIGHT_API_PORT: "19124",
      PLAYWRIGHT_WEB_PORT: "29124",
    });
    expect(process.env.PLAYWRIGHT_API_URL).toBe("http://127.0.0.1:19124");
    expect(process.env.PLAYWRIGHT_WEB_URL).toBe("http://127.0.0.1:29124");
    expect(portOnlyConfig.use?.baseURL).toBe("http://127.0.0.1:29124");

    const config = await loadConfig({
      API_URL: "http://localhost:19123",
      PLAYWRIGHT_WEB_URL: "http://localhost:29123",
    });
    const [, webServer] = config.webServer as Array<{ command: string }>;
    expect(process.env.PLAYWRIGHT_API_PORT).toBe("19123");
    expect(process.env.PLAYWRIGHT_API_URL).toBe("http://localhost:19123");
    expect(process.env.PLAYWRIGHT_WEB_PORT).toBe("29123");
    expect(config.use?.baseURL).toBe("http://localhost:29123");
    expect(webServer.command).toContain("--host localhost --port 29123 --strictPort");

    await expect(loadConfig({ PLAYWRIGHT_API_PORT: "not-a-port" })).rejects.toThrow(
      /PLAYWRIGHT_API_PORT must be an integer port/,
    );
    await expect(loadConfig({ PLAYWRIGHT_WEB_PORT: "1023" })).rejects.toThrow(
      /PLAYWRIGHT_WEB_PORT must be between 1024 and 65535/,
    );
    await expect(loadConfig({ PLAYWRIGHT_API_URL: "https://127.0.0.1:18128" })).rejects.toThrow(
      /PLAYWRIGHT_API_URL must use http/,
    );
    await expect(
      loadConfig({ PLAYWRIGHT_WEB_URL: "http://127.0.0.1:28128/subpath" }),
    ).rejects.toThrow(
      /PLAYWRIGHT_WEB_URL must be an origin without credentials, path, query, or hash/,
    );
    await expect(loadConfig({ PLAYWRIGHT_WEB_URL: "http://localhost" })).rejects.toThrow(
      /PLAYWRIGHT_WEB_URL must be between 1024 and 65535, received "80"/,
    );
    await expect(
      loadConfig({
        PLAYWRIGHT_WEB_PORT: "28128",
        PLAYWRIGHT_WEB_URL: "http://127.0.0.1:28129",
      }),
    ).rejects.toThrow(/PLAYWRIGHT_WEB_PORT must match the port in PLAYWRIGHT_WEB_URL/);
  });

  test("isolates every mutable path by a stable run identity", async () => {
    const firstConfig = await loadConfig({
      PLAYWRIGHT_API_PORT: "18125",
      PLAYWRIGHT_API_URL: "http://127.0.0.1:18125",
      PLAYWRIGHT_RUN_ID: "run_a",
      PLAYWRIGHT_WEB_PORT: "28125",
      PLAYWRIGHT_WEB_URL: "http://127.0.0.1:28125",
    });
    const first = mutablePaths(firstConfig);

    const secondConfig = await loadConfig({
      PLAYWRIGHT_API_PORT: "18126",
      PLAYWRIGHT_API_URL: "http://127.0.0.1:18126",
      PLAYWRIGHT_RUN_ID: "run_b",
      PLAYWRIGHT_WEB_PORT: "28126",
      PLAYWRIGHT_WEB_URL: "http://127.0.0.1:28126",
    });
    const second = mutablePaths(secondConfig);

    for (const key of Object.keys(first) as Array<keyof typeof first>) {
      expect(first[key], key).toContain("run_a");
      expect(second[key], key).toContain("run_b");
      expect(second[key], key).not.toBe(first[key]);
    }

    const reloaded = mutablePaths(
      await loadConfig({
        PLAYWRIGHT_API_PORT: "18126",
        PLAYWRIGHT_API_URL: "http://127.0.0.1:18126",
        PLAYWRIGHT_RUN_ID: "run_b",
        PLAYWRIGHT_WEB_PORT: "28126",
        PLAYWRIGHT_WEB_URL: "http://127.0.0.1:28126",
      }),
    );
    expect(reloaded).toEqual(second);
  });

  test("rejects unsafe run identities", async () => {
    await expect(
      loadConfig({
        PLAYWRIGHT_API_PORT: "18127",
        PLAYWRIGHT_API_URL: "http://127.0.0.1:18127",
        PLAYWRIGHT_RUN_ID: "../shared",
        PLAYWRIGHT_WEB_PORT: "28127",
        PLAYWRIGHT_WEB_URL: "http://127.0.0.1:28127",
      }),
    ).rejects.toThrow(/PLAYWRIGHT_RUN_ID/);
  });

  test("rejects unsupported IPv6 loopback URLs", async () => {
    await expect(
      loadConfig({
        PLAYWRIGHT_API_PORT: "18128",
        PLAYWRIGHT_API_URL: "http://127.0.0.1:18128",
        PLAYWRIGHT_RUN_ID: "ipv6_test",
        PLAYWRIGHT_WEB_PORT: "28128",
        PLAYWRIGHT_WEB_URL: "http://[::1]:28128",
      }),
    ).rejects.toThrow(/loopback host/);
  });

  test("matches only the canonical auth setup file", async () => {
    const config = await loadConfig({
      PLAYWRIGHT_API_PORT: "18124",
      PLAYWRIGHT_API_URL: "http://127.0.0.1:18124",
      PLAYWRIGHT_WEB_PORT: "28124",
      PLAYWRIGHT_WEB_URL: "http://127.0.0.1:28124",
    });
    const setup = config.projects?.find((project) => project.name === "setup");
    const match = setup?.testMatch as RegExp;

    expect(match.test(path.join(root, "tests/e2e/auth.setup.ts"))).toBe(true);
    expect(match.test(path.join(root, "tests/e2e/qa-auth.setup.ts"))).toBe(false);
    expect(match.test(path.join(root, "tests/e2e/not-auth.setup.ts"))).toBe(false);
  });
});

describe("E2E database bootstrap safety", () => {
  test("rejects an unsafe target before attempting a database connection", () => {
    expect(() =>
      execFileSync(process.execPath, [createDbPath, "production"], {
        cwd: root,
        env: {
          ...process.env,
          E2E_PG_BASE_URL: "postgres://snapotter:snapotter@127.0.0.1:1/postgres",
        },
        encoding: "utf8",
        stdio: "pipe",
        timeout: 10_000,
      }),
    ).toThrow(/unsafe database name/i);
  });

  test("never enumerates or drops sibling E2E databases", () => {
    const source = fs.readFileSync(createDbPath, "utf8");

    expect(source).not.toContain("FROM pg_database");
    expect(source).not.toContain("LIKE 'snapotter_e2e_%'");
    expect(source).not.toContain("row.datname");
  });
});

test("loggedInPage does not mutate global settings for every test", () => {
  const source = fs.readFileSync(helpersPath, "utf8");
  const fixture = source.slice(
    source.indexOf("export const test = base.extend"),
    source.indexOf("// isAiSidecarRunning"),
  );

  expect(fixture).toContain('await page.goto("/")');
  expect(fixture).not.toContain("putSettings(");
  expect(fixture).not.toContain("settings heal");
});

describe("E2E navigation targets", () => {
  test("catalog-generated specs navigate by section route, not by modality", () => {
    const source = fs.readFileSync(path.join(e2eDir, "tools-all.spec.ts"), "utf8");

    // A tool's modality is not its URL section: "document" splits into pdf and
    // files, and "file" maps to files. Building a URL from modality silently
    // sends every document and file tool to the catch-all.
    expect(source).not.toMatch(/goto\(`\/\$\{tool\??\.?\.?modality/);
    expect(source).not.toContain("tool?.modality");
    expect(source).toContain("tool.route");
  });
});

test("main E2E consumers use the resolved run endpoint and artifact root", () => {
  const endpointOffenders: string[] = [];
  const artifactOffenders: string[] = [];

  for (const entry of fs.readdirSync(e2eDir)) {
    if (!entry.endsWith(".ts")) continue;
    const source = fs.readFileSync(path.join(e2eDir, entry), "utf8");
    if (/=\s*["']http:\/\/(?:localhost|127\.0\.0\.1):13490["']/.test(source)) {
      endpointOffenders.push(entry);
    }
    if (/path\.join\(\s*process\.cwd\(\),\s*["']test-results["']/.test(source)) {
      artifactOffenders.push(entry);
    }
  }

  expect.soft(endpointOffenders).toEqual([]);
  expect.soft(artifactOffenders).toEqual([]);

  const authSetup = fs.readFileSync(authSetupPath, "utf8");
  expect.soft(authSetup).toContain("PLAYWRIGHT_AUTH_FILE");
  expect.soft(authSetup).not.toContain(":13490");
  expect.soft(authSetup).not.toContain(":2349");
});

test("no spec pins storageState to a path outside the run", () => {
  // A literal auth path survives the run that wrote it. The token inside then
  // belongs to a database that no longer exists, so the block runs signed out
  // and drives the login page instead of the surface it claims to cover.
  const offenders: string[] = [];

  for (const entry of fs.readdirSync(e2eDir)) {
    if (!entry.endsWith(".ts")) continue;
    const source = fs.readFileSync(path.join(e2eDir, entry), "utf8");
    for (const match of source.matchAll(/storageState:\s*(["'][^"']+["'])/g)) {
      offenders.push(`${entry}: ${match[1]}`);
    }
  }

  expect(
    offenders,
    "use the authFile export from playwright.config.ts, or an explicit empty state",
  ).toEqual([]);
});

test("auth setup proves the web endpoint proxies to the run-owned API", () => {
  const authSetup = fs.readFileSync(authSetupPath, "utf8");

  // A health probe only shows that some API answered. The session token minted
  // through the web endpoint exists solely in the run-owned database, so
  // replaying it against process.env.API_URL is the identity check.
  expect(authSetup).toContain("/api/auth/session");
  expect(authSetup).toMatch(/authorization: `Bearer \$\{proxiedToken\}`/);
  expect(authSetup).toContain("Bearer not-a-real-session-token");
  expect(authSetup).toMatch(/forged\.status\(\)\s*!==\s*401/);

  // The preview server, not just the build, must take its proxy target from the
  // resolved endpoint. Configuring only the build leaves preview.proxy on its
  // hard-coded default, which is how an earlier sweep drove another instance.
  const viteConfig = fs.readFileSync(path.join(root, "apps", "web", "vite.config.ts"), "utf8");
  const preview = viteConfig.slice(
    viteConfig.indexOf("preview: {"),
    viteConfig.indexOf("build: {"),
  );
  expect(preview).toContain("process.env.VITE_API_URL");
});

test("auth setup retries the slow-host login submit a bounded number of times (#5655)", () => {
  const authSetup = fs.readFileSync(authSetupPath, "utf8");

  // The Windows WSL2 fleet host never fires requestAnimationFrame, so the
  // stable half of Playwright's click actionability check hangs forever. Pin
  // the bounded retry, the enabled/value guard, and the forced click that
  // skips that check, so a later cleanup cannot quietly go back to a single
  // unbounded click.
  expect(authSetup).toContain("const LOGIN_SUBMIT_ATTEMPTS = 3;");
  expect(authSetup).toMatch(
    /for \(let attempt = 1; attempt <= LOGIN_SUBMIT_ATTEMPTS; attempt\+\+\)/,
  );
  expect(authSetup).toContain("submit.isEnabled()");
  expect(authSetup).toContain(
    "await submit.click({ force: true, timeout: LOGIN_CLICK_TIMEOUT_MS });",
  );
  expect(authSetup).toContain("Login submit did not land after");
});

test("openSettings skips the rAF-gated click on the slow host (#5655)", () => {
  const source = fs.readFileSync(helpersPath, "utf8");

  // The same missing animation frames that hang the login click also hang the
  // avatar and menu clicks in openSettings. Pin the forced, validated click and
  // that every branch uses it.
  expect(source).toContain("async function clickWithoutStability");
  expect(source).toContain("locator.click({ force: true, timeout: 5_000 })");
  expect(source.match(/await clickWithoutStability\(/g)).toHaveLength(3);
});

test("openSettings waits for each control before the forced click (#5605)", () => {
  const source = fs.readFileSync(helpersPath, "utf8");
  const body = source.slice(
    source.indexOf("async function clickWithoutStability"),
    source.indexOf("export async function openSettings"),
  );

  // Checking count() or isEnabled() once is instant, so a user menu that had
  // not rendered yet used up every attempt before it appeared and the nightly
  // serial bucket failed about 100 tests. Each attempt has to wait.
  expect(body).toContain("await expect(locator).toBeVisible({ timeout: 10_000 });");
  expect(body).toContain("await expect(locator).toBeEnabled({ timeout: 5_000 });");
  expect(body).not.toContain("locator.count()");
});

test("canonical external-server and production commands collect their complete suites", () => {
  const packageJson = JSON.parse(fs.readFileSync(packagePath, "utf8")) as {
    scripts: Record<string, string>;
  };

  expect(packageJson.scripts["test:e2e:external"]).toBe(
    "playwright test --config playwright.analytics.config.ts",
  );
  expect(packageJson.scripts).not.toHaveProperty("test:e2e:docker");
  expect(packageJson.scripts["test:e2e:analytics"]).toBe(
    "playwright test --config playwright.analytics-local.config.ts",
  );
  expect(packageJson.scripts["test:docker"]).toBe("bash scripts/test-docker.sh");
  expect(packageJson.scripts["test:e2e:production"]).toBe(
    "playwright test --config tests/qa/playwright.qa.config.ts",
  );

  const dockerOutput = collectPlaywright(dockerPlaywrightConfigPath, [], {
    BASE_URL: "http://127.0.0.1:1349",
    CI: "1",
  });
  expect(dockerOutput).toContain("adjustment-tools.spec.ts");
  expect(dockerOutput).toContain("analytics-no-data-leak.spec.ts");
  expect(dockerOutput).toContain("pipeline-advanced.spec.ts");
  expect(dockerOutput).toContain("Total: 1072 tests in 30 files");

  const productionOutput = collectPlaywright(
    path.join(root, "tests", "qa", "playwright.qa.config.ts"),
  );
  expect(productionOutput).toContain("crosscutting.qa.spec.ts");
  expect(productionOutput).toContain("settings-extended.qa.spec.ts");
  expect(productionOutput).toContain("Total: 398 tests in 9 files");
});

test("embedded lifecycle tests use exact labeled resources and dynamic loopback ports", () => {
  const source = fs.readFileSync(embeddedModePath, "utf8");

  expect(source).toContain("SNAPOTTER_TEST_RUN_ID");
  expect(source).toContain("com.snapotter.e2e.run");
  expect(source).toContain('"--label"');
  expect(source).toContain('"127.0.0.1::1349"');
  expect(source).toContain('["port", NAME, "1349/tcp"]');
  expect(source).toContain("containerIsOwned");
  expect(source).toContain("volumeIsOwned");
  expect(source).not.toContain('const NAME = "so-embed-test"');
  expect(source).not.toContain('const VOL = "so-embed-test-data"');
  expect(source).not.toContain('|| "13492"');

  const cleanup = source.slice(source.indexOf("const cleanup"), source.indexOf("async function"));
  expect(cleanup).toContain("containerIsOwned");
  expect(cleanup).toContain("volumeIsOwned");
  expect(cleanup).toContain('["rm", "-f", NAME]');
  expect(cleanup).toContain('["volume", "rm", VOL]');
  expect(source).toContain('process.once("SIGINT"');
  expect(source).toContain('process.once("SIGTERM"');
  expect(source).toContain('process.once("exit", cleanup)');
  expect(source).toContain(".finally(cleanup)");
  expect(source).toContain("process.exitCode = exitCode");
  expect(source).toContain("const restartEmbeddedContainer = () =>");
  expect(source.match(/restartEmbeddedContainer\(\);/g)).toHaveLength(5);
});

describe("Docker analytics Playwright isolation", () => {
  test("isolates auth state, output, and reports under the validated run identity", async () => {
    const firstConfig = await loadDockerConfig({
      BASE_URL: "http://127.0.0.1:18491",
      PLAYWRIGHT_RUN_ID: "docker_run_a",
    });
    const firstChromium = firstConfig.projects?.find((project) => project.name === "chromium");
    const firstReporter = firstConfig.reporter as Array<[string, { outputFolder?: string }]>;
    const first = {
      authFile: firstChromium?.use?.storageState,
      envAuthFile: process.env.PLAYWRIGHT_AUTH_FILE,
      outputDir: firstConfig.outputDir,
      reportDir: firstReporter[0]?.[1]?.outputFolder,
      runRoot: process.env.PLAYWRIGHT_RUN_ROOT,
    };

    const secondConfig = await loadDockerConfig({
      BASE_URL: "http://127.0.0.1:18492",
      PLAYWRIGHT_RUN_ID: "docker_run_b",
    });
    const secondChromium = secondConfig.projects?.find((project) => project.name === "chromium");
    const secondReporter = secondConfig.reporter as Array<[string, { outputFolder?: string }]>;
    const second = {
      authFile: secondChromium?.use?.storageState,
      envAuthFile: process.env.PLAYWRIGHT_AUTH_FILE,
      outputDir: secondConfig.outputDir,
      reportDir: secondReporter[0]?.[1]?.outputFolder,
      runRoot: process.env.PLAYWRIGHT_RUN_ROOT,
    };

    for (const key of Object.keys(first) as Array<keyof typeof first>) {
      expect(first[key], key).toContain("docker_run_a");
      expect(second[key], key).toContain("docker_run_b");
      expect(second[key], key).not.toBe(first[key]);
    }
    expect(first.authFile).toBe(first.envAuthFile);
    expect(second.authFile).toBe(second.envAuthFile);
    expect(firstConfig.use?.baseURL).toBe("http://127.0.0.1:18491");
    expect(secondConfig.use?.baseURL).toBe("http://127.0.0.1:18492");
    expect(process.env.API_URL).toBe("http://127.0.0.1:18492");
  });

  test("rejects unsafe run identities and keeps consumers on resolved paths", async () => {
    await expect(
      loadDockerConfig({
        BASE_URL: "http://127.0.0.1:18493",
        PLAYWRIGHT_RUN_ID: "../shared",
      }),
    ).rejects.toThrow(/PLAYWRIGHT_RUN_ID/);

    const authSetup = fs.readFileSync(dockerAuthSetupPath, "utf8");
    const analyticsApi = fs.readFileSync(dockerAnalyticsApiPath, "utf8");
    expect(authSetup).toContain("PLAYWRIGHT_AUTH_FILE");
    expect(authSetup).not.toContain(".playwright");
    expect(analyticsApi).toContain("process.env.API_URL");
    expect(analyticsApi).not.toContain('const BASE_URL = "http://localhost:1349"');
  });
});

describe("local analytics Playwright isolation", () => {
  test("binds exact backing state to the validated run and tears it down after API shutdown", async () => {
    const config = await loadAnalyticsLocalConfig({
      PLAYWRIGHT_API_PORT: "18490",
      PLAYWRIGHT_API_URL: "http://127.0.0.1:18490",
      PLAYWRIGHT_RUN_ID: "analytics_backing_contract",
      PLAYWRIGHT_WEB_PORT: "28490",
      PLAYWRIGHT_WEB_URL: "http://127.0.0.1:28490",
    });
    const [apiServer] = config.webServer as Array<{
      command: string;
      env: Record<string, string>;
      gracefulShutdown?: { signal: string; timeout: number };
    }>;
    const databaseName = new URL(apiServer.env.DATABASE_URL).pathname.slice(1);

    expect(databaseName).toMatch(/^snapotter_e2e_analytics_local_[a-f0-9]{24}$/);
    expect(apiServer.env.BULLMQ_PREFIX).toBe(databaseName);
    expect(apiServer.command).toContain(
      "node tests/playwright-api-lifecycle.mjs analytics_backing_contract analytics-local -- pnpm",
    );
    expect(apiServer.command).not.toContain("e2e-pg-create-db.cjs");
    expect(apiServer.gracefulShutdown).toEqual({ signal: "SIGTERM", timeout: 30_000 });
  });

  test("uses exact run-scoped endpoints and artifacts without reusing servers", async () => {
    const config = await loadAnalyticsLocalConfig({
      PLAYWRIGHT_API_PORT: "18494",
      PLAYWRIGHT_API_URL: "http://127.0.0.1:18494",
      PLAYWRIGHT_RUN_ID: "analytics_local_a",
      PLAYWRIGHT_WEB_PORT: "28494",
      PLAYWRIGHT_WEB_URL: "http://127.0.0.1:28494",
    });
    const [apiServer, webServer] = config.webServer as Array<{
      command: string;
      env: Record<string, string>;
      reuseExistingServer: boolean;
      url?: string;
    }>;
    const chromium = config.projects?.find((project) => project.name === "chromium");
    const reporter = config.reporter as Array<[string, { outputFolder?: string }]>;

    for (const value of [
      chromium?.use?.storageState,
      process.env.PLAYWRIGHT_AUTH_FILE,
      process.env.PLAYWRIGHT_RUN_ROOT,
      config.outputDir,
      reporter[0]?.[1]?.outputFolder,
    ]) {
      expect(value).toContain("analytics_local_a");
    }
    expect(chromium?.use?.storageState).toBe(process.env.PLAYWRIGHT_AUTH_FILE);
    expect(config.use?.baseURL).toBe("http://127.0.0.1:28494");
    expect(process.env.API_URL).toBe("http://127.0.0.1:18494");
    expect(apiServer.url).toBe("http://127.0.0.1:18494/api/v1/health");
    expect(apiServer.env.PORT).toBe("18494");
    expect(apiServer.reuseExistingServer).toBe(false);
    expect(webServer.url).toBe("http://127.0.0.1:28494");
    expect(webServer.env.PORT).toBe("28494");
    expect(webServer.env.VITE_API_URL).toBe("http://127.0.0.1:18494");
    expect(webServer.reuseExistingServer).toBe(false);
    expect(webServer.command).toBe(
      "pnpm --filter @snapotter/web exec vite --host 127.0.0.1 --port 28494 --strictPort",
    );
  });

  test("generates unique endpoints, rejects unsafe IDs, and keeps auth setup run-scoped", async () => {
    const first = await loadAnalyticsLocalConfig({ PLAYWRIGHT_RUN_ID: "analytics_auto_a" });
    const firstEndpoints = [process.env.API_URL, first.use?.baseURL];
    const second = await loadAnalyticsLocalConfig({ PLAYWRIGHT_RUN_ID: "analytics_auto_b" });
    const secondEndpoints = [process.env.API_URL, second.use?.baseURL];

    expect(firstEndpoints[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(firstEndpoints[1]).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(secondEndpoints).not.toEqual(firstEndpoints);
    await expect(loadAnalyticsLocalConfig({ PLAYWRIGHT_RUN_ID: "../shared" })).rejects.toThrow(
      /PLAYWRIGHT_RUN_ID/,
    );

    const configSource = fs.readFileSync(analyticsLocalConfigPath, "utf8");
    const authSetup = fs.readFileSync(analyticsLocalAuthSetupPath, "utf8");
    expect(configSource).not.toMatch(/(?:TEST_API_PORT\s*=\s*13491|TEST_WEB_PORT\s*=\s*2350)/);
    expect(configSource).not.toContain("reuseExistingServer: !process.env.CI");
    expect(authSetup).toContain("PLAYWRIGHT_AUTH_FILE");
    expect(authSetup).not.toContain('"test-results", ".auth"');
  });

  test("keeps default API and web ports disjoint and below the Linux ephemeral range (32768)", async () => {
    const actualCrypto = await import("node:crypto");
    const randomIntCalls: Array<[number, number]> = [];
    vi.doMock("node:crypto", () => ({
      ...actualCrypto,
      randomInt: (min: number, max: number) => {
        randomIntCalls.push([min, max]);
        return max - 1;
      },
    }));
    try {
      const boundaryConfig = await loadAnalyticsLocalConfig({});
      expect(randomIntCalls).toEqual([
        [15_000, 22_000],
        [23_000, 30_000],
      ]);
      expect(process.env.PLAYWRIGHT_API_PORT).toBe("21999");
      expect(process.env.PLAYWRIGHT_WEB_PORT).toBe("29999");
      expect(boundaryConfig.use?.baseURL).toBe("http://127.0.0.1:29999");
    } finally {
      vi.doUnmock("node:crypto");
    }

    for (let i = 0; i < 25; i += 1) {
      const config = await loadAnalyticsLocalConfig({});
      const apiPort = Number(process.env.PLAYWRIGHT_API_PORT);
      const webPort = Number(process.env.PLAYWRIGHT_WEB_PORT);

      expect(webPort).toBeLessThan(32_768);
      expect(webPort).toBeGreaterThanOrEqual(23_000);
      expect(webPort).toBeLessThan(30_000);
      expect(apiPort).toBeGreaterThanOrEqual(15_000);
      expect(apiPort).toBeLessThan(22_000);
      expect(process.env.PLAYWRIGHT_API_URL).toBe(`http://127.0.0.1:${apiPort}`);
      expect(process.env.PLAYWRIGHT_WEB_URL).toBe(`http://127.0.0.1:${webPort}`);
      expect(config.use?.baseURL).toBe(`http://127.0.0.1:${webPort}`);
    }
  });

  test("derives endpoint ports from URL overrides and rejects malformed endpoint overrides", async () => {
    const portOnlyConfig = await loadAnalyticsLocalConfig({
      PLAYWRIGHT_API_PORT: "19491",
      PLAYWRIGHT_WEB_PORT: "29491",
    });
    expect(process.env.PLAYWRIGHT_API_URL).toBe("http://127.0.0.1:19491");
    expect(process.env.PLAYWRIGHT_WEB_URL).toBe("http://127.0.0.1:29491");
    expect(portOnlyConfig.use?.baseURL).toBe("http://127.0.0.1:29491");

    const config = await loadAnalyticsLocalConfig({
      API_URL: "http://localhost:19490",
      PLAYWRIGHT_WEB_URL: "http://localhost:29490",
    });
    const [, webServer] = config.webServer as Array<{ command: string }>;
    expect(process.env.PLAYWRIGHT_API_PORT).toBe("19490");
    expect(process.env.PLAYWRIGHT_API_URL).toBe("http://localhost:19490");
    expect(process.env.PLAYWRIGHT_WEB_PORT).toBe("29490");
    expect(config.use?.baseURL).toBe("http://localhost:29490");
    expect(webServer.command).toBe(
      "pnpm --filter @snapotter/web exec vite --host localhost --port 29490 --strictPort",
    );

    await expect(loadAnalyticsLocalConfig({ PLAYWRIGHT_API_PORT: "invalid" })).rejects.toThrow(
      /PLAYWRIGHT_API_PORT must be an integer port/,
    );
    await expect(loadAnalyticsLocalConfig({ PLAYWRIGHT_WEB_PORT: "70000" })).rejects.toThrow(
      /PLAYWRIGHT_WEB_PORT must be between 1024 and 65535/,
    );
    await expect(
      loadAnalyticsLocalConfig({ PLAYWRIGHT_API_URL: "https://127.0.0.1:18490" }),
    ).rejects.toThrow(/PLAYWRIGHT_API_URL must use http/);
    await expect(
      loadAnalyticsLocalConfig({ PLAYWRIGHT_WEB_URL: "http://192.168.1.10:28490" }),
    ).rejects.toThrow(/PLAYWRIGHT_WEB_URL must use a loopback host/);
    await expect(
      loadAnalyticsLocalConfig({ PLAYWRIGHT_WEB_URL: "http://127.0.0.1:28490?foo=1" }),
    ).rejects.toThrow(
      /PLAYWRIGHT_WEB_URL must be an origin without credentials, path, query, or hash/,
    );
    await expect(
      loadAnalyticsLocalConfig({ PLAYWRIGHT_WEB_URL: "http://localhost" }),
    ).rejects.toThrow(/PLAYWRIGHT_WEB_URL must be between 1024 and 65535, received "80"/);
    await expect(
      loadAnalyticsLocalConfig({
        PLAYWRIGHT_API_PORT: "18490",
        PLAYWRIGHT_API_URL: "http://127.0.0.1:18491",
      }),
    ).rejects.toThrow(/PLAYWRIGHT_API_PORT must match the port in PLAYWRIGHT_API_URL/);
  });
});

test("the canonical E2E command exactly covers every release browser and device project", async () => {
  const packageJson = JSON.parse(fs.readFileSync(packagePath, "utf8")) as {
    scripts: Record<string, string>;
  };
  expect(packageJson.scripts["test:e2e"]).toBe("node scripts/run-main-e2e.mjs");
  expect(packageJson.scripts["test:all"]).toContain("pnpm test:e2e");

  const darwinPlan = JSON.parse(
    execFileSync(process.execPath, [e2eRunnerPath, "--plan", "darwin"], { encoding: "utf8" }),
  ) as string[][];
  const linuxPlan = JSON.parse(
    execFileSync(process.execPath, [e2eRunnerPath, "--plan", "linux"], { encoding: "utf8" }),
  ) as string[][];
  const selectedProjects = darwinPlan
    .flat()
    .flatMap((arg) => (arg.startsWith("--project=") ? [arg.slice("--project=".length)] : []));
  const config = await loadConfig({
    PLAYWRIGHT_API_PORT: "18129",
    PLAYWRIGHT_API_URL: "http://127.0.0.1:18129",
    PLAYWRIGHT_RUN_ID: "project_contract",
    PLAYWRIGHT_WEB_PORT: "28129",
    PLAYWRIGHT_WEB_URL: "http://127.0.0.1:28129",
  });
  const configuredProjects = config.projects
    ?.map((project) => project.name)
    .filter((name) => name !== "setup");

  expect(packageJson.scripts["test:e2e:core"]).toBeTruthy();
  expect(packageJson.scripts["test:e2e:visual"]).toBe(
    "playwright test --project=chromium-visual --project=chromium-legacy-visual",
  );
  expect(new Set(selectedProjects)).toEqual(new Set(configuredProjects));
  expect(selectedProjects).toHaveLength(configuredProjects?.length ?? 0);

  // Visual lanes are filesystem-derived PER PROJECT. The maintained visual
  // baselines (gui-visual-*, device-visual) exist for darwin and, since the
  // #172 branch, linux. The legacy matrix (visual-regression.spec.ts) is
  // darwin-only on purpose: the update-visual-baselines workflow does not
  // regenerate it, so a platform with maintained baselines but no legacy
  // ones must run chromium-visual and skip chromium-legacy-visual instead
  // of failing every legacy comparison on a missing snapshot.
  expect(darwinPlan.flat()).toContain("--project=chromium-visual");
  expect(darwinPlan.flat()).toContain("--project=chromium-legacy-visual");
  expect(darwinPlan[0]).not.toContain("--grep-invert=@visual");
  expect(linuxPlan.flat()).toContain("--project=chromium-visual");
  expect(linuxPlan.flat()).not.toContain("--project=chromium-legacy-visual");
  expect(linuxPlan[0]).not.toContain("--grep-invert=@visual");
  expect(linuxPlan[1]).toEqual(["test", "--project=chromium-serial", "--workers=1"]);

  // A platform with no baselines at all (win32 today) skips every visual
  // comparison: @visual grep-inverted in the standard run, no visual lane.
  const win32Plan = JSON.parse(
    execFileSync(process.execPath, [e2eRunnerPath, "--plan", "win32"], { encoding: "utf8" }),
  ) as string[][];
  expect(win32Plan[0]).toContain("--grep-invert=@visual");
  expect(win32Plan.flat()).not.toContain("--project=chromium-visual");
  expect(win32Plan.flat()).not.toContain("--project=chromium-legacy-visual");
  expect(win32Plan).toHaveLength(2);
});

test("pnpm test:e2e runs every lane even when an earlier one fails (#1390)", async () => {
  const { runPlan } = (await import(pathToFileURL(e2eRunnerPath).href)) as {
    runPlan: (plan: string[][], runCommand: (args: string[]) => number | string) => number;
  };
  const plan = [
    ["test", "--project=chromium"],
    ["test", "--project=chromium-serial", "--workers=1"],
    ["test", "--project=chromium-visual"],
  ];
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  try {
    const outcomes = [1, 0, 2];
    const ran: string[][] = [];

    // On a Mac the standard lane is red for known reasons (#912), and stopping
    // there hid every chromium-serial and chromium-visual failure behind it.
    const status = runPlan(plan, (args) => {
      ran.push(args);
      return outcomes[ran.length - 1] ?? 0;
    });

    expect(ran).toEqual(plan);
    expect(status).toBe(1);
    const summary = stderr.mock.calls.map(([chunk]) => String(chunk)).join("");
    expect(summary).toContain("playwright test --project=chromium (exit 1)");
    expect(summary).toContain("playwright test --project=chromium-visual (exit 2)");
    expect(summary).not.toContain("chromium-serial");

    stderr.mockClear();
    expect(runPlan(plan, () => 0)).toBe(0);
    expect(stderr).not.toHaveBeenCalled();

    // A lane killed by a signal has no exit code; it still fails the run.
    const killed = ["SIGKILL", 0, 0];
    let lane = 0;
    expect(runPlan(plan, () => killed[lane++] ?? 0)).toBe(1);
    expect(stderr.mock.calls.map(([chunk]) => String(chunk)).join("")).toContain(
      "(killed by SIGKILL)",
    );
  } finally {
    stderr.mockRestore();
  }
});

test("pnpm test:e2e reaches every lane through the real entry point (#1390)", () => {
  // Drives main() itself, so the old stop-at-first-failure loop can't come
  // back there while runPlan stays correct and unused. A stub pnpm on PATH
  // records each lane and fails the first one.
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), "run-main-e2e-"));
  try {
    const logFile = path.join(binDir, "lanes.log");
    fs.writeFileSync(
      path.join(binDir, "pnpm"),
      `#!/bin/sh\necho "$*" >> "${logFile}"\ncase "$*" in *--project=chromium-serial*|*visual*) exit 0 ;; esac\nexit 3\n`,
      { mode: 0o755 },
    );
    const run = spawnSync(process.execPath, [e2eRunnerPath], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}` },
    });

    const lanes = fs.readFileSync(logFile, "utf8").trim().split("\n");
    expect(lanes).toHaveLength(3);
    expect(lanes[0]).toContain("exec playwright test --project=chromium ");
    expect(lanes[1]).toContain("--project=chromium-serial");
    expect(lanes[2]).toContain("--project=chromium-visual");
    expect(run.status).toBe(3);
    expect(run.stderr).toContain("Failed e2e lanes:");
  } finally {
    fs.rmSync(binDir, { recursive: true, force: true });
  }
});

test("Vitest does not collect any Playwright spec directory", () => {
  const include = vitestConfig.test?.include ?? [];
  const playwrightDirs = fs
    .readdirSync(path.join(root, "tests"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^e2e(-|$)/.test(entry.name))
    .map((entry) => entry.name);

  // Reading the directory rather than listing names keeps this honest: a new
  // browser suite must land outside vitest's allowlist. Otherwise a bare
  // `vitest run` imports @playwright/test and the whole unit lane dies on a
  // spec it was never meant to collect.
  expect(playwrightDirs.length).toBeGreaterThan(0);
  for (const dir of playwrightDirs) {
    const probe = `tests/${dir}/probe.spec.ts`;
    expect(
      include.some((glob) => path.matchesGlob(probe, glob)),
      `vitest.config.ts must not collect tests/${dir}`,
    ).toBe(false);
  }
});

test("Firefox and WebKit collect the supported cross-browser core suite", () => {
  for (const project of ["firefox", "webkit"]) {
    const output = collectPlaywright(path.join(root, "playwright.config.ts"), [
      `--project=${project}`,
    ]);

    expect(output, project).toContain("gui-cross-browser.spec.ts");
    expect(output, project).toContain("smoke.spec.ts");
    expect(output, project).toContain("navigation.spec.ts");
    expect(output, project).toContain("home-page.spec.ts");
    expect(output, project).toContain("chunk-reload.spec.ts");
    expect(output, project).toContain("Total: 61 tests in 6 files");
  }
});

test("the dedicated width project owns every required browser width", () => {
  const output = collectPlaywright(path.join(root, "playwright.config.ts"), [
    "--project=chromium-widths",
  ]);

  for (const width of [320, 768, 1024, 1536, 2560]) {
    expect(output).toContain(`${width}px viewport has no horizontal overflow`);
  }
  expect(output).toContain("Total: 6 tests in 2 files");
});

// Every project logs in as the same admin, and user preferences (pinned tools)
// live on the server. A spec that writes them while a screenshot spec runs in
// the same invocation can put a Pinned section in a home shot (#1706). The
// serial project runs as its own invocation with its own database in
// `pnpm test:e2e`, so that is the only place such a spec may be collected.
// Writers are found by text: the putPreferences helper or the preferences
// route. A spec that only clicks a pin toggle isn't detected here; the
// expectNoPinnedSection guard before each home shot is the runtime backstop.
test("specs that write user preferences are collected only by the serial project (#1706)", () => {
  const writers = fs
    .readdirSync(e2eDir)
    .filter((file) => file.endsWith(".spec.ts"))
    .filter((file) => {
      const source = fs.readFileSync(path.join(e2eDir, file), "utf8");
      return source.includes("putPreferences(") || source.includes("/v1/preferences");
    });
  expect(writers).toContain("pin-tools.spec.ts");

  // Collect every project at once so a project added later is covered too.
  const listing = collectPlaywright(path.join(root, "playwright.config.ts"));
  const projectsByFile = new Map<string, Set<string>>();
  for (const [, project, file] of listing.matchAll(/\[([\w-]+)\] › ([\w.-]+\.spec\.ts):\d+/g)) {
    const projects = projectsByFile.get(file) ?? new Set<string>();
    projects.add(project);
    projectsByFile.set(file, projects);
  }
  expect(projectsByFile.size).toBeGreaterThan(0);

  for (const writer of writers) {
    expect([...(projectsByFile.get(writer) ?? [])], writer).toEqual(["chromium-serial"]);
  }
});

test("legacy visual coverage is runnable only through its dedicated collected project", () => {
  const output = execFileSync(
    "pnpm",
    [
      "exec",
      "playwright",
      "test",
      "tests/e2e/visual-regression.spec.ts",
      "--config",
      path.join(root, "playwright.config.ts"),
      "--project=chromium-legacy-visual",
      "--list",
      "--reporter=json",
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PLAYWRIGHT_RUN_ID: "legacy_visual_contract" },
      maxBuffer: 20 * 1024 * 1024,
      stdio: "pipe",
    },
  );
  const report = JSON.parse(output) as { suites: unknown[] };
  const projectTests: Array<{ annotations?: Array<{ type?: string }>; projectName?: string }> = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    if (record.projectName === "chromium-legacy-visual") {
      projectTests.push(record as { annotations?: Array<{ type?: string }>; projectName?: string });
    }
    for (const entry of Object.values(record)) visit(entry);
  };
  visit(report.suites);

  expect(projectTests).toHaveLength(14);
  expect(
    projectTests.flatMap((entry) => entry.annotations ?? []).some((entry) => entry.type === "skip"),
  ).toBe(false);
});

test("Turbo passes every main harness endpoint override through task boundaries", () => {
  const turbo = JSON.parse(fs.readFileSync(turboPath, "utf8")) as {
    globalPassThroughEnv: string[];
  };

  expect(turbo.globalPassThroughEnv).toEqual(
    expect.arrayContaining([
      "API_URL",
      "E2E_PG_BASE_URL",
      "PLAYWRIGHT_API_PORT",
      "PLAYWRIGHT_API_URL",
      "PLAYWRIGHT_AUTH_FILE",
      "PLAYWRIGHT_RUN_ID",
      "PLAYWRIGHT_RUN_ROOT",
      "PLAYWRIGHT_WEB_PORT",
      "PLAYWRIGHT_WEB_URL",
      "PW_WORKERS",
      "REDIS_URL",
    ]),
  );
});
