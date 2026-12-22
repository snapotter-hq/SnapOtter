// tests/unit/api/error-code-keys.test.ts
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { en, SUPPORTED_LOCALES, TRANSLATION_LOADERS } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

// Engine packages throw coded ToolInputErrors that reach the API's answers too
// (#4679), so their sources count as emitting codes.
const CODE_SOURCES = [
  "apps/api/src",
  "packages/shared/src",
  "packages/doc-engine/src",
  "packages/image-engine/src",
  "packages/media-engine/src",
  "packages/ai/src",
].map((dir) => resolve(__dirname, "../../..", dir));

// Codes that never appear as `code: "NAME"` in the API sources: the PDF editor's
// Python scripts answer `{error, code}` and the docs bridge forwards the code
// untouched, and the editor's web client raises its own for transport faults
// (`errors.codes` is the one catalog both read).
const SIDECAR_CODE_FILES = [
  "packages/ai/python/doc_editor_inspect.py",
  "packages/ai/python/doc_editor_ocr.py",
  "packages/ai/python/doc_editor_sign.py",
  "apps/web/src/lib/pdf-editor/api.ts",
].map((file) => resolve(__dirname, "../../..", file));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [path] : [];
  });
}

// Every `code: "NAME"` literal the API can send, across all routes, helpers and engines,
// plus self-named constants (`const NAME = "NAME"`) that routes hand to
// InputValidationError's positional code argument. Lowercase dashed codes
// (`ai-remote-unreachable`) count too (#5896).
function emittedCodes(): Set<string> {
  const codes = new Set<string>();
  for (const file of CODE_SOURCES.flatMap(sourceFiles)) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/code: "([A-Za-z][A-Za-z0-9_-]*)"/g)) {
      codes.add(match[1]);
    }
    for (const match of source.matchAll(/\bconst ([A-Z][A-Z_]+) = "\1"/g)) {
      codes.add(match[1]);
    }
  }
  for (const file of SIDECAR_CODE_FILES) {
    for (const match of readFileSync(file, "utf8").matchAll(/"([A-Z][A-Z_]{3,})"/g)) {
      codes.add(match[1]);
    }
  }
  return codes;
}

describe("error code translation keys", () => {
  const keys = Object.keys(en.errors.codes);

  it("only lists codes the API actually emits", () => {
    const emitted = emittedCodes();
    const orphans = keys.filter((code) => !emitted.has(code));
    expect(orphans).toEqual([]);
  });

  it("has a translation for every code in every locale", async () => {
    for (const { code } of SUPPORTED_LOCALES) {
      if (code === "en") continue;
      const load = TRANSLATION_LOADERS[code];
      expect(load, `loader for ${code}`).toBeDefined();
      const translations = (await load()).errors.codes;
      for (const key of keys) {
        expect(translations[key as keyof typeof translations], `${code}.${key}`).toBeTruthy();
      }
    }
  });
});
