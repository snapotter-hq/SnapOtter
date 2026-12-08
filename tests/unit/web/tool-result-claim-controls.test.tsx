// @vitest-environment jsdom
import { TOOLS, toolSection } from "@snapotter/shared";
import { act, cleanup, fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: vi.fn(() => false),
  fetchDecodedPreview: vi.fn(() => Promise.resolve(null)),
  revokePreviewUrl: vi.fn(),
}));

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

// Bypass the persist middleware so the editor store starts clean per test.
vi.mock("zustand/middleware", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, persist: (config: unknown) => config };
});

// jsdom has no clipboard and no execCommand, so the real copyToClipboard always
// reports failure. Drivable here, because whether the copy worked is what
// decides whether anything is claimed.
const clipboard = vi.hoisted(() => ({ ok: true }));
vi.mock("@/lib/utils", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, copyToClipboard: vi.fn(async () => clipboard.ok) };
});

import { CollageSettings } from "@/components/tools/collage-settings";
import { FindDuplicatesSettings } from "@/components/tools/find-duplicates-settings";
import { HtmlToImageResults } from "@/components/tools/html-to-image-results";
import { ImageToBase64Results } from "@/components/tools/image-to-base64-results";
import { MemeGeneratorSettings } from "@/components/tools/meme-generator-settings";
import { PassportPhotoSettings } from "@/components/tools/passport-photo-settings";
import { PdfToImagePreview } from "@/components/tools/pdf-to-image-preview";
import { PdfToImageSettings } from "@/components/tools/pdf-to-image-settings";
import { SplitSettings } from "@/components/tools/split-settings";
import { I18nProvider } from "@/contexts/i18n-context";
import { useWorkInFlight } from "@/hooks/use-work-in-flight";
import { useBase64Store } from "@/stores/base64-store";
import { useCollageStore } from "@/stores/collage-store";
import { useDuplicateStore } from "@/stores/duplicate-store";
import { useFileStore } from "@/stores/file-store";
import { useHtmlToImageStore } from "@/stores/html-to-image-store";
import { useMemeStore } from "@/stores/meme-store";
import { usePassportPhotoStore } from "@/stores/passport-photo-store";
import { usePdfToImageStore } from "@/stores/pdf-to-image-store";
import { useSplitStore } from "@/stores/split-store";
import {
  collageResultKey,
  duplicateResultKey,
  htmlToImageResultKey,
  memeResultKey,
  passportPhotoResultKey,
  useToolResultClaims,
} from "@/stores/tool-result-claims";

/**
 * The download controls themselves, driven through a real click.
 *
 * The hook tests seed a store and call the claim by hand, which pins the rule
 * but not the wiring: a control that claims the wrong thing, or the wrong
 * control claiming at all, passes there. These render the panel the user sees,
 * click what the user clicks, and ask the guard what it would say next.
 *
 * The split that matters is per-item against whole-result. One tile or one page
 * claims only itself, so the guard keeps warning until every one of them has
 * been taken (#1127). The zip claims the whole run at once, because the zip
 * really does contain all of them.
 */

/** The route the app serves this tool at, which is what the guard scopes on. */
function routeFor(toolId: string): string {
  const tool = TOOLS.find((t) => t.id === toolId);
  if (!tool) throw new Error(`No tool "${toolId}" in the shared catalog`);
  return `/${toolSection(tool)}/${tool.id}`;
}

function workAt(path: string) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
  );
  return renderHook(() => useWorkInFlight(), { wrapper }).result.current;
}

function renderPanel(ui: ReactNode) {
  return render(<I18nProvider>{ui}</I18nProvider>);
}

const PDF_PAGES = [
  { page: 1, downloadUrl: "/api/v1/download/job-1/page-1.png", size: 1024 },
  { page: 2, downloadUrl: "/api/v1/download/job-1/page-2.png", size: 2048 },
];

const TILES = [
  { row: 0, col: 0, label: "1", width: 10, height: 10, blobUrl: "blob:tile-1" },
  { row: 0, col: 1, label: "2", width: 10, height: 10, blobUrl: "blob:tile-2" },
];

