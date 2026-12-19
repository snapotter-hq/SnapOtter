/**
 * End-to-end check against the REAL @sentry/node SDK (not synthetic events):
 * init Sentry with our buildBeforeSend + a capturing transport, push errors
 * through reportError, and assert the actual outgoing event. This validates the
 * SDK -> beforeSend integration the other unit tests stub, and that beforeSend
 * never throws on a real SDK event (which would drop or leak an event).
 */
import * as Sentry from "@sentry/node";
import { SafeError } from "@snapotter/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  __resetGateForTests,
  __setReaderForTests,
  primeAnalyticsGate,
} from "../../../apps/api/src/lib/analytics-gate.js";
import {
  reportError,
  resetThrottleForTests,
  setSentryInstanceTag,
} from "../../../apps/api/src/lib/error-report.js";
import { UsernameRaceExhaustedError } from "../../../apps/api/src/lib/external-auth-resolver.js";
import { buildBeforeSend, SENTRY_TAG_ALLOWLIST } from "../../../apps/api/src/lib/sentry-scrub.js";

// Hand-written mirror of TAG_ALLOWLIST. `error_name` is absent: the scrub adds
// it after filtering, so it ships without being allow-listed. The equality check
// in the suite compares this copy to the source in both directions (#4503).
const TAG_MIRROR = [
  "source",
  "tool_id",
  "pool",
  "route",
  "method",
  "error_class",
  "error_code",
  "deploy_mode",
  "subsystem",
  "status_code",
  "input_format",
  "job_id",
  "job_age",
  "instance_id",
  "host_os",
  "install_format",
  "runtime_backend",
];
const ERROR_NAME_TAG = "error_name";

interface Cap {
  input: Record<string, unknown>;
  output: Record<string, unknown> | null;
  threw: unknown;
}
const captured: Cap[] = [];
const clone = (v: unknown) => JSON.parse(JSON.stringify(v ?? null));

beforeAll(async () => {
  process.env.ANALYTICS_BAKED_OVERRIDE = "on"; // NODE_ENV=test lets the gate turn on
  __setReaderForTests(async () => true);
  await primeAnalyticsGate();
  const real = buildBeforeSend(() => true);
  Sentry.init({
    dsn: "https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/1",
    defaultIntegrations: false,
    // Deliberately NOT setting normalizeDepth: the real init uses the default (3),
    // and the flattened string frames must survive that.
    beforeSend: (event, hint) => {
      const input = clone({
        exception: event.exception,
        message: event.message,
        request: event.request,
        tags: event.tags,
        contexts: event.contexts,
      });
      let output: unknown;
      let threw: unknown = null;
      try {
        output = real(event as never, hint as never);
      } catch (e) {
        threw = e;
      }
      captured.push({ input, output: output ? clone(output) : null, threw });
      return output as never;
    },
    transport: () => ({ send: async () => ({}) as never, flush: async () => true }),
  });
  // The global tag real boot sets; it also exercises the allowlist for tags set
  // outside reportError's per-scope calls.
  await setSentryInstanceTag("test-instance");
});

afterAll(async () => {
  await Sentry.close(0);
  __resetGateForTests();
  delete process.env.ANALYTICS_BAKED_OVERRIDE;
});

async function capture(err: unknown, ctx: Parameters<typeof reportError>[1]): Promise<Cap> {
  resetThrottleForTests();
  captured.length = 0;
  await reportError(err, ctx);
  await Sentry.flush(2000);
  expect(captured.length).toBeGreaterThan(0); // the SDK actually called our beforeSend
  return captured.at(-1) as Cap;
}

const outStr = (c: Cap) => JSON.stringify(c.output);
const lastValue = (c: Cap) =>
  (c.output?.exception as { values?: Array<{ value?: string }> })?.values?.at(-1)?.value ?? "";

