import { expect, test } from "@playwright/test";

const ORIGIN = "https://dl.snapotter.com";
const entry = (name: string, size: number) => ({
  file: name,
  url: `${ORIGIN}/desktop/2.3.0/${name}`,
  size,
});
const LATEST = {
  version: "2.3.0",
  downloads: {
    windows: entry("SnapOtter-Setup-2.3.0.exe", 90_000_000),
    macos: entry("SnapOtter-2.3.0.dmg", 40_000_000),
    appimage: entry("SnapOtter-2.3.0.AppImage", 85_000_000),
    deb: entry("snapotter_2.3.0_amd64.deb", 12_000_000),
    sha256sums: `${ORIGIN}/desktop/2.3.0/SHA256SUMS`,
  },
};

const UAS = {
  windows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0 Safari/537.36",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/128.0 Safari/537.36",
};

// Playwright derives userAgentData from the user agent string, and a Mac string
// yields architecture "x86". Pin the client hints so each test states the machine.
async function setClientHints(
  page: import("@playwright/test").Page,
  platform: string,
  architecture: string,
) {
  await page.addInitScript(
    ({ platform, architecture }) => {
      Object.defineProperty(navigator, "userAgentData", {
        configurable: true,
        value: {
          platform,
          mobile: false,
          getHighEntropyValues: async () => ({ architecture }),
        },
      });
    },
    { platform, architecture },
  );
}

async function mockLatest(page: import("@playwright/test").Page) {
  await page.route(`${ORIGIN}/latest.json`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(LATEST),
    }),
  );
}

test.describe("Download page", () => {
  for (const [name, ua, hints, label, file] of [
    [
      "Windows",
      UAS.windows,
      ["Windows", "x86"],
      "Download for Windows",
      "SnapOtter-Setup-2.3.0.exe",
    ],
    ["Mac", UAS.mac, ["macOS", "arm"], "Download for Mac", "SnapOtter-2.3.0.dmg"],
    ["Linux", UAS.linux, ["Linux", "x86"], "Download for Linux", "SnapOtter-2.3.0.AppImage"],
  ] as const) {
    test.describe(name, () => {
      test.use({ userAgent: ua });

      test("leads with the right installer at the versioned URL", async ({ page }) => {
        await setClientHints(page, hints[0], hints[1]);
        await mockLatest(page);
        await page.goto("/download/");
        const button = page.getByRole("link", { name: label });
        await expect(button).toBeVisible();
        await expect(button).toHaveAttribute(
          "href",
          new RegExp(`${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`),
        );
        await expect(page.getByText("Version 2.3.0")).toBeVisible();
        await expect(page.getByRole("link", { name: "SHA256SUMS" })).toHaveAttribute(
          "href",
          `${ORIGIN}/desktop/2.3.0/SHA256SUMS`,
        );
      });
    });
  }

  test.describe("when latest.json fails", () => {
    test.use({ userAgent: UAS.windows });

    test("keeps working with the alias links and no size or version", async ({ page }) => {
      await setClientHints(page, "Windows", "x86");
      await page.route(`${ORIGIN}/latest.json`, (route) => route.abort());
      await page.goto("/download/");
      const button = page.getByRole("link", { name: "Download for Windows" });
      await expect(button).toHaveAttribute("href", `${ORIGIN}/latest/SnapOtter-Setup.exe`);
      await expect(page.locator("[data-version-line]")).toBeHidden();
      await expect(page.locator("[data-sums]")).toBeHidden();
      await expect(page.locator('[data-download="macos"]')).toHaveAttribute(
        "href",
        `${ORIGIN}/latest/SnapOtter.dmg`,
      );
    });
  });

  test("says Intel Macs aren't supported instead of offering a button", async ({ browser }) => {
    const context = await browser.newContext({ userAgent: UAS.mac });
    const page = await context.newPage();
    await setClientHints(page, "macOS", "x86");
    await mockLatest(page);
    await page.goto("/download/");
    await expect(page.getByText("This looks like an Intel Mac")).toBeVisible();
    await expect(page.locator("[data-download-primary]")).toBeHidden();
    await expect(page.locator('[data-download="macos"]')).toBeVisible();
    await context.close();
  });

  test("links to the Docker install docs and the verify docs", async ({ page }) => {
    await page.goto("/download/");
    await expect(page.getByRole("link", { name: "Self-host with Docker" })).toHaveAttribute(
      "href",
      /guide\/getting-started/,
    );
    await expect(page.getByRole("link", { name: "How to verify your download" })).toBeVisible();
  });
});
