// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { editDocumentSchema } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("PDF editor docs", () => {
  it("the REST reference example is a valid edit document", () => {
    const rest = read("apps/docs/api/rest.md");
    const section = rest.slice(rest.indexOf("### The edit document {#pdf-editor-ops}"));
    const block = section.match(/```json\n([\s\S]*?)\n```/);
    expect(block).not.toBeNull();
    const parsed = editDocumentSchema.safeParse(JSON.parse(block?.[1] ?? ""));
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it("the tool page example request carries a valid edit document", () => {
    const page = read("apps/docs/tools/pdf/edit-pdf.md");
    const ops = page.match(/-F 'ops=(\{.*\})'/);
    expect(ops).not.toBeNull();
    expect(editDocumentSchema.safeParse(JSON.parse(ops?.[1] ?? "")).success).toBe(true);
  });

  it("the guide page is in the English sidebar", () => {
    const config = read("apps/docs/.vitepress/config.mts");
    expect(config).toContain('link: "/guide/pdf-editor"');
    expect(config).toContain('link: "/tools/pdf/edit-pdf"');
  });
});
