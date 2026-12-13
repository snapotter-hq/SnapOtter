import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function read(file: string): string {
  return readFileSync(resolve(root, file), "utf8");
}

/** A Dockerfile's ffmpeg source stage. Comments are dropped so a disabled pin cannot match. */
function ffmpegStage(dockerfile: string): string | undefined {
  return dockerfile
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith("FROM mwader/static-ffmpeg:"));
}

/** Dockerfile.test's runner stage: everything after the last FROM, comments dropped. */
function runnerStage(): string {
  const source = read("docker/Dockerfile.test");
  return source
    .slice(source.lastIndexOf("\nFROM "))
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
}

// #6082: the e2e lane runs media-player-mode against the mute-video route, which
// needs ffmpeg and ffprobe. The image shipped neither, so the spec timed out on a
// Download button that could never appear.
describe("test image media binaries", () => {
  it("uses the production image's pinned ffmpeg build", () => {
    const production = ffmpegStage(read("docker/Dockerfile"));
    expect(production, "docker/Dockerfile should pin the static ffmpeg stage").toBeDefined();
    expect(ffmpegStage(read("docker/Dockerfile.test"))).toBe(production);
  });

  it("copies ffmpeg and ffprobe into the runner stage", () => {
    const stage = runnerStage();
    expect(stage).toContain("COPY --from=ffmpeg /ffmpeg /usr/local/bin/ffmpeg");
    expect(stage).toContain("COPY --from=ffmpeg /ffprobe /usr/local/bin/ffprobe");
  });
});
