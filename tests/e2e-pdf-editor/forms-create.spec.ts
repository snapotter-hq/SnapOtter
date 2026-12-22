import path from "node:path";
import type { Page } from "@playwright/test";
import {
  buildFixturePdf,
  expect,
  FIXTURES,
  MULTIPAGE_PDF,
  openPdf,
  pageLocator,
  probeDownloaded,
  saveAndDownload,
  selectTool,
  test,
  waitForPageRendered,
} from "./helpers";

const ACROFORM_PDF = path.join(FIXTURES, "form-acroform.pdf");

async function pageMapper(page: Page, width: number) {
  const box = await pageLocator(page, 1).boundingBox();
  if (!box) throw new Error("page 1 has no box");
  const scale = box.width / width;
  return (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + y * scale });
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
}

const dialog = (page: Page) => page.getByTestId("pe-field-dialog");
const field = (page: Page, name: string) =>
  page.locator(`[data-testid="pe-form-field"][data-field-name="${name}"]`);

/** Pick a field kind, draw its box (or click for the default size), and open the dialog. */
async function place(
  page: Page,
  at: (x: number, y: number) => { x: number; y: number },
  kind: string,
  rect: [number, number, number, number] | [number, number],
) {
  await page.getByTestId(`pe-form-kind-${kind}`).click();
  if (rect.length === 4) await drag(page, at(rect[0], rect[1]), at(rect[2], rect[3]));
  else {
    const p = at(rect[0], rect[1]);
    await page.mouse.click(p.x, p.y);
  }
  await expect(dialog(page)).toHaveAttribute("data-kind", kind);
}

/**
 * Click a field the way the form-fields tool sees it: the tool's capture layer
 * sits over the fields and takes the pointer, so click its middle by position.
 */
async function clickField(page: Page, name: string, clickCount = 1) {
  const box = await field(page, name).first().boundingBox();
  if (!box) throw new Error(`${name} has no box`);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { clickCount });
}

async function saveDialog(page: Page) {
  await page.getByTestId("pe-field-save").click();
  await expect(dialog(page)).toHaveCount(0);
}

