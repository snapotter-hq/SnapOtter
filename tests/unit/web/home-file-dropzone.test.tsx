// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { ANALYTICS_EVENTS, en, FEATURE_BUNDLES } from "@snapotter/shared";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubBlobUrls } from "../../helpers/jsdom-globals.js";

const navigate = vi.hoisted(() => vi.fn());
const trackMock = vi.hoisted(() => vi.fn());
const uploadLimit = vi.hoisted(() => ({ value: 0 }));

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return { ...actual, useNavigate: () => navigate };
});

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    loading: false,
    authEnabled: false,
    isAnonymous: false,
    hasPermission: () => true,
  }),
}));

vi.mock("@/components/layout/app-layout", () => ({
  AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/lib/lazy-analytics", () => ({
  withAnalytics: (use: (analytics: { track: typeof trackMock }) => void) =>
    use({ track: trackMock }),
}));

vi.mock("@/hooks/use-upload-limit", () => ({
  useUploadLimitMb: () => uploadLimit.value,
}));

vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: () => false,
  fetchDecodedPreview: () => Promise.resolve(null),
  revokePreviewUrl: () => {},
}));

import { HomePage } from "@/pages/home-page";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";
import { usePinnedToolsStore } from "@/stores/pinned-tools-store";
import { useSettingsStore } from "@/stores/settings-store";
import { useStarterJobsStore } from "@/stores/starter-jobs-store";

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

function dispatchNativeDrop(target: Element, files: File[]) {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { files, types: ["Files"] } });
  act(() => {
    target.dispatchEvent(event);
  });
  return event as Event & { snapotterOpenDropResult?: string };
}

function renderHome() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <HomePage />
    </MemoryRouter>,
  );
}

function installedBundles() {
  return Object.values(FEATURE_BUNDLES).map((b) => ({
    id: b.id,
    name: b.name,
    description: b.description,
    status: "installed" as const,
    installedVersion: "1.0.0",
    estimatedSize: b.estimatedSize,
    enablesTools: b.enablesTools,
    progress: null,
    error: null,
  }));
}

beforeEach(() => {
  storageMap.clear();
  vi.stubGlobal("localStorage", localStorageMock);
  stubBlobUrls({ createObjectURL: () => "blob:home-drop" });
  navigate.mockClear();
  trackMock.mockClear();
  uploadLimit.value = 0;
  useFileStore.getState().reset();
  useSettingsStore.setState({
    loaded: true,
    loadError: false,
    disabledTools: [],
    experimentalEnabled: false,
    fetch: async () => {},
  });
  usePinnedToolsStore.setState({ fetch: async () => {} });
  useStarterJobsStore.setState({ dismissed: true, loaded: true, fetch: async () => {} });
  useFeaturesStore.setState({
    bundles: installedBundles(),
    loaded: true,
    loadError: false,
    installing: {},
    errors: {},
    queued: [],
    installAllActive: false,
  });
});

afterEach(() => {
  cleanup();
  useFileStore.getState().reset();
  vi.unstubAllGlobals();
});

