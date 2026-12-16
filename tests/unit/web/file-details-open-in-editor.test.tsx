// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastError = vi.hoisted(() => vi.fn());
const mobileState = vi.hoisted(() => ({ value: false }));
const storage = vi.hoisted(() => new Map<string, string>());

// By path: a bare "sonner" resolves differently here than in apps/web and mocks nothing (#1235).
vi.mock("../../../apps/web/node_modules/sonner/dist/index.mjs", () => ({
  toast: { error: toastError, success: vi.fn() },
}));

vi.mock("@/hooks/use-mobile", () => ({
  useMobile: () => mobileState.value,
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, apiGetFileDetails: vi.fn(), apiListFiles: vi.fn() };
});

const OPEN_IN_EDITOR_LABEL = "Open in Editor";

import { FileDetails } from "@/components/files/file-details";
import { apiGetFileDetails, type UserFileDetail } from "@/lib/api";
import { clearEditorHandoff, consumeEditorHandoff, hasEditorHandoff } from "@/lib/editor-handoff";
import { useEditorStore } from "@/stores/editor-store";
import { useFileStore } from "@/stores/file-store";
import { useFilesPageStore } from "@/stores/files-page-store";
import { stubBlobUrls } from "../../helpers/jsdom-globals.js";

function entry(originalName: string, mimeType: string): UserFileDetail {
  return {
    id: `file-${originalName}`,
    originalName,
    mimeType,
    size: 2048,
    width: 200,
    height: 150,
    version: 1,
    toolChain: [],
    createdAt: "2026-10-02T00:00:00.000Z",
    versions: [],
  };
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-path">{location.pathname}</div>;
}

function renderFileDetails(file: UserFileDetail) {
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
  return render(
    <MemoryRouter initialEntries={["/files"]}>
      <LocationProbe />
      <Routes>
        <Route path="/files" element={<FileDetails />} />
        <Route path="/editor" element={<div data-testid="editor-route" />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  stubBlobUrls();
  mobileState.value = false;
  toastError.mockReset();
  storage.clear();
  storage.set("snapotter-token", "test-token");
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
    clear: () => void storage.clear(),
  });
  clearEditorHandoff();
  useFileStore.getState().reset();
  useEditorStore.setState({ isDirty: false });
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      if (String(input).endsWith("/download")) {
        return Promise.resolve(
          new Response("png-bytes", { status: 200, headers: { "Content-Type": "image/png" } }),
        );
      }
      return Promise.resolve(new Response("", { status: 404 }));
    }),
  );
});

afterEach(() => {
  cleanup();
  storage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  clearEditorHandoff();
  useFileStore.getState().reset();
  useEditorStore.setState({ isDirty: false });
  useFilesPageStore.setState({
    files: [],
    knownFiles: new Map(),
    selectedFileId: null,
    checkedIds: new Set(),
  });
});

