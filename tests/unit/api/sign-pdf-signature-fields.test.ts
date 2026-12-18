/**
 * sign-pdf hands its signature images to the worker by position, so a placement
 * has to reach the stamping script pointing at the image that was uploaded
 * under its field name, whatever numbers the client picked (#6460).
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fixtures, readFixture } from "../../fixtures/index.js";

const mocks = vi.hoisted(() => ({
  enqueueToolJob: vi.fn(),
  getObjectBuffer: vi.fn(),
  pdfSignPy: vi.fn(),
  receiveUpload: vi.fn(),
}));

vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: {},
  schema: { jobs: { id: {}, status: {}, error: {} } },
}));

vi.mock("../../../apps/api/src/jobs/enqueue.js", () => ({
  enqueueToolJob: mocks.enqueueToolJob,
  insertToolJobAlias: vi.fn(async () => true),
  waitForJob: vi.fn(async () => null),
}));

vi.mock("../../../apps/api/src/lib/upload-stream.js", () => ({
  receiveUpload: mocks.receiveUpload,
}));

vi.mock("../../../apps/api/src/lib/object-storage.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../apps/api/src/lib/object-storage.js")>()),
  deletePrefix: vi.fn(async () => undefined),
  getObjectBuffer: mocks.getObjectBuffer,
}));

vi.mock("../../../apps/api/src/plugins/auth.js", () => ({
  getAuthUser: vi.fn(() => ({ id: "user-1", username: "test", role: "admin" })),
}));

vi.mock("@snapotter/doc-engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@snapotter/doc-engine")>()),
  pdfSignPy: mocks.pdfSignPy,
}));

import { runAiToolJob } from "../../../apps/api/src/jobs/ai-handlers.js";
import type { ToolJobData } from "../../../apps/api/src/jobs/types.js";
import { DocumentInputHandler } from "../../../apps/api/src/modality/document-input.js";
import { registerSignPdf } from "../../../apps/api/src/routes/tools/sign-pdf.js";

const PDF = readFixture(fixtures.document.pdf2);

type RouteHandler = (request: unknown, reply: unknown) => Promise<unknown>;
let handler: RouteHandler;
let images: Record<string, Buffer>;

async function solidPng(background: string): Promise<Buffer> {
  return sharp({ create: { width: 8, height: 8, channels: 3, background } })
    .png()
    .toBuffer();
}

beforeAll(async () => {
  vi.spyOn(DocumentInputHandler.prototype, "prepare").mockImplementation(
    async (buffer: Buffer, filename: string) => ({ buffer, filename }),
  );
  registerSignPdf({
    post: (_path: string, routeHandler: RouteHandler) => {
      handler = routeHandler;
    },
  } as unknown as Parameters<typeof registerSignPdf>[0]);
  images = {
    red: await solidPng("#ff0000"),
    green: await solidPng("#00ff00"),
    blue: await solidPng("#0000ff"),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enqueueToolJob.mockResolvedValue({});
  // The upload's key carries the colour, so the storage mock can hand the same
  // image back to the route's validation and to the worker.
  mocks.receiveUpload.mockImplementation((part: { filename: string }, jobId: string) =>
    Promise.resolve({
      key: `uploads/${jobId}/${part.filename}`,
      filename: part.filename,
      size: 1,
    }),
  );
  mocks.getObjectBuffer.mockImplementation((key: string) => {
    const name = key.split("/").pop() ?? "";
    return Promise.resolve(name === "doc.pdf" ? PDF : images[name.replace(/-\d+\.png$/, "")]);
  });
});

function makeReply() {
  return {
    statusCode: 200,
    payload: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    send(payload: unknown) {
      this.payload = payload;
      return this;
    },
  };
}

interface SigUpload {
  field: string;
  color: "red" | "green" | "blue";
}

async function post(uploads: SigUpload[], placements: Array<{ sig: number }>) {
  const parts: Array<Record<string, unknown>> = [
    { type: "file", fieldname: "file", filename: "doc.pdf", file: {} },
    ...uploads.map((u, i) => ({
      type: "file",
      fieldname: u.field,
      filename: `${u.color}-${i}.png`,
      file: {},
    })),
    {
      type: "field",
      fieldname: "placements",
      value: JSON.stringify(
        placements.map((p) => ({ page: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.1, ...p })),
      ),
    },
  ];
  const reply = makeReply();
  await handler(
    {
      headers: {},
      log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
      parts: async function* () {
        yield* parts;
      },
    },
    reply,
  );
  return reply;
}

/**
 * Runs the enqueued job through the worker handler and returns, for each
 * placement in order, the colour of the image the stamping script would draw.
 */