describe("Home page start-from-a-file dropzone (#5432)", () => {
  it("renders a visible dropzone above the tool grid with a privacy note", () => {
    renderHome();

    const dropzone = screen.getByTestId("home-dropzone");
    expect(dropzone).toBeInTheDocument();
    expect(screen.getByText(en.homePage.startFromFilePrompt)).toBeInTheDocument();
    expect(screen.getByText(en.homePage.startFromFilePrivacy)).toBeInTheDocument();

    const gridTabs = screen.getByRole("tab", { name: /^All/ });
    expect(
      dropzone.compareDocumentPosition(gridTabs) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("highlights on drag-over and clears highlight on drag-leave and drop", () => {
    renderHome();
    const dropzone = screen.getByTestId("home-dropzone");

    expect(dropzone).toHaveAttribute("data-dragging", "false");
    fireEvent.dragEnter(dropzone, { dataTransfer: { types: ["text/plain"], files: [] } });
    expect(dropzone).toHaveAttribute("data-dragging", "false");

    fireEvent.dragEnter(dropzone, { dataTransfer: { types: ["Files"], files: [] } });
    expect(dropzone).toHaveAttribute("data-dragging", "true");

    fireEvent.dragLeave(dropzone);
    expect(dropzone).toHaveAttribute("data-dragging", "false");

    fireEvent.dragOver(dropzone, { dataTransfer: { types: ["Files"], files: [] } });
    expect(dropzone).toHaveAttribute("data-dragging", "true");

    const heic = new File(["heic-bytes"], "vacation.heic", { type: "" });
    fireEvent.drop(dropzone, { dataTransfer: { files: [heic] } });
    expect(dropzone).toHaveAttribute("data-dragging", "false");
  });

  it("suggests grouped tools on drop without uploading or seeding fileStore until a tool is picked", () => {
    renderHome();
    const dropzone = screen.getByTestId("home-dropzone");
    const file = new File(["img-bytes"], "photo.heic", { type: "" });

    fireEvent.drop(dropzone, { dataTransfer: { files: [file] } });

    expect(screen.getByText("photo.heic")).toBeInTheDocument();
    expect(screen.getByTestId("home-file-suggestions")).toBeInTheDocument();
    expect(screen.getByText(en.homePage.intentShrink)).toBeInTheDocument();
    expect(screen.getByText(en.homePage.intentConvert)).toBeInTheDocument();
    expect(screen.getByText(en.homePage.intentEdit)).toBeInTheDocument();
    expect(screen.getByText(en.homePage.intentExtract)).toBeInTheDocument();
    expect(screen.getByTestId("home-suggestion-compress")).toBeInTheDocument();
    expect(screen.getByTestId("home-suggestion-convert")).toBeInTheDocument();
    // File stays local until the user commits to a tool.
    expect(useFileStore.getState().files).toHaveLength(0);

    expect(trackMock).toHaveBeenCalledWith(ANALYTICS_EVENTS.HOME_FILE_DROPPED, {
      file_count: 1,
      input_format: "heic",
      suggestion_count: expect.any(Number),
    });

    fireEvent.click(screen.getByTestId("home-suggestion-compress"));

    expect(useFileStore.getState().files.map((f) => f.name)).toEqual(["photo.heic"]);
    expect(navigate).toHaveBeenCalledWith("/image/compress", { state: { fromLibrary: true } });
    expect(trackMock).toHaveBeenCalledWith(ANALYTICS_EVENTS.HOME_TOOL_SUGGESTION_CLICKED, {
      tool_id: "compress",
      intent: "shrink",
      file_count: 1,
    });
  });

  it("signals acceptance when the dropped files are taken and rejection when all are too large", () => {
    renderHome();
    const dropzone = screen.getByTestId("home-dropzone");
    const png = new File(["png"], "photo.png", { type: "image/png" });
    const accepted = dispatchNativeDrop(dropzone, [png]);
    expect(accepted.defaultPrevented).toBe(true);
    expect(accepted.snapotterOpenDropResult).toBe("accepted");

    cleanup();
    uploadLimit.value = 1;
    renderHome();
    const limitedDropzone = screen.getByTestId("home-dropzone");
    const tooLarge = new File(["x".repeat(2 * 1024 * 1024)], "big.png", { type: "image/png" });
    const rejected = dispatchNativeDrop(limitedDropzone, [tooLarge]);
    expect(rejected.defaultPrevented).toBe(true);
    expect(rejected.snapotterOpenDropResult).toBe("rejected");
  });

  it("supports selecting files via the browse file input and clearing the selection", () => {
    renderHome();
    const input = screen.getByTestId("home-dropzone-input") as HTMLInputElement;
    const pdf = new File(["%PDF-1.4"], "contract.pdf", { type: "application/pdf" });

    fireEvent.change(input, { target: { files: [pdf] } });

    expect(screen.getByText("contract.pdf")).toBeInTheDocument();
    expect(screen.getByTestId("home-suggestion-compress-pdf")).toBeInTheDocument();
    expect(screen.getByTestId("home-suggestion-merge-pdf")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("home-dropzone-clear"));
    expect(screen.queryByTestId("home-file-suggestions")).toBeNull();
    expect(screen.queryByText("contract.pdf")).toBeNull();
  });

  it("shows a clear message when a mixed-type multi-file drop has no compatible single tool", () => {
    renderHome();
    const dropzone = screen.getByTestId("home-dropzone");
    const img = new File(["png"], "photo.png", { type: "image/png" });
    const pdf = new File(["pdf"], "doc.pdf", { type: "application/pdf" });

    fireEvent.drop(dropzone, { dataTransfer: { files: [img, pdf] } });

    expect(screen.getByTestId("home-suggestions-empty")).toHaveTextContent(
      en.homePage.noSingleToolForMixedFiles,
    );
  });

  it("suggests tools whose acceptedInputs cover compatible mixed-type multi-file drops", () => {
    renderHome();
    const dropzone = screen.getByTestId("home-dropzone");
    const video = new File(["mp4"], "clip.mp4", { type: "video/mp4" });
    const srt = new File(["1\n00:00:00,000 --> 00:00:01,000\nhi"], "subs.srt", { type: "" });

    fireEvent.drop(dropzone, { dataTransfer: { files: [video, srt] } });

    expect(screen.getByTestId("home-suggestion-burn-subtitles")).toBeInTheDocument();
    expect(screen.getByTestId("home-suggestion-embed-subtitles")).toBeInTheDocument();
  });

  it("hides disabled and uninstalled AI tools from suggestions", () => {
    useSettingsStore.setState({ loaded: true, disabledTools: ["compress"] });
    useFeaturesStore.setState({
      bundles: installedBundles().map((b) =>
        b.id === "background-removal" ? { ...b, status: "not_installed" as const } : b,
      ),
      loaded: true,
    });
    renderHome();

    const file = new File(["png"], "photo.png", { type: "image/png" });
    fireEvent.drop(screen.getByTestId("home-dropzone"), { dataTransfer: { files: [file] } });

    expect(screen.queryByTestId("home-suggestion-compress")).toBeNull();
    expect(screen.queryByTestId("home-suggestion-remove-background")).toBeNull();
    expect(screen.getByTestId("home-suggestion-resize")).toBeInTheDocument();
  });

  it("shows an unsupported message for unknown file types", () => {
    renderHome();
    const file = new File(["bin"], "app.exe", { type: "application/octet-stream" });
    fireEvent.drop(screen.getByTestId("home-dropzone"), { dataTransfer: { files: [file] } });

    expect(screen.getByTestId("home-suggestions-empty")).toHaveTextContent(
      en.homePage.noToolsForFile,
    );
  });

  it("expands and collapses long intent groups and updates when removing one file from a mixed drop", () => {
    renderHome();
    const img = new File(["png"], "photo.png", { type: "image/png" });
    const pdf = new File(["pdf"], "doc.pdf", { type: "application/pdf" });

    fireEvent.drop(screen.getByTestId("home-dropzone"), { dataTransfer: { files: [img, pdf] } });
    expect(screen.getByTestId("home-suggestions-empty")).toHaveTextContent(
      en.homePage.noSingleToolForMixedFiles,
    );

    // Removing the PDF narrows the selection back to the PNG and surfaces image tools.
    fireEvent.click(screen.getByRole("button", { name: "Remove doc.pdf" }));
    expect(screen.getByTestId("home-file-suggestions")).toBeInTheDocument();
    expect(screen.getByTestId("home-suggestion-compress")).toBeInTheDocument();

    const editGroup = screen.getByTestId("home-intent-group-edit");
    const showMoreBtn = editGroup.querySelector("button");
    expect(showMoreBtn).not.toBeNull();
    expect(showMoreBtn?.textContent).toMatch(/Show \d+ more/);

    fireEvent.click(showMoreBtn as HTMLButtonElement);
    expect(editGroup).toHaveTextContent(en.common.showLess);

    fireEvent.click(screen.getByText(en.common.showLess));
    expect(editGroup.querySelector("button")?.textContent).toMatch(/Show \d+ more/);
  });

  it("reports oversized files against the configured upload limit", () => {
    uploadLimit.value = 1;
    renderHome();

    const oversized = new File([new Uint8Array(2 * 1024 * 1024)], "huge.png", {
      type: "image/png",
    });
    fireEvent.drop(screen.getByTestId("home-dropzone"), { dataTransfer: { files: [oversized] } });

    expect(screen.getByRole("alert")).toHaveTextContent(/huge\.png/);
    expect(screen.queryByTestId("home-file-suggestions")).toBeNull();
  });
});
