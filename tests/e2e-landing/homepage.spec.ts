import { expect, test } from "@playwright/test";

test.describe("Landing Homepage", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
  });

  test("page loads with self-hosted title", async ({ page }) => {
    await expect(page).toHaveTitle(/SnapOtter: open-source file toolkit/);
  });

  test("navbar renders brand and navigation links", async ({ page }) => {
    const nav = page.locator("nav");
    await expect(page.getByText("SnapOtter").first()).toBeVisible();
    await expect(nav.getByRole("button", { name: "Product" })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Resources" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Pricing" }).first()).toBeVisible();
    await expect(nav.getByRole("link", { name: "Download" }).first()).toBeVisible();
  });

  test("Resources dropdown reveals Docs, Enterprise and Talk to a human", async ({ page }) => {
    const nav = page.locator("nav");
    await nav.getByRole("button", { name: "Resources" }).hover();
    for (const name of ["Docs", "Enterprise", "Talk to a human"]) {
      await expect(nav.getByRole("link", { name }).first()).toBeVisible();
    }
  });

  test("Product dropdown reveals its items on hover", async ({ page }) => {
    const nav = page.locator("nav");
    await nav.getByRole("button", { name: "Product" }).hover();
    await expect(nav.getByRole("link", { name: /SnapOtter apps/ })).toBeVisible();
    await expect(nav.getByRole("link", { name: /Developers/ })).toBeVisible();
    await expect(nav.getByRole("link", { name: /Self-hosted tools/ })).toBeVisible();
    await expect(nav.getByRole("link", { name: /Alternatives/ })).toBeVisible();
  });

  test("navbar renders Book a Demo CTA", async ({ page }) => {
    // The desktop Book a Demo button only appears from 2xl (see Navbar.astro),
    // because the full localized desktop row needs that much room (#4521).
    await page.setViewportSize({ width: 1536, height: 800 });
    await expect(page.getByRole("link", { name: "Book a Demo" }).first()).toBeVisible();
  });

  test("hero renders the headline", async ({ page }) => {
    await expect(page.locator("h1")).toContainText(
      "Free and privacy-friendly alternative to online file tools",
    );
  });

  test("hero download has a dropdown with the other systems", async ({ page }) => {
    const toggle = page.getByRole("button", { name: "More download options" });
    const menu = page.locator("#hero-download-menu");
    await expect(menu).toBeHidden();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    for (const name of ["Mac", "Windows", "Linux", "Server"]) {
      await expect(menu.getByRole("link", { name: new RegExp(name) })).toBeVisible();
    }
    await expect(menu.getByRole("link", { name: "All downloads and guides" })).toHaveAttribute(
      "href",
      "/download/",
    );

    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(toggle).toBeFocused();
  });

  test("hero renders the subtitle", async ({ page }) => {
    await expect(
      page.getByText(
        /200\+ tools, no uploads, no accounts, no limits, all running on your own system/,
      ),
    ).toBeVisible();
  });

  test("nav renders the milestone banner linking to the v2.4.0 release", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const banner = page.locator("nav [data-milestone-banner]");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("v2.4.0 is out");
    await expect(banner).toHaveAttribute(
      "href",
      "https://github.com/snapotter-hq/SnapOtter/releases/tag/v2.4.0",
    );
  });

  test("milestone banner steps aside on narrow viewports", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.locator("nav [data-milestone-banner]")).toBeHidden();
  });

  test("hero tool search renders", async ({ page }) => {
    await expect(page.getByPlaceholder("Find tools")).toBeVisible();
  });

  test("the hero search is focused on load so the caret blinks", async ({ page }) => {
    await expect(page.getByPlaceholder("Find tools")).toBeFocused();
  });

  test("typing with nothing focused fills the hero search", async ({ page }) => {
    const search = page.getByPlaceholder("Find tools");
    await expect(search).toBeVisible();
    await search.blur();

    await page.keyboard.type("pdf");

    await expect(search).toHaveValue("pdf");
    await expect(search).toBeFocused();
    await expect(page.locator("#hero-search-results")).toBeVisible();
  });

  test("pressing space scrolls the page instead of starting a search", async ({ page }) => {
    const search = page.getByPlaceholder("Find tools");
    await expect(search).toBeVisible();
    // The box takes focus on load, where Space would type into it.
    await search.blur();

    await page.keyboard.press("Space");

    await expect(search).toHaveValue("");
    // Assert the behaviour the rule exists for, not just its side effect.
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  });

  test("typing after blurring appends to the existing hero query", async ({ page }) => {
    // The append and caret logic is per-surface, not shared, so the web test for
    // this does not cover the landing script.
    const search = page.getByPlaceholder("Find tools");
    await search.fill("pdf");
    await search.blur();

    await page.keyboard.type("x");

    await expect(search).toHaveValue("pdfx");
    await expect(page.locator("#hero-search-results")).toBeVisible();
  });

  test("typing does nothing once the hero search is scrolled out of view", async ({ page }) => {
    const search = page.getByPlaceholder("Find tools");
    await search.blur();
    await page.evaluate(() => {
      window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" });
    });
    // Assert the precondition rather than trusting the scroll landed, so this
    // cannot pass for the wrong reason.
    await expect(search).not.toBeInViewport();

    await page.keyboard.type("pdf");

    await expect(search).toHaveValue("");
  });

  test("editing inside the hero search keeps the native caret position", async ({ page }) => {
    const search = page.getByPlaceholder("Find tools");
    await search.click();
    await page.keyboard.type("ab");

    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("x");

    // Appending instead of honouring the caret would produce "abx".
    await expect(search).toHaveValue("axb");
  });

  test("compare demo moves the divider and names both file sizes", async ({ page }) => {
    const section = page.locator("#compare");
    await expect(section.getByRole("heading", { name: "Same photo. 92% smaller." })).toBeVisible();
    await expect(section.getByText("Original 1.3 MB")).toBeVisible();
    await expect(section.getByText("Compressed 110 KB")).toBeVisible();

    const frame = section.locator(".compare-frame");
    await expect(frame).toHaveCSS("--pos", "50%");
    await section.getByRole("slider", { name: "Compare original and compressed" }).fill("20");
    await expect(frame).toHaveCSS("--pos", "20%");
  });

  test("privacy ledger lists what leaves the system", async ({ page }) => {
    const ledger = page.locator("li", { hasText: "Usage stats" });
    await expect(page.getByText("What leaves your system")).toBeVisible();
    await expect(ledger.getByText("On by default")).toBeVisible();
    await expect(page.getByRole("link", { name: "Read the telemetry guide" })).toHaveAttribute(
      "href",
      "https://docs.snapotter.com/guide/telemetry",
    );
  });

  test("tool catalog section renders heading and browse link", async ({ page }) => {
    await expect(page.getByText("One platform. Every file workflow.")).toBeVisible();
    await expect(page.getByLabel("Search landing tools")).toBeVisible();
    await expect(page.getByRole("button", { name: "Optimize delivery" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Request a tool/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "Browse full tool catalog" })).toBeVisible();
  });

  test("tool command center searches, filters, and links missing requests", async ({ page }) => {
    const search = page.getByLabel("Search landing tools");

    await search.fill("mp4 to mp3");
    await expect(
      page.locator("#tool-command-results").getByRole("link", { name: /MP4 to MP3/ }),
    ).toBeVisible();
    await expect(page.getByText("Recommended tools")).toBeVisible();

    await search.fill("convert figma file to layered psd");
    await expect(page.getByText("No matching tool yet")).toBeVisible();

    const requestHref = await page.locator("#tool-command-request-empty").getAttribute("href");
    expect(requestHref).toContain("github.com/snapotter-hq/snapotter/discussions/new");
    expect(requestHref).toContain("title=Tool+request%3A+convert+figma+file+to+layered+psd");
  });

  test("tool command center shows multiple starting points for a selected modality", async ({
    page,
  }) => {
    await page.getByRole("button", { name: /Video 64/ }).click();

    const results = page.locator("#tool-command-results");
    await expect(page.getByText("Video starting points")).toBeVisible();
    await expect(page.getByText(/12 of 64 tools/)).toBeVisible();
    await expect(results.getByRole("link", { name: /Convert Video/ })).toBeVisible();
    await expect(results.getByRole("link", { name: /Compress Video/ })).toBeVisible();
    await expect(results.getByRole("link", { name: /Trim Video/ })).toBeVisible();
  });

  test("enterprise section is a short pointer to /enterprise", async ({ page }) => {
    const section = page.locator("#enterprise");
    await expect(section.getByText("Running this for a team?")).toBeVisible();
    await expect(section.getByRole("link", { name: "See enterprise features" })).toHaveAttribute(
      "href",
      "/enterprise/",
    );
    await expect(section.getByRole("link", { name: "Book a Demo" })).toHaveAttribute(
      "href",
      "/contact/",
    );
  });

  test("privacy section renders heading and features", async ({ page }) => {
    await expect(
      page.getByRole("heading", { name: "Your files stay on your system." }),
    ).toBeVisible();
    await expect(page.getByText("Private by architecture")).toBeVisible();
    await expect(page.getByText("AI processing without external APIs")).toBeVisible();
    await expect(page.getByText("Runs where you do")).toBeVisible();
  });

  test("pricing section renders both plans", async ({ page }) => {
    await expect(page.getByText("Free for everyone. Enterprise when you need it.")).toBeVisible();
    await expect(page.getByText("Open Source", { exact: true }).first()).toBeVisible();
    await expect(
      page.locator("#pricing").getByText("Enterprise", { exact: true }).first(),
    ).toBeVisible();
  });

  test("open-source section renders with GitHub link", async ({ page }) => {
    await expect(page.getByText("Open source. Fully auditable.")).toBeVisible();
    const ghLink = page.locator("#open-source").getByRole("link", { name: "Star on GitHub" });
    await expect(ghLink).toHaveAttribute("href", "https://github.com/snapotter-hq/snapotter");
  });

  test("footer renders all column titles", async ({ page }) => {
    const footer = page.locator("footer");
    for (const col of ["Product", "Solutions", "Resources", "Community", "Legal"]) {
      await expect(footer.getByText(col, { exact: true })).toBeVisible();
    }
  });

  test("footer renders copyright with current year", async ({ page }) => {
    const year = new Date().getFullYear();
    await expect(page.getByText(new RegExp(`${year}.*Chocolate Wafers`))).toBeVisible();
  });
});

