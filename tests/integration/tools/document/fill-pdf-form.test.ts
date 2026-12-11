import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import { hasFitz, hasPikepdf, pythonBin } from "../../../helpers/python-gate.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const PDF = readFixture(fixtures.document.pdfForm);
const PLAIN_PDF = readFixture(fixtures.document.pdf3);

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

async function runTool(file: Buffer, settings: Record<string, unknown>, filename = "form.pdf") {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, contentType: "application/pdf", content: file },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  const res = await testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/pdf/fill-pdf-form",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
  return res;
}

async function download(url: string): Promise<Buffer> {
  const res = await testApp.app.inject({ method: "GET", url });
  expect(res.statusCode).toBe(200);
  return Buffer.from(res.rawPayload);
}

/** Read the widgets of a PDF with PyMuPDF: [{name, value}] plus all page text. */
async function inspect(pdf: Buffer): Promise<{
  widgets: Array<{ name: string; value: unknown }>;
  text: string;
}> {
  const dir = await mkdtemp(join(tmpdir(), "fill-pdf-form-"));
  try {
    const path = join(dir, "in.pdf");
    await writeFile(path, pdf);
    const script = [
      "import json, sys",
      "import pymupdf",
      "doc = pymupdf.open(sys.argv[1])",
      "widgets = []",
      "for page in doc:",
      "    for widget in page.widgets():",
      "        widgets.append({'name': widget.field_name, 'value': widget.field_value})",
      "print(json.dumps({'widgets': widgets, 'text': chr(10).join(p.get_text() for p in doc)}))",
      "doc.close()",
    ].join("\n");
    const res = spawnSync(pythonBin as string, ["-c", script, path], { encoding: "utf8" });
    expect(res.status, res.stderr).toBe(0);
    return JSON.parse(res.stdout);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe.skipIf(!hasFitz)("fill-pdf-form (requires PyMuPDF)", () => {
  it("lists the fixture's fields and fills a text field without flattening", async () => {
    const res = await runTool(PDF, {
      fields: { full_name: "Jane Doe", subscribed: true, plan: "Pro", color_pick: "Yes" },
      flatten: false,
    });
    expect(res.statusCode, res.body).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.filled).toBe(4);
    expect(envelope.unmatched).toEqual([]);

    const output = await download(envelope.downloadUrl);
    expect(output.subarray(0, 5).toString()).toBe("%PDF-");
    const { widgets } = await inspect(output);
    const value = (name: string) => widgets.find((widget) => widget.name === name)?.value;
    expect(value("full_name")).toBe("Jane Doe");
    expect(value("subscribed")).toBe("Yes");
    expect(value("plan")).toBe("Pro");
    // Selecting the first option proves the other widget in the group is
    // cleared; toggling the last one would also look right if every widget in
    // the group were switched on in turn.
    expect(widgets.filter((widget) => widget.name === "color_pick")).toEqual([
      { name: "color_pick", value: "Yes" },
      { name: "color_pick", value: "Off" },
    ]);
    // The read-only field keeps its value and is reported rather than silently
    // written or dropped.
    expect(value("reference")).toBe("LOCKED-123");
  }, 60_000);

  it("flattens the filled form, so the download has no interactive fields", async () => {
    const res = await runTool(PDF, {
      fields: { full_name: "Ada Lovelace", extra_notes: "Zoë Ångström" },
      flatten: true,
    });
    expect(res.statusCode, res.body).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.filled).toBe(2);

    const output = await download(envelope.downloadUrl);
    const { widgets, text } = await inspect(output);
    expect(widgets).toEqual([]);
    expect(text).toContain("Ada Lovelace");
    // Non-ASCII values have to survive both the field value and the
    // regenerated appearance stream that baking draws into the page.
    expect(text).toContain("Zoë Ångström");
  }, 60_000);

  it("reports a read-only field instead of writing it", async () => {
    const res = await runTool(PDF, {
      fields: { reference: "HACKED" },
      flatten: false,
    });
    expect(res.statusCode, res.body).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.filled).toBe(0);
    expect(envelope.readOnly).toEqual(["reference"]);

    const output = await download(envelope.downloadUrl);
    const { widgets } = await inspect(output);
    expect(widgets.find((widget) => widget.name === "reference")?.value).toBe("LOCKED-123");
  }, 60_000);

  it("answers NO_FORM_FIELDS for a PDF with no form", async () => {
    const res = await runTool(PLAIN_PDF, { fields: { full_name: "Jane Doe" } });
    expect(res.statusCode, res.body).toBe(400);
    expect(JSON.parse(res.body).code).toBe("NO_FORM_FIELDS");
  }, 60_000);

  it.skipIf(!hasPikepdf)(
    "answers XFA_FORM_UNSUPPORTED for an XFA form",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "fill-pdf-form-xfa-"));
      try {
        const input = join(dir, "in.pdf");
        const output = join(dir, "xfa.pdf");
        await writeFile(input, PDF);
        const script = [
          "import sys, pikepdf",
          "pdf = pikepdf.open(sys.argv[1])",
          "pdf.Root.AcroForm.XFA = pdf.make_stream(b\"<xdp:xdp xmlns:xdp='http://ns.adobe.com/xdp/'/>\")",
          "pdf.save(sys.argv[2])",
        ].join("\n");
        const built = spawnSync(pythonBin as string, ["-c", script, input, output], {
          encoding: "utf8",
        });
        expect(built.status, built.stderr).toBe(0);

        const res = await runTool(readFixture(output), {
          fields: { full_name: "Jane Doe" },
        });
        expect(res.statusCode, res.body).toBe(400);
        expect(JSON.parse(res.body).code).toBe("XFA_FORM_UNSUPPORTED");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    60_000,
  );
});
