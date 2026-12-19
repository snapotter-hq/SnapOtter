import { describe, expect, it, vi } from "vitest";

const remote = vi.hoisted(() => ({
  bundles: new Set<string>(["stem-separation", "transcription"]),
}));

vi.mock("../../../apps/api/src/lib/remote-ai.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../apps/api/src/lib/remote-ai.js")>()),
  safeGetRemoteInstalledBundles: () => remote.bundles,
  safeGetRemoteAiCapabilities: () => ({
    reachable: true,
    bundles: Object.fromEntries([...remote.bundles].map((id) => [id, { version: "1.0.0" }])),
  }),
  safeGetRemoteOcrRuntime: () => undefined,
}));

import {
  getFeatureStates,
  isFeatureInstalled,
  isToolInstalled,
} from "../../../apps/api/src/lib/feature-status.js";

describe("stem separation never counts as installed through a remote worker", () => {
  it("keeps the route's local-only check and the UI's check in agreement", () => {
    // The route asks includeRemote:false; everything else asks the default.
    expect(isFeatureInstalled("stem-separation", { includeRemote: false })).toBe(false);
    expect(isFeatureInstalled("stem-separation")).toBe(false);
    expect(isToolInstalled("stem-separation")).toBe(false);
  });

  it("reports the bundle as not installed in the feature list", () => {
    const state = getFeatureStates().find((bundle) => bundle.id === "stem-separation");
    expect(state?.status).toBe("not_installed");
    expect(state?.installedVersion).toBeNull();
  });

  it("still lets a remote worker satisfy bundles that can run remotely", () => {
    expect(isFeatureInstalled("transcription")).toBe(true);
    expect(getFeatureStates().find((bundle) => bundle.id === "transcription")?.status).toBe(
      "installed",
    );
  });
});
