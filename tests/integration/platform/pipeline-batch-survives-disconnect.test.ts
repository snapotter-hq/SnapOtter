import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fixtures, readFixture } from "../../fixtures/index.js";
import { resolveBatchJobId } from "../batch-alias.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../test-server.js";

// Every local FileHandle opened through fs/promises, with the path it names.
// fd is >= 0 while open and -1 once closed; keeping the handle alive here
// stops garbage collection from masking a leak (which Node 25 makes fatal).
const fileHandles = vi.hoisted(() => [] as Array<{ path: string; fd: number }>);

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      const handle = await actual.open(...args);
      const entry = { path: String(args[0]), fd: -1 };
      Object.defineProperty(entry, "fd", { get: () => handle.fd });
      fileHandles.push(entry);
      return handle;
    },
  };
});

function zipHandles(): Array<{ path: string; fd: number }> {
  return fileHandles.filter((handle) => handle.path.includes(".zip"));
}

// Hold the route's sync wait until the test has killed the client socket, so
// the stored-ZIP streaming branch always runs with the response already
// destroyed. Without this the batch can finish and stream before the
// disconnect lands, which is the healthy path, and the leak goes unexercised.
const syncWaitGate = vi.hoisted(() => {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { opened, release: () => release() };
});

vi.mock("../../../apps/api/src/jobs/enqueue.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/jobs/enqueue.js")>();
  return {
    ...actual,
    waitForJob: async (...args: Parameters<typeof actual.waitForJob>) => {
      const result = await actual.waitForJob(...args);
      await syncWaitGate.opened;
      return result;
    },
  };
});

/**
 * #5880, the pipeline-batch counterpart of batch-survives-disconnect (#5822).
 *
 * A pipeline batch that outlives its POST keeps finalizing server-side. When it
 * then streams the stored ZIP, the response socket is already destroyed. pipe()
 * to a dead response only unpipes, so the source stays open and its FileHandle
 * leaks until garbage collection, which Node 25 treats as a fatal
 * ERR_INVALID_STATE. The route has to destroy the source when it knows the
 * response is gone. app.inject cannot kill a socket mid-request, so the upload
 * runs over a real TCP socket.
 */
describe("pipeline batch ZIP survives a disconnected client (#5880)", () => {
  let testApp: TestApp;
  let baseUrl: string;
  let adminToken: string;

  beforeAll(async () => {
    testApp = await buildTestApp();
    adminToken = await loginAsAdmin(testApp.app);
    await testApp.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = testApp.app.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await testApp.cleanup();
  });

  it("closes the stored ZIP handle when the client is already gone", async () => {
    const clientJobId = randomUUID();
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "photo.png",
        content: readFixture(fixtures.image.base.png200),
        contentType: "image/png",
      },
      {
        name: "pipeline",
        content: JSON.stringify({ steps: [{ toolId: "resize", settings: { width: 50 } }] }),
      },
      { name: "clientJobId", content: clientJobId },
    ]);
    fileHandles.length = 0;
    // The connection listener is attached first so the request's own socket is
    // the one whose close we wait for.
    const serverSawClose = new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(
        () => reject(new Error("the server never observed the client socket close")),
        10_000,
      );
      testApp.app.server.once("connection", (socket) => {
        socket.once("close", () => {
          clearTimeout(deadline);
          resolve();
        });
      });
    });

    const req = http.request(`${baseUrl}/api/v1/pipeline/batch`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
        "content-length": body.length,
      },
    });
    req.on("error", () => {
      // ECONNRESET from our own destroy is the point of the test.
    });
    await new Promise<void>((resolve) => {
      req.end(body, () => {
        resolve();
      });
    });
    // Destroy the socket only once the server has fully parsed the multipart
    // and staged the batch, so the close is not racing the upload. An explicit
    // condition, not a fixed delay.
    await vi.waitFor(
      async () => {
        expect(await resolveBatchJobId(clientJobId)).not.toBe(clientJobId);
      },
      { timeout: 10_000, interval: 25 },
    );
    req.destroy();

    // Only once the server has seen the socket close does the route resume and
    // reach the ZIP stream, so this is deterministic rather than a race.
    await serverSawClose;
    // Everything the finalize packaged is already closed at this point; any
    // .zip handle that appears from here is the route reading the stored ZIP.
    const handlesBeforeRelease = zipHandles().length;
    syncWaitGate.release();

    // The dead socket must not cost the server the ZIP's descriptor (#5880).
    // Wait for the route to open the stored ZIP, then require that handle
    // closed rather than left for garbage collection.
    await vi.waitFor(() => expect(zipHandles().length).toBeGreaterThan(handlesBeforeRelease), {
      timeout: 20_000,
    });
    await vi.waitFor(() => expect(zipHandles().filter((handle) => handle.fd >= 0)).toEqual([]), {
      timeout: 5_000,
    });
  }, 45_000);
});