describe("real @sentry/node integration", () => {
  it("redacts a plain Error message and drops PII surfaces", async () => {
    const c = await capture(new Error("open /data/uploads/9f/holiday_in_paris.jpg failed"), {
      source: "worker",
      pool: "image",
      toolId: "rounded-crop",
    });
    expect(c.threw).toBeNull(); // beforeSend did not throw on a real SDK event
    // the SDK built the raw event with the real message
    expect(JSON.stringify(c.input.exception)).toContain("holiday_in_paris");
    // the scrubbed, outgoing event does not leak it
    expect(lastValue(c)).toBe("open <path> failed");
    expect(outStr(c)).not.toContain("holiday_in_paris");
    expect(outStr(c)).not.toContain("/data/uploads");
    expect((c.output as { request?: unknown }).request).toBeUndefined();
    expect((c.output as { tags: Record<string, string> }).tags.tool_id).toBe("rounded-crop");
  });

  it("keeps a vetted python context for a sidecar SafeError", async () => {
    const e = new SafeError("Background removal failed", { kind: "bug" });
    Object.assign(e, {
      pythonType: "RuntimeError",
      pythonFrames: [{ file: "remove_bg.py", line: 88, func: "run" }],
    });
    const c = await capture(e, { source: "worker", pool: "ai", toolId: "remove-background" });
    expect(c.threw).toBeNull();
    const py = (c.output?.contexts as { python?: { type?: string; frames?: unknown[] } })?.python;
    expect(py?.type).toBe("RuntimeError");
    // reportError flattens frame objects to strings so they survive normalizeDepth.
    expect(py?.frames).toEqual(["remove_bg.py:88 run"]);
    expect(lastValue(c)).toBe("Background removal failed");
  });

  it("ships the SSO username-race error as a constant with its code and class (#1866)", async () => {
    const c = await capture(new UsernameRaceExhaustedError(), {
      source: "http",
      route: "/api/auth/oidc/callback",
      method: "GET",
      subsystem: "external-auth",
    });
    expect(c.threw).toBeNull();
    expect(lastValue(c)).toBe("SSO auto-create lost the username race on every retry");
    const tags = (c.output as { tags: Record<string, string> }).tags;
    expect(tags.error_code).toBe("USERNAME_RACE_EXHAUSTED");
    // Same class (and so the same level and grouping) the plain Error had.
    expect(tags.error_class).toBe("bug");
    expect(tags.route).toBe("/api/auth/oidc/callback");
    expect(tags.subsystem).toBe("external-auth");
  });

  it("rebuilds a pg error and redacts an IP in the message", async () => {
    const pg = Object.assign(new Error("could not connect to 10.1.2.3"), {
      code: "28P01",
      routine: "auth_failed",
    });
    const c = await capture(pg, { source: "worker", pool: "system" });
    expect(c.threw).toBeNull();
    expect(lastValue(c)).toBe("pg 28P01 auth_failed");
    expect((c.output as { tags: Record<string, string> }).tags.error_class).toBe("operational");
  });

  it("derives a frame title for an empty-message error", async () => {
    const e = new Error("");
    e.stack = "Error\n    at Object.process (/app/apps/api/src/routes/tools/rounded-crop.ts:96:10)";
    const c = await capture(e, { source: "worker", pool: "image", toolId: "rounded-crop" });
    expect(c.threw).toBeNull();
    expect(lastValue(c)).toBe("at rounded-crop.ts:96");
  });

  it("ships the job_age bucket reportError sets on a job failure (#4507)", async () => {
    const c = await capture(new Error("boom"), {
      source: "worker",
      pool: "image",
      toolId: "crop",
      jobAgeMs: 60_000,
    });
    expect(c.threw).toBeNull();
    const tags = (c.output as { tags: Record<string, string> }).tags;
    expect(tags.job_age).toBe("lt_1h");
  });

  it("only ships allowlisted tags (no stray keys)", async () => {
    const c = await capture(new Error("boom"), {
      source: "worker",
      pool: "image",
      toolId: "crop",
    });
    // The mirror must equal the source exactly, so adding a tag on either side
    // (and only that side) fails here even when no event ships it (#4503).
    expect([...TAG_MIRROR].sort()).toEqual([...SENTRY_TAG_ALLOWLIST].sort());
    const allowed = new Set([...TAG_MIRROR, ERROR_NAME_TAG]);
    const outputTags = (c.output as { tags?: Record<string, string> }).tags ?? {};
    for (const k of Object.keys(outputTags)) {
      expect(allowed.has(k)).toBe(true);
    }
    // The reverse direction: every tag the capture site set must reach the wire.
    // A tag missing from TAG_ALLOWLIST is deleted without a trace, so it shows
    // up as present in the raw event and absent from the scrubbed one.
    const inputTags = (c.input.tags ?? {}) as Record<string, string>;
    for (const k of Object.keys(inputTags)) {
      expect(outputTags).toHaveProperty(k);
    }
  });

  it("ships every tag a fully populated ReportContext sets, job_age included (#4503)", async () => {
    const err = Object.assign(new Error("boom"), { code: "EIO" });
    const c = await capture(err, {
      source: "worker",
      toolId: "crop",
      pool: "image",
      route: "/api/v1/tools/crop",
      method: "POST",
      statusCode: 500,
      subsystem: "jobs",
      inputFormat: "heic",
      jobId: "job-1",
      jobAgeMs: 60_000,
      periodic: false,
      job: "cleanup",
    });
    expect(c.threw).toBeNull();
    const tags = (c.output as { tags: Record<string, string> }).tags;
    expect(Object.keys(tags).sort()).toEqual([
      "error_class",
      "error_code",
      "input_format",
      "instance_id",
      "job_age",
      "job_id",
      "method",
      "pool",
      "route",
      "source",
      "status_code",
      "subsystem",
      "tool_id",
    ]);
    expect(tags.job_age).toBe("lt_1h");
    expect(tags.instance_id).toBe("test-instance");
  });
});
