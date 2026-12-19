import { expect, getTestImagePath, hideServerFirstRunState, test } from "./helpers";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

test.describe("Home Page", () => {
  test("shows branding and search bar", async ({ loggedInPage: page }) => {
    // The wordmark renders as a logo image, not text; the document title is
    // the stable brand assertion.
    await expect(page).toHaveTitle(/SnapOtter/i);

    // 2.0 home page shows the search bar, start-from-a-file dropzone, and tool grid
    await expect(page.locator("[data-search-input]")).toBeVisible();
    await expect(page.getByTestId("home-dropzone")).toBeVisible();
  });

  test("search is focused on load", async ({ loggedInPage: page }) => {
    const searchInput = page.locator("[data-search-input]");
    await expect(searchInput).toBeVisible();
    await expect(searchInput).toBeFocused();
  });

  test("modality tabs are visible", async ({ loggedInPage: page }) => {
    // 2.0 home page has modality tabs: All, Image, Video, Audio, PDF & Documents,
    // Other files. Tabs carry role="tab" (#6247) and render label + a count span,
    // so the accessible name is e.g. "Image5" (no word boundary before the
    // digit), match on the label prefix.
    await expect(page.getByRole("tab", { name: /^All/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: /^Image/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: /^Video/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: /^Audio/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: /^PDF & Documents/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: /^Other files/ })).toBeVisible();
  });

  test("tool categories are visible on home page", async ({ loggedInPage: page }) => {
    // Search bar should be visible
    await expect(page.getByPlaceholder(/search/i).first()).toBeVisible();

    // Tool categories should be visible under All tab (default)
    await expect(page.getByText("Essentials").first()).toBeVisible();
  });

  test("search filters tools", async ({ loggedInPage: page }) => {
    const searchInput = page.getByPlaceholder(/search/i).first();
    await searchInput.fill("compress");

    // Should show Compress tool
    await expect(page.getByText("Compress").first()).toBeVisible();
  });

  test("typing with nothing focused fills the tool search", async ({ loggedInPage: page }) => {
    const searchInput = page.locator("[data-search-input]");
    // The home page is lazy-loaded, so wait for it to mount before typing.
    // Without this the keystrokes land on an unmounted page and vanish.
    await expect(searchInput).toBeVisible();

    // Drop the default focus first so this exercises type-to-search, not the
    // focused text field swallowing the keys.
    await expect(searchInput).toBeFocused();
    await searchInput.blur();
    await expect(searchInput).not.toBeFocused();

    await page.keyboard.type("compress");

    await expect(searchInput).toHaveValue("compress");
    await expect(searchInput).toBeFocused();
    await expect(page.getByText("Compress").first()).toBeVisible();
  });

  test("typing does nothing once the search bar is scrolled out of view", async ({
    loggedInPage: page,
  }) => {
    const searchInput = page.locator("[data-search-input]");
    // Waiting for mount is load-bearing, not politeness: the home page is
    // lazy-loaded, and without this the element does not exist yet, so the
    // precondition below passes vacuously and the whole test asserts nothing.
    await expect(searchInput).toBeVisible();

    // Drop the default focus first so this exercises type-to-search, not the
    // focused text field swallowing the keys.
    await expect(searchInput).toBeFocused();
    await searchInput.blur();
    await expect(searchInput).not.toBeFocused();

    // The app shell is h-dvh overflow-hidden and #main-content is the scroller,
    // so the document does not scroll and mouse.wheel moves nothing at all.
    await page.locator("#main-content").evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(searchInput).not.toBeInViewport();

    await page.keyboard.type("compress");

    await expect(searchInput).toHaveValue("");
  });

  test("typing works after a client-side navigation to home", async ({ loggedInPage: page }) => {
    // RouteAnnouncer moves focus 300ms after a client-side route change. The
    // home search focuses itself on mount, so the announcer has to leave that
    // focus alone, and type-to-search still works once the box is blurred.
    await page.goto("/automate");
    await page.keyboard.press(`${MOD}+/`);
    await expect(page).toHaveURL("/");
    const searchInput = page.locator("[data-search-input]");
    await expect(searchInput).toBeVisible();
    await page.waitForTimeout(500);
    // The search box focuses itself on mount and the route announcer must not
    // take that focus back.
    await expect(searchInput).toBeFocused();
    await searchInput.blur();

    await page.keyboard.type("compress");

    await expect(searchInput).toHaveValue("compress");
  });

  test("the ?focus=search param focuses the search bar and cleans the URL", async ({
    loggedInPage: page,
  }) => {
    // Reachable via Mod+K from a page with no search box. Untested before this,
    // and type-to-search would now mask its failure by filling the box anyway.
    await page.goto("/?focus=search");

    await expect(page.locator("[data-search-input]")).toBeFocused();
    await expect(page).toHaveURL("/");
  });

  test("type-to-search does not leak onto pages with their own search", async ({
    loggedInPage: page,
  }) => {
    // The hook's scope claim: it is mounted next to the home search bar, so no
    // other page gets it. Automate has its own tool-palette search that must
    // stay untouched.
    await page.goto("/automate");
    await expect(page).toHaveURL("/automate");
    await page.waitForTimeout(500);

    await page.keyboard.type("abc");

    const anyInputTook = await page.evaluate(() =>
      Array.from(document.querySelectorAll("input")).some((i) => i.value.includes("abc")),
    );
    expect(anyInputTook).toBe(false);
  });

  test("typing does not hijack when a control already holds focus", async ({
    loggedInPage: page,
  }) => {
    const searchInput = page.locator("[data-search-input]");
    await page.getByRole("tab", { name: /^Image/ }).focus();

    await page.keyboard.type("compress");

    await expect(searchInput).toHaveValue("");
  });

  test("typing after blurring appends and leaves the caret at the end", async ({
    loggedInPage: page,
  }) => {
    const searchInput = page.locator("[data-search-input]");
    await searchInput.fill("pdf");
    await searchInput.blur();

    await page.keyboard.type("x");

    await expect(searchInput).toHaveValue("pdfx");
    // A caret stranded at position 0 would put the next character in front.
    await expect
      .poll(() => searchInput.evaluate((el: HTMLInputElement) => el.selectionStart))
      .toBe(4);
  });

  test("editing inside the tool search keeps the native caret position", async ({
    loggedInPage: page,
  }) => {
    const searchInput = page.locator("[data-search-input]");
    await searchInput.click();
    await page.keyboard.type("ab");

    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("x");

    // Appending instead of honouring the caret would produce "abx".
    await expect(searchInput).toHaveValue("axb");
  });

  test("clicking a tool card navigates to tool page", async ({ loggedInPage: page }) => {
    // Find and click a tool link (Resize is in Image > Essentials)
    await page.locator("a").filter({ hasText: "Resize" }).first().click();

    // 2.0 routes are /{modality}/{toolId}
    await expect(page).toHaveURL("/image/resize");
  });

  test("modality tab filters tools by modality", async ({ loggedInPage: page }) => {
    // Click the Video tab
    await page.getByRole("tab", { name: /^Video/ }).click();

    // Should show video-specific category headings (Subtitles is unique to video)
    await expect(page.getByText("Subtitles").first()).toBeVisible();

    // Image-only categories should not be present
    await expect(page.getByText("Essentials")).not.toBeVisible();
  });

  test("search shows no-results message for unknown query", async ({ loggedInPage: page }) => {
    const searchInput = page.getByPlaceholder(/search/i).first();
    await searchInput.fill("xyznonexistent");

    // Should show no-results message (en.ts: homePage.noToolsMatch)
    await expect(page.getByText(/no tools match/i).first()).toBeVisible();
  });

  test("search can be cleared", async ({ loggedInPage: page }) => {
    const searchInput = page.getByPlaceholder(/search/i).first();
    await searchInput.fill("xyznonexistent");

    // Should show no-results with a clear button (en.ts: homePage.clearSearch)
    await expect(page.getByText(/no tools match/i).first()).toBeVisible();
    await page.getByText("Clear search").click();

    // Tool grid should reappear after clearing
    await expect(page.getByText("Essentials").first()).toBeVisible();
  });

  test("first-run starter block links to a tool and can be dismissed (#4909)", async ({ page }) => {
    // Earlier tests may already have run a tool, so strip the processed marker
    // and the saved dismissal to get a fresh instance's view. Recents live on
    // the account now (#5454), so hide those from the answer too: clearing
    // localStorage alone no longer makes a returning account look new. The
    // starter dismissal is a per-user preference as well (#5447).
    await page.route("**/api/v1/settings", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      const body = (await response.json()) as { settings: Record<string, string> };
      delete body.settings["onboarding.firstProcessedAt"];
      await route.fulfill({ response, json: body });
    });
    await hideServerFirstRunState(page);
    await page.addInitScript(() => {
      if (sessionStorage.getItem("starter-e2e-cleared")) return;
      sessionStorage.setItem("starter-e2e-cleared", "1");
      localStorage.removeItem("snapotter-starter-jobs-dismissed");
      localStorage.removeItem("snapotter-recent-tools");
    });
    await page.goto("/");

    const block = page.getByTestId("starter-jobs");
    await expect(block).toBeVisible();
    await expect(block.getByRole("heading", { name: "Getting Started" })).toBeVisible();
    await expect(page.getByTestId("starter-job-merge-pdf")).toHaveAttribute(
      "href",
      "/pdf/merge-pdf",
    );

    // The dismissal is a per-user preference now, so wait for the write before
    // reloading and then drop the local marker: only the server answer can keep
    // the block hidden (#5447).
    const dismissedWrite = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" && response.url().endsWith("/preferences"),
    );
    await page.getByTestId("starter-jobs-dismiss").click();
    await dismissedWrite;
    await expect(block).toBeHidden();
    await page.evaluate(() => localStorage.removeItem("snapotter-starter-jobs-dismissed"));
    await page.reload();
    await expect(page.locator("[data-search-input]")).toHaveAttribute("placeholder", /[1-9]/);
    await expect(block).toBeHidden();
  });

  test("top nav has theme toggle", async ({ loggedInPage: page }) => {
    // Theme toggle moved to the top-nav header in 2.0
    await expect(page.getByTitle("Toggle theme")).toBeVisible();
  });

  test("start-from-a-file dropzone suggests tools, hands the file off, and processes it (#5432)", async ({
    loggedInPage: page,
  }) => {
    const dropzone = page.getByTestId("home-dropzone");
    await expect(dropzone).toBeVisible();

    await page.getByTestId("home-dropzone-input").setInputFiles(getTestImagePath());

    const suggestions = page.getByTestId("home-file-suggestions");
    await expect(suggestions).toBeVisible();
    await expect(page.getByTestId("home-intent-group-shrink")).toBeVisible();
    await expect(page.getByTestId("home-intent-group-convert")).toBeVisible();
    await expect(page.getByTestId("home-intent-group-edit")).toBeVisible();
    await expect(page.getByTestId("home-intent-group-extract")).toBeVisible();

    const compressChoice = page.getByTestId("home-suggestion-compress");
    await expect(compressChoice).toBeVisible();
    await compressChoice.click();

    await expect(page).toHaveURL("/image/compress");
    const submitBtn = page.getByTestId("compress-submit");
    await expect(submitBtn).toBeVisible({ timeout: 15_000 });
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    await expect(page.getByTestId("compress-download")).toBeVisible({ timeout: 30_000 });
  });

  test("start-from-a-file dropzone handles mixed-type drops cleanly (#5432)", async ({
    loggedInPage: page,
  }) => {
    await page.getByTestId("home-dropzone-input").setInputFiles([
      { name: "photo.png", mimeType: "image/png", buffer: Buffer.from("png") },
      { name: "doc.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") },
    ]);

    const empty = page.getByTestId("home-suggestions-empty");
    await expect(empty).toBeVisible();
    await expect(empty).toContainText(/no single tool accepts all dropped files/i);

    await page.getByRole("button", { name: "Remove doc.pdf" }).click();
    await expect(page.getByTestId("home-file-suggestions")).toBeVisible();
    await expect(page.getByTestId("home-suggestion-compress")).toBeVisible();
  });
});
