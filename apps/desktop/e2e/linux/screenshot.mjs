import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { SCREENSHOT_TIMEOUT_MS } from "./wd.mjs";

export { SCREENSHOT_TIMEOUT_MS };

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Throws unless `file` is a non-empty PNG, so a silent failed capture cannot pass. */
export function assertPng(file) {
  let data;
  try {
    data = readFileSync(file);
  } catch (e) {
    throw new Error(`no PNG written to ${file}: ${e.message}`);
  }
  if (data.length === 0 || !data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    throw new Error(`not a PNG at ${file} (${data.length} bytes)`);
  }
}

/** Builds a window candidate from `xdotool getwindowgeometry --shell` and `xprop WM_CLASS`. */
export function parseWindow(id, geometryText, wmClass) {
  const geometry = Object.fromEntries(
    geometryText
      .split("\n")
      .map((line) => line.split("="))
      .filter((parts) => parts.length === 2),
  );
  return {
    id,
    width: Number(geometry.WIDTH) || 0,
    height: Number(geometry.HEIGHT) || 0,
    appClass: wmClass.includes('"snapotter"'),
  };
}

/** Picks the app's top-level window over child matches, then the largest one. */
export function chooseWindow(windows) {
  if (windows.length === 0) return null;
  const sorted = [...windows].sort(
    (a, b) =>
      Number(Boolean(b.appClass)) - Number(Boolean(a.appClass)) ||
      b.width * b.height - a.width * a.height,
  );
  return sorted[0].id;
}

/** Clears an earlier run's PNG so a capture that writes nothing cannot pass. */
function clearStale(file) {
  rmSync(file, { force: true });
}

/** Captures the app window straight from X11 as PNG with ImageMagick's import. */
export function captureWindowPng(windowId, file, run = execFileSync) {
  clearStale(file);
  run("import", ["-window", windowId, `png:${file}`], { timeout: 10_000, stdio: "pipe" });
  assertPng(file);
}

/**
 * Saves one screenshot. The AppImage bundles WebKitGTK 2.50.4, whose WebDriver
 * TakeScreenshot never answers, so its window is captured from X11. The .deb
 * runs the host WebKitGTK and answers the WebDriver request.
 */
export async function saveScreenshot({ format, session, file, windowId, run = execFileSync }) {
  clearStale(file);
  if (format === "appimage") {
    captureWindowPng(windowId(), file, run);
    return "x11";
  }
  writeFileSync(file, await session.screenshot(SCREENSHOT_TIMEOUT_MS));
  assertPng(file);
  return "webdriver";
}