function base64Result(filename: string, entryId: string) {
  return {
    entryId,
    filename,
    mimeType: "image/png",
    width: 1,
    height: 1,
    originalSize: 10,
    encodedSize: 14,
    overheadPercent: 40,
    base64: "aGk=",
    dataUri: "data:image/png;base64,aGk=",
  };
}

/** jsdom cannot navigate, and a download anchor would try to. */
function swallowNavigation(event: MouseEvent) {
  event.preventDefault();
}

beforeEach(() => {
  clipboard.ok = true;
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => "blob:fake",
      revokeObjectURL: () => {},
    }),
  );
  // This jsdom has a localStorage object with no methods on it, and
  // I18nProvider reads the stored locale on mount.
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
    clear: () => stored.clear(),
  });
  document.addEventListener("click", swallowNavigation);
  useFileStore.getState().reset();
  useToolResultClaims.getState().reset();
  useSplitStore.getState().reset();
  usePdfToImageStore.getState().reset();
  useBase64Store.getState().reset();
  useCollageStore.getState().reset();
  useDuplicateStore.getState().reset();
  useHtmlToImageStore.getState().reset();
  useMemeStore.getState().reset();
  usePassportPhotoStore.getState().reset();
});

afterEach(() => {
  document.removeEventListener("click", swallowNavigation);
  cleanup();
  vi.unstubAllGlobals();
});

