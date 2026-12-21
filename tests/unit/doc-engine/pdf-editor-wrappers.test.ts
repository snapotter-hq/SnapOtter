import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const PYTHON_DIR = path.resolve(__dirname, "../../../packages/ai/python");
const dispatcher = readFileSync(path.join(PYTHON_DIR, "dispatcher.py"), "utf8");

function docsScripts(): string[] {
  const block = /DOCS_SCRIPTS = \{([^}]*)\}/.exec(dispatcher);
  if (!block) throw new Error("DOCS_SCRIPTS not found in dispatcher.py");
  return [...block[1].matchAll(/"([a-z_0-9]+)"/g)].map((m) => m[1]);
}

describe("pdf editor sidecar scripts", () => {
  const scripts = docsScripts();

  it.each([
    "doc_editor_inspect",
    "doc_editor_apply",
    "doc_editor_sign",
    "doc_editor_sigs",
    "doc_editor_ocr",
  ])("registers %s in DOCS_SCRIPTS", (name) => {
    expect(scripts).toContain(name);
  });
});
