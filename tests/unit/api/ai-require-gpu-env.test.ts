import { describe, expect, it } from "vitest";
import { loadEnv, publishSidecarEnv } from "../../../apps/api/src/lib/env.js";

describe("AI_REQUIRE_GPU env", () => {
  it("defaults off", () => {
    expect(loadEnv({}).AI_REQUIRE_GPU).toBe(false);
  });

  it.each(["1", "true", " TRUE ", "yes", "on"])("accepts %j as strict GPU mode", (value) => {
    expect(loadEnv({ AI_REQUIRE_GPU: value }).AI_REQUIRE_GPU).toBe(true);
  });

  it.each(["", "  ", "0", "false", "no", "off", "maybe"])(
    "treats %j as off so a typo cannot lock out CPU hosts",
    (value) => {
      expect(loadEnv({ AI_REQUIRE_GPU: value }).AI_REQUIRE_GPU).toBe(false);
    },
  );

  it("publishes a canonical 0/1 value to the sidecar", () => {
    const on: NodeJS.ProcessEnv = {};
    publishSidecarEnv(loadEnv({ AI_REQUIRE_GPU: "true" }), on);
    expect(on.AI_REQUIRE_GPU).toBe("1");

    const off: NodeJS.ProcessEnv = {};
    publishSidecarEnv(loadEnv({}), off);
    expect(off.AI_REQUIRE_GPU).toBe("0");
  });

  it("leaves an explicit raw value for the sidecar when it is already set", () => {
    const target: NodeJS.ProcessEnv = { AI_REQUIRE_GPU: "1" };
    publishSidecarEnv(loadEnv({ AI_REQUIRE_GPU: "1" }), target);
    expect(target.AI_REQUIRE_GPU).toBe("1");
  });
});
