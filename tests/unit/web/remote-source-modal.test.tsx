// @vitest-environment jsdom

/**
 * Remote input sources in the tool dropzone (#170): the "From remote storage"
 * button only shows when the server reports a configured source, and the modal
 * browses folders, filters by what the tool accepts, and imports the picks.
 */

import "@testing-library/jest-dom/vitest";
import { en, TOOLS, type Tool } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiListRemoteSources = vi.hoisted(() => vi.fn());
const apiBrowseRemoteSource = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiListRemoteSources,
  apiBrowseRemoteSource,
}));

import { RemoteSourceModal } from "@/components/common/remote-source-modal";
import {
  remoteNameFilter,
  resetRemoteSourcesCache,
  ToolDropzone,
} from "@/components/common/tool-dropzone";
import { I18nProvider } from "@/contexts/i18n-context";
import type { RemoteEntry, RemoteSource } from "@/lib/api";

const r = en.commonUi.remoteSources;

const SOURCES: RemoteSource[] = [
  { id: "webdav", type: "webdav", name: "Team Nextcloud" },
  { id: "s3", type: "s3", name: "Team bucket" },
];

function file(path: string, size = 10): RemoteEntry {
  const name = path.split("/").pop() ?? path;
  return { name, path, type: "file", size, lastModified: null, contentType: null };
}

function dir(path: string): RemoteEntry {
  const name = path.split("/").pop() ?? path;
  return { name, path, type: "directory", size: 0, lastModified: null, contentType: null };
}

function listing(path: string, entries: RemoteEntry[]) {
  return { sourceId: "webdav", path, entries, nextCursor: null };
}

function renderModal(props: Partial<Parameters<typeof RemoteSourceModal>[0]> = {}) {
  const onImport = vi.fn();
  const onClose = vi.fn();
  render(
    <I18nProvider>
      <RemoteSourceModal
        open
        sources={SOURCES}
        multiple
        acceptsName={remoteNameFilter([".png", ".jpg"])}
        onClose={onClose}
        onImport={onImport}
        {...props}
      />
    </I18nProvider>,
  );
  return { onImport, onClose };
}

beforeEach(() => {
  resetRemoteSourcesCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (String(url).includes("broken")) return { ok: false, status: 502 };
      return { ok: true, status: 200, blob: async () => new Blob(["png"], { type: "image/png" }) };
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  apiListRemoteSources.mockReset();
  apiBrowseRemoteSource.mockReset();
});

describe("remoteNameFilter", () => {
  it("matches by extension, case-insensitively, and allows everything with no accept list", () => {
    const accepts = remoteNameFilter([".png", "JPG"]);
    expect(accepts("Otter.PNG")).toBe(true);
    expect(accepts("photo.jpg")).toBe(true);
    expect(accepts("notes.txt")).toBe(false);
    expect(accepts(".png")).toBe(false);
    expect(remoteNameFilter(undefined)("anything.bin")).toBe(true);
  });

  it("prefers the page's own file filter when one is passed", () => {
    const accepts = remoteNameFilter([".png"], (f) => f.name.endsWith(".pdf"));
    expect(accepts("a.pdf")).toBe(true);
    expect(accepts("a.png")).toBe(false);
  });
});

describe("ToolDropzone remote storage button", () => {
  const found = TOOLS.find((tool) => tool.id === "resize");
  if (!found) throw new Error("resize tool missing");
  const resize: Tool = found;

  function renderDropzone() {
    render(
      <MemoryRouter>
        <I18nProvider>
          <ToolDropzone tool={resize} onFiles={() => {}} />
        </I18nProvider>
      </MemoryRouter>,
    );
  }

  it("stays hidden when no remote source is configured", async () => {
    apiListRemoteSources.mockResolvedValue([]);
    renderDropzone();
    await waitFor(() => expect(apiListRemoteSources).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: en.toolPage.importFromRemote })).toBeNull();
  });

  it("shows the button and opens the browser when a source exists", async () => {
    apiListRemoteSources.mockResolvedValue([SOURCES[0]]);
    apiBrowseRemoteSource.mockResolvedValue(listing("", [file("otter.png")]));
    renderDropzone();
    fireEvent.click(await screen.findByRole("button", { name: en.toolPage.importFromRemote }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(r.title);
    expect(apiBrowseRemoteSource).toHaveBeenCalledWith("webdav", "", undefined);
  });
});

