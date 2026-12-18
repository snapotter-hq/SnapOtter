import { expect, test } from "./helpers";

/**
 * Section URLs share the tool URL shape (/image, /image/resize) but there is no
 * standalone section page: the tool list lives on the home page tabs. #4432
 * asked for /image, /video, /audio and /pdf to land on the home page with that
 * filter applied instead of the 404 page.
 */
const SECTION_TABS = [
  { path: "/image", tab: "Image" },
  { path: "/video", tab: "Video" },
  { path: "/audio", tab: "Audio" },
  { path: "/pdf", tab: "PDF" },
] as const;

test.describe("Section URLs", () => {
  for (const { path, tab } of SECTION_TABS) {
    test(`${path} opens the home page with the ${tab} tab selected`, async ({
      loggedInPage: page,
    }) => {
      await page.goto(path);

      // HomePage applies the ?section filter, then replaces the URL with "/"
      // so a refresh or back navigation doesn't re-select the tab.
      await expect(page).toHaveURL("/");
      await expect(page.getByRole("tab", { name: new RegExp(`^${tab}`) }).first()).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });
  }

  test("/files still renders the files page", async ({ loggedInPage: page }) => {
    await page.goto("/files");

    await expect(page).toHaveURL("/files");
    await expect(page.getByRole("heading", { name: "My Files", level: 2 })).toBeVisible();
  });

  test("a tool URL still renders its tool page", async ({ loggedInPage: page }) => {
    await page.goto("/image/resize");

    await expect(page).toHaveURL("/image/resize");
    await expect(page.getByRole("heading", { name: /resize/i })).toBeVisible();
  });

  test("an unknown path still renders the 404 page", async ({ loggedInPage: page }) => {
    // /batch is not a section and has no page of its own, so it stays a 404.
    await page.goto("/batch");

    await expect(page).toHaveURL("/batch");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  });
});
