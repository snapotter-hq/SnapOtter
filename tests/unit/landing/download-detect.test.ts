import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { detect, formatSize, parseLatest } from "../../../apps/landing/src/lib/download";

const WIN =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0 Safari/537.36";
const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/128.0 Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";

describe("detect", () => {
  it("offers the exe on Windows and the AppImage on Linux", () => {
    expect(detect(WIN).primary).toBe("windows");
    expect(detect(LINUX).primary).toBe("appimage");
  });

  it("treats Safari's Intel user agent as Apple silicon, since it can't tell", () => {
    expect(detect(MAC)).toMatchObject({ primary: "macos", unsupported: null });
  });

  it("refuses a Mac only when Chromium says x86", () => {
    expect(detect(MAC, { platform: "macOS", architecture: "x86" })).toMatchObject({
      primary: null,
      unsupported: "intel-mac",
    });
    expect(detect(MAC, { platform: "macOS", architecture: "arm" }).primary).toBe("macos");
  });

  it("refuses Windows on Arm", () => {
    expect(detect(WIN, { platform: "Windows", architecture: "arm" })).toMatchObject({
      primary: null,
      unsupported: "windows-arm",
    });
  });

  it("offers nothing on a phone", () => {
    expect(detect(IPHONE)).toMatchObject({ primary: null, unsupported: "mobile" });
  });
});

describe("formatSize", () => {
  it("uses decimal units", () => {
    expect(formatSize(2_072_341_264)).toBe("2.1 GB");
    expect(formatSize(84_924_920)).toBe("85 MB");
    expect(formatSize(0)).toBe("");
  });
});

describe("parseLatest", () => {
  const entry = (name: string) => ({
    url: `https://dl.snapotter.com/desktop/2.3.0/${name}`,
    size: 1,
  });
  const good = {
    version: "2.3.0",
    downloads: {
      windows: entry("a.exe"),
      macos: entry("a.dmg"),
      appimage: entry("a.AppImage"),
      deb: entry("a.deb"),
      sha256sums: "https://dl.snapotter.com/desktop/2.3.0/SHA256SUMS",
    },
  };

  it("accepts the shape desktop-release.mjs writes", () => {
    expect(parseLatest(good)?.version).toBe("2.3.0");
  });

  it("rejects a missing platform and a link off dl.snapotter.com", () => {
    expect(parseLatest({ ...good, downloads: { ...good.downloads, deb: undefined } })).toBeNull();
    expect(
      parseLatest({
        ...good,
        downloads: { ...good.downloads, windows: { url: "https://evil.example/a.exe", size: 1 } },
      }),
    ).toBeNull();
    expect(parseLatest(null)).toBeNull();
  });
});

describe("download page update copy", () => {
  it("names the SnapOtter menu, where the update toggle actually lives", () => {
    const page = readFileSync(
      resolve(import.meta.dirname, "../../../apps/landing/src/pages/download/index.astro"),
      "utf8",
    );
    expect(page).toContain("turn that off in the SnapOtter menu");
    expect(page).not.toContain("turn that off in Settings");
  });
});