describe("split download controls", () => {
  const ROUTE = routeFor("split");

  function renderWithTiles(fileCount = 1) {
    useFileStore
      .getState()
      .setFiles(
        Array.from(
          { length: fileCount },
          (_, i) => new File(["x"], `photo-${i}.png`, { type: "image/png" }),
        ),
      );
    const view = renderPanel(<SplitSettings />);
    // The mount effect clears tiles with the file set, so the run lands after
    // the panel is up, which is the order it happens in the app too.
    act(() => {
      useSplitStore.setState({
        tiles: TILES,
        runFileCount: fileCount,
        zipBlobUrl: "blob:tiles.zip",
      });
    });
    return view;
  }

  it("keeps warning after one tile is downloaded", () => {
    const { getByTitle } = renderWithTiles();

    fireEvent.click(getByTitle("Download tile 1"));

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });
  });

  it("goes quiet once every tile is downloaded one at a time", () => {
    const { getByTitle } = renderWithTiles();

    fireEvent.click(getByTitle("Download tile 1"));
    fireEvent.click(getByTitle("Download tile 2"));

    expect(workAt(ROUTE)).toBeNull();
  });

  // The panel previews the first file's tiles only, while the zip carries every
  // file's. Taking each tile on screen still leaves the other files' tiles
  // untaken, so the tiles on screen are not the set here.
  it("keeps warning when every tile on screen is downloaded from a multi-file run", () => {
    const { getByTitle } = renderWithTiles(2);

    fireEvent.click(getByTitle("Download tile 1"));
    fireEvent.click(getByTitle("Download tile 2"));

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });
  });

  it("warns again on a second run after every tile of the first was taken", () => {
    const { getByTitle } = renderWithTiles();
    fireEvent.click(getByTitle("Download tile 1"));
    fireEvent.click(getByTitle("Download tile 2"));

    // Same content, fresh objects: that is what a rerun of the same grid lands.
    act(() => {
      useSplitStore.setState({ tiles: TILES.map((t) => ({ ...t })) });
    });

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });
  });

  it("goes quiet once the zip of every tile is downloaded", () => {
    const { getByText } = renderWithTiles();

    fireEvent.click(getByText("Download All as ZIP"));

    expect(workAt(ROUTE)).toBeNull();
  });

  it("goes quiet once the zip of a multi-file run is downloaded", () => {
    const { getByText } = renderWithTiles(2);

    fireEvent.click(getByText("Download All as ZIP"));

    expect(workAt(ROUTE)).toBeNull();
  });

  /**
   * The run itself, not a seeded store: the file count has to be the one the run
   * split, recorded with its tiles. The file store's live count drifts from it
   * whenever the file set changes with the panel unmounted (a closed mobile
   * sheet), because the effect that clears the tiles lives in the panel.
   */
  describe("a real run", () => {
    /**
     * What the split route answers per file: a zip of photo_r0_c0.png and
     * photo_r0_c1.png, one byte each, stored. Built once with Python's zipfile;
     * jszip belongs to apps/web and does not resolve from here.
     */
    const TWO_TILE_ZIP =
      "UEsDBBQAAAAAAPlpPl0b3wWlAQAAAAEAAAAPAAAAcGhvdG9fcjBfYzAucG5nAVBLAwQUAAAAAAD5aT5doY4MPAEAAAABAAAADwAAAHBob3RvX3IwX2MxLnBuZwJQSwECFAMUAAAAAAD5aT5dG98FpQEAAAABAAAADwAAAAAAAAAAAAAAgAEAAAAAcGhvdG9fcjBfYzAucG5nUEsBAhQDFAAAAAAA+Wk+XaGODDwBAAAAAQAAAA8AAAAAAAAAAAAAAIABLgAAAHBob3RvX3IwX2MxLnBuZ1BLBQYAAAAAAgACAHoAAABcAAAAAAA=";

    async function runSplit(fileCount: number) {
      const bytes = Uint8Array.from(atob(TWO_TILE_ZIP), (c) => c.charCodeAt(0));
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: true, blob: async () => new Blob([bytes as BlobPart]) })),
      );
      const view = renderWithTiles(fileCount);
      act(() => {
        useSplitStore.setState({ tiles: [], zipBlobUrl: null });
      });
      fireEvent.click(view.getByTestId("split-submit"));
      await waitFor(() => expect(useSplitStore.getState().tiles).toHaveLength(2));
      return view;
    }

    it("goes quiet once every tile of a one-file run is downloaded", async () => {
      const { getByTitle } = await runSplit(1);

      fireEvent.click(getByTitle("Download tile 1"));
      fireEvent.click(getByTitle("Download tile 2"));

      expect(workAt(ROUTE)).toBeNull();
    });

    it("keeps warning on a two-file run after the file set drops to one behind its back", async () => {
      const { getByTitle, unmount } = await runSplit(2);
      fireEvent.click(getByTitle("Download tile 1"));
      fireEvent.click(getByTitle("Download tile 2"));

      // The mobile sheet closes, and a single pasted file replaces the set.
      unmount();
      useFileStore.getState().setFiles([new File(["c"], "c.png", { type: "image/png" })]);

      expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });
    });
  });

  // The claim has to be the same key the guard reads, not merely some key.
  // Claiming anything at all would pass the test above if the guard compared
  // presence instead of identity.
  it("claims the tiles the guard is looking at", () => {
    const { getByText } = renderWithTiles();

    fireEvent.click(getByText("Download All as ZIP"));

    const [claim] = useToolResultClaims.getState().claimed.split;
    expect(claim).toBeInstanceOf(WeakRef);
    expect((claim as WeakRef<object>).deref()).toBe(useSplitStore.getState().tiles);
  });

  describe("the busy flag reset timer", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("leaves no timer running once the panel unmounts", () => {
      vi.useFakeTimers();
      const { getByTitle, unmount } = renderWithTiles();

      fireEvent.click(getByTitle("Download tile 1"));
      // jsdom queues a 0 ms timer of its own for the anchor click. Let it run,
      // so only the panel's 500 ms reset is left to count.
      act(() => {
        vi.advanceTimersByTime(0);
      });
      unmount();

      expect(vi.getTimerCount()).toBe(0);
    });

    it("does not let the first tile's timer cut the second tile's busy flag short", () => {
      vi.useFakeTimers();
      const { getByTitle } = renderWithTiles();
      const bounces = (title: string) =>
        getByTitle(title).querySelector("svg")?.getAttribute("class")?.includes("animate-bounce");

      fireEvent.click(getByTitle("Download tile 1"));
      act(() => {
        vi.advanceTimersByTime(300);
      });
      fireEvent.click(getByTitle("Download tile 2"));
      // 600 ms after the first click, 300 ms after the second.
      act(() => {
        vi.advanceTimersByTime(300);
      });

      expect(bounces("Download tile 2")).toBe(true);
    });
  });

  it("warns again on the tiles a second run produces", () => {
    const { getByText } = renderWithTiles();
    fireEvent.click(getByText("Download All as ZIP"));

    act(() => {
      useSplitStore.setState({ tiles: [TILES[0]], zipBlobUrl: "blob:tiles-rerun.zip" });
    });

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });
  });
});

