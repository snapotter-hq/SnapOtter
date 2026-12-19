// @vitest-environment jsdom
import { TOOLS } from "@snapotter/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildHandoffFiles,
  compatibleSuggestedTools,
  handoffEntries,
  outputExtension,
} from "@/lib/suggested-tool-handoff";
import { type FileEntry, useFileStore } from "@/stores/file-store";

function makeEntry(name: string, processedUrl: string | null, filename: string | null = null) {
  const file = new File(["original"], name, { type: "image/png" });
  return {
    id: name,
    file,
    blobUrl: `blob:${name}`,
    previewLoading: false,
    processedUrl,
    processedPreviewUrl: null,
    processedFilename: filename,
    processedSize: processedUrl ? 8 : null,
    originalSize: file.size,
    originalWidth: null,
    originalHeight: null,
    status: processedUrl ? ("completed" as const) : ("failed" as const),
    resultNotes: null,
    claimed: false,
    error: null,
    serverFileId: undefined,
    modality: "image" as const,
    previewKind: "image" as const,
  } satisfies FileEntry;
}

function allVisible(tool: { id: string }) {
  return tool.id !== "disabled-tool";
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useFileStore.getState().reset();
});

describe("outputExtension", () => {
  it("reads the extension from the uppercase file type the panel receives", () => {
    expect(
      outputExtension("PNG", "photo_resize.png", "/api/v1/download/job/photo_resize.png"),
    ).toBe(".png");
  });

  it("reads a MIME type as an extension", () => {
    expect(outputExtension("image/jpeg", "photo.jpg", null)).toBe(".jpeg");
    expect(outputExtension("application/pdf", "doc.pdf", null)).toBe(".pdf");
    expect(outputExtension("image/svg+xml", "logo.svg", null)).toBe(".svg");
  });

  it("falls back to the filename when the type is generic", () => {
    expect(outputExtension("FILE", "scan.final.webp", null)).toBe(".webp");
  });

  it("falls back to the download URL when the filename has no extension", () => {
    expect(outputExtension("DOWNLOAD", "download", "/api/v1/download/job/result.pdf")).toBe(".pdf");
  });

  it("returns null when nothing carries an extension", () => {
    expect(outputExtension("FILE", "download", "blob:http://localhost/1234")).toBeNull();
  });
});

describe("compatibleSuggestedTools", () => {
  it("keeps the curated next tools that accept the real output extension", () => {
    expect(compatibleSuggestedTools("resize", ".png", allVisible).map((tool) => tool.id)).toEqual([
      "compress",
      "convert",
      "watermark-text",
    ]);
  });

  it("drops tools that cannot read a PDF result", () => {
    expect(compatibleSuggestedTools("resize", ".pdf", allVisible)).toEqual([]);
  });

  it("hides the row for a tool with no curated entry instead of using the default fallback", () => {
    expect(compatibleSuggestedTools("trim-audio", ".mp3", allVisible)).toEqual([]);
  });

  it("returns nothing when the output extension is unknown", () => {
    expect(compatibleSuggestedTools("resize", null, allVisible)).toEqual([]);
  });

  it("applies the caller's visibility filter", () => {
    const withoutCompress = (tool: { id: string }) => tool.id !== "compress";
    expect(
      compatibleSuggestedTools("resize", ".png", withoutCompress).map((tool) => tool.id),
    ).toEqual(["convert", "watermark-text", "strip-metadata"]);
  });

  it("caps the row at three chips", () => {
    expect(compatibleSuggestedTools("resize", ".png", allVisible)).toHaveLength(3);
  });

  it("only returns tools that exist in the catalog", () => {
    const ids = new Set(TOOLS.map((tool) => tool.id));
    for (const tool of compatibleSuggestedTools("resize", ".jpg", allVisible)) {
      expect(ids.has(tool.id)).toBe(true);
    }
  });
});

describe("handoffEntries", () => {
  it("hands off every successful batch result, not only the selected one", () => {
    const entries = [
      makeEntry("a.png", "blob:a", "a-rotated.png"),
      makeEntry("b.png", null),
      makeEntry("c.png", "blob:c", "c-rotated.png"),
    ];
    expect(
      handoffEntries(entries, { batch: true, selectedIndex: 0, downloadUrl: "blob:a" }).map(
        (entry) => entry.id,
      ),
    ).toEqual(["a.png", "c.png"]);
  });

  it("hands off the single result the panel is showing", () => {
    const entries = [makeEntry("a.png", "blob:a"), makeEntry("b.png", "blob:b")];
    expect(
      handoffEntries(entries, { batch: false, selectedIndex: 1, downloadUrl: "blob:a" }).map(
        (entry) => entry.id,
      ),
    ).toEqual(["a.png"]);
  });

  it("returns nothing when the result has no file to hand off", () => {
    const entries = [makeEntry("a.png", null)];
    expect(handoffEntries(entries, { batch: true, selectedIndex: 0, downloadUrl: null })).toEqual(
      [],
    );
  });
});

describe("buildHandoffFiles", () => {
  it("loads server-held results from their URL instead of the original upload", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(["result-bytes"], { type: "image/webp" })),
    });
    vi.stubGlobal("fetch", fetchMock);

    const files = await buildHandoffFiles([
      makeEntry("a.png", "/api/v1/download/job/result.webp", "result.webp"),
    ]);

    expect(fetchMock).toHaveBeenCalledWith("/api/v1/download/job/result.webp");
    expect(files).toHaveLength(1);
    expect(files[0].file.name).toBe("result.webp");
    expect(files[0].file.type).toBe("image/webp");
    expect(await files[0].file.text()).toBe("result-bytes");
  });

  it("keeps client-held blob results", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        blob: () => Promise.resolve(new Blob(["blob-bytes"], { type: "image/png" })),
      }),
    );

    const files = await buildHandoffFiles([makeEntry("a.png", "blob:a")]);
    expect(files[0].file.name).toBe("a.png");
  });

  it("drops only the results that failed to load", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          blob: () => Promise.resolve(new Blob(["one"], { type: "image/png" })),
        })
        .mockResolvedValueOnce({ ok: false, status: 404, blob: () => Promise.resolve(new Blob()) }),
    );

    const files = await buildHandoffFiles([
      makeEntry("a.png", "/api/v1/download/job/a.png", "a.png"),
      makeEntry("b.png", "/api/v1/download/job/b.png", "b.png"),
    ]);
    expect(files.map((item) => item.file.name)).toEqual(["a.png"]);
  });
});
