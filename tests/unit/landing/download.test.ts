import { describe, expect, it } from "vitest";
import { detectOs } from "../../../apps/landing/src/lib/download.js";

const UA = {
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
  win: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36",
  android:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36",
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
  cros: "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/130.0 Safari/537.36",
};

describe("detectOs", () => {
  it("recognises the three desktop systems from the user agent", () => {
    expect(detectOs(UA.mac)).toBe("macos");
    expect(detectOs(UA.win)).toBe("windows");
    expect(detectOs(UA.linux)).toBe("linux");
  });

  it("prefers userAgentData.platform when Chromium provides it", () => {
    expect(detectOs("", { platform: "macOS" })).toBe("macos");
    expect(detectOs("", { platform: "Windows" })).toBe("windows");
    expect(detectOs("", { platform: "Linux" })).toBe("linux");
  });

  it("returns null on phones, so Android is not offered the Linux build", () => {
    expect(detectOs(UA.android)).toBeNull();
    expect(detectOs(UA.iphone)).toBeNull();
    expect(detectOs("", { platform: "Android", mobile: true })).toBeNull();
  });

  it("tells an iPad (which reports Macintosh) from a Mac by touch points", () => {
    expect(detectOs(UA.mac, undefined, 5)).toBeNull();
    expect(detectOs(UA.mac, undefined, 0)).toBe("macos");
  });

  it("returns null for ChromeOS and unknown systems", () => {
    expect(detectOs(UA.cros)).toBeNull();
    expect(detectOs("curl/8.0")).toBeNull();
  });
});