describe("pdf-to-image download controls", () => {
  const ROUTE = routeFor("pdf-to-image");

  function seedConverted() {
    usePdfToImageStore.setState({
      file: new File(["%PDF"], "doc.pdf", { type: "application/pdf" }),
      pageCount: 2,
      results: PDF_PAGES,
      zipUrl: "/api/v1/download/job-1/pdf-pages.zip",
      zipSize: 4096,
    });
  }

  it("keeps warning after one page is downloaded", () => {
    seedConverted();
    const { container } = renderPanel(<PdfToImagePreview />);

    const page = container.querySelector('a[download="page-1.png"]');
    expect(page).not.toBeNull();
    fireEvent.click(page as Element);

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });
  });

  it("goes quiet once every page is downloaded one at a time", () => {
    seedConverted();
    const { container } = renderPanel(<PdfToImagePreview />);

    for (const name of ["page-1.png", "page-2.png"]) {
      const page = container.querySelector(`a[download="${name}"]`);
      expect(page).not.toBeNull();
      fireEvent.click(page as Element);
    }

    expect(workAt(ROUTE)).toBeNull();
  });

  it("warns again on a second run after every page of the first was taken", () => {
    seedConverted();
    const { container } = renderPanel(<PdfToImagePreview />);
    for (const name of ["page-1.png", "page-2.png"]) {
      fireEvent.click(container.querySelector(`a[download="${name}"]`) as Element);
    }

    act(() => {
      usePdfToImageStore.setState({ results: PDF_PAGES.map((p) => ({ ...p })) });
    });

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });
  });

  it("goes quiet once the zip of every page is downloaded", () => {
    seedConverted();
    const { getByTestId } = renderPanel(<PdfToImageSettings />);

    fireEvent.click(getByTestId("pdf-to-image-download"));

    expect(workAt(ROUTE)).toBeNull();
  });

  it("claims the pages the guard is looking at", () => {
    seedConverted();
    const { getByTestId } = renderPanel(<PdfToImageSettings />);

    fireEvent.click(getByTestId("pdf-to-image-download"));

    const [claim] = useToolResultClaims.getState().claimed["pdf-to-image"];
    expect((claim as WeakRef<object>).deref()).toBe(usePdfToImageStore.getState().results);
  });

  it("warns again on the pages a second run produces", () => {
    seedConverted();
    const { getByTestId } = renderPanel(<PdfToImageSettings />);
    fireEvent.click(getByTestId("pdf-to-image-download"));

    usePdfToImageStore.setState({
      results: [{ page: 1, downloadUrl: "/api/v1/download/job-2/page-1.png", size: 512 }],
      zipUrl: "/api/v1/download/job-2/pdf-pages.zip",
    });

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });
  });
});