test.describe("create and edit form fields", () => {
  test("one field of each type, a radio group of three, saved with their settings", async ({
    pdfEditorPage: page,
  }) => {
    await openPdf(page, MULTIPAGE_PDF);
    await waitForPageRendered(page, 1);
    await selectTool(page, "form");
    const at = await pageMapper(page, 612);

    await place(page, at, "text", [72, 150, 272, 172]);
    await page.getByTestId("pe-field-name").fill("full_name");
    await page.getByTestId("pe-field-tooltip").fill("Your name");
    await page.getByTestId("pe-field-required").check();
    await page.getByTestId("pe-field-maxlength").fill("40");
    await page.getByTestId("pe-field-alignment").selectOption("center");
    await page.getByTestId("pe-field-font").selectOption("cour");
    await page.getByTestId("pe-field-color").fill("#cc0000");
    await saveDialog(page);
    await expect(field(page, "full_name")).toBeVisible();

    await place(page, at, "checkbox", [72, 200]);
    await page.getByTestId("pe-field-name").fill("agree");
    await expect(page.getByTestId("pe-field-name")).toHaveValue("agree");
    await page.getByTestId("pe-field-export").fill("Agreed");
    await expect(page.getByTestId("pe-field-name")).toHaveValue("agree");
    await saveDialog(page);

    // Name validation: a second field cannot take a name in use.
    await place(page, at, "combo", [72, 240, 272, 262]);
    await page.getByTestId("pe-field-name").fill("full_name");
    await page.getByTestId("pe-field-save").click();
    await expect(dialog(page).getByRole("alert")).toBeVisible();
    await page.getByTestId("pe-field-name").fill("plan");
    const options = page.getByTestId("pe-field-option");
    await options.nth(0).fill("Free");
    await options.nth(1).fill("Pro");
    await page.getByTestId("pe-field-option-add").click();
    await options.nth(2).fill("Team");
    await page.getByTestId("pe-field-default").selectOption("Pro");
    await saveDialog(page);

    await place(page, at, "list", [72, 280, 272, 340]);
    await page.getByTestId("pe-field-name").fill("country");
    await options.nth(0).fill("Canada");
    await options.nth(1).fill("Japan");
    // A label people see with a different value the form saves.
    const values = page.getByTestId("pe-field-option-value");
    await expect(values.nth(1)).toHaveValue("Japan");
    await values.nth(0).fill("ca");
    await values.nth(1).fill("jp");
    await saveDialog(page);

    // Three radio buttons: the first starts a group, the next two join it.
    await place(page, at, "radio", [72, 370]);
    await page.getByTestId("pe-field-name").fill("size");
    await page.getByTestId("pe-field-export").fill("Small");
    await saveDialog(page);
    for (const [x, value] of [
      [112, "Medium"],
      [152, "Large"],
    ] as const) {
      await place(page, at, "radio", [x, 370]);
      await expect(page.getByTestId("pe-field-group-existing")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(page.getByTestId("pe-field-group")).toHaveValue("size");
      await page.getByTestId("pe-field-export").fill("Small");
      await page.getByTestId("pe-field-save").click();
      await expect(dialog(page).getByRole("alert")).toBeVisible();
      await page.getByTestId("pe-field-export").fill(value);
      await saveDialog(page);
    }
    await expect(field(page, "size")).toHaveCount(3);

    await place(page, at, "signature", [72, 420, 272, 468]);
    await page.getByTestId("pe-field-name").fill("signed");
    await saveDialog(page);

    await place(page, at, "button", [72, 500, 172, 524]);
    await page.getByTestId("pe-field-name").fill("visit");
    await page.getByTestId("pe-field-button-label").fill("Visit");
    await page.getByTestId("pe-field-action").selectOption("url");
    await page.getByTestId("pe-field-url").fill("not a url");
    await page.getByTestId("pe-field-save").click();
    await expect(dialog(page).getByRole("alert")).toBeVisible();
    await page.getByTestId("pe-field-url").fill("example.com/forms");
    await saveDialog(page);

    // A field made here can be filled right away.
    await selectTool(page, "select");
    const name = field(page, "full_name").getByTestId("pe-form-input");
    await name.fill("Ada");
    await expect(name).toHaveCSS("text-align", "center");
    await expect(name).toHaveCSS("color", "rgb(204, 0, 0)");
    expect(await name.evaluate((el) => getComputedStyle(el).fontFamily)).toContain("Courier");
    // The list shows labels and stores the saved value.
    const country = field(page, "country").getByTestId("pe-form-input");
    await expect(country.locator("option").nth(1)).toHaveText("Japan");
    await country.selectOption({ label: "Japan" });
    // Signature and button fields are labelled stops for keyboard and screen reader users.
    // An empty signature field is a Sign button that asks for a signature to put in it.
    const sign = field(page, "signed").getByTestId("pe-form-sign");
    await expect(sign).toHaveAttribute("tabindex", "0");
    await expect(sign).toHaveAccessibleName(/signed/);
    await sign.click();
    const pad = page.getByTestId("signature-pad");
    await expect(pad).toBeVisible();
    await pad.getByRole("button", { name: "Cancel" }).click();
    await expect(pad).toHaveCount(0);
    await expect(field(page, "visit").getByTestId("pe-form-stub")).toHaveAccessibleName(/Visit/);

    const out = await saveAndDownload(page);
    const widgets = probeDownloaded(out).pages[0].widgets;
    const byName = (name: string) => widgets.filter((w) => w.name === name);
    expect(byName("full_name")[0]).toMatchObject({
      type: "Text",
      tooltip: "Your name",
      maxLength: 40,
      value: "Ada",
    });
    expect(byName("full_name")[0].flags & 2).toBe(2);
    expect(byName("agree")[0]).toMatchObject({ type: "CheckBox", onState: "Agreed" });
    expect(byName("plan")[0]).toMatchObject({
      type: "ComboBox",
      options: ["Free", "Pro", "Team"],
      value: "Pro",
    });
    expect(byName("country")[0]).toMatchObject({
      type: "ListBox",
      options: [
        ["ca", "Canada"],
        ["jp", "Japan"],
      ],
      value: "jp",
    });
    expect(byName("size").map((w) => [w.type, w.onState])).toEqual([
      ["RadioButton", "Small"],
      ["RadioButton", "Medium"],
      ["RadioButton", "Large"],
    ]);
    expect(byName("signed")[0].type).toBe("Signature");
    expect(byName("visit")[0]).toMatchObject({
      type: "Button",
      caption: "Visit",
      action: "URI",
      uri: "https://example.com/forms",
    });
  });

  test("an existing field's options are edited and its value kept", async ({
    pdfEditorPage: page,
  }) => {
    await openPdf(page, ACROFORM_PDF);
    await waitForPageRendered(page, 1);
    await expect(pageLocator(page, 1).locator('[data-inspected="true"]')).toBeAttached();
    await selectTool(page, "form");
    await clickField(page, "plan", 2);
    await expect(dialog(page)).toHaveAttribute("data-kind", "combo");
    await expect(page.getByTestId("pe-field-name")).toHaveValue("plan");
    const options = page.getByTestId("pe-field-option");
    await expect(options).toHaveCount(3);
    await options.nth(2).fill("Enterprise");
    await page.getByTestId("pe-field-option-add").click();
    await options.nth(3).fill("Custom");
    await saveDialog(page);
    await expect(field(page, "plan")).toHaveCount(1);
    await expect(field(page, "plan")).toHaveAttribute("data-object-id", /.+/);

    const out = await saveAndDownload(page);
    const plan = probeDownloaded(out).pages[0].widgets.filter((w) => w.name === "plan");
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({
      type: "ComboBox",
      options: ["Free", "Pro", "Enterprise", "Custom"],
      value: "Free",
    });
  });

  test("a field is deleted, and undo brings it back", async ({ pdfEditorPage: page }) => {
    await openPdf(page, ACROFORM_PDF);
    await waitForPageRendered(page, 1);
    await expect(pageLocator(page, 1).locator('[data-inspected="true"]')).toBeAttached();
    await selectTool(page, "form");
    await clickField(page, "country");
    await expect(page.getByTestId("pe-form-selected")).toHaveAttribute(
      "data-field-name",
      "country",
    );
    await page.getByTestId("pe-form-delete").click();
    await expect(field(page, "country")).toHaveCount(0);
    await page.getByTestId("pe-viewport").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(field(page, "country")).toHaveCount(1);
    await clickField(page, "country");
    await page.keyboard.press("Delete");
    await expect(field(page, "country")).toHaveCount(0);

    const out = await saveAndDownload(page);
    const names = probeDownloaded(out).pages.flatMap((p) => p.widgets.map((w) => w.name));
    expect(names).not.toContain("country");
    expect(names).toContain("plan");
  });

  test("one radio button is deleted while the group stays", async ({ pdfEditorPage: page }) => {
    const pdf = buildFixturePdf(test.info().outputPath("radios.pdf"), [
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
      },
    ]);
    await openPdf(page, pdf);
    await waitForPageRendered(page, 1);
    await expect(pageLocator(page, 1).locator('[data-inspected="true"]')).toBeAttached();
    await selectTool(page, "form");
    const red = page.locator('[data-field-name="color"]').first();
    const box = await red.boundingBox();
    if (!box) throw new Error("no radio box");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByTestId("pe-form-delete")).toContainText(/group/i);
    await page.getByTestId("pe-form-delete-button").click();
    await expect(field(page, "color")).toHaveCount(2);

    const out = await saveAndDownload(page);
    const kids = probeDownloaded(out).pages[0].widgets.filter((w) => w.name === "color");
    expect(kids.map((w) => w.onState).sort()).toEqual(["Blue", "Green"]);
    expect(kids.find((w) => w.onState === "Green")?.value).toBe("Green");
  });

  test("a field drawn on a turned page reads upright", async ({ pdfEditorPage: page }) => {
    const pdf = buildFixturePdf(test.info().outputPath("turned.pdf"), [
      { width: 400, height: 600, rotation: 90, words: [{ text: "Turned", x: 72, y: 100 }] },
    ]);
    await openPdf(page, pdf);
    await waitForPageRendered(page, 1);
    await selectTool(page, "form");
    const pageBox = await pageLocator(page, 1).boundingBox();
    if (!pageBox) throw new Error("no page box");
    // A wide box on screen, in the middle of the displayed page.
    const cx = pageBox.x + pageBox.width / 2;
    const cy = pageBox.y + pageBox.height / 2;
    await page.getByTestId("pe-form-kind-text").click();
    await drag(page, { x: cx - 120, y: cy - 12 }, { x: cx + 120, y: cy + 12 });
    await expect(dialog(page)).toHaveAttribute("data-kind", "text");
    await page.getByTestId("pe-field-name").fill("turned");
    await saveDialog(page);
    await selectTool(page, "select");
    const turned = field(page, "turned").getByTestId("pe-form-turned");
    await expect(turned).toHaveAttribute("data-rotation", "90");
    const input = field(page, "turned").getByTestId("pe-form-input");
    const shown = await input.boundingBox();
    if (!shown) throw new Error("no input box");
    expect(shown.width).toBeGreaterThan(shown.height * 4);
    await input.fill("Upright");

    const out = await saveAndDownload(page);
    const widget = probeDownloaded(out).pages[0].widgets.find((w) => w.name === "turned");
    expect(widget?.value).toBe("Upright");
  });
});
