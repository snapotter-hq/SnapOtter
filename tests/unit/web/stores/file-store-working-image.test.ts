// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const imagePreviewMock = vi.hoisted(() => ({
  needsServerPreview: vi.fn(() => false),
  fetchDecodedPreview: vi.fn(() => Promise.resolve(null)),
}));

vi.mock("@/lib/image-preview", () => imagePreviewMock);

vi.mock("@/lib/analytics", () => ({
  track: vi.fn(),
}));

import { useFileStore } from "@/stores/file-store";

function makeFile(name: string): File {
  return new File(["x"], name, { type: "image/png" });
}

beforeEach(() => {
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => "blob:fake",
      revokeObjectURL: () => {},
    }),
  );
  useFileStore.getState().reset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function prepWorking(): void {
  useFileStore.getState().setFiles([makeFile("photo.png")]);
  useFileStore.getState().updateEntry(0, {
    processedUrl: "/api/v1/download/job/photo.png",
    processedSize: 100,
    status: "completed",
  });
  const id = useFileStore.getState().entries[0].id;
  useFileStore.getState().promoteResult(id, makeFile("photo.png"));
}

describe("file store working image carry (issue #784)", () => {
  it("keeps the source and the promotion history, and drops the leftover result", () => {
    prepWorking();
    const id = useFileStore.getState().entries[0].id;
    // A second pass after the promotion leaves a result on the entry.
    useFileStore.getState().updateEntry(0, {
      processedUrl: "/api/v1/download/job/photo-2.png",
      status: "completed",
    });

    useFileStore.getState().carryWorkingImage();

    const state = useFileStore.getState();
    expect(state.workingImageCarried).toBe(true);
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0].id).toBe(id);
    expect(state.entries[0].processedUrl).toBeNull();
    expect(state.entries[0].status).toBe("pending");
    expect(state.promotionStack).toHaveLength(1);
  });

  it("does nothing without exactly one file", () => {
    useFileStore.getState().setFiles([makeFile("a.png"), makeFile("b.png")]);
    useFileStore.getState().carryWorkingImage();
    expect(useFileStore.getState().workingImageCarried).toBe(false);
  });

  it("ends the carry when a file is added", () => {
    prepWorking();
    useFileStore.getState().carryWorkingImage();
    useFileStore.getState().addFiles([makeFile("other.png")]);
    expect(useFileStore.getState().workingImageCarried).toBe(false);
  });

  it("ends the carry when the file is removed", () => {
    prepWorking();
    useFileStore.getState().carryWorkingImage();
    useFileStore.getState().removeFile(0);
    expect(useFileStore.getState().workingImageCarried).toBe(false);
  });

  it("ends the carry when a new file set replaces it", () => {
    prepWorking();
    useFileStore.getState().carryWorkingImage();
    useFileStore.getState().setFiles([makeFile("other.png")]);
    expect(useFileStore.getState().workingImageCarried).toBe(false);
  });
});