describe("image-to-base64 download controls", () => {
  const ROUTE = routeFor("image-to-base64");

  function seedEncoded() {
    useFileStore
      .getState()
      .setFiles([
        new File(["a"], "a.png", { type: "image/png" }),
        new File(["b"], "b.png", { type: "image/png" }),
      ]);
    const [a, b] = useFileStore.getState().entries;
    useBase64Store.setState({
      results: [base64Result("a.png", a.id), base64Result("b.png", b.id)],
    });
  }

  // Pasted screenshots are all "image.png", so two files sharing a name is
  // ordinary. Each entry has to show its own text, not the first match (#1701).
  describe("two files with the same name", () => {
    function seedSameName() {
      useFileStore
        .getState()
        .setFiles([
          new File(["a"], "image.png", { type: "image/png" }),
          new File(["b"], "image.png", { type: "image/png" }),
        ]);
      const [first, second] = useFileStore.getState().entries;
      useBase64Store.setState({
        results: [
          { ...base64Result("image.png", first.id), dataUri: "data:image/png;base64,Zmlyc3Q=" },
          { ...base64Result("image.png", second.id), dataUri: "data:image/png;base64,c2Vjb25k" },
        ],
      });
    }

    it("shows the second file's text when the second entry is selected", () => {
      seedSameName();
      const { queryByText } = renderPanel(<ImageToBase64Results />);
      expect(queryByText("data:image/png;base64,Zmlyc3Q=")).not.toBeNull();

      act(() => {
        useFileStore.getState().setSelectedIndex(1);
      });

      expect(queryByText("data:image/png;base64,c2Vjb25k")).not.toBeNull();
      expect(queryByText("data:image/png;base64,Zmlyc3Q=")).toBeNull();
    });

    it("goes quiet once both are saved one at a time", () => {
      seedSameName();
      const { getByText } = renderPanel(<ImageToBase64Results />);

      fireEvent.click(getByText("Download .txt"));
      act(() => {
        useFileStore.getState().setSelectedIndex(1);
      });
      fireEvent.click(getByText("Download .txt"));

      expect(workAt(ROUTE)).toBeNull();
    });

    it("shows a failure against the entry that failed, not its namesake", () => {
      useFileStore
        .getState()
        .setFiles([
          new File(["a"], "image.png", { type: "image/png" }),
          new File(["b"], "image.png", { type: "image/png" }),
        ]);
      const [first, second] = useFileStore.getState().entries;
      useBase64Store.setState({
        results: [base64Result("image.png", first.id)],
        errors: [{ entryId: second.id, filename: "image.png", error: "Decode exploded" }],
      });
      const { queryByText } = renderPanel(<ImageToBase64Results />);

      expect(queryByText("Decode exploded")).toBeNull();

      act(() => {
        useFileStore.getState().setSelectedIndex(1);
      });

      expect(queryByText("Decode exploded")).not.toBeNull();
    });
  });

  describe("when the file list changes after encoding (#1718)", () => {
    it("goes quiet once a removed file is gone and the remaining file is taken", () => {
      seedEncoded();
      const { getByText } = renderPanel(<ImageToBase64Results />);

      act(() => {
        useFileStore.getState().removeFile(1);
      });
      expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });

      fireEvent.click(getByText("Download .txt"));

      expect(workAt(ROUTE)).toBeNull();
    });

    it("goes quiet as soon as the only untaken file is removed", () => {
      seedEncoded();
      const { getByText } = renderPanel(<ImageToBase64Results />);

      fireEvent.click(getByText("Download .txt"));
      expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });

      act(() => {
        useFileStore.getState().removeFile(1);
      });

      expect(workAt(ROUTE)).toBeNull();
    });

    it("stays quiet after Download All when one of the encoded files is later removed", () => {
      seedEncoded();
      const { getByText } = renderPanel(<ImageToBase64Results />);

      fireEvent.click(getByText("Download All as Text"));
      expect(workAt(ROUTE)).toBeNull();

      act(() => {
        useFileStore.getState().removeFile(1);
      });

      expect(useBase64Store.getState().results).toHaveLength(1);
      expect(workAt(ROUTE)).toBeNull();
    });

    it("drops a removed file's result and error from the batch summary", () => {
      useFileStore
        .getState()
        .setFiles([
          new File(["a"], "a.png", { type: "image/png" }),
          new File(["b"], "b.png", { type: "image/png" }),
          new File(["c"], "c.png", { type: "image/png" }),
        ]);
      const [a, b, c] = useFileStore.getState().entries;
      useBase64Store.setState({
        results: [base64Result("a.png", a.id), base64Result("b.png", b.id)],
        errors: [{ entryId: c.id, filename: "c.png", error: "Bad file" }],
      });
      const { queryByText } = renderPanel(<ImageToBase64Results />);
      expect(queryByText("2 of 3 converted - 1 failed")).not.toBeNull();

      act(() => {
        useFileStore.getState().removeFile(2);
      });

      expect(useBase64Store.getState().errors).toEqual([]);
      expect(queryByText("2 of 2 converted")).not.toBeNull();
    });

    it("clears the previous run's results when a new file is added", () => {
      seedEncoded();
      const { queryByText } = renderPanel(<ImageToBase64Results />);

      act(() => {
        useFileStore.getState().addFiles([new File(["c"], "c.png", { type: "image/png" })]);
        useFileStore.getState().setSelectedIndex(2);
      });

      expect(useBase64Store.getState().results).toEqual([]);
      expect(queryByText(/No result for this file/)).toBeNull();
      expect(workAt(ROUTE)).toBeNull();
    });

    it("clears the previous run's results when the file set is replaced", () => {
      seedEncoded();
      const { queryByText } = renderPanel(<ImageToBase64Results />);

      act(() => {
        useFileStore.getState().setFiles([new File(["fresh"], "image.png", { type: "image/png" })]);
      });

      expect(useBase64Store.getState().results).toEqual([]);
      expect(queryByText(/No result for this file/)).toBeNull();
      expect(workAt(ROUTE)).toBeNull();
    });

    it("preserves encoded results when the existing files are reordered", () => {
      seedEncoded();
      const before = useBase64Store.getState().results;

      act(() => {
        useFileStore.getState().reorderFiles(0, 1);
      });

      expect(useBase64Store.getState().results).toBe(before);
    });
  });

  // With two results, taking one leaves the other, and the guard has to keep
  // saying so.
  it("keeps warning after one file's text is saved out of two", () => {
    seedEncoded();
    const { getByText } = renderPanel(<ImageToBase64Results />);

    fireEvent.click(getByText("Download .txt"));

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });
  });

  it("goes quiet once every file's text is saved one at a time", () => {
    seedEncoded();
    const { getByText } = renderPanel(<ImageToBase64Results />);

    fireEvent.click(getByText("Download .txt"));
    act(() => {
      useFileStore.getState().setSelectedIndex(1);
    });
    fireEvent.click(getByText("Download .txt"));

    expect(workAt(ROUTE)).toBeNull();
  });

  it("goes quiet once one file is saved and the other copied", async () => {
    seedEncoded();
    const { getByText } = renderPanel(<ImageToBase64Results />);

    fireEvent.click(getByText("Download .txt"));
    act(() => {
      useFileStore.getState().setSelectedIndex(1);
    });
    await act(async () => {
      fireEvent.click(getByText("Copy to Clipboard"));
    });

    expect(workAt(ROUTE)).toBeNull();
  });

  // One encoded file is the whole set, and the copy-all bar does not render at
  // all in that state, so the per-file controls are the only way to take it.
  // Taking every file one at a time covers it with no special case.
  describe("a run that encoded one file", () => {
    function seedOne() {
      useFileStore.getState().setFiles([new File(["a"], "a.png", { type: "image/png" })]);
      useBase64Store.setState({
        results: [base64Result("a.png", useFileStore.getState().entries[0].id)],
      });
    }

    it("goes quiet once that file's text is saved", () => {
      seedOne();
      const { getByText } = renderPanel(<ImageToBase64Results />);

      fireEvent.click(getByText("Download .txt"));

      expect(workAt(ROUTE)).toBeNull();
    });

    it("goes quiet once that file's text is copied", async () => {
      seedOne();
      const { getByText } = renderPanel(<ImageToBase64Results />);

      await act(async () => {
        fireEvent.click(getByText("Copy to Clipboard"));
      });

      expect(workAt(ROUTE)).toBeNull();
    });

    // The claim rides on the copy working. A clipboard that refused hands the
    // user nothing, and the guard has to keep saying so.
    it("keeps warning when the copy failed", async () => {
      clipboard.ok = false;
      seedOne();
      const { getByText } = renderPanel(<ImageToBase64Results />);

      await act(async () => {
        fireEvent.click(getByText("Copy to Clipboard"));
      });

      expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });
    });

    it("claims the file the guard is looking at", () => {
      seedOne();
      const { getByText } = renderPanel(<ImageToBase64Results />);

      fireEvent.click(getByText("Download .txt"));

      const [claim] = useToolResultClaims.getState().claimed["image-to-base64"];
      expect((claim as WeakRef<object>).deref()).toBe(useBase64Store.getState().results[0]);
    });
  });

  it("goes quiet once every file's text is saved at once", () => {
    seedEncoded();
    const { getByText } = renderPanel(<ImageToBase64Results />);

    fireEvent.click(getByText("Download All as Text"));

    expect(workAt(ROUTE)).toBeNull();
  });

  it("claims the results the guard is looking at", () => {
    seedEncoded();
    const { getByText } = renderPanel(<ImageToBase64Results />);

    fireEvent.click(getByText("Download All as Text"));

    const [claim] = useToolResultClaims.getState().claimed["image-to-base64"];
    expect((claim as WeakRef<object>).deref()).toBe(useBase64Store.getState().results);
  });

  it("warns again on a second run after every file of the first was taken", () => {
    seedEncoded();
    const { getByText } = renderPanel(<ImageToBase64Results />);
    fireEvent.click(getByText("Download .txt"));
    act(() => {
      useFileStore.getState().setSelectedIndex(1);
    });
    fireEvent.click(getByText("Download .txt"));

    // Same images encoded again: identical text, fresh objects.
    act(() => {
      useBase64Store.setState({
        results: useBase64Store.getState().results.map((r) => ({ ...r })),
      });
    });

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });
  });

  it("warns again on the results a second run produces", () => {
    seedEncoded();
    const { getByText } = renderPanel(<ImageToBase64Results />);
    fireEvent.click(getByText("Download All as Text"));

    const [a, b] = useFileStore.getState().entries;
    useBase64Store.setState({
      results: [base64Result("a.png", a.id), base64Result("b.png", b.id)],
    });

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });
  });
});

