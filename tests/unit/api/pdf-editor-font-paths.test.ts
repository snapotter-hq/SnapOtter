import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDF_EDITOR_FONTS } from "@snapotter/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const envMock = vi.hoisted(() => ({ PDF_EDITOR_FONT_DIRS: "" }));
vi.mock("../../../apps/api/src/config.js", () => ({ env: envMock }));

import {
  clearFontPathCache,
  fontFilePath,
  resolveFontPaths,
} from "../../../apps/api/src/lib/pdf-editor/font-paths.js";

function fontDir(files: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "pe-fonts-"));
  for (const f of files) writeFileSync(join(dir, f), "font");
  return dir;
}

beforeEach(() => {
  clearFontPathCache();
  envMock.PDF_EDITOR_FONT_DIRS = "";
});

describe("resolveFontPaths", () => {
  it("keys every catalog style and maps a missing file to null", () => {
    envMock.PDF_EDITOR_FONT_DIRS = fontDir([]);
    const map = resolveFontPaths();
    for (const font of PDF_EDITOR_FONTS) {
      for (const style of Object.keys(font.files)) {
        expect(map).toHaveProperty(`${font.id}:${style}`, null);
      }
    }
  });

  it("returns absolute paths for installed files and #index for collection faces", () => {
    const ttf = fontDir(["NotoSans-Regular.ttf", "NotoSans-Bold.ttf"]);
    const otf = fontDir(["NotoSansCJK-Regular.ttc"]);
    envMock.PDF_EDITOR_FONT_DIRS = `${ttf}:${otf}`;
    const map = resolveFontPaths();
    expect(map["noto-sans:regular"]).toBe(join(ttf, "NotoSans-Regular.ttf"));
    expect(map["noto-sans:bold"]).toBe(join(ttf, "NotoSans-Bold.ttf"));
    expect(map["noto-sans:italic"]).toBeNull();
    expect(map["noto-sans-cjk-sc:regular"]).toBe(`${join(otf, "NotoSansCJK-Regular.ttc")}#2`);
    expect(map["noto-sans-cjk-jp:regular"]).toBe(`${join(otf, "NotoSansCJK-Regular.ttc")}#0`);
    expect(map["noto-sans-cjk-sc:bold"]).toBeNull();
  });

  it("maps builtin-only fonts to null", () => {
    envMock.PDF_EDITOR_FONT_DIRS = fontDir([]);
    expect(resolveFontPaths()["helvetica:regular"]).toBeNull();
  });

  it("prefers the first directory that holds a file and skips missing directories", () => {
    const first = fontDir(["NotoSerif-Regular.ttf"]);
    const second = fontDir(["NotoSerif-Regular.ttf"]);
    envMock.PDF_EDITOR_FONT_DIRS = `/no/such/dir:${first}:${second}`;
    expect(resolveFontPaths()["noto-serif:regular"]).toBe(join(first, "NotoSerif-Regular.ttf"));
  });

  it("caches the scan until the configured directories change", () => {
    const dir = fontDir([]);
    envMock.PDF_EDITOR_FONT_DIRS = dir;
    expect(resolveFontPaths()["noto-sans:regular"]).toBeNull();
    writeFileSync(join(dir, "NotoSans-Regular.ttf"), "font");
    expect(resolveFontPaths()["noto-sans:regular"]).toBeNull();
    const other = fontDir(["NotoSans-Regular.ttf"]);
    envMock.PDF_EDITOR_FONT_DIRS = other;
    expect(resolveFontPaths()["noto-sans:regular"]).toBe(join(other, "NotoSans-Regular.ttf"));
  });

  it("ignores directories and only matches catalog file names", () => {
    const dir = fontDir(["Evil.ttf"]);
    mkdirSync(join(dir, "NotoSans-Regular.ttf"));
    envMock.PDF_EDITOR_FONT_DIRS = dir;
    expect(resolveFontPaths()["noto-sans:regular"]).toBeNull();
  });
});

describe("fontFilePath", () => {
  it("serves only installed web fonts by catalog id and style", () => {
    const dir = fontDir(["NotoSans-Regular.ttf", "NotoSansCJK-Regular.ttc"]);
    envMock.PDF_EDITOR_FONT_DIRS = dir;
    expect(fontFilePath("noto-sans", "regular")).toBe(join(dir, "NotoSans-Regular.ttf"));
    // Bold is not installed: no fallback to another style for a browser download.
    expect(fontFilePath("noto-sans", "bold")).toBeNull();
    expect(fontFilePath("noto-sans-cjk-sc", "regular")).toBeNull();
    expect(fontFilePath("helvetica", "regular")).toBeNull();
    expect(fontFilePath("nope", "regular")).toBeNull();
    expect(fontFilePath("noto-sans", "heavy")).toBeNull();
    expect(fontFilePath("../../etc/passwd", "regular")).toBeNull();
  });

  it("does not serve a style the catalog only reaches through fallback", () => {
    const dir = fontDir(["NotoSansMono-Regular.ttf", "NotoSansMono-Bold.ttf"]);
    envMock.PDF_EDITOR_FONT_DIRS = dir;
    expect(fontFilePath("noto-sans-mono", "bold")).toBe(join(dir, "NotoSansMono-Bold.ttf"));
    expect(fontFilePath("noto-sans-mono", "italic")).toBeNull();
  });
});
