import { describe, expect, it } from "vitest";
import { restrictedSurfaceForRoute } from "../../../apps/api/src/plugins/shared-surface-access.js";

/**
 * #6115: the withheld-surface gate reads the route pattern Fastify matched,
 * never the raw request URL. An independent URL parse can disagree with
 * find-my-way's decoding (#645); matching the registered pattern keeps the
 * gate and the router on the same answer.
 */
describe("restrictedSurfaceForRoute", () => {
  it("maps the withheld pipeline, API key, schedule, and job-history/control patterns", () => {
    expect(restrictedSurfaceForRoute("GET", "/api/v1/pipeline/list")?.code).toBe(
      "PIPELINES_DISABLED",
    );
    expect(restrictedSurfaceForRoute("POST", "/api/v1/pipeline/save")?.code).toBe(
      "PIPELINES_DISABLED",
    );
    expect(restrictedSurfaceForRoute("GET", "/api/v1/pipeline/:id", { id: "p1" })?.code).toBe(
      "PIPELINES_DISABLED",
    );
    expect(restrictedSurfaceForRoute("PUT", "/api/v1/pipeline/:id", { id: "p1" })?.code).toBe(
      "PIPELINES_DISABLED",
    );
    expect(restrictedSurfaceForRoute("DELETE", "/api/v1/pipeline/:id", { id: "p1" })?.code).toBe(
      "PIPELINES_DISABLED",
    );
    expect(restrictedSurfaceForRoute("GET", "/api/v1/schedules")?.code).toBe("PIPELINES_DISABLED");
    expect(restrictedSurfaceForRoute("POST", "/api/v1/schedules/:id/run", { id: "s1" })?.code).toBe(
      "PIPELINES_DISABLED",
    );
    expect(restrictedSurfaceForRoute("GET", "/api/v1/api-keys")?.code).toBe("API_KEYS_DISABLED");
    expect(restrictedSurfaceForRoute("POST", "/api/v1/api-keys")?.code).toBe("API_KEYS_DISABLED");
    expect(restrictedSurfaceForRoute("DELETE", "/api/v1/api-keys/:id", { id: "k1" })?.code).toBe(
      "API_KEYS_DISABLED",
    );
    expect(restrictedSurfaceForRoute("GET", "/api/v1/jobs/:jobId", { jobId: "j1" })?.code).toBe(
      "JOB_CONTROL_DISABLED",
    );
    expect(restrictedSurfaceForRoute("GET", "/api/v1/jobs")?.code).toBe("JOB_CONTROL_DISABLED");
    expect(
      restrictedSurfaceForRoute("GET", "/api/v1/jobs/:jobId/progress", { jobId: "j1" })?.code,
    ).toBe("JOB_CONTROL_DISABLED");
    expect(
      restrictedSurfaceForRoute("POST", "/api/v1/jobs/:jobId/cancel", { jobId: "j1" })?.code,
    ).toBe("JOB_CONTROL_DISABLED");
    expect(
      restrictedSurfaceForRoute("GET", "/api/v1/jobs/:jobId/restore", { jobId: "j1" })?.code,
    ).toBe("JOB_CONTROL_DISABLED");
    expect(
      restrictedSurfaceForRoute("GET", "/api/v1/jobs/:jobId/inputs/:index", {
        jobId: "j1",
        index: "0",
      })?.code,
    ).toBe("JOB_CONTROL_DISABLED");
    expect(restrictedSurfaceForRoute("HEAD", "/api/v1/jobs/:jobId", { jobId: "j1" })?.code).toBe(
      "JOB_CONTROL_DISABLED",
    );
    expect(restrictedSurfaceForRoute("GET", "/api/v1/tool-presets")?.code).toBe(
      "TOOL_PRESETS_DISABLED",
    );
    expect(restrictedSurfaceForRoute("POST", "/api/v1/tool-presets")?.code).toBe(
      "TOOL_PRESETS_DISABLED",
    );
    expect(restrictedSurfaceForRoute("PATCH", "/api/v1/tool-presets/:id", { id: "p1" })?.code).toBe(
      "TOOL_PRESETS_DISABLED",
    );
    expect(
      restrictedSurfaceForRoute("DELETE", "/api/v1/tool-presets/:id", { id: "p1" })?.code,
    ).toBe("TOOL_PRESETS_DISABLED");
  });

  it("leaves ad-hoc pipeline runs, downloads, and unrelated routes alone", () => {
    expect(restrictedSurfaceForRoute("POST", "/api/v1/pipeline/execute")).toBeNull();
    expect(restrictedSurfaceForRoute("POST", "/api/v1/pipeline/batch")).toBeNull();
    expect(restrictedSurfaceForRoute("GET", "/api/v1/pipeline/tools")).toBeNull();
    expect(
      restrictedSurfaceForRoute("GET", "/api/v1/download/:jobId/:filename", {
        jobId: "j1",
        filename: "result.png",
      }),
    ).toBeNull();
    expect(restrictedSurfaceForRoute("GET", "/api/v1/preferences")).toBeNull();
  });

  it("does not authorize from raw URL spellings or missing route params", () => {
    expect(restrictedSurfaceForRoute("GET", "/api/v1/pipeline/%6cist")).toBeNull();
    expect(restrictedSurfaceForRoute("GET", "/api/v1/pipeline/:id")).toBeNull();
    expect(restrictedSurfaceForRoute("DELETE", "/api/v1/api-keys/:id")).toBeNull();
    expect(restrictedSurfaceForRoute("GET", "/api/v1/jobs/:jobId")).toBeNull();
    expect(restrictedSurfaceForRoute("GET", "/api/v1/jobs/:jobId/restore")).toBeNull();
    expect(
      restrictedSurfaceForRoute("GET", "/api/v1/jobs/:jobId/inputs/:index", { jobId: "j1" }),
    ).toBeNull();
    expect(restrictedSurfaceForRoute("PATCH", "/api/v1/tool-presets/:id")).toBeNull();
    expect(restrictedSurfaceForRoute("DELETE", "/api/v1/tool-presets/:id")).toBeNull();
    expect(restrictedSurfaceForRoute("GET", undefined)).toBeNull();
  });
});