describe("collage download controls", () => {
  const ROUTE = routeFor("collage");
  const RESULT_URL = "/api/v1/download/job-1/collage.png";

  it("claims the collage url the guard is looking at", () => {
    useCollageStore.setState({ images: [], phase: "result", resultUrl: RESULT_URL });
    const { getByTestId } = renderPanel(<CollageSettings />);

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });

    fireEvent.click(getByTestId("collage-download"));

    expect(workAt(ROUTE)).toBeNull();
    expect(useToolResultClaims.getState().claimed.collage).toEqual([collageResultKey(RESULT_URL)]);
  });
});

describe("html-to-image download controls", () => {
  const ROUTE = routeFor("html-to-image");
  const RESULT_URL = "/api/v1/download/job-2/screenshot.png";

  it("claims the screenshot url the guard is looking at", () => {
    useHtmlToImageStore.setState({ resultUrl: RESULT_URL, capturing: false });
    const { getByRole } = renderPanel(<HtmlToImageResults />);

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });

    fireEvent.click(getByRole("button", { name: /download/i }));

    expect(workAt(ROUTE)).toBeNull();
    expect(useToolResultClaims.getState().claimed["html-to-image"]).toEqual([
      htmlToImageResultKey(RESULT_URL),
    ]);
  });
});

