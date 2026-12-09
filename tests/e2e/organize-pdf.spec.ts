import { execFileSync } from "node:child_process";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, getE2eRunRoot, test } from "./helpers";

// #1265: the Organize PDF page grid (#1249) was only ever checked by hand.
// This spec drives the whole wiring the unit tests can't see: the grid
// replacing the read-only viewer, the settings field going read-only, and the
// submitted order matching the pages that come back on the first submit and
// again on a re-submit. test-3page.pdf draws "Page n" on each page, and the
// pages differ only by their own content stream.

const PDF_FIXTURE = path.join(
  process.cwd(),
  "tests",
  "fixtures",
  "document",
  "valid",
  "test-3page.pdf",
);

// The organize-pdf route shells out to qpdf to build the result, and the
// read-back below shells out to it too. CI integration shards and the fleet
// hosts carry qpdf; where it is missing the tool cannot run at all, so skip
// instead of failing on an environment gap.
function hasQpdf(): boolean {
  try {
    execFileSync("qpdf", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const HAS_QPDF = hasQpdf();

function qpdf(args: string[]): string {
  return execFileSync("qpdf", args, { encoding: "utf8" });
}

/**
 * Content stream bytes for every page, in document order. Each fixture page
 * carries its own text, so a result page's stream names the source page that
 * was placed there without needing a PDF text extractor on the host.
 */
function pageStreams(pdfPath: string): string[] {
  const { pages } = JSON.parse(qpdf(["--json", "--json-key=pages", pdfPath])) as {
    pages: Array<{ contents: string[] }>;
  };
  return pages.map((page) =>
    page.contents
      .map((ref) =>
        qpdf([`--show-object=${ref.split(" ")[0]}`, "--filtered-stream-data", pdfPath]).trim(),
      )
      .join("\n"),
  );
}

/** 1-based source page numbers of the downloaded PDF, in output order. */
function outputPageOrder(downloadPath: string): number[] {
  const source = pageStreams(PDF_FIXTURE);
  expect(
    new Set(source).size,
    "fixture pages must have distinct content streams for the read-back",
  ).toBe(source.length);
  return pageStreams(downloadPath).map((stream) => source.indexOf(stream) + 1);
}

// The dropzone opens a native file chooser on click rather than exposing a
// persistent <input type="file">, so upload through the chooser event (same
// pattern as sign-pdf.spec.ts).
async function uploadPdf(page: Page): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await page
    .getByRole("button", { name: /upload from computer/i })
    .first()
    .click();
  await (await chooser).setFiles(PDF_FIXTURE);
}

// A run can finish from the SSE terminal frame before the sync HTTP answer,
// and the client then aborts the request on purpose (use-tool-processor's
// settle path). That abort is normal, so the POST response is not a usable
// completion signal. What always happens once a result lands is the document
// viewer fetching the processed PDF, and a re-submit loads a new download URL.
let lastResultUrl: string | null = null;

async function submitAndWaitForResult(page: Page): Promise<void> {
  const loaded = page.waitForResponse(
    (res) =>
      res.request().method() === "GET" &&
      res.status() === 200 &&
      res.url().includes("/api/v1/download/") &&
      res.url() !== lastResultUrl,
  );
  await page.getByTestId("organize-pdf-submit").click();
  lastResultUrl = (await loaded).url();
  await expect(page.locator("[data-download-button]")).toBeVisible({ timeout: 60_000 });
}

async function downloadResult(page: Page, filename: string): Promise<string> {
  const downloadPromise = page.waitForEvent("download");
  await page.locator("[data-download-button]").click();
  const download = await downloadPromise;
  const target = path.join(getE2eRunRoot(), filename);
  await download.saveAs(target);
  return target;
}

test.describe("Organize PDF page grid", () => {
  // Wide enough that the three tiles stay on one row: the keyboard sensor moves
  // in grid space, so a wrapped row would make ArrowLeft skip slots.
  test.use({ viewport: { width: 1440, height: 900 } });

  test("reorders by keyboard, submits, and keeps the order on a re-submit", async ({
    loggedInPage: page,
  }) => {
    test.skip(!HAS_QPDF, "requires qpdf for the organize-pdf route and the page-order read-back");
    // Two submit-and-download round trips, each bounded by its own wait.
    test.setTimeout(120_000);

    await page.goto("/pdf/organize-pdf");
    await uploadPdf(page);

    // The grid takes over the image area from the read-only viewer.
    await expect(page.getByTestId("organize-page-3")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("document-canvas")).toHaveCount(0);

    // Keyboard is steadier than a pointer drag in CI. Space picks the tile up,
    // two ArrowLeft presses move it ahead of pages 1 and 2, Space drops it.
    // dnd-kit updates its "over" target a frame or two after the coordinate
    // moves, so waiting on the overlay's position alone can drop before the
    // target catches up (page 3 landed at position 2 instead of 1). The live
    // region announces the actual over target; waiting on it proves where the
    // drop will land before the key is pressed.
    const liveRegion = page.locator('[id^="DndLiveRegion"]');
    const overlay = page.getByTestId("organize-drag-overlay");

    await page.getByTestId("organize-page-3").focus();
    await page.keyboard.press("Space");
    await expect(overlay).toBeVisible();
    await expect(liveRegion).toContainText("Picked up draggable item 3.");

    await page.keyboard.press("ArrowLeft");
    await expect(liveRegion).toContainText("Draggable item 3 was moved over droppable area 2.");
    await page.keyboard.press("ArrowLeft");
    await expect(liveRegion).toContainText("Draggable item 3 was moved over droppable area 1.");

    await page.keyboard.press("Space");
    await expect(liveRegion).toContainText("Draggable item 3 was dropped over droppable area 1");
    await expect(overlay).toBeHidden();

    const orderInput = page.locator("#op-order");
    await expect(orderInput).toHaveAttribute("readonly", "");
    // serializePageOrder([3, 1, 2], 3): a lone last page is written as 3-z.
    await expect(orderInput).toHaveValue("3-z,1,2");

    await submitAndWaitForResult(page);

    // A landed result must not snap the field back to the typed default; that
    // was the #1249 regression that made the second submit return 1,2,3.
    await expect(orderInput).toHaveValue("3-z,1,2");
    await expect(page.getByTestId("document-canvas")).toBeVisible({ timeout: 15_000 });

    const firstDownload = await downloadResult(page, "organize-first.pdf");
    expect(outputPageOrder(firstDownload)).toEqual([3, 1, 2]);

    // Re-submit without touching the order and confirm the grid's order still
    // drives the second request and the second result.
    await submitAndWaitForResult(page);
    await expect(orderInput).toHaveValue("3-z,1,2");

    const secondDownload = await downloadResult(page, "organize-second.pdf");
    expect(outputPageOrder(secondDownload)).toEqual([3, 1, 2]);
  });
});
