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
    for (const name of ["Enterprise", "Pricing", "Docs", "Talk to a human"]) {
      await expect(nav.getByRole("link", { name }).first()).toBeVisible();
    }
  });

  test("Product dropdown reveals its items on hover", async ({ page }) => {
    const nav = page.locator("nav");
    await nav.getByRole("button", { name: "Product" }).hover();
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
    await expect(page.locator("h1")).toContainText("Free file tools that run on your own server.");
  });

  test("hero renders the subtitle", async ({ page }) => {
    await expect(
      page.getByText("200+ open-source tools and local AI, installed with one Docker command."),
    ).toBeVisible();
  });

  test("hero renders the milestone banner linking to the v2.4.0 release", async ({ page }) => {
    const banner = page.locator("[data-milestone-banner]");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("SnapOtter v2.4.0 is out.");
    await expect(banner).toHaveAttribute(
      "href",
      "https://github.com/snapotter-hq/SnapOtter/releases/tag/v2.4.0",
    );
  });

  test("milestone banner fits a phone viewport", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const banner = page.locator("[data-milestone-banner]");
    await expect(banner).toBeVisible();
    const box = await banner.boundingBox();
    if (!box) throw new Error("milestone banner has no bounding box");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
  });

  test("hero renders trust badges", async ({ page }) => {
    for (const badge of ["Self-hosted", "Open source", "No uploads", "Free to use"]) {
      await expect(page.getByText(badge, { exact: true }).first()).toBeVisible();
    }
  });

  test("hero tool search renders", async ({ page }) => {
    await expect(page.getByPlaceholder("Search tools")).toBeVisible();
  });

  test("typing with nothing focused fills the hero search", async ({ page }) => {
    const search = page.getByPlaceholder("Search tools");
    await expect(search).toBeVisible();

    await page.keyboard.type("pdf");

    await expect(search).toHaveValue("pdf");
    await expect(search).toBeFocused();
    await expect(page.locator("#hero-search-results")).toBeVisible();
  });

  test("pressing space scrolls the page instead of starting a search", async ({ page }) => {
    const search = page.getByPlaceholder("Search tools");
    await expect(search).toBeVisible();

    await page.keyboard.press("Space");

    await expect(search).toHaveValue("");
    // Assert the behaviour the rule exists for, not just its side effect.
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  });

  test("typing after blurring appends to the existing hero query", async ({ page }) => {
    // The append and caret logic is per-surface, not shared, so the web test for
    // this does not cover the landing script.
    const search = page.getByPlaceholder("Search tools");
    await search.fill("pdf");
    await search.blur();

    await page.keyboard.type("x");

    await expect(search).toHaveValue("pdfx");
    await expect(page.locator("#hero-search-results")).toBeVisible();
  });

  test("typing does nothing once the hero search is scrolled out of view", async ({ page }) => {
    const search = page.getByPlaceholder("Search tools");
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
    const search = page.getByPlaceholder("Search tools");
    await search.click();
    await page.keyboard.type("ab");

    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("x");

    // Appending instead of honouring the caret would produce "abx".
    await expect(search).toHaveValue("axb");
  });

  test("hero modality cards render", async ({ page }) => {
    const cards = ["Image Tools", "Video Tools", "Audio Tools", "PDF & Documents", "File Tools"];
    for (const card of cards) {
      await expect(page.getByText(card, { exact: true }).first()).toBeVisible();
    }
  });

  test("trust signals show stats", async ({ page }) => {
    await expect(page.getByText("Processing Tools")).toBeVisible();
    await expect(page.getByText("GitHub Stars", { exact: true })).toBeVisible();
    await expect(page.getByText("Image Pulls")).toBeVisible();
    await expect(page.getByText("Languages", { exact: true })).toBeVisible();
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
    await page.getByRole("button", { name: /Video 65/ }).click();

    const results = page.locator("#tool-command-results");
    await expect(page.getByText("Video starting points")).toBeVisible();
    await expect(page.getByText(/12 of 65 tools/)).toBeVisible();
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
      page.getByRole("heading", { name: "Your files stay on your server." }),
    ).toBeVisible();
    await expect(page.getByText("Private by architecture")).toBeVisible();
    await expect(page.getByText("AI processing without external APIs")).toBeVisible();
    await expect(page.getByText("Fits your infrastructure")).toBeVisible();
  });

  test("pricing section renders both plans", async ({ page }) => {
    await expect(page.getByText("Free for everyone. Enterprise when you need it.")).toBeVisible();
    await expect(page.getByText("Open Source", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Enterprise", { exact: true }).first()).toBeVisible();
  });

  test("open-source section renders with GitHub link", async ({ page }) => {
    await expect(page.getByText("Open source. Fully auditable.")).toBeVisible();
    const ghLink = page.locator("#open-source").getByRole("link", { name: "Star on GitHub" });
    await expect(ghLink).toHaveAttribute("href", "https://github.com/snapotter-hq/snapotter");
  });

  test("sponsors slot renders inside open-source section with localized heading and safe link", async ({
    page,
  }) => {
    const sponsors = page.locator("#sponsors");
    await expect(sponsors).toBeVisible();
    await expect(sponsors.getByRole("heading", { level: 3, name: "Sponsors" })).toBeVisible();
    const sponsorLink = sponsors.locator('a[href="https://github.com/sponsors/snapotter-hq"]');
    await expect(sponsorLink).toBeVisible();
    await expect(sponsorLink).toHaveAttribute("target", "_blank");
    await expect(sponsorLink).toHaveAttribute("rel", /noopener/);

    await page.goto("/de/");
    await expect(
      page.locator("#sponsors").getByRole("heading", { level: 3, name: "Sponsoren" }),
    ).toBeVisible();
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

    const links = page.locator("[data-nav-links]");
    await expect(links.getByRole("button", { name: "Продукт" })).toBeVisible();
    for (const name of ["Enterprise", "Ціни", "Документація", "Поспілкуватися з людиною"]) {
      await expect(links.getByRole("link", { name })).toBeVisible();
    }

    const ctas = page.locator("[data-nav-ctas]");
    await expect(ctas.locator("[data-star-button]")).toBeVisible();
    await expect(ctas.getByRole("link", { name: "Встановити" })).toBeVisible();
  });

  test("returns Book a Demo to the desktop nav on very wide screens", async ({ page }) => {
    await page.setViewportSize({ width: 1536, height: 800 });
    await page.goto("/uk/");
    await expect(
      page.locator("[data-nav-ctas]").getByRole("link", { name: "Замовити демо" }),
    ).toBeVisible();
  });
});

test.describe("Navbar Star button", () => {
  test("shows the Star label and count on a wide English nav", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    const star = page.locator("[data-star-button]");
    await expect(star).toHaveAttribute("href", "https://github.com/snapotter-hq/snapotter");
    await expect(star).not.toHaveAttribute("data-compact");
    await expect(star.getByText("Star", { exact: true })).toBeVisible();
    await expect(star).toHaveAccessibleName(/^Star on GitHub \(.+\)$/);
  });

  test("drops the label when a localized nav would overflow", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.goto("/uk/");
    const star = page.locator("[data-star-button]");
    await expect(star.getByText("Зірка", { exact: true })).toBeVisible();

    // No real locale overflows at 1024 any more (#4521), so force the row wider
    // than its container to exercise the resize fallback itself.
    await page
      .locator("[data-nav-links] > a")
      .first()
      .evaluate((el) => {
        el.textContent = "Поспілкуватися з людиною ".repeat(8);
      });
    const row = page.locator("[data-nav-row]");
    await expect
      .poll(() => row.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeGreaterThan(0);

    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await expect(star).toHaveAttribute("data-compact", "");
    await expect(star.getByText("Зірка", { exact: true })).toBeHidden();
  });
});
