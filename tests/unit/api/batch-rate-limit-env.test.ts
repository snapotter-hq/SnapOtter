/**
 * The batch route used to hardcode 20 requests per minute, so the global
 * RATE_LIMIT_PER_MIN never applied to it (#4436). It now reads
 * BATCH_RATE_LIMIT_PER_MIN, defaulting to 20, and 0 means no batch-specific
 * limit (the repo rule for every per-minute env limit).
 */
import { describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ BATCH_RATE_LIMIT_PER_MIN: 20 }));

vi.mock("../../../apps/api/src/config.js", () => ({ env }));

import type { FastifyInstance } from "fastify";
import { loadEnv } from "../../../apps/api/src/lib/env.js";
import {
  rateLimitMax,
  UNLIMITED_RATE_LIMIT_MAX,
} from "../../../apps/api/src/lib/rate-limit-max.js";
import { registerBatchRoutes } from "../../../apps/api/src/routes/batch.js";

async function registeredLimit(): Promise<{ max: number; timeWindow: string }> {
  const post = vi.fn();
  await registerBatchRoutes({ post } as unknown as FastifyInstance);
  const [path, options] = post.mock.calls[0] as unknown as [
    string,
    { config: { rateLimit: { max: number; timeWindow: string } } },
  ];
  expect(path).toBe("/api/v1/tools/:section/:toolId/batch");
  return options.config.rateLimit;
}

describe("BATCH_RATE_LIMIT_PER_MIN", () => {
  it("defaults to 20 in the env schema", () => {
    expect(loadEnv({}).BATCH_RATE_LIMIT_PER_MIN).toBe(20);
  });

  it("applies the default to the batch route", async () => {
    env.BATCH_RATE_LIMIT_PER_MIN = 20;
    await expect(registeredLimit()).resolves.toEqual({ max: 20, timeWindow: "1 minute" });
  });

  it("applies an override to the batch route", async () => {
    env.BATCH_RATE_LIMIT_PER_MIN = 7;
    await expect(registeredLimit()).resolves.toEqual({ max: 7, timeWindow: "1 minute" });
  });

  it("reads 0 as no batch-specific limit, like every other per-minute limit", async () => {
    env.BATCH_RATE_LIMIT_PER_MIN = 0;
    await expect(registeredLimit()).resolves.toEqual({
      max: UNLIMITED_RATE_LIMIT_MAX,
      timeWindow: "1 minute",
    });
    expect(rateLimitMax(0)).toBe(UNLIMITED_RATE_LIMIT_MAX);
  });
});
