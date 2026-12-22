import type { Page } from "@playwright/test";
import {
  buildFixturePdf,
  dragSelectText,
  expect,
  openPdf,
  pageLocator,
  probeAnnots,
  saveAndDownload,
  selectTool,
  test,
  textRun,
  waitForPageRendered,
} from "./helpers";

const LETTER_WIDTH = 595;

/** One page with a line of text and, optionally, a reviewed highlight with one reply. */
function fixture(withHighlight: boolean): string {
  return buildFixturePdf(test.info().outputPath(`comments-${withHighlight}.pdf`), [
    {
      words: [{ text: "Quarterly totals", x: 72, y: 120 }],
      annots: withHighlight
        ? [
            {
              type: "highlight",
              rect: [70, 96, 270, 126],
              contents: "Original comment",
              author: "Reviewer",
              replies: [{ contents: "First reply", author: "Other" }],
            },
          ]
        : [],
    },
  ]);
}

async function open(page: Page, withHighlight = false) {
  await openPdf(page, fixture(withHighlight));
  await waitForPageRendered(page, 1);
  await expect(pageLocator(page, 1).locator('[data-inspected="true"]')).toBeAttached();
}

async function openCommentsPanel(page: Page) {
  await page.getByTestId("pe-panel-tab-comments").click();
  await expect(page.getByTestId("pe-panel-tab-comments")).toHaveAttribute("aria-selected", "true");
}

const children = (annots: ReturnType<typeof probeAnnots>[number]["annots"], xref: number) =>
  annots.filter((a) => a.irt === xref);

test.describe("comments", () => {
  test("a sticky note keeps its comment, reply and status after saving", async ({
    pdfEditorPage: page,
  }) => {
    await open(page);
    await selectTool(page, "note");
    const box = await pageLocator(page, 1).boundingBox();
    if (!box) throw new Error("page has no box");
    const scale = box.width / LETTER_WIDTH;
    await page.mouse.click(box.x + 300 * scale, box.y + 300 * scale);

    const popup = page.getByTestId("pe-comment-popup");
    await expect(popup).toBeVisible();
    await expect(popup.getByTestId("pe-comment-popup-contents")).toBeFocused();
    await page.keyboard.type("Check the totals");
    await popup.getByTestId("pe-comment-popup-close").click();
    await expect(popup).toBeHidden();
    await expect(pageLocator(page, 1).getByTestId("pe-note")).toHaveCount(1);

    await openCommentsPanel(page);
    const item = page.getByTestId("pe-comment-item");
    await expect(item).toHaveCount(1);
    await expect(item).toHaveAttribute("data-kind", "note");
    await expect(item.getByTestId("pe-comment-preview")).toHaveText("Check the totals");
    await expect(item.getByTestId("pe-comment-unsaved")).toBeVisible();
    await item.click();

    const thread = page.getByTestId("pe-comment-thread");
    await expect(thread.getByTestId("pe-comment-thread-contents")).toHaveValue("Check the totals");
    await thread.getByTestId("pe-comment-thread-reply-input").fill("Looks right");
    await thread.getByTestId("pe-comment-thread-reply-add").click();
    await expect(thread.getByTestId("pe-comment-reply")).toHaveCount(1);
    await expect(thread.getByTestId("pe-comment-reply")).toContainText("Looks right");
    await thread.getByTestId("pe-comment-thread-status").selectOption("accepted");
    await thread.getByTestId("pe-comment-thread-back").click();
    await expect(item.getByTestId("pe-comment-status-badge")).toHaveAttribute(
      "data-status",
      "accepted",
    );
    await expect(item.getByTestId("pe-comment-reply-count")).toBeVisible();

    const out = await saveAndDownload(page);
    const annots = probeAnnots(out)[0].annots;
    const notes = annots.filter((a) => a.type === "Text" && a.irt === null);
    expect(notes).toHaveLength(1);
    expect(notes[0].contents).toBe("Check the totals");
    expect(notes[0].author).toBe("admin");
    const thread2 = children(annots, notes[0].xref);
    expect(thread2).toHaveLength(2);
    expect(thread2.filter((a) => a.state === null).map((a) => a.contents)).toEqual(["Looks right"]);
    expect(thread2.filter((a) => a.state !== null).map((a) => a.state)).toEqual(["/Accepted"]);
  });

  test("editing the comment of a highlight already in the PDF keeps its replies", async ({
    pdfEditorPage: page,
  }) => {
    await open(page, true);
    await openCommentsPanel(page);
    const item = page.getByTestId("pe-comment-item");
    await expect(item).toHaveCount(1);
    await expect(item).toHaveAttribute("data-kind", "highlight");
    await expect(item).toContainText("Reviewer");
    await expect(item.getByTestId("pe-comment-preview")).toHaveText("Original comment");
    await expect(item.getByTestId("pe-comment-reply-count")).toBeVisible();
    await item.click();

    const thread = page.getByTestId("pe-comment-thread");
    const contents = thread.getByTestId("pe-comment-thread-contents");
    await expect(contents).toHaveValue("Original comment");
    await expect(thread.getByTestId("pe-comment-reply")).toContainText("First reply");
    // A reply already in the PDF is shown, but only new replies can be changed.
    await expect(thread.getByTestId("pe-comment-reply-edit")).toHaveCount(0);
    await contents.fill("Updated comment");

    const out = await saveAndDownload(page);
    const annots = probeAnnots(out)[0].annots;
    const highlights = annots.filter((a) => a.type === "Highlight");
    expect(highlights).toHaveLength(1);
    expect(highlights[0].contents).toBe("Updated comment");
    // The reply already in the PDF keeps its text and its author.
    expect(children(annots, highlights[0].xref).map((a) => [a.contents, a.author])).toEqual([
      ["First reply", "Other"],
    ]);
  });

  test("Comment in the selection popover highlights the text and opens its comment", async ({
    pdfEditorPage: page,
  }) => {
    await open(page);
    await dragSelectText(page, textRun(page, 1, "Quarterly totals"));
    await page.getByTestId("pe-selection-popover").getByTestId("pe-selection-comment").click();
    const popup = page.getByTestId("pe-comment-popup");
    await expect(popup.getByTestId("pe-comment-popup-contents")).toBeFocused();
    await page.keyboard.type("Source for this figure?");
    await page.keyboard.press("Escape");
    await expect(popup).toBeHidden();

    const out = await saveAndDownload(page);
    const [annot] = probeAnnots(out)[0].annots;
    expect(annot.type).toBe("Highlight");
    expect(annot.contents).toBe("Source for this figure?");
    expect(annot.words.sort()).toEqual(["Quarterly", "totals"]);
  });
});