describe("meme-generator download controls", () => {
  const ROUTE = routeFor("meme-generator");
  const RESULT_URL = "/api/v1/download/job-3/meme.png";

  it("claims the meme url the guard is looking at", () => {
    useMemeStore.setState({ phase: "result", resultUrl: RESULT_URL });
    const { getByTestId } = renderPanel(<MemeGeneratorSettings />);

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });

    fireEvent.click(getByTestId("sidebar-download-meme"));

    expect(workAt(ROUTE)).toBeNull();
    expect(useToolResultClaims.getState().claimed["meme-generator"]).toEqual([
      memeResultKey(RESULT_URL),
    ]);
  });
});

describe("find-duplicates download controls", () => {
  const ROUTE = routeFor("find-duplicates");

  /**
   * The report a scan lands. A factory, not a constant, so a second test would
   * not share an object the claim map is keyed on.
   */
  function makeResult() {
    return {
      totalImages: 2,
      uniqueImages: 1,
      spaceSaveable: 100,
      duplicateGroups: [
        {
          groupId: 1,
          files: [
            {
              filename: "dup1.png",
              similarity: 100,
              width: 10,
              height: 10,
              fileSize: 100,
              format: "png",
              isBest: true,
              thumbnail: null,
            },
            {
              filename: "dup2.png",
              similarity: 100,
              width: 10,
              height: 10,
              fileSize: 100,
              format: "png",
              isBest: false,
              thumbnail: null,
            },
          ],
        },
      ],
    };
  }

  function renderWithResults() {
    useFileStore
      .getState()
      .setFiles([
        new File(["a"], "dup1.png", { type: "image/png" }),
        new File(["b"], "dup2.png", { type: "image/png" }),
      ]);
    const view = renderPanel(<FindDuplicatesSettings />);
    // The mount effect clears the store with the file set, so the scan lands
    // after the panel is up, which is the order it happens in the app too.
    act(() => {
      useDuplicateStore.setState({ results: makeResult() });
    });
    return view;
  }

  it("claims the duplicate report the guard is looking at", async () => {
    const { getByRole } = renderWithResults();

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });

    // The handler imports fflate and reads every file before it claims, so the
    // click settles a few microtasks after it returns.
    fireEvent.click(getByRole("button", { name: /download grouped/i }));

    await vi.waitFor(() => {
      expect(useToolResultClaims.getState().claimed["find-duplicates"]).toHaveLength(1);
    });

    expect(workAt(ROUTE)).toBeNull();
    const [claim] = useToolResultClaims.getState().claimed["find-duplicates"];
    expect((claim as WeakRef<object>).deref()).toBe(
      duplicateResultKey(useDuplicateStore.getState().results),
    );
  });
});

