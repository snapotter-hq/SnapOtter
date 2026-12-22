// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => new Map<string, string>());

vi.mock("@/hooks/use-mobile", () => ({ useMobile: () => false }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn(), getDistinctId: () => null }));
vi.mock("@/components/feedback/tool-feedback-prompt", () => ({
  ToolFeedbackPrompt: () => null,
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, apiGetFileDetails: vi.fn(), apiListFiles: vi.fn() };
});

import { ReviewPanel } from "@/components/common/review-panel";
import { FileDetails } from "@/components/files/file-details";
import { apiGetFileDetails, type UserFileDetail } from "@/lib/api";
import { clearPdfEditorHandoff, consumePdfEditorHandoff } from "@/lib/pdf-editor/handoff";
import { useFileStore } from "@/stores/file-store";
import { useFilesPageStore } from "@/stores/files-page-store";
import { useSaveToFilesStore } from "@/stores/save-to-files-store";
import { stubBlobUrls } from "../../helpers/jsdom-globals.js";

function pdfResponse() {
  return {
    ok: true,
    status: 200,
    blob: () => Promise.resolve(new Blob(["%PDF-1.7"], { type: "application/pdf" })),
  } as Response;
}

beforeEach(() => {
  stubBlobUrls();
  storage.clear();
  storage.set("snapotter-token", "test-token");
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
    clear: () => void storage.clear(),
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(pdfResponse())),
  );
  clearPdfEditorHandoff();
  useFileStore.getState().reset();
  useSaveToFilesStore.getState().reset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  clearPdfEditorHandoff();
  useFileStore.getState().reset();
  useFilesPageStore.setState({
    files: [],
    knownFiles: new Map(),
    selectedFileId: null,
    checkedIds: new Set(),
  });
});

describe("PDF editor entry points set the analytics source", () => {
  it("files library hands off with source files", async () => {
    const file: UserFileDetail = {
      id: "file-1",
      originalName: "report.pdf",
      mimeType: "application/pdf",
      size: 2048,
      width: 0,
      height: 0,
      version: 1,
      toolChain: [],
      createdAt: "2026-10-02T00:00:00.000Z",
      versions: [],
    };
    vi.mocked(apiGetFileDetails).mockResolvedValue(file);
    useFilesPageStore.setState({
      files: [file],
      knownFiles: new Map([[file.id, file]]),
      selectedFileId: file.id,
      checkedIds: new Set(),
      activeTab: "recent",
      searchQuery: "",
      total: 1,
      loading: false,
      error: null,
    });
    render(
      <MemoryRouter initialEntries={["/files"]}>
        <Routes>
          <Route path="/files" element={<FileDetails />} />
          <Route path="/pdf-editor" element={<div data-testid="pdf-route" />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByTestId("open-in-pdf-editor"));
    await screen.findByTestId("pdf-route");

    const handoff = consumePdfEditorHandoff();
    expect(handoff?.fileId).toBe("file-1");
    expect(handoff?.source).toBe("files");
  });

  it("result panel hands off with source result", async () => {
    useFileStore.getState().setFiles([new File(["x"], "a.pdf", { type: "application/pdf" })]);
    useFileStore.getState().updateEntry(0, { processedUrl: "blob:result" });
    render(
      <MemoryRouter initialEntries={["/tool"]}>
        <Routes>
          <Route
            path="/tool"
            element={
              <ReviewPanel
                filename="a-compressed.pdf"
                fileSize={100}
                fileType="application/pdf"
                originalSize={200}
                downloadUrl="blob:result"
                onUndo={() => {}}
                onStartOver={() => {}}
                currentToolId="compress-pdf"
              />
            }
          />
          <Route path="/pdf-editor" element={<div data-testid="pdf-route" />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByTestId("open-in-pdf-editor"));
    await waitFor(() => expect(screen.getByTestId("pdf-route")).toBeInTheDocument());

    const handoff = consumePdfEditorHandoff();
    expect(handoff?.file.name).toBe("a-compressed.pdf");
    expect(handoff?.source).toBe("result");
  });
});