test.describe("Navbar layout at the desktop breakpoint", () => {
  const locales = [
    { name: "English", path: "/" },
    { name: "German", path: "/de/" },
    { name: "Spanish", path: "/es/" },
    { name: "Russian", path: "/ru/" },
    { name: "Ukrainian", path: "/uk/" },
  ];

  for (const { name, path } of locales) {
    test(`fits the nav row at 1024px in ${name}`, async ({ page }) => {
      await page.setViewportSize({ width: 1024, height: 800 });
      await page.goto(path);
      await expect(page.locator("[data-nav-links]")).toBeVisible();
      await expect(page.locator("[data-nav-ctas]")).toBeVisible();
      await expect
        .poll(() =>
          page.locator("[data-nav-row]").evaluate((row) => row.scrollWidth - row.clientWidth),
        )
        .toBeLessThanOrEqual(0);
    });
  }

  test("keeps every desktop link and CTA at 1280px in Ukrainian", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/uk/");

    // Structure, not wording: the new menu labels reach each locale in the
    // translation pass, and this test is about everything fitting at 1280px.
    const links = page.locator("[data-nav-links]");
    await expect(links.getByRole("button")).toHaveCount(2);
    await expect(links.getByRole("button").first()).toBeVisible();
    await expect(links.getByRole("link", { name: "Ціни" })).toBeVisible();

    const ctas = page.locator("[data-nav-ctas]");
    await expect(ctas.locator('[data-cta="download"]')).toBeVisible();
  });

  test("returns Book a Demo to the desktop nav on very wide screens", async ({ page }) => {
    await page.setViewportSize({ width: 1536, height: 800 });
    await page.goto("/uk/");
    await expect(
      page.locator("[data-nav-ctas]").getByRole("link", { name: "Замовити демо" }),
    ).toBeVisible();
  });
});