describe("RemoteSourceModal", () => {
  it("navigates into folders and back through the breadcrumbs", async () => {
    apiBrowseRemoteSource.mockImplementation(async (_id: string, path: string) =>
      path === "Photos"
        ? listing("Photos", [dir("Photos/Trips"), file("Photos/otter.png")])
        : listing("", [dir("Photos")]),
    );
    renderModal();
    fireEvent.click(
      await screen.findByRole("button", { name: r.openFolder.replace("{name}", "Photos") }),
    );
    expect(await screen.findByText("otter.png")).toBeInTheDocument();
    expect(apiBrowseRemoteSource).toHaveBeenLastCalledWith("webdav", "Photos", undefined);

    const crumbs = screen.getByRole("navigation", { name: r.breadcrumb });
    fireEvent.click(within(crumbs).getByRole("button", { name: "Team Nextcloud" }));
    await waitFor(() =>
      expect(apiBrowseRemoteSource).toHaveBeenLastCalledWith("webdav", "", undefined),
    );
  });

  it("hides files the tool cannot open but keeps folders", async () => {
    apiBrowseRemoteSource.mockResolvedValue(
      listing("", [dir("Docs"), file("otter.png"), file("notes.txt")]),
    );
    renderModal();
    expect(await screen.findByText("otter.png")).toBeInTheDocument();
    expect(screen.getByText("Docs")).toBeInTheDocument();
    expect(screen.queryByText("notes.txt")).toBeNull();
  });

  it("switches source and lists the other store's root", async () => {
    apiBrowseRemoteSource.mockResolvedValue(listing("", [file("otter.png")]));
    renderModal();
    await screen.findByText("otter.png");
    fireEvent.change(screen.getByLabelText(r.source), { target: { value: "s3" } });
    await waitFor(() =>
      expect(apiBrowseRemoteSource).toHaveBeenLastCalledWith("s3", "", undefined),
    );
  });

  it("imports several picked files and closes", async () => {
    apiBrowseRemoteSource.mockResolvedValue(listing("", [file("a.png"), file("b.jpg")]));
    const { onImport, onClose } = renderModal();
    fireEvent.click(await screen.findByRole("checkbox", { name: /a\.png/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /b\.jpg/ }));
    fireEvent.click(screen.getByRole("button", { name: r.importCount.replace("{count}", "2") }));
    await waitFor(() => expect(onImport).toHaveBeenCalledTimes(1));
    const imported = onImport.mock.calls[0][0] as File[];
    expect(imported.map((f) => f.name)).toEqual(["a.png", "b.jpg"]);
    expect(onClose).toHaveBeenCalled();
    const urls = vi.mocked(fetch).mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes("/api/v1/remote-sources/webdav/download?path=a.png"))).toBe(
      true,
    );
  });

  it("keeps a single pick for a single-file tool", async () => {
    apiBrowseRemoteSource.mockResolvedValue(listing("", [file("a.png"), file("b.png")]));
    renderModal({ multiple: false });
    fireEvent.click(await screen.findByRole("radio", { name: /a\.png/ }));
    fireEvent.click(screen.getByRole("radio", { name: /b\.png/ }));
    expect(
      screen.getByRole("button", { name: r.importCount.replace("{count}", "1") }),
    ).toBeEnabled();
    expect(screen.getByRole("radio", { name: /a\.png/ })).not.toBeChecked();
  });

  it("reports a failed download and keeps that file ticked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    apiBrowseRemoteSource.mockResolvedValue(listing("", [file("ok.png"), file("broken.png")]));
    const { onImport, onClose } = renderModal();
    fireEvent.click(await screen.findByRole("checkbox", { name: /ok\.png/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /broken\.png/ }));
    fireEvent.click(screen.getByRole("button", { name: r.importCount.replace("{count}", "2") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      r.importFailed.replace("{failed}", "1").replace("{total}", "2"),
    );
    expect((onImport.mock.calls[0][0] as File[]).map((f) => f.name)).toEqual(["ok.png"]);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: /broken\.png/ })).toBeChecked();
  });

  it("shows a retry when the folder fails to load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    apiBrowseRemoteSource.mockRejectedValueOnce(new Error("502"));
    apiBrowseRemoteSource.mockResolvedValueOnce(listing("", [file("otter.png")]));
    renderModal();
    expect(await screen.findByRole("alert")).toHaveTextContent(r.loadFailed);
    fireEvent.click(screen.getByRole("button", { name: en.common.retry }));
    expect(await screen.findByText("otter.png")).toBeInTheDocument();
  });
});
