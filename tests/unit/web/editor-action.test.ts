// @vitest-environment jsdom
import { isSafeMessageError, SafeError } from "@snapotter/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

const toastError = vi.hoisted(() => vi.fn());
// sonner only resolves under apps/web, so a bare "sonner" here would register a
// different module id than the helper imports and silently mock nothing (#1235).
vi.mock("../../../apps/web/node_modules/sonner/dist/index.mjs", () => ({
  toast: { error: toastError },
}));

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

import { captureHandledError } from "@/lib/analytics";
import { runEditorAction } from "@/lib/editor-action";
import { EDITOR_TAINTED, EDITOR_TOO_LARGE } from "@/stores/editor-store";

afterEach(() => {
  toastError.mockReset();
  vi.mocked(captureHandledError).mockClear();
  vi.restoreAllMocks();
});

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("runEditorAction (#2070)", () => {
  it("shows the failure message when the action rejects", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    runEditorAction(Promise.reject(new Error("tainted canvas")), "Something went wrong");
    await settle();
    expect(toastError).toHaveBeenCalledWith("Something went wrong");
  });

  it("logs and reports the underlying error, which a toast alone would lose", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const cause = new Error("tainted canvas");
    runEditorAction(Promise.reject(cause), "Something went wrong");
    await settle();

    expect(log).toHaveBeenCalledWith("Editor action failed", cause);
    expect(captureHandledError).toHaveBeenCalledTimes(1);
    const [reported] = vi.mocked(captureHandledError).mock.calls[0];
    expect(isSafeMessageError(reported)).toBe(true);
    expect(reported.cause).toBe(cause);
  });

  it("stays quiet when the action succeeds", async () => {
    runEditorAction(Promise.resolve(), "Something went wrong");
    await settle();
    expect(toastError).not.toHaveBeenCalled();
    expect(captureHandledError).not.toHaveBeenCalled();
  });

  it("names the fix when the canvas is past the browser's limit (#2117)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new SafeError("too big", { kind: "operational", code: EDITOR_TOO_LARGE });
    runEditorAction(Promise.reject(error), "Something went wrong", {
      tooLarge: "Shrink it first",
      tainted: "Allow CORS",
    });
    await settle();
    expect(toastError).toHaveBeenCalledWith("Shrink it first");
  });

  it("names the fix when the host blocks CORS (#2117)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new SafeError("tainted", { kind: "operational", code: EDITOR_TAINTED });
    runEditorAction(Promise.reject(error), "Something went wrong", {
      tooLarge: "Shrink it first",
      tainted: "Allow CORS",
    });
    await settle();
    expect(toastError).toHaveBeenCalledWith("Allow CORS");
  });

  it("keeps the caller's message when the rebake fails for another reason", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new SafeError("reload failed", {
      kind: "operational",
      code: "EDITOR_SOURCE_UNAVAILABLE",
    });
    runEditorAction(Promise.reject(error), "Something went wrong", {
      tooLarge: "Shrink it first",
      tainted: "Allow CORS",
    });
    await settle();
    expect(toastError).toHaveBeenCalledWith("Something went wrong");
  });
});
