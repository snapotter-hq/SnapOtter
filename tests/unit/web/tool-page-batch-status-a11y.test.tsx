// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: vi.fn(() => false),
  fetchDecodedPreview: vi.fn(() => Promise.resolve(null)),
  revokePreviewUrl: vi.fn(),
}));

import { I18nProvider } from "@/contexts/i18n-context";
import { ToolPage } from "@/pages/tool-page";
import { useFileStore } from "@/stores/file-store";

const storageMap = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => storageMap.get(key) ?? null,
  setItem: (key: string, value: string) => storageMap.set(key, value),
  removeItem: (key: string) => storageMap.delete(key),
  clear: () => storageMap.clear(),
  key: () => null,
  get length() {
    return storageMap.size;
  },
};

function renderToolPage(path: string) {
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/:section/:toolId" element={<ToolPage />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

function png(name: string): File {
  return new File([new ArrayBuffer(64)], name, { type: "image/png" });
}

function mp3(name: string): File {
  return new File([new ArrayBuffer(64)], name, { type: "audio/mpeg" });
}

function pdf(name: string): File {
  return new File([new ArrayBuffer(64)], name, { type: "application/pdf" });
}

function liveRegionText(): string {
  return document.querySelector('[aria-live="polite"]')?.textContent ?? "";
}

/** Update one staged entry by file name. */
function setStatus(name: string, patch: { status: "processing" | "completed" | "failed" }) {
  const entry = useFileStore.getState().entries.find((e) => e.file.name === name);
  if (!entry) throw new Error(`no staged entry named ${name}`);
  useFileStore.getState().updateEntryById(entry.id, patch);
}

beforeEach(() => {
  storageMap.clear();
  vi.stubGlobal("localStorage", localStorageMock);
  let n = 0;
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => `blob:input-${n++}`,
      revokeObjectURL: () => {},
    }),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ authEnabled: false }), { status: 200 })),
    ),
  );
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  useFileStore.getState().reset();
});

afterEach(() => {
  cleanup();
  useFileStore.getState().reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ToolPage batch status for assistive tech (#5453)", () => {
  it("exposes each file's status as part of its row's accessible name", async () => {
    renderToolPage("/image/compress");
    await act(async () => {
      useFileStore.getState().setFiles([png("a.png"), png("b.png"), png("c.png")]);
    });

    await act(async () => {
      setStatus("a.png", { status: "completed" });
      setStatus("b.png", { status: "failed" });
      setStatus("c.png", { status: "processing" });
    });

    expect(screen.getByRole("button", { name: /completed a\.png/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /failed b\.png/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /processing c\.png/i })).toBeDefined();
  });

  it("gives a not-yet-processed file a waiting label once statuses are shown", async () => {
    renderToolPage("/image/compress");
    await act(async () => {
      useFileStore.getState().setFiles([png("a.png"), png("b.png")]);
    });

    await act(async () => {
      setStatus("a.png", { status: "completed" });
    });

    expect(screen.getByRole("button", { name: /waiting b\.png/i })).toBeDefined();
  });

  it("keeps the status icon decorative so it is read once, not twice", async () => {
    renderToolPage("/image/compress");
    await act(async () => {
      useFileStore.getState().setFiles([png("a.png"), png("b.png")]);
    });

    await act(async () => {
      setStatus("a.png", { status: "completed" });
    });

    const row = screen.getByRole("button", { name: /completed a\.png/i });
    expect(row.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("withholds status labels until something has actually processed", async () => {
    renderToolPage("/image/compress");
    await act(async () => {
      useFileStore.getState().setFiles([png("a.png")]);
    });

    expect(screen.queryByRole("button", { name: /waiting a\.png/i })).toBeNull();
    expect(screen.getByRole("button", { name: /^a\.png/i })).toBeDefined();
  });

  it("announces one batch summary when the run ends, not each file", async () => {
    renderToolPage("/image/compress");
    await act(async () => {
      useFileStore.getState().setFiles([png("a.png"), png("b.png"), png("c.png")]);
    });

    await act(async () => {
      setStatus("a.png", { status: "processing" });
      setStatus("b.png", { status: "processing" });
      setStatus("c.png", { status: "processing" });
    });
    expect(liveRegionText()).toBe("");

    // One file settling while the run continues stays quiet.
    await act(async () => {
      setStatus("a.png", { status: "completed" });
    });
    expect(liveRegionText()).toBe("");

    await act(async () => {
      setStatus("b.png", { status: "completed" });
      setStatus("c.png", { status: "failed" });
    });
    expect(liveRegionText()).toBe("2 of 3 done, 1 failed");
  });

  it("announces a clean batch summary when every file succeeds", async () => {
    renderToolPage("/image/compress");
    await act(async () => {
      useFileStore.getState().setFiles([png("a.png"), png("b.png")]);
    });

    await act(async () => {
      setStatus("a.png", { status: "processing" });
      setStatus("b.png", { status: "processing" });
    });
    await act(async () => {
      setStatus("a.png", { status: "completed" });
      setStatus("b.png", { status: "completed" });
    });

    expect(liveRegionText()).toBe("2 of 2 done");
  });

  it("keeps the single-file completion message media-neutral", async () => {
    renderToolPage("/image/compress");
    await act(async () => {
      useFileStore.getState().setFiles([png("clip.png")]);
    });

    await act(async () => {
      const entry = useFileStore.getState().entries[0];
      useFileStore.getState().updateEntryById(entry.id, {
        status: "completed",
        processedUrl: "blob:result",
      });
    });

    expect(liveRegionText()).toBe("Processing complete");
  });
});

describe("ToolPage batch position label for assistive tech (#5675)", () => {
  it("announces a media-neutral position for an audio batch", async () => {
    renderToolPage("/audio/convert-audio");
    await act(async () => {
      useFileStore.getState().setFiles([mp3("a.mp3"), mp3("b.mp3")]);
    });

    expect(screen.getByRole("status", { name: "File 1 of 2" })).toBeDefined();
  });

  it("announces a media-neutral position for a PDF batch", async () => {
    renderToolPage("/pdf/merge-pdf");
    await act(async () => {
      useFileStore.getState().setFiles([pdf("a.pdf"), pdf("b.pdf")]);
    });

    expect(screen.getByRole("status", { name: "File 1 of 2" })).toBeDefined();
  });

  it("keeps the visible pill as a bare position and only the name says file", async () => {
    renderToolPage("/audio/convert-audio");
    await act(async () => {
      useFileStore.getState().setFiles([mp3("a.mp3"), mp3("b.mp3")]);
    });

    const pill = screen.getByRole("status", { name: "File 1 of 2" });
    expect(pill.textContent).toBe("1 / 2");
  });
});
