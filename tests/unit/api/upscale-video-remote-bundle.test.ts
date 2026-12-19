/**
 * #1097: upscale_video always runs on this host's own sidecar, so a bundle that
 * only a remote AI worker holds must not pass the gates. A server with a worker
 * and a local GPU but no local bundle would otherwise decode the whole clip and
 * fail at the sidecar.
 */
import { rmSync } from "node:fs";
import { isToolInputError } from "@snapotter/shared";
import { afterAll, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => {
  // feature-status reads DATA_DIR once, at import: point it at an empty ledger.
  const { mkdtempSync, mkdirSync } = require("node:fs") as typeof import("node:fs");
  const { tmpdir } = require("node:os") as typeof import("node:os");
  const { join } = require("node:path") as typeof import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "upscale-video-remote-bundle-"));
  mkdirSync(join(dir, "ai"), { recursive: true });
  process.env.DATA_DIR = dir;
  return { dir };
});

vi.mock("@snapotter/ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@snapotter/ai")>()),
  // The remote worker reports the bundle as installed.
  getRemoteInstalledBundles: () => new Set(["upscale-enhance"]),
  // The gate only counts a worker whose capabilities probe succeeded.
  getRemoteAiCapabilities: () => ({ reachable: true, bundles: new Set(["upscale-enhance"]) }),
}));

import {
  isLocalFeatureInstalled,
  isToolInstalled,
} from "../../../apps/api/src/lib/feature-status.js";
import { assertVideoUpscaleBundleInstalled } from "../../../apps/api/src/lib/video-upscale-limit.js";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import { registerUpscaleVideo } from "../../../apps/api/src/routes/tools/upscale-video.js";

afterAll(() => rmSync(env.dir, { recursive: true, force: true }));

describe("upscale-video with a remote AI worker but no local bundle", () => {
  it("counts the remote bundle for tools that can run there, and not for this one", () => {
    expect(isLocalFeatureInstalled("upscale-enhance")).toBe(false);
    expect(isToolInstalled("upscale-video")).toBe(true);
    expect(isToolInstalled("upscale-video", { includeRemote: false })).toBe(false);
  });

  it("refuses with a clear message instead of failing after decode", () => {
    let err: unknown;
    try {
      assertVideoUpscaleBundleInstalled();
    } catch (e) {
      err = e;
    }
    expect(isToolInputError(err)).toBe(true);
    expect((err as Error).message).toMatch(/not installed here/);
    expect((err as Error).message).toMatch(/upscale-enhance/);
  });

  it("asks the route factory for the local-only bundle check", () => {
    registerUpscaleVideo({ post: vi.fn() } as never);
    expect(getToolConfig("upscale-video")?.localBundleOnly).toBe(true);
  });
});