describe("passport-photo download controls", () => {
  const ROUTE = routeFor("passport-photo");
  const DOWNLOAD_URL = "/api/v1/download/j-1/passport.jpg";

  function makeGenerateResult() {
    return {
      downloadUrl: DOWNLOAD_URL,
      dimensions: { width: 600, height: 600 },
      spec: { country: "US", document: "passport" },
    };
  }

  function renderGenerated(result = makeGenerateResult()) {
    const face = new File(["face"], "face.jpg", { type: "image/jpeg" });
    useFileStore.getState().setFiles([face]);
    const entryId = useFileStore.getState().entries[0].id;
    usePassportPhotoStore.setState({
      // Matches what the panel computes on mount, so its auto-analyze effect
      // leaves the seeded result alone.
      analyzedFileKey: `${entryId}:face.jpg-${face.size}-${face.lastModified}`,
      analyzeResult: {
        jobId: "j-1",
        filename: "face.jpg",
        preview: "",
        imageWidth: 800,
        imageHeight: 1000,
        landmarks: {
          leftEye: { x: 0, y: 0 },
          rightEye: { x: 0, y: 0 },
          eyeCenter: { x: 0, y: 0 },
          chin: { x: 0, y: 0 },
          forehead: { x: 0, y: 0 },
          crown: { x: 0, y: 0 },
          nose: { x: 0, y: 0 },
          faceCenterX: 0,
        },
      },
      generateResult: result,
    });
    return renderPanel(<PassportPhotoSettings />);
  }

  it("claims the generated photo the guard is looking at", () => {
    const { getByRole } = renderGenerated();

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });

    fireEvent.click(getByRole("link", { name: /download photo/i }));

    expect(workAt(ROUTE)).toBeNull();
    const [claim] = useToolResultClaims.getState().claimed["passport-photo"];
    expect((claim as WeakRef<object>).deref()).toBe(
      passportPhotoResultKey(usePassportPhotoStore.getState().generateResult),
    );
  });

  // Generate writes under the job id the upload was analyzed as, so nudging
  // the crop hands back the same url for a different photo. A key on the url
  // would leave the first claim standing over the second photo.
  it("warns again when a regeneration lands under the same url", () => {
    const { getByRole } = renderGenerated();
    fireEvent.click(getByRole("link", { name: /download photo/i }));
    expect(workAt(ROUTE)).toBeNull();

    act(() => {
      usePassportPhotoStore.setState({ generateResult: makeGenerateResult() });
    });

    expect(workAt(ROUTE)).toEqual({ kind: "unsaved", downloads: [] });
  });
});
