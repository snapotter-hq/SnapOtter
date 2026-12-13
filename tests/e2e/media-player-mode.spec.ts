import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, test, uploadViaDropzone, waitForProcessing } from "./helpers";

const MP4_FIXTURE = path.join(process.cwd(), "tests", "fixtures", "video", "formats", "tiny.mp4");

// mute-video probes the input with ffprobe and remuxes with ffmpeg. The Docker
// test image ships the production static build and CI installs the apt package,
// so every lane runs this. A host with neither skips instead of timing out on a
// Download button that cannot appear (#6082).
function hasFfmpeg(): boolean {
  const binaries = [
    process.env.FFMPEG_PATH?.trim() || "ffmpeg",
    process.env.FFPROBE_PATH?.trim() || "ffprobe",
  ];
  return binaries.every((binary) => {
    try {
      execFileSync(binary, ["-version"], { stdio: "ignore", timeout: 5_000 });
      return true;
    } catch {
      return false;
    }
  });
}

const HAS_FFMPEG = hasFfmpeg();

test.describe("Media-player display mode (mute-video)", () => {
  test("uploads a video, mutes it, and shows the media player with processed result", async ({
    loggedInPage: page,
  }) => {
    test.skip(!HAS_FFMPEG, "requires ffmpeg and ffprobe for the mute-video route");

    await page.goto("/video/mute-video");

    // Upload tiny.mp4 via the file chooser
    await uploadViaDropzone(page, MP4_FIXTURE);

    // The media-player view should show the source video immediately
    const videoEl = page.locator("[data-testid='media-player-video']");
    await expect(videoEl).toBeVisible({ timeout: 15_000 });

    // Click submit to mute the video
    await page.getByTestId("mute-video-submit").click();

    // Wait for processing to complete (spinner disappears)
    await waitForProcessing(page, 60_000);

    // After processing, the review panel appears with a Download button
    await expect(page.getByText("Download").first()).toBeVisible({ timeout: 30_000 });

    // The media player should still be visible and now show the processed result
    await expect(videoEl).toBeVisible();
    const src = await videoEl.getAttribute("src");
    if (!src) throw new Error("the processed video has no src attribute");
    expect(src.length).toBeGreaterThan(0);
  });

  test("media player video element has controls attribute", async ({ loggedInPage: page }) => {
    await page.goto("/video/mute-video");

    // Upload tiny.mp4
    await uploadViaDropzone(page, MP4_FIXTURE);

    const videoEl = page.locator("[data-testid='media-player-video']");
    await expect(videoEl).toBeVisible({ timeout: 15_000 });
    await expect(videoEl).toHaveAttribute("controls", /.*/);
  });
});