describe("FileDetails Open in Editor", () => {
  it("opens an openable image in /editor with the downloaded File handoff and auth headers (#6308)", async () => {
    const file = entry("photo.png", "image/png");
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (String(input).endsWith("/download")) {
          return Promise.resolve({
            ok: true,
            status: 200,
            blob: () => Promise.resolve(new Blob(["png-bytes"], { type: "image/png" })),
          } as Response);
        }
        return Promise.resolve(new Response("", { status: 404 }));
      }),
    );
    renderFileDetails(file);

    const button = await screen.findByRole("button", { name: OPEN_IN_EDITOR_LABEL });
    fireEvent.click(button);

    await waitFor(() => {
      expect(screen.getByTestId("location-path")).toHaveTextContent("/editor");
    });

    const handoff = consumeEditorHandoff();
    expect(handoff).not.toBeNull();
    expect(handoff?.file.name).toBe("photo.png");
    expect(handoff?.file.type).toBe("image/png");
    expect(await handoff?.file.text()).toBe("png-bytes");
    // Unset so EditorPage asks before replacing unsaved edits.
    expect(handoff?.replaceConfirmed).toBeUndefined();

    const downloadCall = vi
      .mocked(fetch)
      .mock.calls.find(([input]) => String(input).endsWith(`/${file.id}/download`));
    expect(downloadCall).toBeDefined();
    const init = downloadCall?.[1] as RequestInit | undefined;
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-token");
  });

  it("leaves dirty-replacement confirmation to EditorPage when the editor has unsaved edits (#6308)", async () => {
    useEditorStore.setState({ isDirty: true, sourceImageUrl: "blob:existing-doc" });
    renderFileDetails(entry("photo.png", "image/png"));

    fireEvent.click(await screen.findByRole("button", { name: OPEN_IN_EDITOR_LABEL }));

    await waitFor(() => {
      expect(screen.getByTestId("location-path")).toHaveTextContent("/editor");
    });
    const handoff = consumeEditorHandoff();
    expect(handoff?.file.name).toBe("photo.png");
    expect(handoff?.replaceConfirmed).toBeUndefined();
  });

  it("hides Open in Editor on mobile even for openable images (#6308)", async () => {
    mobileState.value = true;
    renderFileDetails(entry("photo.png", "image/png"));

    expect(await screen.findByRole("button", { name: en.files.openFile })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: OPEN_IN_EDITOR_LABEL })).toBeNull();
  });

  it.each([
    ["layered.psd", "image/vnd.adobe.photoshop"],
    ["photo.heic", "image/heic"],
    ["logo.svg", "image/svg+xml"],
    ["scan.tif", "image/tiff"],
  ])("offers Open in Editor for editor-openable image %s (#6308)", async (name, mime) => {
    renderFileDetails(entry(name, mime));
    expect(await screen.findByRole("button", { name: OPEN_IN_EDITOR_LABEL })).toBeInTheDocument();
  });

  it.each([
    ["notes.txt", "text/plain"],
    ["report.pdf", "application/pdf"],
    ["report.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["clip.mp4", "video/mp4"],
    ["voice.mp3", "audio/mpeg"],
    ["archive.zip", "application/zip"],
  ])("hides Open in Editor for non-openable %s (#6308)", async (name, mime) => {
    renderFileDetails(entry(name, mime));
    expect(await screen.findByRole("button", { name: en.files.openFile })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: OPEN_IN_EDITOR_LABEL })).toBeNull();
  });

  it("reports a failed download and stays on /files (#6308)", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const file = entry("photo.png", "image/png");
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (String(input).endsWith("/download")) {
          return Promise.resolve(new Response("Gone", { status: 410 }));
        }
        return Promise.resolve(new Response("", { status: 404 }));
      }),
    );
    renderFileDetails(file);

    fireEvent.click(await screen.findByRole("button", { name: OPEN_IN_EDITOR_LABEL }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(en.files.details.openInEditorFailed),
    );
    expect(screen.getByTestId("location-path")).toHaveTextContent("/files");
    expect(hasEditorHandoff()).toBe(false);
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("ignores an in-flight download after switching files (#6308)", async () => {
    const beaver = entry("beaver.png", "image/png");
    const otter = entry("otter.png", "image/png");
    let resolveDownload!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (String(input).endsWith("/download")) {
          return new Promise<Response>((res) => {
            resolveDownload = res;
          });
        }
        return Promise.resolve(new Response("", { status: 404 }));
      }),
    );
    renderFileDetails(beaver);

    fireEvent.click(await screen.findByRole("button", { name: OPEN_IN_EDITOR_LABEL }));
    expect(screen.getByRole("button", { name: OPEN_IN_EDITOR_LABEL })).toBeDisabled();
    expect(screen.getByRole("button", { name: en.files.openFile })).toBeDisabled();

    vi.mocked(apiGetFileDetails).mockResolvedValue(otter);
    await act(async () => {
      useFilesPageStore.getState().selectFile(otter.id);
    });
    expect(await screen.findByText("otter.png")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: OPEN_IN_EDITOR_LABEL })).toBeEnabled();

    await act(async () => {
      resolveDownload(new Response("beaver-bytes", { status: 200 }));
    });
    expect(screen.getByTestId("location-path")).toHaveTextContent("/files");
    expect(hasEditorHandoff()).toBe(false);
  });
});
