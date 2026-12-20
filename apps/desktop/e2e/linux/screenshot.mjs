import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

/** WebDriver screenshot request timeout; a stalled driver must not hang a phase. */
export const SCREENSHOT_TIMEOUT_MS = 5_000;

/** Captures the app window straight from X11 as PNG with ImageMagick's import. */
export function captureWindowPng(windowId, file, run = execFileSync) {
  run("import", ["-window", windowId, `png:${file}`], { timeout: 10_000, stdio: "pipe" });
}

/**
 * Saves one screenshot. The AppImage bundles WebKitGTK 2.50.4, whose WebDriver
 * TakeScreenshot never answers, so its window is captured from X11. The .deb
 * runs the host WebKitGTK and answers the WebDriver request.
 */
export async function saveScreenshot({ format, session, file, windowId, run = execFileSync }) {
  if (format === "appimage") {
    captureWindowPng(windowId(), file, run);
    return "x11";
  }
  writeFileSync(file, await session.screenshot(SCREENSHOT_TIMEOUT_MS));
  return "webdriver";
}
