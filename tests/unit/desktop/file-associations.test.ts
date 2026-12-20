import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../../../packages/shared/src/constants.js";
import { mimeForExt } from "../../../packages/shared/src/file-mime.js";

const D = resolve(import.meta.dirname, "../../../apps/desktop");
const read = (p: string) => readFileSync(resolve(D, p), "utf8");
const conf = JSON.parse(read("src-tauri/tauri.conf.json"));

interface Association {
  name: string;
  ext: string[];
  mimeType?: string;
  role: string;
  rank: string;
}

const associations = conf.bundle.fileAssociations as Association[];

// Canonical freedesktop shared-mime-info types where mimeForExt's older
// values differ, plus extensions shared-mime-info does not map by MIME.
const DESKTOP_MIME_OVERRIDES: Record<string, string> = {
  aif: "audio/x-aiff",
  aiff: "audio/x-aiff",
  amr: "audio/AMR",
  ass: "text/x-ssa",
  doc: "application/msword",
  dpx: "image/dpx",
  eml: "message/rfc822",
  fits: "application/fits",
  log: "text/plain",
  otf: "font/otf",
  ppt: "application/vnd.ms-powerpoint",
  rwl: "image/x-panasonic-rw2",
  rw2: "image/x-panasonic-rw2",
  opus: "audio/x-opus+ogg",
  ttf: "font/ttf",
  woff: "font/woff",
  woff2: "font/woff2",
  xls: "application/vnd.ms-excel",
};
const NO_DESKTOP_MIME = new Set(["gpr", "ptx"]);

// Variables the pinned Tauri CLI 2.12.4 bundler passes to a custom desktop
// template. It predates `exec_arg` (added in 2.13.1), so any placeholder not
// in this set silently renders as empty in the packaged .deb and AppImage.
const TAURI_2_12_TEMPLATE_VARS = new Set([
  "name",
  "comment",
  "exec",
  "icon",
  "categories",
  "mime_type",
  "long_description",
]);

function mimesFor(list: Association[]): string {
  return list.flatMap((a) => (a.mimeType ? [a.mimeType] : [])).join(";");
}

function renderDesktopEntry(template: string, mimeType: string): string {
  for (const match of template.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/gu)) {
    const name = match[1];
    if (!TAURI_2_12_TEMPLATE_VARS.has(name)) {
      throw new Error(`unknown Tauri 2.12.4 desktop template variable {{${name}}}`);
    }
  }
  const values: Record<string, string> = {
    name: "SnapOtter",
    comment: "File tools that run on your own computer",
    exec: "snapotter",
    icon: "snapotter",
    categories: "Graphics;",
    mime_type: mimeType,
  };
  let rendered = template.replace(
    /\{\{#if mime_type\}\}\n?([\s\S]*?)\{\{\/if\}\}\n?/gu,
    (_m, body: string) => (mimeType ? body : ""),
  );
  for (const [key, value] of Object.entries(values)) {
    rendered = rendered.replaceAll(`{{${key}}}`, value);
  }
  return rendered;
}

describe("desktop file associations", () => {
  it("cover every input extension the web app's tools accept, with no wildcard", () => {
    const wanted = new Set<string>();
    for (const tool of TOOLS) {
      for (const ext of tool.acceptedInputs ?? []) wanted.add(ext.replace(/^\./, "").toLowerCase());
    }
    const got = associations.flatMap((a) => a.ext).map((e) => e.toLowerCase());
    expect(new Set(got).size).toBe(got.length);
    expect([...new Set(got)].sort()).toEqual([...wanted].sort());
    expect(got).not.toContain("*");
  });

  it("give each association a name, Editor role and Alternate rank", () => {
    expect(associations.length).toBeGreaterThan(0);
    for (const a of associations) {
      expect(a.name.trim(), JSON.stringify(a)).not.toBe("");
      expect(a.ext.length, JSON.stringify(a)).toBeGreaterThan(0);
      expect(a.role, JSON.stringify(a)).toBe("Editor");
      expect(a.rank, JSON.stringify(a)).toBe("Alternate");
    }
  });

  it("use canonical shared-mime-info types, and omit MIME where no type exists", () => {
    const mimes = associations.flatMap((a) => (a.mimeType ? [a.mimeType] : []));
    expect(new Set(mimes).size).toBe(mimes.length);
    const byExt = new Map<string, Association>();
    for (const a of associations) {
      for (const ext of a.ext) byExt.set(ext, a);
    }
    expect([...NO_DESKTOP_MIME].sort()).toEqual(["gpr", "ptx"]);
    for (const [ext, assoc] of byExt) {
      if (NO_DESKTOP_MIME.has(ext)) {
        expect(assoc.mimeType, ext).toBeUndefined();
        continue;
      }
      const expected = DESKTOP_MIME_OVERRIDES[ext] ?? mimeForExt(ext);
      expect(assoc.mimeType, ext).toBe(expected);
      expect(assoc.mimeType, ext).toMatch(/^[a-z0-9.+-]+\/[A-Za-z0-9.+-]+$/u);
      expect(assoc.mimeType, ext).not.toBe("application/octet-stream");
    }
    const rwl = byExt.get("rwl");
    expect(rwl?.ext).toEqual(["rw2", "rwl"]);
    expect(byExt.get("ass")?.mimeType).toBe("text/x-ssa");
    expect(byExt.get("txt")?.mimeType).toBe("text/plain");
    expect(associations.some((a) => a.mimeType === "audio/aiff")).toBe(false);
    expect(associations.some((a) => a.mimeType === "image/x-leica-rwl")).toBe(false);
  });

  it("are written into the Linux desktop entry, with files passed on the command line", () => {
    const template = read("src-tauri/linux/snapotter.desktop");
    expect(template).toContain("Exec={{exec}} %F");
    expect(template).not.toContain("{{exec_arg}}");
    expect(template).toMatch(/^\{\{#if mime_type\}\}\nMimeType=\{\{mime_type\}\}\n\{\{\/if\}\}$/mu);
    const mimes = mimesFor(associations);
    const rendered = renderDesktopEntry(template, mimes);
    expect(rendered).toContain("Exec=snapotter %F\n");
    expect(rendered).toContain(`MimeType=${mimes}\n`);
    expect(rendered).toContain("StartupWMClass=snapotter\n");
    expect(rendered).not.toMatch(/\{\{[^}]*\}\}/u);
  });

  it("are checked by the macOS acceptance harness for Open With", () => {
    const baseConf = JSON.parse(read("src-tauri/tauri.conf.json"));
    expect(baseConf.bundle.macOS).toBeUndefined();
    expect(associations.some((a) => a.ext.includes("png"))).toBe(true);
    const acceptance = read("e2e/macos/acceptance.py");
    expect(acceptance).toContain("Print :CFBundleDocumentTypes");
    expect(acceptance).toContain('["open", "-a", APP, fixture]');
  });
});
