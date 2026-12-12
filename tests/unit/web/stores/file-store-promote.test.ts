// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecodedPreview } from "@/lib/image-preview";

const imagePreviewMock = vi.hoisted(() => ({
  needsServerPreview: vi.fn(() => false),
  fetchDecodedPreview: vi.fn<(file: File) => Promise<DecodedPreview | null>>(() =>
    Promise.resolve(null),
  ),
}));

vi.mock("@/lib/image-preview", () => imagePreviewMock);

vi.mock("@/lib/analytics", () => ({
  track: vi.fn(),
}));

import { useFileStore } from "@/stores/file-store";

function makeFile(name: string, body = "original", type = "image/png"): File {
  return new File([body], name, { type });
}

let created = 0;
let revoked: string[] = [];

beforeEach(() => {
  created = 0;
  revoked = [];
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => `blob:created-${++created}`,
      revokeObjectURL: (url: string) => {
        revoked.push(url);
      },
    }),
  );
  useFileStore.getState().reset();
});

afterEach(() => {
  imagePreviewMock.needsServerPreview.mockReturnValue(false);
  imagePreviewMock.fetchDecodedPreview.mockResolvedValue(null);
  vi.unstubAllGlobals();
});

function seedCompleted(): string {
  useFileStore.getState().setFiles([makeFile("photo.png")]);
  useFileStore.getState().updateEntry(0, {
    processedUrl: "/api/v1/download/job/photo.png",
    processedFilename: "photo.png",
    processedSize: 100,
    status: "completed",
  });
  return useFileStore.getState().entries[0].id;
}

describe("file store result promotion", () => {
  it("makes the result the source and clears the processed state", () => {
    const id = seedCompleted();
    const result = makeFile("photo.png", "result-bytes");

    useFileStore.getState().promoteResult(id, result);

    const entry = useFileStore.getState().entries[0];
    expect(entry.file).toBe(result);
    expect(entry.blobUrl).toBe("blob:created-2");
    expect(entry.processedUrl).toBeNull();
    expect(entry.processedPreviewUrl).toBeNull();
    expect(entry.processedFilename).toBeNull();
    expect(entry.processedSize).toBeNull();
    expect(entry.status).toBe("pending");
    expect(entry.originalSize).toBe(result.size);
    expect(entry.claimed).toBe(false);
    expect(useFileStore.getState().processedUrl).toBeNull();
    expect(useFileStore.getState().promotionStack).toHaveLength(1);
  });

  it("recomputes the modality and preview kind from the promoted bytes", () => {
    const id = seedCompleted();
    const pdf = makeFile("photo.pdf", "%PDF-1.7", "application/pdf");

    useFileStore.getState().promoteResult(id, pdf);

    const entry = useFileStore.getState().entries[0];
    expect(entry.modality).toBe("document");
    expect(entry.previewKind).toBe("document");
  });

  it("undo puts the previous source and result back", async () => {
    const id = seedCompleted();
    const originalUrl = useFileStore.getState().entries[0].blobUrl;
    const result = makeFile("photo.png", "result-bytes");

    useFileStore.getState().promoteResult(id, result);
    useFileStore.getState().undoPromotion(id);

    const entry = useFileStore.getState().entries[0];
    expect(entry.file.name).toBe("photo.png");
    expect(await entry.file.text()).toBe("original");
    expect(entry.blobUrl).toBe(originalUrl);
    expect(entry.processedUrl).toBe("/api/v1/download/job/photo.png");
    expect(entry.status).toBe("completed");
    expect(useFileStore.getState().promotionStack).toHaveLength(0);
    expect(revoked).toContain("blob:created-2");
  });

  it("undo keeps the previous version of a second promotion", async () => {
    const id = seedCompleted();
    useFileStore.getState().promoteResult(id, makeFile("photo.png", "first-pass"));
    useFileStore.getState().updateEntry(0, {
      processedUrl: "/api/v1/download/job/photo-2.png",
      status: "completed",
    });
    useFileStore.getState().promoteResult(id, makeFile("photo.png", "second-pass"));

    useFileStore.getState().undoPromotion(id);

    const entry = useFileStore.getState().entries[0];
    expect(await entry.file.text()).toBe("first-pass");
    expect(entry.processedUrl).toBe("/api/v1/download/job/photo-2.png");
    expect(useFileStore.getState().promotionStack).toHaveLength(1);
  });

  it("carries the saved library id onto the promoted input", () => {
    const id = seedCompleted();
    useFileStore.getState().promoteResult(id, makeFile("photo.png"), { serverFileId: "lib-9" });
    expect(useFileStore.getState().entries[0].serverFileId).toBe("lib-9");

    useFileStore.getState().promoteResult(id, makeFile("photo.png"), {});
    expect(useFileStore.getState().entries[0].serverFileId).toBeUndefined();
  });

  it("drops the history and its blob urls when the file set is replaced", () => {
    const id = seedCompleted();
    const originalUrl = useFileStore.getState().entries[0].blobUrl;
    useFileStore.getState().promoteResult(id, makeFile("photo.png", "result-bytes"));

    useFileStore.getState().setFiles([makeFile("other.png")]);

    expect(useFileStore.getState().promotionStack).toHaveLength(0);
    expect(revoked).toContain(originalUrl);
  });

  it("drops the history for a removed file", () => {
    const id = seedCompleted();
    useFileStore.getState().promoteResult(id, makeFile("photo.png", "result-bytes"));

    useFileStore.getState().removeFile(0);

    expect(useFileStore.getState().promotionStack).toHaveLength(0);
  });

  it("loads a server preview for a format the browser cannot decode", async () => {
    const id = seedCompleted();
    imagePreviewMock.needsServerPreview.mockReturnValue(true);
    imagePreviewMock.fetchDecodedPreview.mockResolvedValue({
      url: "blob:decoded",
      originalWidth: 640,
      originalHeight: 480,
    });

    useFileStore.getState().promoteResult(id, makeFile("photo.heic", "heic-bytes", "image/heic"));

    await vi.waitFor(() => expect(useFileStore.getState().entries[0].blobUrl).toBe("blob:decoded"));
    const entry = useFileStore.getState().entries[0];
    expect(entry.previewLoading).toBe(false);
    expect(entry.originalWidth).toBe(640);
    expect(entry.originalHeight).toBe(480);
  });

  it("ignores an undo for an entry with no promotion", () => {
    seedCompleted();
    useFileStore.getState().undoPromotion("entry-missing");
    expect(useFileStore.getState().entries[0].status).toBe("completed");
  });
});
