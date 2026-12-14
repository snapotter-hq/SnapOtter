/**
 * #4154: the incident configuration. With Sentry 10 the SDK's default
 * integrations turned every Redis command, BullMQ's blocking poll among them,
 * into a standalone root span, so the sampler had to zero them all.
 *
 * Sentry 11's Redis integration creates command spans with `onlyIfParent`, so
 * the blocking poll no longer gets a root span. What does surface is the
 * connection span, and the sampler still zeroes it on db.system.name. This
 * drives the same background work against real Postgres, Redis, and an idle
 * BullMQ worker and pins both halves (#6074).
 */
import { afterAll, describe, expect, it } from "vitest";
import {
  driveBackgroundWork,
  type SeenSpan,
  startSamplerProbe,
  stopSamplerProbe,
} from "../helpers/sentry-sampler-probe.js";

const seen: SeenSpan[] = startSamplerProbe((defaults) => defaults);

afterAll(stopSamplerProbe);

describe("buildTracesSampler against default SDK integrations (#4154)", () => {
  it("zeroes what the SDK still sends and sees no BullMQ poll root span", async () => {
    await driveBackgroundWork();

    // The blocking poll has no root span to feed the sampler any more.
    const redis = seen.filter((span) => span.name.startsWith("redis-"));
    expect(redis.map((span) => span.name)).not.toContain("redis-bzpopmin");
    // The Redis connection spans that do reach it are zeroed by the sampler.
    for (const span of redis) expect(span.rate).toBe(0);
    const sampled = seen.filter((span) => span.rate !== 0).map((span) => span.name);
    expect(sampled).toEqual([]);
  });
});
