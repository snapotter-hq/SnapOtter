import { afterEach, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import {
  createJobStreamToken,
  verifyJobStreamToken,
} from "../../../apps/api/src/lib/job-stream-token.js";
import { buildAsyncAcceptedPayload } from "../../../apps/api/src/routes/async-response.js";

const original = { auth: env.AUTH_ENABLED, role: env.ANONYMOUS_ROLE };

afterEach(() => {
  env.AUTH_ENABLED = original.auth;
  env.ANONYMOUS_ROLE = original.role;
});

describe("buildAsyncAcceptedPayload", () => {
  it("keeps legacy async shape when the progress and artifact IDs match", () => {
    expect(buildAsyncAcceptedPayload("job-123")).toEqual({
      jobId: "job-123",
      async: true,
      statusUrl: "/api/v1/jobs/job-123",
      progressUrl: "/api/v1/jobs/job-123/progress",
    });
  });

  it("exposes both progress and artifact IDs when a client progress ID is supplied", () => {
    expect(buildAsyncAcceptedPayload("artifact-123", "progress-456")).toEqual({
      jobId: "progress-456",
      progressJobId: "progress-456",
      artifactJobId: "artifact-123",
      async: true,
      statusUrl: "/api/v1/jobs/progress-456",
      progressUrl: "/api/v1/jobs/progress-456/progress",
    });
  });

  it("adds a per-job progress capability on a restricted no-login instance", () => {
    env.AUTH_ENABLED = false;
    env.ANONYMOUS_ROLE = "user";

    const payload = buildAsyncAcceptedPayload("artifact-123", "progress-456");
    const token = createJobStreamToken("progress-456");

    expect(payload.progressUrl).toBe(`/api/v1/jobs/progress-456/progress?token=${token}`);
    expect(payload.statusUrl).toBe("/api/v1/jobs/progress-456");
    expect(verifyJobStreamToken("progress-456", token)).toBe(true);
  });

  it("leaves the admin anonymous role on the plain progress URL", () => {
    env.AUTH_ENABLED = false;
    env.ANONYMOUS_ROLE = "admin";

    expect(buildAsyncAcceptedPayload("job-123").progressUrl).toBe("/api/v1/jobs/job-123/progress");
  });
});

describe("job stream capability tokens", () => {
  it("verifies a token only for the job it signs", () => {
    const token = createJobStreamToken("job-a");

    expect(verifyJobStreamToken("job-a", token)).toBe(true);
    expect(verifyJobStreamToken("job-b", token)).toBe(false);
  });

  it("rejects missing, malformed, and tampered tokens", () => {
    const token = createJobStreamToken("job-a");

    expect(verifyJobStreamToken("job-a", undefined)).toBe(false);
    expect(verifyJobStreamToken("job-a", "")).toBe(false);
    expect(verifyJobStreamToken("job-a", `${token.slice(0, -1)}x`)).toBe(false);
    expect(verifyJobStreamToken("job-a", "é".repeat(43))).toBe(false);
    expect(verifyJobStreamToken(undefined, token)).toBe(false);
  });
});