async function stampedColors(): Promise<string[]> {
  const jobData = mocks.enqueueToolJob.mock.calls[0]?.[0] as ToolJobData;
  const colors: string[] = [];
  mocks.pdfSignPy.mockImplementationOnce(
    async (
      _inPath: string,
      outPath: string,
      sigPaths: string[],
      placements: Array<{ sig: number }>,
    ) => {
      for (const p of placements) {
        const stamped = await readFile(sigPaths[p.sig]);
        colors.push(Object.keys(images).find((c) => images[c].equals(stamped)) ?? "none");
      }
      await writeFile(outPath, Buffer.from("signed"));
      return { placed: placements.length };
    },
  );
  const scratchDir = await mkdtemp(join(tmpdir(), "snapotter-sign-fields-"));
  try {
    await runAiToolJob(jobData, PDF, {
      inputs: [{ buffer: PDF, filename: "doc.pdf", ref: jobData.inputRefs[0] }],
      settings: {},
      scratchDir,
      signal: new AbortController().signal,
      report: vi.fn(),
    } as unknown as Parameters<typeof runAiToolJob>[2]);
  } finally {
    await rm(scratchDir, { recursive: true, force: true });
  }
  return colors;
}

describe("sign-pdf signature field numbering (#6460)", () => {
  it("stamps the image of a lone 1-based field", async () => {
    const reply = await post([{ field: "sig1", color: "red" }], [{ sig: 1 }]);

    expect(reply.statusCode, JSON.stringify(reply.payload)).toBe(202);
    expect(await stampedColors()).toEqual(["red"]);
  });

  it("stamps each 1-based field's own image", async () => {
    await post(
      [
        { field: "sig1", color: "red" },
        { field: "sig2", color: "blue" },
      ],
      [{ sig: 1 }, { sig: 2 }],
    );

    expect(await stampedColors()).toEqual(["red", "blue"]);
  });

  it("stamps sparse fields uploaded out of order", async () => {
    await post(
      [
        { field: "sig7", color: "blue" },
        { field: "sig3", color: "red" },
        { field: "sig40", color: "green" },
      ],
      [{ sig: 40 }, { sig: 3 }, { sig: 7 }, { sig: 3 }],
    );

    expect(await stampedColors()).toEqual(["green", "red", "blue", "red"]);
  });

  it("keeps 0-based contiguous fields as they are", async () => {
    await post(
      [
        { field: "sig0", color: "red" },
        { field: "sig1", color: "blue" },
      ],
      [{ sig: 1 }, { sig: 0 }],
    );

    const jobData = mocks.enqueueToolJob.mock.calls[0]?.[0] as ToolJobData;
    expect(jobData.settings).toMatchObject({ placements: [{ sig: 1 }, { sig: 0 }] });
    expect(await stampedColors()).toEqual(["blue", "red"]);
  });

  it("uses the first image when a field name is sent twice", async () => {
    await post(
      [
        { field: "sig1", color: "red" },
        { field: "sig1", color: "blue" },
        { field: "sig2", color: "green" },
      ],
      [{ sig: 1 }, { sig: 2 }],
    );

    expect(await stampedColors()).toEqual(["red", "green"]);
  });

  it("still rejects a placement whose field was not uploaded", async () => {
    const reply = await post([{ field: "sig1", color: "red" }], [{ sig: 0 }]);

    expect(reply.statusCode).toBe(400);
    expect(reply.payload).toEqual({ error: "Missing signature image for placement (sig 0)" });
    expect(mocks.enqueueToolJob).not.toHaveBeenCalled();
  });
});
