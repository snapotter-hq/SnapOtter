import {
  markToolInputError,
  pixelLimitImageError,
  SafeError,
  ToolInputError,
  toolInputErrorCode,
} from "@snapotter/shared";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../../apps/api/src/lib/error-report.js", () => ({
  reportError: vi.fn(),
  safeFormatTag: vi.fn(() => undefined),
}));
vi.mock("../../../../apps/api/src/lib/logger.js", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const { failureStatus, validationErrorFields } = await import(
  "../../../../apps/api/src/jobs/worker-shared.js"
);

function inputValidationError(code?: string, details?: string): Error {
  return Object.assign(new Error("bad input"), {
    name: "InputValidationError",
    statusCode: 400,
    ...(code && { code }),
    ...(details && { details }),
  });
}

// The failed job row is the only thing that carries a worker failure back to
// the route and the SSE stream, and the web app shows a specific message only
// for a code it can translate (#4679).
describe("validationErrorFields", () => {
  it("keeps a coded ToolInputError's code for the job row", () => {
    const err = new ToolInputError("This document couldn't be opened.", {
      code: "DOCUMENT_UNREADABLE",
    });
    expect(validationErrorFields(err)).toEqual({ code: "DOCUMENT_UNREADABLE" });
    expect(failureStatus(err)).toEqual({ httpStatus: 400 });
  });

  it("keeps the code of a ToolInputError built by a shared factory", () => {
    expect(validationErrorFields(pixelLimitImageError(new Error("pixel limit")))).toEqual({
      code: "IMAGE_TOO_LARGE",
    });
  });

  it("adds nothing for a ToolInputError without a code", () => {
    expect(validationErrorFields(new ToolInputError("Requested GIF frame does not exist"))).toEqual(
      {},
    );
  });

  it("ignores the library code on a marker-form input error", () => {
    // ffmpeg's and the decoders' own errors are marked as input faults in
    // place; their `code` is an errno or exit status, not one of ours.
    const err = markToolInputError(Object.assign(new Error("decode failed"), { code: "ENOENT" }));
    expect(validationErrorFields(err)).toEqual({});
    expect(toolInputErrorCode(err)).toBeUndefined();
  });

  it("still keeps an InputValidationError's code and details", () => {
    expect(
      validationErrorFields(inputValidationError("ENGINE_UNAVAILABLE", "Check QPDF_PATH")),
    ).toEqual({ code: "ENGINE_UNAVAILABLE", details: "Check QPDF_PATH" });
    expect(validationErrorFields(inputValidationError())).toEqual({});
  });

  it("keeps a server-fault SafeError's code and drops a statusless bug's", () => {
    const storage = new SafeError("Workspace full", { code: "workspace-cap", statusCode: 507 });
    expect(validationErrorFields(storage)).toEqual({ code: "workspace-cap" });
    expect(validationErrorFields(new SafeError("boom", { kind: "bug", code: "x" }))).toEqual({});
  });

  // #5505: the row is the only carrier of a worker failure, so a SafeError
  // authored with a 4xx status has to keep the status and code the route
  // answers with. INPUT_MISSING (410) used to land as a bare message, which
  // the route turned into a generic 422.
  it("keeps a 4xx SafeError's code and status", () => {
    const missing = new SafeError("Input file is no longer available. Upload it again.", {
      kind: "operational",
      code: "INPUT_MISSING",
      statusCode: 410,
    });
    expect(validationErrorFields(missing)).toEqual({ code: "INPUT_MISSING" });
    expect(failureStatus(missing)).toEqual({ httpStatus: 410 });
  });

  it("keeps a 4xx SafeError's status when it has no code", () => {
    const timeout = new SafeError("Processing timed out", {
      kind: "operational",
      statusCode: 422,
    });
    expect(validationErrorFields(timeout)).toEqual({});
    expect(failureStatus(timeout)).toEqual({ httpStatus: 422 });
  });

  it("ignores a SafeError status outside the HTTP error range", () => {
    const redirect = new SafeError("Follow this elsewhere", { code: "MOVED", statusCode: 302 });
    expect(validationErrorFields(redirect)).toEqual({});
    expect(failureStatus(redirect)).toEqual({});
  });

  it("adds nothing for a plain error", () => {
    expect(validationErrorFields(new Error("boom"))).toEqual({});
    expect(validationErrorFields("boom")).toEqual({});
  });
});

describe("a missing ffmpeg filter reaches the client as a 503 with its code", () => {
  it("keeps ENGINE_UNAVAILABLE on the failed row, not only the status", async () => {
    const { markIfMissingFilter } = await import("../../../../packages/media-engine/src/ffmpeg.js");
    const err = markIfMissingFilter(
      new Error("ffmpeg exited 8: Filter not found"),
      "No such filter: 'drawtext'",
    );
    expect(failureStatus(err)).toEqual({ httpStatus: 503 });
    expect(validationErrorFields(err)).toEqual({ code: "ENGINE_UNAVAILABLE" });
  });
});
