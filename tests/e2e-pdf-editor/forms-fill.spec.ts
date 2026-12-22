import path from "node:path";
import type { Page } from "@playwright/test";
import {
  buildFixturePdf,
  expect,
  FIXTURES,
  openPdf,
  pageLocator,
  probeDownloaded,
  saveAndDownload,
  test,
  waitForPageRendered,
} from "./helpers";

// form-acroform.pdf: two 420 x 520 pages. Page 1 holds full_name (text),
// subscribed (checkbox, on-state Yes), plan (combo Free/Pro/Team), country
// (list), reference (read-only text "LOCKED-123"), notes (multiline) and the
// radio pair color_pick (on-states Yes and No); page 2 holds extra_notes.
const ACROFORM_PDF = path.join(FIXTURES, "form-acroform.pdf");

const field = (page: Page, name: string) =>
  page.locator(`[data-testid="pe-form-field"][data-field-name="${name}"]`);
const input = (page: Page, name: string) => field(page, name).getByTestId("pe-form-input");

async function openForm(page: Page, pdf: string) {
  await openPdf(page, pdf);
  await waitForPageRendered(page, 1);
  await expect(pageLocator(page, 1).locator('[data-inspected="true"]')).toBeAttached();
  await expect(page.getByTestId("pe-form-layer").first()).toBeAttached();
}

function widgetsByName(out: string) {
  const probed = probeDownloaded(out);
  return probed.pages.flatMap((p) => p.widgets);
}

/** A real radio group (one parent, three kids) and a checkbox whose on-state is "On". */
function radioFixture(): string {
  return buildFixturePdf(test.info().outputPath("radios.pdf"), [
    {
      width: 420,
      height: 300,
      radioGroups: [
        {
          name: "color",
          buttons: [
            { rect: [72, 100, 86, 114], export: "Red" },
            { rect: [112, 100, 126, 114], export: "Green" },
            { rect: [152, 100, 166, 114], export: "Blue" },
          ],
          selected: "Green",
        },
      ],
      widgets: [{ type: "checkbox", name: "ok", rect: [72, 140, 86, 154], export: "On" }],
    },
  ]);
}

test.describe("fill forms", () => {
  test("every field type fills and saves", async ({ pdfEditorPage: page }) => {
    await openForm(page, ACROFORM_PDF);
    await expect(page.getByTestId("pe-forms-banner")).toBeVisible();
    await expect(page.getByTestId("pe-forms-scripts-note")).toBeVisible();

    await input(page, "full_name").fill("Ada Lovelace");
    await input(page, "subscribed").check();
    await input(page, "plan").selectOption("Pro");
    await input(page, "country").selectOption("Canada");
    await input(page, "notes").fill("Line one\nLine two");
    await field(page, "color_pick").locator('input[value="No"]').check();
    await expect(field(page, "color_pick").locator('input[value="Yes"]')).not.toBeChecked();
    await waitForPageRendered(page, 2);
    await input(page, "extra_notes").fill("Second page");

    // Typing into one field is one undo step.
    await page.getByTestId("pe-viewport").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(input(page, "extra_notes")).toHaveValue("");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(input(page, "extra_notes")).toHaveValue("Second page");

    const out = await saveAndDownload(page);
    const widgets = widgetsByName(out);
    const value = (name: string) => widgets.find((w) => w.name === name)?.value;
    expect(value("full_name")).toBe("Ada Lovelace");
    expect(value("subscribed")).toBe("Yes");
    expect(value("plan")).toBe("Pro");
    expect(value("country")).toBe("Canada");
    expect(value("notes")).toBe("Line one\nLine two");
    expect(value("extra_notes")).toBe("Second page");
    expect(value("reference")).toBe("LOCKED-123");
    const radios = widgets.filter((w) => w.name === "color_pick");
    expect(radios.find((w) => w.onState === "No")?.value).toBe("No");
    expect(radios.find((w) => w.onState === "Yes")?.value).toBe("Off");
  });

  test("read-only fields are disabled and marked", async ({ pdfEditorPage: page }) => {
    await openForm(page, ACROFORM_PDF);
    await expect(input(page, "reference")).toBeDisabled();
    await expect(input(page, "reference")).toHaveValue("LOCKED-123");
    await expect(field(page, "reference").getByTestId("pe-form-lock")).toBeVisible();
    await expect(input(page, "full_name")).toBeEnabled();
  });

  test("Tab walks the fields top to bottom, page by page", async ({ pdfEditorPage: page }) => {
    await openForm(page, ACROFORM_PDF);
    await waitForPageRendered(page, 2);
    await input(page, "full_name").focus();
    const order: string[] = [];
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      order.push(
        await page.evaluate(
          () =>
            document.activeElement?.closest<HTMLElement>('[data-testid="pe-form-field"]')?.dataset
              .fieldName ?? "",
        ),
      );
    }
    // reference is read-only (disabled), and the radio pair is one tab stop.
    expect(order).toEqual(["subscribed", "plan", "country", "notes", "color_pick", "extra_notes"]);
  });

  test("a radio group selects one button and saves its export value", async ({
    pdfEditorPage: page,
  }) => {
    await openForm(page, radioFixture());
    const group = field(page, "color");
    await expect(group).toHaveCount(3);
    await expect(page.locator('[data-field-name="color"] input[value="Green"]')).toBeChecked();
    await page.locator('[data-field-name="color"] input[value="Blue"]').check();
    await expect(page.locator('[data-field-name="color"] input[value="Green"]')).not.toBeChecked();
    await input(page, "ok").check();

    const out = await saveAndDownload(page);
    const widgets = widgetsByName(out);
    const kid = (state: string) => widgets.find((w) => w.name === "color" && w.onState === state);
    expect(kid("Blue")?.value).toBe("Blue");
    expect(kid("Green")?.value).toBe("Off");
    expect(kid("Red")?.value).toBe("Off");
    expect(widgets.find((w) => w.name === "ok")?.value).toBe("On");
  });

  test("an XFA form gets a banner", async ({ pdfEditorPage: page }) => {
    const pdf = buildFixturePdf(
      test.info().outputPath("xfa.pdf"),
      [{ widgets: [{ type: "text", name: "who", rect: [72, 72, 272, 94] }] }],
      { xfa: true },
    );
    await openForm(page, pdf);
    await expect(page.getByTestId("pe-forms-banner")).toHaveAttribute("data-xfa", "true");
    await expect(page.getByTestId("pe-forms-xfa")).toBeVisible();
    await expect(input(page, "who")).toBeEnabled();
  });

  test("Highlight fields can be turned off", async ({ pdfEditorPage: page }) => {
    await openForm(page, ACROFORM_PDF);
    await expect(field(page, "full_name")).toHaveClass(/pe-form-field-highlight/);
    await page.getByTestId("pe-form-highlight").uncheck();
    await expect(field(page, "full_name")).not.toHaveClass(/pe-form-field-highlight/);
  });

  test("@mobile a text field and a checkbox fill on a phone", async ({ pdfEditorPage: page }) => {
    await openForm(page, ACROFORM_PDF);
    await input(page, "full_name").tap();
    await expect(input(page, "full_name")).toBeFocused();
    await page.keyboard.type("Grace");
    await input(page, "subscribed").tap();
    await expect(input(page, "subscribed")).toBeChecked();

    const out = await saveAndDownload(page);
    const widgets = widgetsByName(out);
    expect(widgets.find((w) => w.name === "full_name")?.value).toBe("Grace");
    expect(widgets.find((w) => w.name === "subscribed")?.value).toBe("Yes");
  });
});
