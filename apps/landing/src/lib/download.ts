// apps/landing/src/lib/download.ts
//
// Which desktop installer to offer a visitor, and how to read latest.json.
// Pure functions so a unit test can drive them without a browser.

export type Platform = "windows" | "macos" | "appimage" | "deb";

/** What the visitor's machine is, as far as a browser will say. */
export interface Detected {
  /** The installer to lead with, or null when v1 has none for this machine. */
  primary: Platform | null;
  /** Why there is no primary button, shown instead of one. */
  unsupported: "intel-mac" | "windows-arm" | "mobile" | null;
  os: "windows" | "macos" | "linux" | "other";
}

/** The slice of `navigator.userAgentData` the detection reads. */
export interface UaData {
  platform?: string;
  mobile?: boolean;
  /** "arm" or "x86" once getHighEntropyValues(["architecture"]) has resolved. */
  architecture?: string;
}

/**
 * Safari never reports an architecture, and an Apple silicon Mac's user agent
 * still says "Intel Mac OS X". So a Mac only counts as Intel when Chromium says
 * "x86"; everything else gets the Apple silicon download and the page states
 * the requirement.
 */
export function detect(userAgent: string, uaData?: UaData): Detected {
  const platform = (uaData?.platform ?? "").toLowerCase();
  const arch = (uaData?.architecture ?? "").toLowerCase();
  if (uaData?.mobile || /android|iphone|ipad|ipod/i.test(userAgent)) {
    return { primary: null, unsupported: "mobile", os: "other" };
  }
  if (platform === "windows" || /windows/i.test(userAgent)) {
    if (arch === "arm" || /\barm64\b|\barm\b/i.test(userAgent)) {
      return { primary: null, unsupported: "windows-arm", os: "windows" };
    }
    return { primary: "windows", unsupported: null, os: "windows" };
  }
  if (platform === "macos" || /macintosh|mac os x/i.test(userAgent)) {
    if (arch === "x86") return { primary: null, unsupported: "intel-mac", os: "macos" };
    return { primary: "macos", unsupported: null, os: "macos" };
  }
  if (platform === "linux" || /linux|x11/i.test(userAgent)) {
    return { primary: "appimage", unsupported: null, os: "linux" };
  }
  return { primary: null, unsupported: null, os: "other" };
}

/** Decimal units, like Finder and the release notes use. */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  return `${Math.round(bytes / 1e6)} MB`;
}

export interface LatestDownload {
  url: string;
  size: number;
}

export interface Latest {
  version: string;
  downloads: Record<Platform, LatestDownload> & { sha256sums: string };
}

const isDownload = (v: unknown): v is LatestDownload =>
  typeof v === "object" &&
  v !== null &&
  typeof (v as LatestDownload).url === "string" &&
  (v as LatestDownload).url.startsWith("https://dl.snapotter.com/") &&
  typeof (v as LatestDownload).size === "number";

/** Returns the parts of latest.json the page uses, or null when it isn't shaped as expected. */
export function parseLatest(json: unknown): Latest | null {
  const doc = json as Partial<Latest> | null;
  const d = doc?.downloads;
  if (!doc || typeof doc.version !== "string" || !d) return null;
  const platforms: Platform[] = ["windows", "macos", "appimage", "deb"];
  if (!platforms.every((p) => isDownload(d[p]))) return null;
  if (typeof d.sha256sums !== "string" || !d.sha256sums.startsWith("https://dl.snapotter.com/")) {
    return null;
  }
  return doc as Latest;
}
