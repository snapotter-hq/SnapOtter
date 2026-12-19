import fs from "node:fs";
import path from "node:path";
import { type Page, test as setup } from "@playwright/test";

const authFile = process.env.PLAYWRIGHT_AUTH_FILE;
if (!authFile) {
  throw new Error("PLAYWRIGHT_AUTH_FILE was not initialized by playwright.config.ts");
}

// The Windows WSL2 fleet host never fires requestAnimationFrame (0 frames in a
// measured second, #5655) even though the page reports itself visible and the
// submit button's box is constant. A normal click waits for "visible, enabled
// and stable", and the stable half needs two animation frames, so it hangs
// until the test times out. The form is fine: the fields hold their values and
// the button is enabled. Verify that state and use `force: true` to skip the
// actionability gate this host cannot satisfy, retried a bounded number of
// times so a transient detach still recovers. A real failure names the state
// instead of a bare locator timeout.
const LOGIN_SUBMIT_ATTEMPTS = 3;
const LOGIN_CLICK_TIMEOUT_MS = 5_000;

async function submitLogin(page: Page): Promise<void> {
  const username = page.getByLabel("Username");
  const password = page.getByLabel("Password");
  const submit = page.getByRole("button", { name: /login/i });
  let lastError: unknown;

  for (let attempt = 1; attempt <= LOGIN_SUBMIT_ATTEMPTS; attempt++) {
    await username.fill("admin");
    await password.fill("admin");
    const [usernameValue, passwordValue, enabled] = await Promise.all([
      username.inputValue(),
      password.inputValue(),
      submit.isEnabled(),
    ]);
    // A force click would land on an empty or disabled form without complaint.
    if (usernameValue !== "admin" || passwordValue !== "admin" || !enabled) {
      continue;
    }
    try {
      await submit.click({ force: true, timeout: LOGIN_CLICK_TIMEOUT_MS });
      return;
    } catch (error) {
      lastError = error;
    }
  }

  const [usernameValue, enabled] = await Promise.all([
    username.inputValue().catch(() => "<unreadable>"),
    submit.isEnabled().catch(() => false),
  ]);
  throw new Error(
    `Login submit did not land after ${LOGIN_SUBMIT_ATTEMPTS} attempts ` +
      `(submit enabled: ${enabled}, username field: ${JSON.stringify(usernameValue)}). ` +
      `This is the #5655 WSL host where requestAnimationFrame never fires, so a ` +
      `normal click's stability check hangs. Last error: ${String(lastError)}`,
  );
}

setup("authenticate", async ({ page }) => {
  // Ensure directory exists
  const dir = path.dirname(authFile);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  await page.goto("/login");
  await submitLogin(page);

  // Wait for login to complete (the token lands in localStorage)
  await page.waitForFunction(() => localStorage.getItem("snapotter-token"), null, {
    timeout: 15_000,
  });

  // After login the app redirects to "/" on its own. Wait for that redirect to
  // settle before forcing navigation, otherwise page.goto races the in-flight
  // client-side redirect and aborts ("interrupted by another navigation").
  await page.waitForURL((url) => url.pathname === "/", { timeout: 30_000 }).catch(() => {});
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("load");

  // Fail fast on a misconfigured e2e service. A correctly configured API
  // (SKIP_MUST_CHANGE_PASSWORD=true, fresh per-run DB) lands the admin on "/".
  const landedPath = new URL(page.url()).pathname;
  if (landedPath !== "/") {
    throw new Error(
      `Auth setup landed on "${landedPath}" instead of "/" using web endpoint ` +
        `${process.env.PLAYWRIGHT_WEB_URL ?? "<unknown>"} and API endpoint ` +
        `${process.env.API_URL ?? "<unknown>"}. The isolated service is misconfigured.`,
    );
  }

  // Prove the browser's /api proxy reaches THIS run's API rather than some other
  // checkout's server that happens to answer on a shared port. A session token
  // exists only in the run-owned database, so replaying the token the browser
  // just obtained against the resolved API endpoint is an identity check: it
  // passes only when both paths terminate at the same instance. Reaching "an
  // API" would still satisfy a health probe, which is how an earlier sweep
  // silently mutated an unrelated instance's settings, sessions and jobs.
  const apiUrl = process.env.API_URL;
  if (!apiUrl) {
    throw new Error("API_URL was not initialized by playwright.config.ts");
  }
  const proxiedToken = await page.evaluate(() => localStorage.getItem("snapotter-token"));
  if (!proxiedToken) {
    throw new Error("Login through the web endpoint produced no session token");
  }

  const identity = await page.request.get(`${apiUrl}/api/auth/session`, {
    headers: { authorization: `Bearer ${proxiedToken}` },
  });
  if (!identity.ok()) {
    throw new Error(
      `The session minted through ${process.env.PLAYWRIGHT_WEB_URL ?? "<unknown>"} is unknown to ` +
        `the run-owned API at ${apiUrl} (status ${identity.status()}). That web endpoint is ` +
        "proxying /api to a different instance.",
    );
  }

  // Negative control: without it the check above would also pass against an API
  // running with authentication disabled, which accepts any bearer value.
  const forged = await page.request.get(`${apiUrl}/api/auth/session`, {
    headers: { authorization: "Bearer not-a-real-session-token" },
  });
  if (forged.status() !== 401) {
    throw new Error(
      `The run-owned API at ${apiUrl} accepted a forged session token (status ${forged.status()}), ` +
        "so the identity check above proves nothing. Expected 401.",
    );
  }

  // The first-run starter block (#4909) shows or hides depending on whether
  // some earlier test already ran a tool, so hide it in every saved session to
  // keep home page selectors and screenshots stable. home-page.spec.ts clears
  // it to test the block itself.
  await page.evaluate(() => localStorage.setItem("snapotter-starter-jobs-dismissed", "e2e"));

  // Save storage state (includes localStorage with the token)
  await page.context().storageState({ path: authFile });
});
