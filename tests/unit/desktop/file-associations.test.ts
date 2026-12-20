import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../../../packages/shared/src/constants.js";

const D = resolve(import.meta.dirname, "../../../apps/desktop");
const read = (p: string) => readFileSync(resolve(D, p), "utf8");
const conf = JSON.parse(read("src-tauri/tauri.conf.json"));

interface Association {
  name: string;
  ext: string[];
  mimeType: string;
  role: string;
  rank: string;
}

const associations = conf.bundle.fileAssociations as Association[];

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

  it("give each association a name, a MIME type, Editor role and Alternate rank", () => {
    expect(associations.length).toBeGreaterThan(0);
    for (const a of associations) {
      expect(a.name.trim(), JSON.stringify(a)).not.toBe("");
      expect(a.ext.length, JSON.stringify(a)).toBeGreaterThan(0);
      expect(a.mimeType, JSON.stringify(a)).toMatch(/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/u);
      expect(a.role, JSON.stringify(a)).toBe("Editor");
      expect(a.rank, JSON.stringify(a)).toBe("Alternate");
    }
    const mimes = associations.map((a) => a.mimeType);
    expect(new Set(mimes).size).toBe(mimes.length);
  });

  it("are written into the Linux desktop entry, with files passed on the command line", () => {
    const template = read("src-tauri/linux/snapotter.desktop");
    expect(template).toContain("Exec={{exec}}{{exec_arg}}");
    expect(template).toMatch(/^\{\{#if mime_type\}\}\nMimeType=\{\{mime_type\}\}\n\{\{\/if\}\}$/mu);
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
