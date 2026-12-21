import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { en } from "../../../packages/shared/src/i18n/en.js";

const root = path.resolve(import.meta.dirname, "../../..");
const app = readFileSync(path.join(root, "apps/desktop/ui/src/App.tsx"), "utf8");
const appRs = readFileSync(path.join(root, "apps/desktop/src-tauri/src/app.rs"), "utf8");

describe("download failure help", () => {
  it("maps the localized failure strings into the native dialog strings", () => {
    expect(app).toMatch(/downloadFailedTitle:\s*t\.failure\.downloadTitle/u);
    expect(app).toMatch(/downloadFailedBody:\s*t\.failure\.saveBody/u);
  });

  it("names the Files and Folders setting and SnapOtter in English", () => {
    expect(en.desktop.failure.downloadTitle).toBe("The download didn't finish");
    expect(en.desktop.failure.saveBody).toContain("Privacy & Security > Files and Folders");
    expect(en.desktop.failure.saveBody).toContain("SnapOtter");
  });

  it("routes DownloadEvent::Finished through the helper that shows the dialog", () => {
    expect(appRs).toMatch(/DownloadEvent::Finished[\s\S]*?record_download_finished\(/u);
    expect(appRs).toContain("download failed, showing the save help dialog");
  });
});
