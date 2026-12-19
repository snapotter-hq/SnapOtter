// Which desktop app to lead with for a visitor. Pure so a unit test can drive it.

export type DesktopOs = "macos" | "windows" | "linux";

/** The slice of `navigator.userAgentData` the detection reads. */
export interface UaData {
  platform?: string;
  mobile?: boolean;
}

/**
 * Returns the desktop OS to recommend, or null on phones, tablets and anything
 * unrecognised. `userAgentData.platform` is checked first because it is the
 * reliable signal where it exists (Chromium). Everything else falls back to the
 * user agent: iPadOS 13+ reports "Macintosh", so touch points are the only way
 * to tell it from a Mac, and Android's UA also contains "Linux", so mobile is
 * ruled out before Linux is considered.
 */
export function detectOs(userAgent: string, uaData?: UaData, maxTouchPoints = 0): DesktopOs | null {
  if (uaData?.mobile || /android|iphone|ipad|ipod|mobile/i.test(userAgent)) return null;
  const platform = (uaData?.platform ?? "").toLowerCase();
  if (platform === "windows" || /windows/i.test(userAgent)) return "windows";
  if (platform === "macos" || /macintosh|mac os x/i.test(userAgent)) {
    return maxTouchPoints > 1 ? null : "macos";
  }
  if (platform === "linux" || platform === "chrome os" || /linux|x11|cros/i.test(userAgent)) {
    return /cros/i.test(userAgent) ? null : "linux";
  }
  return null;
}

/** Placeholder target until the installers are published on dl.snapotter.com. */
export const DOWNLOAD_URL = "https://github.com/snapotter-hq/SnapOtter/releases/latest";

/** The Docker install guide, for the Server card. */
export const SERVER_GUIDE_URL = "https://docs.snapotter.com/guide/getting-started.html";

/**
 * Link attributes for the download buttons. While DOWNLOAD_URL is the GitHub releases
 * page (a page to read, not a file), it opens in a new tab like every other GitHub
 * link on the site. A direct file link on dl.snapotter.com gets none, so the browser
 * just starts the download.
 */
export const DOWNLOAD_LINK_ATTRS: { target?: string; rel?: string } = new URL(
  DOWNLOAD_URL,
).hostname.endsWith("github.com")
  ? { target: "_blank", rel: "noopener noreferrer" }
  : {};
