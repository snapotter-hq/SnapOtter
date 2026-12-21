import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sanitizeEventProperties } from "../../../apps/api/src/lib/analytics-allowlist.js";
import {
  DESKTOP_HOST_FACT_KEYS,
  desktopHostProperties,
} from "../../../apps/api/src/lib/desktop-host-info.js";
import { desktopTelemetryRoutes } from "../../../apps/api/src/routes/desktop-telemetry.js";

const mockTrackEvent = vi.hoisted(() => vi.fn());

vi.mock("../../../apps/api/src/lib/analytics.js", () => ({
  trackEvent: mockTrackEvent,
}));

let app: FastifyInstance | undefined;

beforeEach(() => {
  mockTrackEvent.mockReset();
  mockTrackEvent.mockResolvedValue(undefined);
  vi.stubEnv("SNAPOTTER_DESKTOP", "1");
  vi.stubEnv("SNAPOTTER_HOST_OS", "darwin");
  vi.stubEnv("SNAPOTTER_HOST_ARCH", "arm64");
  vi.stubEnv("SNAPOTTER_INSTALL_FORMAT", "dmg");
  vi.stubEnv("SNAPOTTER_RUNTIME_BACKEND", "vz-vfkit");
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  vi.unstubAllEnvs();
});

async function build(): Promise<FastifyInstance> {
  const instance = Fastify();
  await instance.register(desktopTelemetryRoutes);
  await instance.ready();
  app = instance;
  return instance;
}

describe("desktop telemetry route", () => {
  it("is inert outside desktop mode", async () => {
    vi.stubEnv("SNAPOTTER_DESKTOP", "0");
    const a = await build();
    const res = await a.inject({
      method: "POST",
      url: "/api/v1/desktop/events",
      payload: { event: "desktop_setup_started", properties: { trigger: "setup" } },
    });
    expect(res.statusCode).toBe(404);
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it("forwards an allowlisted desktop event with validated host facts and unsampled delivery", async () => {
    const a = await build();
    const res = await a.inject({
      method: "POST",
      url: "/api/v1/desktop/events",
      payload: {
        event: "desktop_setup_failed",
        properties: {
          failed_stage: "download",
          error_code: "network",
          trigger: "setup",
          duration_ms: 420,
          // Untrusted values must not replace the launch env's host facts or
          // survive the allowlist.
          host_os: "evil",
          filename: "/Users/alice/secret.pdf",
          log_tail: ["token=abc"],
        },
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(mockTrackEvent).toHaveBeenCalledTimes(1);
    const [event, properties, distinctId, options] = mockTrackEvent.mock.calls[0];
    expect(event).toBe("desktop_setup_failed");
    expect(distinctId).toBeUndefined();
    expect(options).toEqual({ ignoreSampleRate: true });
    expect(properties).toMatchObject({
      ...desktopHostProperties(),
      failed_stage: "download",
      error_code: "network",
      trigger: "setup",
      duration_ms: 420,
    });
    const safe = sanitizeEventProperties(event, properties);
    expect(safe).toMatchObject({
      host_os: "darwin",
      install_format: "dmg",
      runtime_backend: "vz-vfkit",
      failed_stage: "download",
      error_code: "network",
      trigger: "setup",
      duration_ms: 420,
    });
    expect(safe).not.toHaveProperty("filename");
    expect(safe).not.toHaveProperty("log_tail");
  });

  it("drops host facts supplied by the request when the launch env has none", async () => {
    vi.stubEnv("SNAPOTTER_HOST_OS", "");
    vi.stubEnv("SNAPOTTER_HOST_ARCH", "");
    vi.stubEnv("SNAPOTTER_INSTALL_FORMAT", "");
    vi.stubEnv("SNAPOTTER_RUNTIME_BACKEND", "");
    vi.stubEnv("SNAPOTTER_HOST_RAM_GB", "");
    vi.stubEnv("SNAPOTTER_HOST_CPUS", "");
    vi.stubEnv("SNAPOTTER_HOST_FREE_DISK_GB", "");
    const a = await build();
    const res = await a.inject({
      method: "POST",
      url: "/api/v1/desktop/events",
      payload: {
        event: "desktop_setup_started",
        properties: {
          trigger: "setup",
          host_os: "linux",
          host_arch: "arm64",
          install_format: "deb",
          runtime_backend: "bwrap",
          host_ram_gb: 512,
          host_cpus: 128,
          host_free_disk_gb: 2000,
        },
      },
    });
    expect(res.statusCode).toBe(200);
    const [, properties] = mockTrackEvent.mock.calls[0];
    expect(properties).toEqual({ trigger: "setup" });
    expect(
      Object.keys(properties).some((key) => DESKTOP_HOST_FACT_KEYS.includes(key as never)),
    ).toBe(false);
  });

  it("rejects an event outside the desktop event set", async () => {
    const a = await build();
    const res = await a.inject({
      method: "POST",
      url: "/api/v1/desktop/events",
      payload: { event: "tool_used", properties: { tool_id: "resize" } },
    });
    expect(res.statusCode).toBe(400);
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it("rejects malformed properties instead of forwarding them", async () => {
    const a = await build();
    const res = await a.inject({
      method: "POST",
      url: "/api/v1/desktop/events",
      payload: { event: "desktop_setup_started", properties: "not-an-object" },
    });
    expect(res.statusCode).toBe(400);
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it("answers 200 even when there is no analytics sink, so the shell clears its queue", async () => {
    const a = await build();
    mockTrackEvent.mockImplementationOnce(() => undefined);
    const res = await a.inject({
      method: "POST",
      url: "/api/v1/desktop/events",
      payload: { event: "desktop_setup_started", properties: { trigger: "setup" } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });
});
