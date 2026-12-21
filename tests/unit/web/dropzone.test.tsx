// @vitest-environment jsdom

import { en } from "@snapotter/shared";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dropzone, isImageFile } from "@/components/common/dropzone";
import { UrlImportModal } from "@/components/common/url-import-modal";
import { type AddReadyFilesResult, useUrlImport } from "@/hooks/use-url-import";
import { toolAcceptsCameraPhotos } from "@/lib/camera-capture";
import { required } from "../../helpers/narrow.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/**
 * React 19 reports an error thrown in an event handler as a global error event
 * instead of rethrowing it from fireEvent, so listen for that instead.
 */
function captureEventErrors(fire: () => void): ReturnType<typeof vi.fn> {
  const onError = vi.fn();
  window.addEventListener("error", onError);
  try {
    fire();
  } finally {
    window.removeEventListener("error", onError);
  }
  return onError;
}

function makeFile(name: string, type = "image/png", size = 1024): File {
  const buf = new ArrayBuffer(size);
  return new File([buf], name, { type });
}

function makeDataTransfer(files: File[]): DataTransfer {
  return { files } as unknown as DataTransfer;
}

function dispatchNativeDrop(target: Element, files: File[]) {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: makeDataTransfer(files) });
  act(() => {
    target.dispatchEvent(event);
  });
  return event as Event & { snapotterOpenDropResult?: string };
}

function makePasteEvent({
  items = [],
  files = [] as File[],
}: {
  items?: Array<{ kind: string; type: string; getAsFile: () => File | null }>;
  files?: File[];
}) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { items, files },
  });
  return event;
}

/** Simulate paste via clipboardData.items (e.g. screenshot paste in browser). */
function pasteViaItems(files: File[]) {
  const items = files.map((f) => ({
    kind: "file" as const,
    type: f.type,
    getAsFile: () => f,
  }));
  const event = makePasteEvent({ items, files: [] as unknown as File[] });
  act(() => {
    document.dispatchEvent(event);
  });
  return event;
}

/** Simulate paste via clipboardData.files (e.g. Cmd+C files from Finder on macOS). */
function pasteViaFiles(files: File[]) {
  const event = makePasteEvent({ items: [], files });
  act(() => {
    document.dispatchEvent(event);
  });
  return event;
}

/**
 * Spy on HTMLInputElement.prototype.click to capture the programmatically
 * created file input. Returns a getter for the captured input.
 */
function spyFileInput() {
  let captured: HTMLInputElement | null = null;
  vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (
    this: HTMLInputElement,
  ) {
    if (this.type === "file") captured = this;
  });
  return () => captured;
}

/**
 * jsdom has no matchMedia; the app's useMediaQuery treats that as "no match".
 * Stub it to simulate a touch (coarse-pointer) or mouse (fine-pointer) device.
 */
function stubPointer(coarse: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation((query: string) => ({
      matches: coarse && query === "(pointer: coarse)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

// ---------------------------------------------------------------------------
// isImageFile
// ---------------------------------------------------------------------------
describe("isImageFile", () => {
  it("accepts files with image/* MIME type", () => {
    expect(isImageFile(makeFile("photo.jpg", "image/jpeg"))).toBe(true);
    expect(isImageFile(makeFile("photo.png", "image/png"))).toBe(true);
    expect(isImageFile(makeFile("photo.webp", "image/webp"))).toBe(true);
    expect(isImageFile(makeFile("icon.svg", "image/svg+xml"))).toBe(true);
  });

  it("accepts common image extensions even without MIME type", () => {
    const formats = ["jpg", "jpeg", "png", "gif", "webp", "svg", "bmp", "avif", "tiff", "ico"];
    for (const ext of formats) {
      expect(isImageFile(makeFile(`file.${ext}`, ""))).toBe(true);
    }
  });

  it("accepts HEIC/HEIF variants", () => {
    expect(isImageFile(makeFile("photo.heic", ""))).toBe(true);
    expect(isImageFile(makeFile("photo.heif", ""))).toBe(true);
    expect(isImageFile(makeFile("photo.hif", ""))).toBe(true);
  });

  it("accepts RAW camera formats", () => {
    const raw = ["dng", "cr2", "cr3", "nef", "nrw", "arw", "orf", "rw2", "raf", "pef"];
    for (const ext of raw) {
      expect(isImageFile(makeFile(`raw.${ext}`, ""))).toBe(true);
    }
  });

  it("accepts professional/specialized formats", () => {
    const pro = ["psd", "exr", "hdr", "tga", "eps", "dds", "qoi", "dpx", "cin"];
    for (const ext of pro) {
      expect(isImageFile(makeFile(`file.${ext}`, ""))).toBe(true);
    }
  });

  it("accepts JPEG 2000 variants", () => {
    const jp2 = ["jp2", "j2k", "j2c", "jpc", "jpf", "jpx"];
    for (const ext of jp2) {
      expect(isImageFile(makeFile(`file.${ext}`, ""))).toBe(true);
    }
  });

  it("accepts netpbm/scientific formats", () => {
    const pbm = ["pbm", "pgm", "ppm", "pnm", "pam", "pfm", "fits", "fit", "fts"];
    for (const ext of pbm) {
      expect(isImageFile(makeFile(`file.${ext}`, ""))).toBe(true);
    }
  });

  it("is case-insensitive for extensions", () => {
    expect(isImageFile(makeFile("PHOTO.HEIC", ""))).toBe(true);
    expect(isImageFile(makeFile("file.PSD", ""))).toBe(true);
    expect(isImageFile(makeFile("scan.Tiff", ""))).toBe(true);
  });

  it("rejects non-image files", () => {
    expect(isImageFile(makeFile("doc.pdf", "application/pdf"))).toBe(false);
    expect(isImageFile(makeFile("data.json", "application/json"))).toBe(false);
    expect(isImageFile(makeFile("script.js", "text/javascript"))).toBe(false);
    expect(isImageFile(makeFile("readme.txt", "text/plain"))).toBe(false);
    expect(isImageFile(makeFile("archive.zip", "application/zip"))).toBe(false);
  });

  it("rejects files with no extension and no image MIME", () => {
    expect(isImageFile(makeFile("noext", ""))).toBe(false);
    expect(isImageFile(makeFile("noext", "application/octet-stream"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// toolAcceptsCameraPhotos
// ---------------------------------------------------------------------------
describe("toolAcceptsCameraPhotos", () => {
  it("accepts tools that take jpg or jpeg", () => {
    expect(toolAcceptsCameraPhotos([".jpg", ".png"])).toBe(true);
    expect(toolAcceptsCameraPhotos([".jpeg"])).toBe(true);
  });

  it("rejects tools that cannot use a camera photo", () => {
    expect(toolAcceptsCameraPhotos([".pdf"])).toBe(false);
    expect(toolAcceptsCameraPhotos([".svg"])).toBe(false);
    expect(toolAcceptsCameraPhotos([])).toBe(false);
    expect(toolAcceptsCameraPhotos(undefined)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Dropzone rendering
// ---------------------------------------------------------------------------
describe("Dropzone", () => {
  describe("rendering", () => {
    it("renders upload button and helper text", () => {
      render(<Dropzone />);
      expect(screen.getByText("Upload from computer")).toBeDefined();
      expect(screen.getByText("Drop your files here")).toBeDefined();
      expect(screen.getByText("use the upload button, or paste from clipboard")).toBeDefined();
    });

    it("shows supported formats hint", () => {
      render(<Dropzone />);
      expect(screen.getByText("Images, Videos, Audio, PDF, Files, and 150+ formats")).toBeDefined();
    });

    it("renders the drop zone section with aria label", () => {
      render(<Dropzone />);
      expect(screen.getByLabelText("File drop zone")).toBeDefined();
    });

    it("does not show file list when no files provided", () => {
      render(<Dropzone />);
      expect(screen.queryByText(/files selected/)).toBeNull();
    });

    it("does not show file list for a single file", () => {
      render(<Dropzone currentFiles={[makeFile("a.png")]} />);
      expect(screen.queryByText(/files selected/)).toBeNull();
    });

    it("shows file count and list when multiple files are provided", () => {
      const files = [makeFile("a.png", "image/png", 2048), makeFile("b.jpg", "image/jpeg", 4096)];
      render(<Dropzone currentFiles={files} />);
      expect(screen.getByText("2 files selected")).toBeDefined();
      expect(screen.getByText("a.png")).toBeDefined();
      expect(screen.getByText("b.jpg")).toBeDefined();
      expect(screen.getByText("2 KB")).toBeDefined();
      expect(screen.getByText("4 KB")).toBeDefined();
    });
  });

  // ---------------------------------------------------------------------------
  // Click to upload
  // ---------------------------------------------------------------------------
  describe("click to upload", () => {
    it("keeps the drop zone drag-only when the section is clicked", () => {
      const getInput = spyFileInput();
      render(<Dropzone />);

      fireEvent.click(screen.getByLabelText("File drop zone"));
      expect(getInput()).toBeNull();
    });

    it("opens file picker when the Upload button is clicked", () => {
      const getInput = spyFileInput();
      render(<Dropzone />);

      fireEvent.click(screen.getByRole("button", { name: "Upload from computer" }));
      expect(getInput()).not.toBeNull();
    });

    it("sets multiple attribute on the file input by default", () => {
      const getInput = spyFileInput();
      render(<Dropzone />);

      fireEvent.click(screen.getByRole("button", { name: "Upload from computer" }));
      expect(getInput()?.multiple).toBe(true);
    });

    it("disables multiple when multiple=false", () => {
      const getInput = spyFileInput();
      render(<Dropzone multiple={false} />);

      fireEvent.click(screen.getByRole("button", { name: "Upload from computer" }));
      expect(getInput()?.multiple).toBe(false);
    });

    it("sets accept attribute when accept prop is provided", () => {
      const getInput = spyFileInput();
      render(<Dropzone accept="image/*" />);

      fireEvent.click(screen.getByRole("button", { name: "Upload from computer" }));
      const input = required(getInput(), "the created file input");
      expect(input.accept).toContain("image/*");
      expect(input.accept).toContain(".heic");
      expect(input.accept).toContain(".psd");
    });

    it("calls onFiles when files are selected via file picker", () => {
      const onFiles = vi.fn();
      const getInput = spyFileInput();
      render(<Dropzone onFiles={onFiles} />);

      fireEvent.click(screen.getByRole("button", { name: "Upload from computer" }));
      const input = required(getInput(), "the created file input");

      const file = makeFile("photo.png");
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      input.onchange?.({ target: input } as unknown as Event);

      expect(onFiles).toHaveBeenCalledWith([file]);
    });

    it("calls onFiles with multiple files from file picker", () => {
      const onFiles = vi.fn();
      const getInput = spyFileInput();
      render(<Dropzone onFiles={onFiles} />);

      fireEvent.click(screen.getByRole("button", { name: "Upload from computer" }));
      const input = required(getInput(), "the created file input");

      const files = [makeFile("a.png"), makeFile("b.jpg", "image/jpeg")];
      Object.defineProperty(input, "files", { value: files, configurable: true });
      input.onchange?.({ target: input } as unknown as Event);

      expect(onFiles).toHaveBeenCalledWith(files);
    });

    it("does not call onFiles when no files are selected (dialog cancelled)", () => {
      const onFiles = vi.fn();
      const getInput = spyFileInput();
      render(<Dropzone onFiles={onFiles} />);

      fireEvent.click(screen.getByRole("button", { name: "Upload from computer" }));
      const input = required(getInput(), "the created file input");

      Object.defineProperty(input, "files", { value: [], configurable: true });
      input.onchange?.({ target: input } as unknown as Event);

      expect(onFiles).not.toHaveBeenCalled();
      expect(screen.queryByText(en.dropzone.unsupportedFileType)).toBeNull();
    });

    it("shows unsupportedFileType when all picked files fail fileFilter (#2842)", () => {
      const onFiles = vi.fn();
      const getInput = spyFileInput();
      render(<Dropzone onFiles={onFiles} accept="image/*" fileFilter={isImageFile} />);

      fireEvent.click(screen.getByRole("button", { name: "Upload from computer" }));
      const input = getInput();
      if (!input) throw new Error("expected file input");

      const txt = makeFile("notes.txt", "text/plain");
      Object.defineProperty(input, "files", { value: [txt], configurable: true });
      act(() => {
        input.onchange?.({ target: input } as unknown as Event);
      });

      expect(onFiles).not.toHaveBeenCalled();
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();
      expect(screen.queryByText(/This tool accepts/)).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // Drag and drop
  // ---------------------------------------------------------------------------
  describe("drag and drop", () => {
    it("calls onFiles with image files on drop", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);
      const zone = screen.getByLabelText("File drop zone");

      const png = makeFile("a.png", "image/png");
      fireEvent.drop(zone, { dataTransfer: makeDataTransfer([png]) });

      expect(onFiles).toHaveBeenCalledWith([png]);
    });

    it("filters out non-image files on drop", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} fileFilter={isImageFile} />);
      const zone = screen.getByLabelText("File drop zone");

      const png = makeFile("a.png", "image/png");
      const pdf = makeFile("doc.pdf", "application/pdf");
      fireEvent.drop(zone, { dataTransfer: makeDataTransfer([png, pdf]) });

      expect(onFiles).toHaveBeenCalledWith([png]);
    });

    it("names rejected files even when some dropped files are accepted", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} fileFilter={isImageFile} acceptDescription="PNG, JPG" />);
      const zone = screen.getByLabelText("File drop zone");

      const png = makeFile("a.png", "image/png");
      const pdf = makeFile("doc.pdf", "application/pdf");
      fireEvent.drop(zone, { dataTransfer: makeDataTransfer([png, pdf]) });

      expect(onFiles).toHaveBeenCalledWith([png]);
      expect(screen.getByText("PDF files are not supported by this tool")).toBeDefined();
    });

    it("does not call onFiles when all dropped files are non-image", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} accept="image/*" fileFilter={isImageFile} />);
      const zone = screen.getByLabelText("File drop zone");

      const pdf = makeFile("doc.pdf", "application/pdf");
      fireEvent.drop(zone, { dataTransfer: makeDataTransfer([pdf]) });

      expect(onFiles).not.toHaveBeenCalled();
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();
      expect(screen.queryByText(/This tool accepts/)).toBeNull();
    });

    it("keeps the formats hint and names the rejected file's type on drop (#2842)", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} fileFilter={isImageFile} acceptDescription="PNG, JPG" />);
      const zone = screen.getByLabelText("File drop zone");

      const pdf = makeFile("doc.pdf", "application/pdf");
      fireEvent.drop(zone, { dataTransfer: makeDataTransfer([pdf]) });

      expect(onFiles).not.toHaveBeenCalled();
      expect(screen.getByText("PNG, JPG")).toBeDefined();
      expect(screen.getByText("PDF files are not supported by this tool")).toBeDefined();
    });

    it("expands the accepted formats from the hint and collapses them again (#5452)", () => {
      render(
        <Dropzone
          onFiles={vi.fn()}
          acceptDescription="PNG, JPG and 40 more"
          fullAcceptDescription="PNG, JPG, SVG, HEIC"
          acceptDescriptionMore="and 40 more"
        />,
      );

      const toggle = screen.getByRole("button", { name: "and 40 more" });
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(toggle.getAttribute("aria-controls")).toBeTruthy();
      expect(screen.getByText("PNG, JPG")).toBeDefined();
      expect(screen.queryByText("PNG, JPG, SVG, HEIC")).toBeNull();

      fireEvent.click(toggle);

      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      expect(screen.getByText("PNG, JPG, SVG, HEIC")).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: en.common.showLess }));

      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(screen.getByText("PNG, JPG")).toBeDefined();
    });

    it("starts collapsed again when the full format list changes (#5452)", () => {
      const { rerender } = render(
        <Dropzone
          onFiles={vi.fn()}
          acceptDescription="PNG and 40 more"
          fullAcceptDescription="PNG, SVG"
          acceptDescriptionMore="and 40 more"
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "and 40 more" }));
      expect(screen.getByText("PNG, SVG")).toBeDefined();

      rerender(
        <Dropzone
          onFiles={vi.fn()}
          acceptDescription="JPG and 20 more"
          fullAcceptDescription="JPG, HEIC"
          acceptDescriptionMore="and 20 more"
        />,
      );

      expect(screen.queryByText("JPG, HEIC")).toBeNull();
      expect(screen.getByText("JPG")).toBeDefined();
      expect(screen.getByRole("button", { name: "and 20 more" })).toBeDefined();
    });

    it("collapses the disclosure when the tool identity changes, even with equal format strings (#5452)", () => {
      const { rerender } = render(
        <Dropzone
          onFiles={vi.fn()}
          resetKey="trim-video"
          acceptDescription="PNG and 40 more"
          fullAcceptDescription="PNG, SVG"
          acceptDescriptionMore="and 40 more"
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "and 40 more" }));
      expect(screen.getByText("PNG, SVG")).toBeDefined();

      rerender(
        <Dropzone
          onFiles={vi.fn()}
          resetKey="trim-audio"
          acceptDescription="PNG and 40 more"
          fullAcceptDescription="PNG, SVG"
          acceptDescriptionMore="and 40 more"
        />,
      );

      expect(screen.queryByText("PNG, SVG")).toBeNull();
      expect(screen.getByText("PNG")).toBeDefined();
      expect(screen.getByRole("button", { name: "and 40 more" })).toBeDefined();
    });

    it("does not offer a disclosure when the list is not truncated (#5452)", () => {
      render(<Dropzone onFiles={vi.fn()} acceptDescription="PNG, JPG" />);
      expect(screen.queryByRole("button", { name: "and 40 more" })).toBeNull();
    });

    it("handles multiple image files on drop", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);
      const zone = screen.getByLabelText("File drop zone");

      const files = [
        makeFile("a.png", "image/png"),
        makeFile("b.jpg", "image/jpeg"),
        makeFile("c.webp", "image/webp"),
      ];
      fireEvent.drop(zone, { dataTransfer: makeDataTransfer(files) });

      expect(onFiles).toHaveBeenCalledWith(files);
    });

    it("accepts RAW files identified by extension on drop", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);
      const zone = screen.getByLabelText("File drop zone");

      const raw = makeFile("photo.cr3", "");
      fireEvent.drop(zone, { dataTransfer: makeDataTransfer([raw]) });

      expect(onFiles).toHaveBeenCalledWith([raw]);
    });

    it("accepts HEIC files on drop", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);
      const zone = screen.getByLabelText("File drop zone");

      const heic = makeFile("photo.heic", "");
      fireEvent.drop(zone, { dataTransfer: makeDataTransfer([heic]) });

      expect(onFiles).toHaveBeenCalledWith([heic]);
    });

    it("accepts PSD files on drop", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);
      const zone = screen.getByLabelText("File drop zone");

      const psd = makeFile("design.psd", "");
      fireEvent.drop(zone, { dataTransfer: makeDataTransfer([psd]) });

      expect(onFiles).toHaveBeenCalledWith([psd]);
    });

    it("shows drag-active styling on dragenter and removes on dragleave", () => {
      render(<Dropzone />);
      const zone = screen.getByLabelText("File drop zone");

      fireEvent.dragEnter(zone);
      expect(zone.className).toContain("border-primary");
      expect(zone.className).toContain("bg-primary/10");

      fireEvent.dragLeave(zone);
      expect(zone.className).not.toContain("bg-primary/10");
    });

    it("shows drag-active styling on dragover", () => {
      render(<Dropzone />);
      const zone = screen.getByLabelText("File drop zone");

      fireEvent.dragOver(zone);
      expect(zone.className).toContain("bg-primary/10");
    });

    it("removes drag styling after drop", () => {
      render(<Dropzone />);
      const zone = screen.getByLabelText("File drop zone");

      fireEvent.dragEnter(zone);
      expect(zone.className).toContain("bg-primary/10");

      fireEvent.drop(zone, { dataTransfer: makeDataTransfer([]) });
      expect(zone.className).not.toContain("bg-primary/10");
    });

    it("ignores a drop with a null dataTransfer (#4205)", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);
      const zone = screen.getByLabelText("File drop zone");

      const onError = captureEventErrors(() => {
        fireEvent.drop(zone, { dataTransfer: null });
      });

      expect(onError).not.toHaveBeenCalled();
      expect(onFiles).not.toHaveBeenCalled();
    });

    it("signals acceptance only after onFiles takes the dropped files", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);
      const zone = screen.getByLabelText("File drop zone");
      const png = makeFile("a.png", "image/png");

      const event = dispatchNativeDrop(zone, [png]);

      expect(event.defaultPrevented).toBe(true);
      expect(event.snapotterOpenDropResult).toBe("accepted");
      expect(onFiles).toHaveBeenCalledWith([png]);
    });

    it("signals rejection when the drop handler refuses every dropped file", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} fileFilter={isImageFile} />);
      const zone = screen.getByLabelText("File drop zone");

      const event = dispatchNativeDrop(zone, [makeFile("notes.txt", "text/plain")]);

      expect(event.defaultPrevented).toBe(true);
      expect(event.snapotterOpenDropResult).toBe("rejected");
      expect(onFiles).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // Clipboard paste
  // ---------------------------------------------------------------------------
  describe("clipboard paste", () => {
    it("calls onFiles when an image is pasted", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);

      const file = makeFile("screenshot.png", "image/png");
      pasteViaItems([file]);

      expect(onFiles).toHaveBeenCalledWith([file]);
    });

    it("handles multiple pasted images", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);

      const files = [makeFile("a.png", "image/png"), makeFile("b.jpg", "image/jpeg")];
      pasteViaItems(files);

      expect(onFiles).toHaveBeenCalledWith(files);
    });

    it("accepts pasted HEIC image", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);

      const heic = makeFile("photo.heic", "image/heic");
      pasteViaItems([heic]);

      expect(onFiles).toHaveBeenCalledWith([heic]);
    });

    it("filters out non-image files from paste", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} fileFilter={isImageFile} />);

      const png = makeFile("a.png", "image/png");
      const txt = makeFile("notes.txt", "text/plain");
      pasteViaItems([png, txt]);

      expect(onFiles).toHaveBeenCalledWith([png]);
    });

    it("does not call onFiles when pasted content has no image files and shows unsupportedFileType (#2842)", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} fileFilter={isImageFile} />);

      pasteViaItems([makeFile("doc.pdf", "application/pdf")]);

      expect(onFiles).not.toHaveBeenCalled();
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();

      const png = makeFile("valid.png", "image/png");
      pasteViaItems([png]);

      expect(onFiles).toHaveBeenCalledWith([png]);
      expect(screen.queryByText(en.dropzone.unsupportedFileType)).toBeNull();
    });

    it("keeps the formats hint and names the rejected file's type on paste (#2842)", () => {
      const onFiles = vi.fn();
      render(
        <Dropzone onFiles={onFiles} fileFilter={isImageFile} acceptDescription="SVG files only" />,
      );

      pasteViaItems([makeFile("notes.txt", "text/plain")]);

      expect(onFiles).not.toHaveBeenCalled();
      expect(screen.getByText("SVG files only")).toBeDefined();
      expect(screen.getByText("TXT files are not supported by this tool")).toBeDefined();
    });

    it("shows unsupportedFileType when clipboardData.items mixes a string item and a rejected file item (#2842)", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} fileFilter={isImageFile} />);

      const txt = makeFile("notes.txt", "text/plain");
      const event = makePasteEvent({
        files: [],
        items: [
          { kind: "string", type: "text/plain", getAsFile: () => null },
          { kind: "file", type: "text/plain", getAsFile: () => txt },
        ],
      });
      act(() => {
        document.dispatchEvent(event);
      });

      expect(event.defaultPrevented).toBe(false);
      expect(onFiles).not.toHaveBeenCalled();
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();
    });

    it("ignores paste with no clipboardData items and no files", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);

      const event = new Event("paste", { bubbles: true });
      Object.defineProperty(event, "clipboardData", { value: { items: [], files: [] } });
      document.dispatchEvent(event);

      expect(onFiles).not.toHaveBeenCalled();
    });

    it("ignores paste with no clipboardData at all", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);

      const event = new Event("paste", { bubbles: true });
      Object.defineProperty(event, "clipboardData", { value: null });
      document.dispatchEvent(event);

      expect(onFiles).not.toHaveBeenCalled();
    });

    it("ignores text-only paste (no file items)", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);

      const event = new Event("paste", { bubbles: true });
      Object.defineProperty(event, "clipboardData", {
        value: {
          files: [],
          items: [{ kind: "string", type: "text/plain", getAsFile: () => null }],
        },
      });
      document.dispatchEvent(event);

      expect(onFiles).not.toHaveBeenCalled();
    });

    it("prevents default on paste when image files are found", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);

      const file = makeFile("img.png", "image/png");
      const event = pasteViaItems([file]);

      expect(event.defaultPrevented).toBe(true);
    });

    it("does not prevent default on paste when no image files", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} fileFilter={isImageFile} />);

      const event = pasteViaItems([makeFile("doc.pdf", "application/pdf")]);

      expect(event.defaultPrevented).toBe(false);
    });

    it("removes paste listener on unmount", () => {
      const onFiles = vi.fn();
      const { unmount } = render(<Dropzone onFiles={onFiles} />);
      unmount();

      pasteViaItems([makeFile("a.png", "image/png")]);

      expect(onFiles).not.toHaveBeenCalled();
    });

    it("does not attach a document paste listener when enablePaste is false, and attaches when toggled to true (#2841)", () => {
      const onFiles = vi.fn();
      const { rerender } = render(<Dropzone onFiles={onFiles} enablePaste={false} />);

      const disabledEvent = pasteViaItems([makeFile("a.png", "image/png")]);
      expect(onFiles).not.toHaveBeenCalled();
      expect(disabledEvent.defaultPrevented).toBe(false);

      const file = makeFile("b.png", "image/png");
      rerender(<Dropzone onFiles={onFiles} enablePaste />);
      const enabledEvent = pasteViaItems([file]);
      expect(onFiles).toHaveBeenCalledTimes(1);
      expect(onFiles).toHaveBeenCalledWith([file]);
      expect(enabledEvent.defaultPrevented).toBe(true);

      rerender(<Dropzone onFiles={onFiles} enablePaste={false} />);
      const reDisabledEvent = pasteViaItems([makeFile("c.png", "image/png")]);
      expect(onFiles).toHaveBeenCalledTimes(1);
      expect(reDisabledEvent.defaultPrevented).toBe(false);
    });

    it("handles paste where getAsFile returns null", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);

      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", {
        value: {
          files: [],
          items: [{ kind: "file", type: "image/png", getAsFile: () => null }],
        },
      });
      document.dispatchEvent(event);

      expect(onFiles).not.toHaveBeenCalled();
      expect(screen.queryByText(en.dropzone.unsupportedFileType)).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // Clipboard paste via clipboardData.files (macOS Finder Cmd+C)
  // ---------------------------------------------------------------------------
  describe("clipboard paste via files (Finder)", () => {
    it("handles multiple files copied from Finder", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);

      const files = [
        makeFile("photo1.png", "image/png"),
        makeFile("photo2.jpg", "image/jpeg"),
        makeFile("photo3.webp", "image/webp"),
      ];
      pasteViaFiles(files);

      expect(onFiles).toHaveBeenCalledWith(files);
    });

    it("handles a single file from Finder", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);

      const file = makeFile("photo.png", "image/png");
      pasteViaFiles([file]);

      expect(onFiles).toHaveBeenCalledWith([file]);
    });

    it("filters non-image files from Finder paste", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} fileFilter={isImageFile} />);

      const png = makeFile("photo.png", "image/png");
      const pdf = makeFile("doc.pdf", "application/pdf");
      pasteViaFiles([png, pdf]);

      expect(onFiles).toHaveBeenCalledWith([png]);
    });

    it("ignores Finder paste with only non-image files and shows unsupportedFileType (#2842)", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} fileFilter={isImageFile} />);

      pasteViaFiles([makeFile("doc.pdf", "application/pdf")]);

      expect(onFiles).not.toHaveBeenCalled();
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();
    });

    it("accepts RAW and HEIC files from Finder", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);

      const files = [
        makeFile("photo.heic", ""),
        makeFile("raw.cr3", ""),
        makeFile("design.psd", ""),
      ];
      pasteViaFiles(files);

      expect(onFiles).toHaveBeenCalledWith(files);
    });

    it("prefers clipboardData.files over items when both are present", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);

      const fileFromFiles = makeFile("from-files.png", "image/png");
      const fileFromItems = makeFile("from-items.png", "image/png");

      const event = makePasteEvent({
        files: [fileFromFiles],
        items: [{ kind: "file", type: "image/png", getAsFile: () => fileFromItems }],
      });
      document.dispatchEvent(event);

      expect(onFiles).toHaveBeenCalledWith([fileFromFiles]);
    });

    it("falls back to items when files is empty", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);

      const file = makeFile("screenshot.png", "image/png");
      const event = makePasteEvent({
        files: [],
        items: [{ kind: "file", type: "image/png", getAsFile: () => file }],
      });
      document.dispatchEvent(event);

      expect(onFiles).toHaveBeenCalledWith([file]);
    });

    it("prevents default when files are found via clipboardData.files", () => {
      const onFiles = vi.fn();
      render(<Dropzone onFiles={onFiles} />);

      const event = pasteViaFiles([makeFile("photo.png", "image/png")]);

      expect(event.defaultPrevented).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // Compact mode
  // ---------------------------------------------------------------------------
  describe("compact mode", () => {
    it("renders without min-height in compact mode", () => {
      render(<Dropzone compact />);
      const zone = screen.getByLabelText("File drop zone");
      expect(zone.className).toContain("min-h-0");
      expect(zone.className).not.toContain("min-h-[400px]");
    });

    it("uses standard min-height in default mode", () => {
      render(<Dropzone />);
      const zone = screen.getByLabelText("File drop zone");
      expect(zone.className).toContain("min-h-[400px]");
      expect(zone.className).not.toContain("min-h-0");
    });
  });

  // ---------------------------------------------------------------------------
  // No onFiles callback (graceful no-op)
  // ---------------------------------------------------------------------------
  describe("without onFiles callback", () => {
    it("does not throw on drop without onFiles", () => {
      render(<Dropzone />);
      const zone = screen.getByLabelText("File drop zone");

      expect(() => {
        fireEvent.drop(zone, { dataTransfer: makeDataTransfer([makeFile("a.png")]) });
      }).not.toThrow();
    });

    it("does not throw on paste without onFiles", () => {
      render(<Dropzone />);

      expect(() => {
        pasteViaItems([makeFile("a.png")]);
      }).not.toThrow();
    });

    it("does not throw on click without onFiles", () => {
      spyFileInput();
      render(<Dropzone />);

      expect(() => {
        fireEvent.click(screen.getByLabelText("File drop zone"));
      }).not.toThrow();
    });
  });

  // ---------------------------------------------------------------------------
  // Camera capture (issue #172)
  // ---------------------------------------------------------------------------
  describe("camera capture", () => {
    it("shows Take photo on touch devices when cameraCapture is set", () => {
      stubPointer(true);
      render(<Dropzone cameraCapture />);
      expect(screen.getByRole("button", { name: "Take photo" })).toBeDefined();
    });

    it("hides Take photo on fine-pointer devices", () => {
      stubPointer(false);
      render(<Dropzone cameraCapture />);
      expect(screen.queryByRole("button", { name: "Take photo" })).toBeNull();
    });

    it("hides Take photo when cameraCapture is not set, even on touch", () => {
      stubPointer(true);
      render(<Dropzone />);
      expect(screen.queryByRole("button", { name: "Take photo" })).toBeNull();
    });

    it("hides Take photo in compact mode", () => {
      stubPointer(true);
      render(<Dropzone cameraCapture compact />);
      expect(screen.queryByRole("button", { name: "Take photo" })).toBeNull();
    });

    it("opens a single-file camera input with capture=environment", () => {
      stubPointer(true);
      const getInput = spyFileInput();
      render(<Dropzone cameraCapture />);

      fireEvent.click(screen.getByRole("button", { name: "Take photo" }));
      const input = getInput();
      expect(input).not.toBeNull();
      expect(input?.getAttribute("capture")).toBe("environment");
      expect(input?.accept).toBe("image/*");
      expect(input?.multiple).toBe(false);
    });

    it("routes the captured photo through the normal file flow", () => {
      stubPointer(true);
      const onFiles = vi.fn();
      const getInput = spyFileInput();
      render(<Dropzone cameraCapture onFiles={onFiles} fileFilter={isImageFile} />);

      fireEvent.click(screen.getByRole("button", { name: "Take photo" }));
      const input = required(getInput(), "the created file input");

      const photo = makeFile("capture.jpg", "image/jpeg");
      Object.defineProperty(input, "files", { value: [photo], configurable: true });
      input.onchange?.({ target: input } as unknown as Event);

      expect(onFiles).toHaveBeenCalledWith([photo]);
    });

    it("shows unsupportedFileType when a captured file fails fileFilter (#2842)", () => {
      stubPointer(true);
      const onFiles = vi.fn();
      const getInput = spyFileInput();
      render(<Dropzone cameraCapture onFiles={onFiles} fileFilter={isImageFile} />);

      fireEvent.click(screen.getByRole("button", { name: "Take photo" }));
      const input = getInput();
      if (!input) throw new Error("expected file input");

      const txt = makeFile("notes.txt", "text/plain");
      Object.defineProperty(input, "files", { value: [txt], configurable: true });
      act(() => {
        input.onchange?.({ target: input } as unknown as Event);
      });

      expect(onFiles).not.toHaveBeenCalled();
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();
    });
  });

  // ---------------------------------------------------------------------------
  // File chooser input stays attached while open (#4647)
  // ---------------------------------------------------------------------------
  describe("attached file chooser input (#4647)", () => {
    /** Records whether each clicked file input was in the document at click time. */
    function spyAttachedFileInputs() {
      const clicks: Array<{ input: HTMLInputElement; connected: boolean }> = [];
      vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (
        this: HTMLInputElement,
      ) {
        if (this.type === "file") clicks.push({ input: this, connected: this.isConnected });
      });
      return clicks;
    }

    function pickFiles(input: HTMLInputElement, files: File[]) {
      Object.defineProperty(input, "files", { value: files, configurable: true });
      act(() => {
        input.dispatchEvent(new Event("change"));
      });
    }

    it("attaches the upload input before clicking and removes it after a pick", () => {
      const onFiles = vi.fn();
      const clicks = spyAttachedFileInputs();
      render(<Dropzone onFiles={onFiles} />);

      fireEvent.click(screen.getByRole("button", { name: "Upload from computer" }));
      expect(clicks).toHaveLength(1);
      const { input, connected } = clicks[0];
      expect(connected).toBe(true);
      expect(input.hidden).toBe(true);

      const file = makeFile("photo.png");
      pickFiles(input, [file]);

      expect(onFiles).toHaveBeenCalledWith([file]);
      expect(input.isConnected).toBe(false);
    });

    it("removes the input when the chooser is cancelled", () => {
      const onFiles = vi.fn();
      const clicks = spyAttachedFileInputs();
      render(<Dropzone onFiles={onFiles} />);

      fireEvent.click(screen.getByRole("button", { name: "Upload from computer" }));
      const { input } = clicks[0];
      expect(input.isConnected).toBe(true);

      act(() => {
        input.dispatchEvent(new Event("cancel"));
      });

      expect(input.isConnected).toBe(false);
      expect(onFiles).not.toHaveBeenCalled();
    });

    it("drops a leftover input when the picker opens again", () => {
      const clicks = spyAttachedFileInputs();
      render(<Dropzone />);
      const upload = screen.getByRole("button", { name: "Upload from computer" });

      fireEvent.click(upload);
      fireEvent.click(upload);

      expect(clicks).toHaveLength(2);
      expect(clicks[0].input.isConnected).toBe(false);
      expect(clicks[1].input.isConnected).toBe(true);
      expect(document.querySelectorAll('input[type="file"]')).toHaveLength(1);
      act(() => {
        clicks[1].input.dispatchEvent(new Event("cancel"));
      });
    });

    it("attaches the camera input and keeps capture=environment", () => {
      stubPointer(true);
      const onFiles = vi.fn();
      const clicks = spyAttachedFileInputs();
      render(<Dropzone cameraCapture onFiles={onFiles} fileFilter={isImageFile} />);

      fireEvent.click(screen.getByRole("button", { name: "Take photo" }));
      expect(clicks).toHaveLength(1);
      const { input, connected } = clicks[0];
      expect(connected).toBe(true);
      expect(input.getAttribute("capture")).toBe("environment");

      const photo = makeFile("capture.jpg", "image/jpeg");
      pickFiles(input, [photo]);

      expect(onFiles).toHaveBeenCalledWith([photo]);
      expect(input.isConnected).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // Bulk URL import modal filtering (#2842)
  // ---------------------------------------------------------------------------
  describe("bulk URL import modal filtering (#2842)", () => {
    it("shows unsupportedFileType when all bulk-imported URL files fail fileFilter", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/notes.txt",
                      filename: "notes.txt",
                      size: 12,
                      downloadUrl: "https://example.com/dl/notes.txt",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          return Promise.resolve(
            new Response("hello world", {
              status: 200,
              headers: { "Content-Type": "text/plain" },
            }),
          );
        }),
      );

      const onUrlImport = vi.fn();
      render(<Dropzone onUrlImport={onUrlImport} fileFilter={isImageFile} />);

      fireEvent.click(screen.getByRole("button", { name: en.dropzone.importMultipleUrls }));
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/notes.txt" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      const addBtn = await within(dialog).findByRole("button", { name: "Add 1 Files" });
      fireEvent.click(addBtn);

      await waitFor(() => {
        expect(within(dialog).getByText(en.dropzone.unsupportedFileType)).toBeDefined();
      });
      expect(within(dialog).getByText("notes.txt")).toBeDefined();
      expect(within(dialog).getByTitle(en.urlImport.retryButton)).toBeDefined();
      expect(within(dialog).getByText("0 ready")).toBeDefined();
      expect(onUrlImport).not.toHaveBeenCalled();
    });

    it("forwards acceptDescription from Dropzone to UrlImportModal when a bulk-imported URL fails fileFilter (#3731)", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/notes.txt",
                      filename: "notes.txt",
                      size: 12,
                      downloadUrl: "https://example.com/dl/notes.txt",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          return Promise.resolve(
            new Response("hello world", {
              status: 200,
              headers: { "Content-Type": "text/plain" },
            }),
          );
        }),
      );

      const onUrlImport = vi.fn();
      render(
        <Dropzone
          onUrlImport={onUrlImport}
          fileFilter={isImageFile}
          acceptDescription="PNG, JPG"
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: en.dropzone.importMultipleUrls }));
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/notes.txt" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      const addBtn = await within(dialog).findByRole("button", { name: "Add 1 Files" });
      fireEvent.click(addBtn);

      await waitFor(() => {
        expect(within(dialog).getByText("PNG, JPG")).toBeDefined();
      });
      expect(within(dialog).getByText("notes.txt")).toBeDefined();
      expect(within(dialog).getByTitle(en.urlImport.retryButton)).toBeDefined();
      expect(onUrlImport).not.toHaveBeenCalled();
    });

    it("imports valid files from UrlImportModal and clears a prior unsupported error", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/photo.png",
                      filename: "photo.png",
                      size: 16,
                      downloadUrl: "https://example.com/dl/photo.png",
                    },
                    {
                      success: true,
                      url: "https://example.com/notes.txt",
                      filename: "notes.txt",
                      size: 12,
                      downloadUrl: "https://example.com/dl/notes.txt",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          if (url.endsWith("/dl/photo.png")) {
            return Promise.resolve(
              new Response("png-data", {
                status: 200,
                headers: { "Content-Type": "image/png" },
              }),
            );
          }
          return Promise.resolve(
            new Response("hello world", {
              status: 200,
              headers: { "Content-Type": "text/plain" },
            }),
          );
        }),
      );

      const onUrlImport = vi.fn();
      render(<Dropzone onUrlImport={onUrlImport} fileFilter={isImageFile} />);

      pasteViaFiles([makeFile("bad.pdf", "application/pdf")]);
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: en.dropzone.importMultipleUrls }));
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/photo.png\nhttps://example.com/notes.txt" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      const addBtn = await within(dialog).findByRole("button", { name: "Add 2 Files" });
      fireEvent.click(addBtn);

      await waitFor(() => {
        expect(onUrlImport).toHaveBeenCalledTimes(1);
      });
      expect(onUrlImport.mock.calls[0][0].name).toBe("photo.png");
      expect(within(dialog).queryByText("photo.png")).toBeNull();
      expect(within(dialog).getByText("notes.txt")).toBeDefined();
      expect(within(dialog).getByText(en.dropzone.unsupportedFileType)).toBeDefined();
      expect(screen.getAllByText(en.dropzone.unsupportedFileType)).toHaveLength(1);

      fireEvent.click(within(dialog).getByRole("button", { name: en.common.close }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText(en.dropzone.unsupportedFileType)).toBeNull();
    });

    it("names the rejected file's type on single-URL submit when the fetched file fails fileFilter", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/notes.txt",
                      filename: "notes.txt",
                      size: 12,
                      downloadUrl: "https://example.com/dl/notes.txt",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          return Promise.resolve(
            new Response("hello world", {
              status: 200,
              headers: { "Content-Type": "text/plain" },
            }),
          );
        }),
      );

      const onUrlImport = vi.fn();
      render(
        <Dropzone
          onUrlImport={onUrlImport}
          fileFilter={isImageFile}
          acceptDescription="PNG, JPG"
        />,
      );

      fireEvent.change(screen.getByPlaceholderText(en.dropzone.urlPlaceholder), {
        target: { value: "https://example.com/notes.txt" },
      });
      fireEvent.click(screen.getByRole("button", { name: en.dropzone.addUrlButton }));

      await waitFor(() => {
        expect(screen.getByText("TXT files are not supported by this tool")).toBeDefined();
      });
      expect(onUrlImport).not.toHaveBeenCalled();
    });

    it("preserves urlInput when onUrlImport returns false, including when onUrlImport updates while importSingleUrl is in flight (#3212)", async () => {
      let resolveFetchUrl: ((res: Response) => void) | undefined;
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return new Promise<Response>((resolve) => {
              resolveFetchUrl = resolve;
            });
          }
          return Promise.resolve(
            new Response("png-data", {
              status: 200,
              headers: { "Content-Type": "image/png" },
            }),
          );
        }),
      );

      const initialOnUrlImport = vi.fn<(_file: File) => boolean | undefined>(() => undefined);
      const refusingOnUrlImport = vi.fn<(_file: File) => boolean | undefined>(() => false);
      const acceptingOnUrlImport = vi.fn<(_file: File) => boolean | undefined>(() => undefined);

      const { rerender } = render(
        <Dropzone onUrlImport={initialOnUrlImport} fileFilter={isImageFile} />,
      );

      const urlInput = screen.getByPlaceholderText(en.dropzone.urlPlaceholder) as HTMLInputElement;
      fireEvent.change(urlInput, { target: { value: "https://example.com/photo.png" } });
      fireEvent.click(screen.getByRole("button", { name: en.dropzone.addUrlButton }));
      expect(resolveFetchUrl).toBeTypeOf("function");

      // Parent updates onUrlImport to refuse intake while importSingleUrl is in flight.
      rerender(<Dropzone onUrlImport={refusingOnUrlImport} fileFilter={isImageFile} />);
      await act(async () => {
        resolveFetchUrl?.(
          new Response(
            JSON.stringify({
              results: [
                {
                  success: true,
                  url: "https://example.com/photo.png",
                  filename: "photo.png",
                  size: 8,
                  downloadUrl: "https://example.com/dl/photo.png",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      });

      await waitFor(() => {
        expect(refusingOnUrlImport).toHaveBeenCalledTimes(1);
      });
      expect(initialOnUrlImport).not.toHaveBeenCalled();
      expect(urlInput.value).toBe("https://example.com/photo.png");

      // Once intake is accepted again, clicking Add with the preserved urlInput imports and clears it.
      rerender(<Dropzone onUrlImport={acceptingOnUrlImport} fileFilter={isImageFile} />);
      fireEvent.click(screen.getByRole("button", { name: en.dropzone.addUrlButton }));
      await act(async () => {
        resolveFetchUrl?.(
          new Response(
            JSON.stringify({
              results: [
                {
                  success: true,
                  url: "https://example.com/photo.png",
                  filename: "photo.png",
                  size: 8,
                  downloadUrl: "https://example.com/dl/photo.png",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      });

      await waitFor(() => {
        expect(acceptingOnUrlImport).toHaveBeenCalledTimes(1);
      });
      expect(urlInput.value).toBe("");
    });

    it("keeps UrlImportModal open, stops looping on first false, and preserves ready entries when onUrlImport returns false (#3212)", async () => {
      let resolveDownloads: (() => void) | undefined;
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/one.png",
                      filename: "one.png",
                      size: 8,
                      downloadUrl: "https://example.com/dl/one.png",
                    },
                    {
                      success: true,
                      url: "https://example.com/two.png",
                      filename: "two.png",
                      size: 8,
                      downloadUrl: "https://example.com/dl/two.png",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          return new Promise<Response>((resolve) => {
            const prev = resolveDownloads;
            resolveDownloads = () => {
              prev?.();
              resolve(
                new Response("png-data", {
                  status: 200,
                  headers: { "Content-Type": "image/png" },
                }),
              );
            };
          });
        }),
      );

      const initialOnUrlImport = vi.fn<(_file: File) => boolean | undefined>(() => undefined);
      const refusingOnUrlImport = vi.fn<(_file: File) => boolean | undefined>(() => false);
      const acceptingOnUrlImport = vi.fn<(_file: File) => boolean | undefined>(() => undefined);

      const { rerender } = render(
        <Dropzone onUrlImport={initialOnUrlImport} fileFilter={isImageFile} />,
      );

      pasteViaFiles([makeFile("bad.pdf", "application/pdf")]);
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: en.dropzone.importMultipleUrls }));
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/one.png\nhttps://example.com/two.png" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      const addBtn = await within(dialog).findByRole("button", { name: "Add 2 Files" });
      fireEvent.click(addBtn);

      // Update onUrlImport to refuse intake while addReadyFiles downloads are in flight.
      rerender(<Dropzone onUrlImport={refusingOnUrlImport} fileFilter={isImageFile} />);
      await act(async () => {
        resolveDownloads?.();
      });

      await waitFor(() => {
        expect(refusingOnUrlImport).toHaveBeenCalledTimes(1);
      });
      expect(initialOnUrlImport).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toBeDefined();
      expect(within(dialog).getByText("one.png")).toBeDefined();
      expect(within(dialog).getByText("two.png")).toBeDefined();
      expect(within(dialog).getByRole("button", { name: "Add 2 Files" })).toBeDefined();
      // Prior unsupported error is not cleared when intake was refused.
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();

      // Once intake is accepted again, clicking Add 2 Files imports both, clears error, and closes modal.
      resolveDownloads = undefined;
      rerender(<Dropzone onUrlImport={acceptingOnUrlImport} fileFilter={isImageFile} />);
      fireEvent.click(within(dialog).getByRole("button", { name: "Add 2 Files" }));
      await act(async () => {
        resolveDownloads?.();
      });

      await waitFor(() => {
        expect(acceptingOnUrlImport).toHaveBeenCalledTimes(2);
      });
      expect(acceptingOnUrlImport.mock.calls.map((c) => c[0].name)).toEqual(["one.png", "two.png"]);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText(en.dropzone.unsupportedFileType)).toBeNull();
    });

    it("calls the latest onImport and onClose props in UrlImportModal when updated while addReadyFiles is in flight (#3212)", async () => {
      let resolveDownload: ((res: Response) => void) | undefined;
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/one.png",
                      filename: "one.png",
                      size: 8,
                      downloadUrl: "https://example.com/dl/one.png",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          return new Promise<Response>((resolve) => {
            resolveDownload = resolve;
          });
        }),
      );

      const initialOnImport = vi.fn<(_files: File[]) => boolean | undefined>(() => undefined);
      const refusingOnImport = vi.fn<(_files: File[]) => boolean | undefined>(() => false);
      const acceptingOnImport = vi.fn<(_files: File[]) => boolean | undefined>(() => undefined);
      const initialOnClose = vi.fn();
      const updatedOnClose = vi.fn();

      const { rerender } = render(
        <UrlImportModal onClose={initialOnClose} onImport={initialOnImport} />,
      );

      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/one.png" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      const addBtn = await within(dialog).findByRole("button", { name: "Add 1 Files" });
      fireEvent.click(addBtn);
      expect(resolveDownload).toBeTypeOf("function");

      // Update both onImport (to refuse) and onClose while addReadyFiles is in flight.
      rerender(<UrlImportModal onClose={updatedOnClose} onImport={refusingOnImport} />);
      await act(async () => {
        resolveDownload?.(
          new Response("png-data", {
            status: 200,
            headers: { "Content-Type": "image/png" },
          }),
        );
      });

      await waitFor(() => {
        expect(refusingOnImport).toHaveBeenCalledTimes(1);
      });
      expect(initialOnImport).not.toHaveBeenCalled();
      expect(initialOnClose).not.toHaveBeenCalled();
      expect(updatedOnClose).not.toHaveBeenCalled();

      // Retry and update both callbacks while in flight to verify onCloseRef is called on acceptance.
      const finalOnClose = vi.fn();
      fireEvent.click(within(dialog).getByRole("button", { name: "Add 1 Files" }));
      rerender(<UrlImportModal onClose={finalOnClose} onImport={acceptingOnImport} />);
      await act(async () => {
        resolveDownload?.(
          new Response("png-data", {
            status: 200,
            headers: { "Content-Type": "image/png" },
          }),
        );
      });

      await waitFor(() => {
        expect(acceptingOnImport).toHaveBeenCalledTimes(1);
      });
      expect(updatedOnClose).not.toHaveBeenCalled();
      expect(finalOnClose).toHaveBeenCalledTimes(1);
    });

    it("marks all entries failed with retry buttons and keeps UrlImportModal open when every download in addReadyFiles fails (#3504)", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/a.png",
                      filename: "a.png",
                      size: 8,
                      downloadUrl: "https://example.com/dl/a.png",
                    },
                    {
                      success: true,
                      url: "https://example.com/b.png",
                      filename: "b.png",
                      size: 8,
                      downloadUrl: "https://example.com/dl/b.png",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          if (url.endsWith("/dl/a.png")) {
            return Promise.resolve(new Response("Not found", { status: 404 }));
          }
          return Promise.reject(new TypeError("Network error"));
        }),
      );

      const onUrlImport = vi.fn();
      render(<Dropzone onUrlImport={onUrlImport} fileFilter={isImageFile} />);

      fireEvent.click(screen.getByRole("button", { name: en.dropzone.importMultipleUrls }));
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/a.png\nhttps://example.com/b.png" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      const addBtn = await within(dialog).findByRole("button", { name: "Add 2 Files" });
      fireEvent.click(addBtn);

      await waitFor(() => {
        expect(within(dialog).getAllByTitle(en.urlImport.retryButton)).toHaveLength(2);
      });
      expect(onUrlImport).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toBe(dialog);
      expect(within(dialog).getByText("0 ready")).toBeDefined();
      const disabledAddBtn = within(dialog).getByRole("button", {
        name: "Add 0 Files",
      }) as HTMLButtonElement;
      expect(disabledAddBtn.disabled).toBe(true);
    });

    it("imports fulfilled files, removes them from the modal, marks failed downloads as failed, and stays open (#3504)", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/a.png",
                      filename: "a.png",
                      size: 8,
                      downloadUrl: "https://example.com/dl/a.png",
                    },
                    {
                      success: true,
                      url: "https://example.com/b.png",
                      filename: "b.png",
                      size: 8,
                      downloadUrl: "https://example.com/dl/b.png",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          if (url.endsWith("/dl/a.png")) {
            return Promise.resolve(
              new Response("png-a", {
                status: 200,
                headers: { "Content-Type": "image/png" },
              }),
            );
          }
          return Promise.resolve(new Response("Not found", { status: 404 }));
        }),
      );

      const onUrlImport = vi.fn();
      render(<Dropzone onUrlImport={onUrlImport} fileFilter={isImageFile} />);

      fireEvent.click(screen.getByRole("button", { name: en.dropzone.importMultipleUrls }));
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/a.png\nhttps://example.com/b.png" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      const addBtn = await within(dialog).findByRole("button", { name: "Add 2 Files" });
      fireEvent.click(addBtn);

      await waitFor(() => {
        expect(onUrlImport).toHaveBeenCalledTimes(1);
      });
      expect(onUrlImport.mock.calls[0][0].name).toBe("a.png");

      // Modal stays open; a.png was imported and removed so it won't be re-imported, while b.png shows failed + retry.
      expect(screen.getByRole("dialog")).toBe(dialog);
      expect(within(dialog).queryByText("a.png")).toBeNull();
      expect(within(dialog).getByText("b.png")).toBeDefined();
      const retryButtons = within(dialog).getAllByTitle(en.urlImport.retryButton);
      expect(retryButtons).toHaveLength(1);
      expect(within(dialog).getByText("0 ready")).toBeDefined();
      const disabledAddBtn = within(dialog).getByRole("button", {
        name: "Add 0 Files",
      }) as HTMLButtonElement;
      expect(disabledAddBtn.disabled).toBe(true);
    });

    it("preserves fulfilled entries as ready alongside failed entries when onImport returns false on partial download failure (#3504)", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/a.png",
                      filename: "a.png",
                      size: 8,
                      downloadUrl: "https://example.com/dl/a.png",
                    },
                    {
                      success: true,
                      url: "https://example.com/b.png",
                      filename: "b.png",
                      size: 8,
                      downloadUrl: "https://example.com/dl/b.png",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          if (url.endsWith("/dl/a.png")) {
            return Promise.resolve(
              new Response("png-a", {
                status: 200,
                headers: { "Content-Type": "image/png" },
              }),
            );
          }
          return Promise.resolve(new Response("Not found", { status: 404 }));
        }),
      );

      const refusingOnImport = vi.fn<(_files: File[]) => boolean | undefined>(() => false);
      const onClose = vi.fn();
      render(<UrlImportModal onClose={onClose} onImport={refusingOnImport} />);

      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/a.png\nhttps://example.com/b.png" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      const addBtn = await within(dialog).findByRole("button", { name: "Add 2 Files" });
      fireEvent.click(addBtn);

      await waitFor(() => {
        expect(refusingOnImport).toHaveBeenCalledTimes(1);
      });
      expect(onClose).not.toHaveBeenCalled();
      // a.png remains ready (not removed because onImport refused it); b.png is marked failed.
      expect(within(dialog).getByText("a.png")).toBeDefined();
      expect(within(dialog).getByText("b.png")).toBeDefined();
      expect(within(dialog).getAllByTitle(en.urlImport.retryButton)).toHaveLength(1);
      expect(within(dialog).getByRole("button", { name: "Add 1 Files" })).toBeDefined();
    });

    it("records download failure error message on failed entries and preserves non-contiguous indices in useUrlImport.addReadyFiles (#3504)", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: false,
                      url: "https://example.com/pre-failed.png",
                      error: "Initial fetch failed",
                    },
                    {
                      success: true,
                      url: "https://example.com/a.png",
                      filename: "a.png",
                      size: 8,
                      downloadUrl: "https://example.com/dl/a.png",
                    },
                    {
                      success: true,
                      url: "https://example.com/b.png",
                      filename: "b.png",
                      size: 8,
                      downloadUrl: "https://example.com/dl/b.png",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          if (url.endsWith("/dl/a.png")) {
            return Promise.resolve(
              new Response("png-a", {
                status: 200,
                headers: { "Content-Type": "image/png" },
              }),
            );
          }
          return Promise.resolve(new Response("Not found", { status: 404 }));
        }),
      );

      const { result } = renderHook(() => useUrlImport());
      await act(async () => {
        await result.current.importUrls([
          "https://example.com/pre-failed.png",
          "https://example.com/a.png",
          "https://example.com/b.png",
        ]);
      });
      expect(result.current.readyCount).toBe(2);
      expect(result.current.failedCount).toBe(1);

      let files!: AddReadyFilesResult;
      await act(async () => {
        files = await result.current.addReadyFiles();
      });

      expect(files.map((f: File) => f.name)).toEqual(["a.png"]);
      expect(files.failedCount).toBe(1);
      expect(files.fulfilledIndices).toEqual([1]);
      expect(result.current.readyCount).toBe(1);
      expect(result.current.failedCount).toBe(2);
      expect(result.current.entries).toEqual([
        expect.objectContaining({
          url: "https://example.com/pre-failed.png",
          status: "failed",
          error: "Initial fetch failed",
        }),
        expect.objectContaining({
          url: "https://example.com/a.png",
          status: "ready",
          filename: "a.png",
        }),
        expect.objectContaining({
          url: "https://example.com/b.png",
          status: "failed",
          filename: "b.png",
          error: en.urlImport.downloadFailed.replace("{status}", "404"),
        }),
      ]);

      act(() => {
        result.current.removeEntries(files.fulfilledIndices);
      });
      expect(result.current.entries).toEqual([
        expect.objectContaining({
          url: "https://example.com/pre-failed.png",
          status: "failed",
          error: "Initial fetch failed",
        }),
        expect.objectContaining({
          url: "https://example.com/b.png",
          status: "failed",
          filename: "b.png",
          error: en.urlImport.downloadFailed.replace("{status}", "404"),
        }),
      ]);
    });

    it.each(["reset", "cancel"] as const)(
      "aborts in-flight addReadyFiles downloads and ignores late settlements when %s is called (#3504)",
      async (method) => {
        let resolveDownload: ((res: Response) => void) | undefined;
        let downloadSignal: AbortSignal | null | undefined;
        vi.stubGlobal(
          "fetch",
          vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input);
            if (url.endsWith("/api/v1/fetch-urls")) {
              return Promise.resolve(
                new Response(
                  JSON.stringify({
                    results: [
                      {
                        success: true,
                        url: "https://example.com/a.png",
                        filename: "a.png",
                        size: 8,
                        downloadUrl: "https://example.com/dl/a.png",
                      },
                    ],
                  }),
                  { status: 200, headers: { "Content-Type": "application/json" } },
                ),
              );
            }
            downloadSignal = init?.signal;
            return new Promise<Response>((resolve) => {
              resolveDownload = resolve;
            });
          }),
        );

        const { result } = renderHook(() => useUrlImport());
        await act(async () => {
          await result.current.importUrls(["https://example.com/a.png"]);
        });

        let addPromise!: Promise<AddReadyFilesResult>;
        act(() => {
          addPromise = result.current.addReadyFiles();
        });
        expect(downloadSignal?.aborted).toBe(false);

        act(() => {
          result.current[method]();
        });
        expect(downloadSignal?.aborted).toBe(true);
        expect(result.current.entries).toEqual([]);

        let settledResult!: AddReadyFilesResult;
        await act(async () => {
          resolveDownload?.(new Response("Not found", { status: 404 }));
          settledResult = await addPromise;
        });
        expect(settledResult).toHaveLength(0);
        expect(settledResult.failedCount).toBe(0);
        expect(result.current.entries).toEqual([]);
      },
    );

    it("retries a failed entry in UrlImportModal under React 19 batching after partial-add index shift and adds it on second click (#3514)", async () => {
      let fetchUrlsCalls = 0;
      let downloadBCalls = 0;
      const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/api/v1/fetch-urls")) {
          fetchUrlsCalls += 1;
          const body = JSON.parse(String(init?.body ?? "{}")) as { urls: string[] };
          if (fetchUrlsCalls === 1) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/a.png",
                      filename: "a.png",
                      size: 8,
                      downloadUrl: "https://example.com/dl/a.png",
                    },
                    {
                      success: true,
                      url: "https://example.com/b.png",
                      filename: "b.png",
                      size: 16,
                      downloadUrl: "https://example.com/dl/b.png",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          expect(body.urls).toEqual(["https://example.com/b.png"]);
          return Promise.resolve(
            new Response(
              JSON.stringify({
                results: [
                  {
                    success: true,
                    url: "https://example.com/b.png",
                    filename: "b.png",
                    size: 16,
                    downloadUrl: "https://example.com/dl/b.png",
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            ),
          );
        }
        if (url.endsWith("/dl/a.png")) {
          return Promise.resolve(
            new Response("png-a", { status: 200, headers: { "Content-Type": "image/png" } }),
          );
        }
        downloadBCalls += 1;
        if (downloadBCalls === 1) {
          return Promise.resolve(new Response("Not found", { status: 404 }));
        }
        return Promise.resolve(
          new Response("png-b", { status: 200, headers: { "Content-Type": "image/png" } }),
        );
      });
      vi.stubGlobal("fetch", fetchMock);

      const onImport = vi.fn();
      const onClose = vi.fn();
      render(<UrlImportModal onClose={onClose} onImport={onImport} />);

      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/a.png\nhttps://example.com/b.png" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      // First Add: a.png succeeds and is removed; b.png fails download and shifts from index 1 to 0.
      const firstAddBtn = await within(dialog).findByRole("button", { name: "Add 2 Files" });
      fireEvent.click(firstAddBtn);

      const retryBtn = await within(dialog).findByTitle(en.urlImport.retryButton);
      expect(onImport).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.click(retryBtn);

      await waitFor(() => {
        expect(fetchUrlsCalls).toBe(2);
        expect(within(dialog).getByText("1 ready")).toBeDefined();
      });
      expect(within(dialog).queryByTitle(en.urlImport.retryButton)).toBeNull();
      const secondAddBtn = within(dialog).getByRole("button", {
        name: "Add 1 Files",
      }) as HTMLButtonElement;
      expect(secondAddBtn.disabled).toBe(false);

      fireEvent.click(secondAddBtn);
      await waitFor(() => {
        expect(onImport).toHaveBeenCalledTimes(2);
        expect(onClose).toHaveBeenCalledTimes(1);
      });
    });

    it("updates the matching entry by URL when removeEntries shifts indices while retryUrl is in flight (#3514)", async () => {
      let resolveRetry: ((res: Response) => void) | undefined;
      let fetchUrlsCalls = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            fetchUrlsCalls += 1;
            if (fetchUrlsCalls === 1) {
              return Promise.resolve(
                new Response(
                  JSON.stringify({
                    results: [
                      {
                        success: true,
                        url: "https://example.com/a.png",
                        filename: "a.png",
                        size: 8,
                        downloadUrl: "https://example.com/dl/a.png",
                      },
                      {
                        success: false,
                        url: "https://example.com/b.png",
                        error: "Initial error",
                      },
                      {
                        success: true,
                        url: "https://example.com/c.png",
                        filename: "c.png",
                        size: 8,
                        downloadUrl: "https://example.com/dl/c.png",
                      },
                    ],
                  }),
                  { status: 200, headers: { "Content-Type": "application/json" } },
                ),
              );
            }
            return new Promise<Response>((resolve) => {
              resolveRetry = resolve;
            });
          }
          return Promise.resolve(new Response("ok", { status: 200 }));
        }),
      );

      const { result } = renderHook(() => useUrlImport());
      await act(async () => {
        await result.current.importUrls([
          "https://example.com/a.png",
          "https://example.com/b.png",
          "https://example.com/c.png",
        ]);
      });

      let retryPromise!: Promise<void>;
      act(() => {
        retryPromise = result.current.retryUrl(1);
      });
      expect(result.current.entries[1]?.status).toBe("fetching");

      // Shift indices by removing index 0 (a.png) while retry for b.png (now index 0) is in flight.
      act(() => {
        result.current.removeEntries([0]);
      });
      expect(result.current.entries.map((e: { url: string }) => e.url)).toEqual([
        "https://example.com/b.png",
        "https://example.com/c.png",
      ]);

      await act(async () => {
        resolveRetry?.(
          new Response(
            JSON.stringify({
              results: [
                {
                  success: true,
                  url: "https://example.com/b.png",
                  filename: "b.png",
                  size: 12,
                  downloadUrl: "https://example.com/dl/b.png",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
        await retryPromise;
      });

      expect(result.current.entries).toEqual([
        expect.objectContaining({
          url: "https://example.com/b.png",
          status: "ready",
          filename: "b.png",
          size: 12,
        }),
        expect.objectContaining({
          url: "https://example.com/c.png",
          status: "ready",
          filename: "c.png",
        }),
      ]);
    });

    it.each(["cancel", "reset", "importUrls"] as const)(
      "aborts in-flight retryUrl requests and ignores late settlements when %s is called (#3514)",
      async (action) => {
        let resolveRetry: ((res: Response) => void) | undefined;
        let retrySignal: AbortSignal | null | undefined;
        let fetchUrlsCalls = 0;
        vi.stubGlobal(
          "fetch",
          vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
            fetchUrlsCalls += 1;
            if (fetchUrlsCalls === 1) {
              return Promise.resolve(
                new Response(
                  JSON.stringify({
                    results: [
                      {
                        success: false,
                        url: "https://example.com/b.png",
                        error: "Initial error",
                      },
                    ],
                  }),
                  { status: 200, headers: { "Content-Type": "application/json" } },
                ),
              );
            }
            if (fetchUrlsCalls === 2) {
              retrySignal = init?.signal;
              return new Promise<Response>((resolve) => {
                resolveRetry = resolve;
              });
            }
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/c.png",
                      filename: "c.png",
                      size: 8,
                      downloadUrl: "https://example.com/dl/c.png",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }),
        );

        const { result } = renderHook(() => useUrlImport());
        await act(async () => {
          await result.current.importUrls(["https://example.com/b.png"]);
        });

        let retryPromise!: Promise<void>;
        act(() => {
          retryPromise = result.current.retryUrl(0);
        });
        expect(retrySignal).toBeInstanceOf(AbortSignal);
        expect(retrySignal?.aborted).toBe(false);

        await act(async () => {
          if (action === "importUrls") {
            await result.current.importUrls(["https://example.com/c.png"]);
          } else {
            result.current[action]();
          }
        });
        expect(retrySignal?.aborted).toBe(true);

        await act(async () => {
          resolveRetry?.(
            new Response(
              JSON.stringify({
                results: [
                  {
                    success: true,
                    url: "https://example.com/b.png",
                    filename: "b.png",
                    size: 16,
                    downloadUrl: "https://example.com/dl/b.png",
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            ),
          );
          await retryPromise;
        });

        if (action === "importUrls") {
          expect(result.current.entries).toEqual([
            expect.objectContaining({
              url: "https://example.com/c.png",
              status: "ready",
            }),
          ]);
        } else {
          expect(result.current.entries).toEqual([]);
        }
      },
    );

    it("disables retry buttons in UrlImportModal while addReadyFiles is in flight (#3514)", async () => {
      let resolveDownload: ((res: Response) => void) | undefined;
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/a.png",
                      filename: "a.png",
                      size: 8,
                      downloadUrl: "https://example.com/dl/a.png",
                    },
                    {
                      success: false,
                      url: "https://example.com/b.png",
                      error: "Failed",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          return new Promise<Response>((resolve) => {
            resolveDownload = resolve;
          });
        }),
      );

      render(<UrlImportModal onClose={vi.fn()} onImport={vi.fn()} />);
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/a.png\nhttps://example.com/b.png" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      const addBtn = await within(dialog).findByRole("button", { name: "Add 1 Files" });
      const retryBtn = within(dialog).getByTitle(en.urlImport.retryButton) as HTMLButtonElement;
      expect(retryBtn.disabled).toBe(false);

      fireEvent.click(addBtn);
      expect(retryBtn.disabled).toBe(true);

      await act(async () => {
        resolveDownload?.(
          new Response("png-a", { status: 200, headers: { "Content-Type": "image/png" } }),
        );
      });
    });

    it("marks the retried entry failed by URL when retryUrl throws after an index shift (#3514)", async () => {
      let rejectRetry: ((err: Error) => void) | undefined;
      let fetchUrlsCalls = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            fetchUrlsCalls += 1;
            if (fetchUrlsCalls === 1) {
              return Promise.resolve(
                new Response(
                  JSON.stringify({
                    results: [
                      {
                        success: true,
                        url: "https://example.com/a.png",
                        filename: "a.png",
                        size: 8,
                        downloadUrl: "https://example.com/dl/a.png",
                      },
                      {
                        success: false,
                        url: "https://example.com/b.png",
                        error: "Initial error",
                      },
                      {
                        success: true,
                        url: "https://example.com/c.png",
                        filename: "c.png",
                        size: 8,
                        downloadUrl: "https://example.com/dl/c.png",
                      },
                    ],
                  }),
                  { status: 200, headers: { "Content-Type": "application/json" } },
                ),
              );
            }
            return new Promise<Response>((_resolve, reject) => {
              rejectRetry = reject;
            });
          }
          return Promise.resolve(new Response("ok", { status: 200 }));
        }),
      );

      const { result } = renderHook(() => useUrlImport());
      await act(async () => {
        await result.current.importUrls([
          "https://example.com/a.png",
          "https://example.com/b.png",
          "https://example.com/c.png",
        ]);
      });

      let retryPromise!: Promise<void>;
      act(() => {
        retryPromise = result.current.retryUrl(1);
      });
      act(() => {
        result.current.removeEntries([0]);
      });

      await act(async () => {
        rejectRetry?.(new Error("Retry network failure"));
        await retryPromise;
      });

      expect(result.current.entries).toEqual([
        expect.objectContaining({
          url: "https://example.com/b.png",
          status: "failed",
          error: "Retry network failure",
        }),
        expect.objectContaining({
          url: "https://example.com/c.png",
          status: "ready",
          filename: "c.png",
        }),
      ]);
    });

    it("marks the retried entry failed when retryUrl receives an empty results array and ignores out-of-bounds indices (#3514)", async () => {
      let fetchUrlsCalls = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn(() => {
          fetchUrlsCalls += 1;
          if (fetchUrlsCalls === 1) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: false,
                      url: "https://example.com/b.png",
                      error: "Initial error",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          return Promise.resolve(
            new Response(JSON.stringify({ results: [] }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          );
        }),
      );

      const { result } = renderHook(() => useUrlImport());
      await act(async () => {
        await result.current.importUrls(["https://example.com/b.png"]);
      });

      await act(async () => {
        await result.current.retryUrl(99);
      });
      expect(fetchUrlsCalls).toBe(1);

      await act(async () => {
        await result.current.retryUrl(0);
      });
      expect(fetchUrlsCalls).toBe(2);
      expect(result.current.entries).toEqual([
        expect.objectContaining({
          url: "https://example.com/b.png",
          status: "failed",
          error: en.urlImport.failedStatus,
        }),
      ]);
    });

    it("aborts a prior in-flight retry for the same URL and ignores AbortError rejection without clearing the replacement controller (#3514)", async () => {
      const retrySignals: Array<AbortSignal | null | undefined> = [];
      const retryRejects: Array<(err: Error) => void> = [];
      let fetchUrlsCalls = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
          fetchUrlsCalls += 1;
          if (fetchUrlsCalls === 1) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: false,
                      url: "https://example.com/b.png",
                      error: "Initial error",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          retrySignals.push(init?.signal);
          return new Promise<Response>((_resolve, reject) => {
            retryRejects.push(reject);
          });
        }),
      );

      const { result } = renderHook(() => useUrlImport());
      await act(async () => {
        await result.current.importUrls(["https://example.com/b.png"]);
      });

      let firstRetry!: Promise<void>;
      let secondRetry!: Promise<void>;
      act(() => {
        firstRetry = result.current.retryUrl(0);
      });
      act(() => {
        secondRetry = result.current.retryUrl(0);
      });

      expect(retrySignals).toHaveLength(2);
      expect(retrySignals[0]?.aborted).toBe(true);
      expect(retrySignals[1]?.aborted).toBe(false);

      // First retry rejects with AbortError; entry stays in "fetching" for the second retry.
      await act(async () => {
        retryRejects[0]?.(Object.assign(new Error("Aborted"), { name: "AbortError" }));
        await firstRetry;
      });
      expect(result.current.entries[0]?.status).toBe("fetching");

      // Second controller is still registered in retryAbortRef and aborted by cancel().
      act(() => {
        result.current.cancel();
      });
      expect(retrySignals[1]?.aborted).toBe(true);

      await act(async () => {
        retryRejects[1]?.(Object.assign(new Error("Aborted"), { name: "AbortError" }));
        await secondRetry;
      });
      expect(result.current.entries).toEqual([]);
    });

    it("keeps UrlImportModal open, removes the fulfilled subset, and preserves a failed entry from initial fetch-urls when ready downloads succeed (#3680)", async () => {
      let fetchUrlsCalls = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            fetchUrlsCalls += 1;
            if (fetchUrlsCalls === 1) {
              return Promise.resolve(
                new Response(
                  JSON.stringify({
                    results: [
                      {
                        success: true,
                        url: "https://example.com/a.png",
                        filename: "a.png",
                        size: 8,
                        downloadUrl: "https://example.com/dl/a.png",
                      },
                      {
                        success: false,
                        url: "https://example.com/b.png",
                        error: "Upstream timeout",
                      },
                    ],
                  }),
                  { status: 200, headers: { "Content-Type": "application/json" } },
                ),
              );
            }
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/b.png",
                      filename: "b.png",
                      size: 12,
                      downloadUrl: "https://example.com/dl/b.png",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          if (url.endsWith("/dl/a.png")) {
            return Promise.resolve(
              new Response("png-a", { status: 200, headers: { "Content-Type": "image/png" } }),
            );
          }
          return Promise.resolve(
            new Response("png-b", { status: 200, headers: { "Content-Type": "image/png" } }),
          );
        }),
      );

      let acceptImport = false;
      const onImport = vi.fn<(_files: File[]) => boolean | undefined>(() =>
        acceptImport ? undefined : false,
      );
      const onClose = vi.fn();
      render(<UrlImportModal onClose={onClose} onImport={onImport} />);

      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/a.png\nhttps://example.com/b.png" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      // First click: onImport refuses the ready subset, so a.png stays ready alongside failed b.png.
      const firstAddBtn = await within(dialog).findByRole("button", { name: "Add 1 Files" });
      fireEvent.click(firstAddBtn);

      await waitFor(() => {
        expect(onImport).toHaveBeenCalledTimes(1);
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(within(dialog).getByText("a.png")).toBeDefined();
      expect(within(dialog).getByText("b.png")).toBeDefined();

      // Second click: onImport accepts the ready subset; a.png is removed while modal stays open for b.png.
      acceptImport = true;
      fireEvent.click(within(dialog).getByRole("button", { name: "Add 1 Files" }));

      await waitFor(() => {
        expect(onImport).toHaveBeenCalledTimes(2);
      });
      expect(onImport.mock.calls[1]?.[0]?.map((f: File) => f.name)).toEqual(["a.png"]);
      expect(onClose).not.toHaveBeenCalled();
      expect(within(dialog).queryByText("a.png")).toBeNull();
      expect(within(dialog).getByText("b.png")).toBeDefined();
      const retryBtn = within(dialog).getByTitle(en.urlImport.retryButton);
      const disabledAddBtn = within(dialog).getByRole("button", {
        name: "Add 0 Files",
      }) as HTMLButtonElement;
      expect(disabledAddBtn.disabled).toBe(true);

      fireEvent.click(retryBtn);
      const secondAddBtn = (await within(dialog).findByRole("button", {
        name: "Add 1 Files",
      })) as HTMLButtonElement;
      expect(secondAddBtn.disabled).toBe(false);

      fireEvent.click(secondAddBtn);
      await waitFor(() => {
        expect(onImport).toHaveBeenCalledTimes(3);
        expect(onClose).toHaveBeenCalledTimes(1);
      });
      expect(onImport.mock.calls[2]?.[0]?.map((f: File) => f.name)).toEqual(["b.png"]);
    });

    it("disables Back and Add buttons in UrlImportModal while a retryUrl request is in flight (#3680)", async () => {
      let resolveRetry: ((res: Response) => void) | undefined;
      let fetchUrlsCalls = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            fetchUrlsCalls += 1;
            if (fetchUrlsCalls === 1) {
              return Promise.resolve(
                new Response(
                  JSON.stringify({
                    results: [
                      {
                        success: true,
                        url: "https://example.com/a.png",
                        filename: "a.png",
                        size: 8,
                        downloadUrl: "https://example.com/dl/a.png",
                      },
                      {
                        success: false,
                        url: "https://example.com/b.png",
                        error: "Failed",
                      },
                    ],
                  }),
                  { status: 200, headers: { "Content-Type": "application/json" } },
                ),
              );
            }
            return new Promise<Response>((resolve) => {
              resolveRetry = resolve;
            });
          }
          return Promise.resolve(
            new Response("png-data", { status: 200, headers: { "Content-Type": "image/png" } }),
          );
        }),
      );

      const onImport = vi.fn();
      const onClose = vi.fn();
      render(<UrlImportModal onClose={onClose} onImport={onImport} />);

      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/a.png\nhttps://example.com/b.png" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      const addBtn = (await within(dialog).findByRole("button", {
        name: "Add 1 Files",
      })) as HTMLButtonElement;
      const backBtn = within(dialog).getByRole("button", {
        name: en.common.back,
      }) as HTMLButtonElement;
      const retryBtn = within(dialog).getByTitle(en.urlImport.retryButton);

      expect(addBtn.disabled).toBe(false);
      expect(backBtn.disabled).toBe(false);
      expect(within(dialog).getByText("Failed")).toBeDefined();

      fireEvent.click(retryBtn);

      expect(addBtn.disabled).toBe(true);
      expect(backBtn.disabled).toBe(true);
      expect(within(dialog).queryByText("Failed")).toBeNull();

      // First retry fails: Back and Add 1 Files re-enable while b.png stays failed.
      await act(async () => {
        resolveRetry?.(
          new Response(
            JSON.stringify({
              results: [
                {
                  success: false,
                  url: "https://example.com/b.png",
                  error: "Still failing",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      });

      const retryBtnAfterFail = await within(dialog).findByTitle(en.urlImport.retryButton);
      expect(within(dialog).getByText("Still failing")).toBeDefined();
      expect(addBtn.disabled).toBe(false);
      expect(backBtn.disabled).toBe(false);

      // Second retry succeeds: Back and Add 2 Files disable while in flight, then re-enable.
      fireEvent.click(retryBtnAfterFail);
      expect(addBtn.disabled).toBe(true);
      expect(backBtn.disabled).toBe(true);
      expect(within(dialog).queryByText("Still failing")).toBeNull();

      await act(async () => {
        resolveRetry?.(
          new Response(
            JSON.stringify({
              results: [
                {
                  success: true,
                  url: "https://example.com/b.png",
                  filename: "b.png",
                  size: 16,
                  downloadUrl: "https://example.com/dl/b.png",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      });

      const updatedAddBtn = (await within(dialog).findByRole("button", {
        name: "Add 2 Files",
      })) as HTMLButtonElement;
      expect(updatedAddBtn.disabled).toBe(false);
      expect(backBtn.disabled).toBe(false);
      expect(within(dialog).queryByText("Still failing")).toBeNull();
      expect(within(dialog).getByText("16 B")).toBeDefined();

      fireEvent.click(backBtn);
      expect(within(dialog).queryByText("a.png")).toBeNull();
      expect(within(dialog).queryByText("b.png")).toBeNull();
      expect(within(dialog).getByRole("button", { name: en.urlImport.importButton })).toBeDefined();
    });

    it("renders entry.error or falls back to t.urlImport.failedStatus on failed rows in UrlImportModal and formats download errors via failedAnswerMessage (#3515)", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: false,
                      url: "https://example.com/missing.png",
                      error: "HTTP 404 Not Found",
                    },
                    {
                      success: false,
                      url: "https://example.com/no-error.png",
                    },
                    {
                      success: true,
                      url: "https://example.com/dl-fail.png",
                      filename: "dl-fail.png",
                      size: 16,
                      downloadUrl: "https://example.com/dl/dl-fail.png",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          return Promise.resolve(
            new Response(
              JSON.stringify({ error: "Expired download token", details: "TTL exceeded" }),
              { status: 410, headers: { "Content-Type": "application/json" } },
            ),
          );
        }),
      );

      render(<UrlImportModal onClose={vi.fn()} onImport={vi.fn()} />);

      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: {
          value:
            "https://example.com/missing.png\nhttps://example.com/no-error.png\nhttps://example.com/dl-fail.png",
        },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      // Wait for initial fetch-urls results to render.
      const addBtn = await within(dialog).findByRole("button", { name: "Add 1 Files" });
      const missingErrorEl = within(dialog).getByText("HTTP 404 Not Found");
      expect(missingErrorEl).toBeDefined();
      expect(missingErrorEl.getAttribute("title")).toBe("HTTP 404 Not Found");
      expect(missingErrorEl.className).toContain("max-w-[50%]");
      const fallbackErrorEl = within(dialog).getByText(en.urlImport.failedStatus);
      expect(fallbackErrorEl).toBeDefined();
      expect(fallbackErrorEl.getAttribute("title")).toBe(en.urlImport.failedStatus);

      // Trigger addReadyFiles, which fails download with a JSON error body.
      fireEvent.click(addBtn);

      expect(
        await within(dialog).findByText(en.urlImport.downloadFailed.replace("{status}", "410")),
      ).toBeDefined();
    });

    it("surfaces server error and failedAnswerMessage on Dropzone single-URL submit and falls back to t.dropzone.urlFetchFailed when no message is available (#3703)", async () => {
      let step:
        | "per-url-error"
        | "missing-error"
        | "empty-results"
        | "missing-download-url"
        | "fetch-422"
        | "download-410"
        | "empty-error" = "per-url-error";
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            if (step === "per-url-error") {
              return Promise.resolve(
                new Response(
                  JSON.stringify({
                    results: [
                      {
                        success: false,
                        url: "https://example.com/missing.png",
                        error: "HTTP 404 Not Found",
                      },
                    ],
                  }),
                  { status: 200, headers: { "Content-Type": "application/json" } },
                ),
              );
            }
            if (step === "missing-error") {
              return Promise.resolve(
                new Response(
                  JSON.stringify({
                    results: [
                      {
                        success: false,
                        url: "https://example.com/missing.png",
                      },
                    ],
                  }),
                  { status: 200, headers: { "Content-Type": "application/json" } },
                ),
              );
            }
            if (step === "empty-results") {
              return Promise.resolve(
                new Response(JSON.stringify({ results: [] }), {
                  status: 200,
                  headers: { "Content-Type": "application/json" },
                }),
              );
            }
            if (step === "missing-download-url") {
              return Promise.resolve(
                new Response(
                  JSON.stringify({
                    results: [
                      {
                        success: true,
                        url: "https://example.com/incomplete.png",
                        filename: "incomplete.png",
                      },
                    ],
                  }),
                  { status: 200, headers: { "Content-Type": "application/json" } },
                ),
              );
            }
            if (step === "fetch-422") {
              return Promise.resolve(
                new Response(
                  JSON.stringify({
                    error: "File exceeds maximum size of 100MB",
                    details: "Limit is 100MB",
                  }),
                  { status: 422, headers: { "Content-Type": "application/json" } },
                ),
              );
            }
            if (step === "empty-error") {
              return Promise.reject(new Error(""));
            }
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/dl-fail.png",
                      filename: "dl-fail.png",
                      size: 16,
                      downloadUrl: "https://example.com/dl/dl-fail.png",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          return Promise.resolve(
            new Response(
              JSON.stringify({ error: "Expired download token", details: "TTL exceeded" }),
              { status: 410, headers: { "Content-Type": "application/json" } },
            ),
          );
        }),
      );

      const onUrlImport = vi.fn();
      render(<Dropzone onUrlImport={onUrlImport} fileFilter={isImageFile} />);

      const input = screen.getByPlaceholderText(en.dropzone.urlPlaceholder) as HTMLInputElement;
      const addButton = screen.getByRole("button", { name: en.dropzone.addUrlButton });

      // 1. Per-URL error string from results[0].error
      fireEvent.change(input, { target: { value: "https://example.com/missing.png" } });
      fireEvent.click(addButton);
      expect(await screen.findByText("HTTP 404 Not Found")).toBeDefined();
      expect(screen.queryByText(en.dropzone.urlFetchFailed)).toBeNull();
      expect(input.value).toBe("https://example.com/missing.png");
      expect(onUrlImport).not.toHaveBeenCalled();

      // 2. Missing error field on results[0] falls back to t.dropzone.urlFetchFailed
      step = "missing-error";
      fireEvent.click(addButton);
      expect(await screen.findByText(en.dropzone.urlFetchFailed)).toBeDefined();

      // 3. Empty results array falls back to t.dropzone.urlFetchFailed
      fireEvent.change(input, { target: { value: "https://example.com/empty.png" } });
      step = "empty-results";
      fireEvent.click(addButton);
      expect(await screen.findByText(en.dropzone.urlFetchFailed)).toBeDefined();

      // 4. Incomplete result (success: true without downloadUrl) falls back to t.dropzone.urlFetchFailed
      fireEvent.change(input, { target: { value: "https://example.com/incomplete.png" } });
      step = "missing-download-url";
      fireEvent.click(addButton);
      expect(await screen.findByText(en.dropzone.urlFetchFailed)).toBeDefined();

      // 5. Non-2xx response from fetch-urls formatted via failedAnswerMessage
      step = "fetch-422";
      fireEvent.click(addButton);
      expect(
        await screen.findByText(en.urlImport.fetchFailed.replace("{status}", "422")),
      ).toBeDefined();

      // 6. Non-2xx response from downloadAsFile formatted via failedAnswerMessage
      step = "download-410";
      fireEvent.click(addButton);
      expect(
        await screen.findByText(en.urlImport.downloadFailed.replace("{status}", "410")),
      ).toBeDefined();

      // 7. Rejected Error with empty message falls back to t.dropzone.urlFetchFailed
      step = "empty-error";
      fireEvent.click(addButton);
      expect(await screen.findByText(en.dropzone.urlFetchFailed)).toBeDefined();
    });

    it("returns null without throwing when importSingleUrl is aborted or superseded and does not strand importUrls (#3703)", async () => {
      const fetchUrlsSignals: Array<AbortSignal | null | undefined> = [];
      const fetchUrlsResolvers: Array<{
        resolve: (res: Response) => void;
        reject: (err: Error) => void;
      }> = [];
      let downloadSignal: AbortSignal | null | undefined;
      let resolveDownload: ((res: Response) => void) | undefined;
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            fetchUrlsSignals.push(init?.signal);
            return new Promise<Response>((resolve, reject) => {
              fetchUrlsResolvers.push({ resolve, reject });
            });
          }
          downloadSignal = init?.signal;
          return new Promise<Response>((resolve) => {
            resolveDownload = resolve;
          });
        }),
      );

      const { result } = renderHook(() => useUrlImport());

      // 1. Calling importSingleUrl while importUrls is in flight does not abort importUrls or strand importing
      let bulkPromise!: Promise<void>;
      act(() => {
        bulkPromise = result.current.importUrls(["https://example.com/bulk.png"]);
      });
      expect(result.current.importing).toBe(true);
      expect(fetchUrlsSignals[0]?.aborted).toBe(false);

      let firstSinglePromise!: Promise<File | null>;
      act(() => {
        firstSinglePromise = result.current.importSingleUrl("https://example.com/first.png");
      });
      expect(fetchUrlsSignals[0]?.aborted).toBe(false);
      expect(fetchUrlsSignals[1]?.aborted).toBe(false);

      // 2. Calling importSingleUrl a second time aborts the first importSingleUrl
      let secondSinglePromise!: Promise<File | null>;
      act(() => {
        secondSinglePromise = result.current.importSingleUrl("https://example.com/second.png");
      });
      expect(fetchUrlsSignals[1]?.aborted).toBe(true);
      expect(fetchUrlsSignals[2]?.aborted).toBe(false);

      // First importSingleUrl resolves after being aborted (post-resolve abort guard on fetchUrls)
      let firstFile: File | null = undefined as unknown as File | null;
      await act(async () => {
        fetchUrlsResolvers[1]?.resolve(
          new Response(
            JSON.stringify({
              results: [{ success: false, url: "https://example.com/first.png", error: "Stale" }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
        firstFile = await firstSinglePromise;
      });
      expect(firstFile).toBeNull();

      // Bulk importUrls completes normally and clears importing
      await act(async () => {
        fetchUrlsResolvers[0]?.resolve(
          new Response(
            JSON.stringify({
              results: [
                {
                  success: true,
                  url: "https://example.com/bulk.png",
                  filename: "bulk.png",
                  size: 8,
                  downloadUrl: "https://example.com/dl/bulk.png",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
        await bulkPromise;
      });
      expect(result.current.importing).toBe(false);

      // 3. Second importSingleUrl advances to downloadAsFile, then cancel() aborts it before download resolves
      await act(async () => {
        fetchUrlsResolvers[2]?.resolve(
          new Response(
            JSON.stringify({
              results: [
                {
                  success: true,
                  url: "https://example.com/second.png",
                  filename: "second.png",
                  size: 8,
                  downloadUrl: "https://example.com/dl/second.png",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      });
      expect(downloadSignal?.aborted).toBe(false);

      act(() => {
        result.current.cancel();
      });
      expect(downloadSignal?.aborted).toBe(true);

      let secondFile: File | null = undefined as unknown as File | null;
      await act(async () => {
        resolveDownload?.(
          new Response("png-data", { status: 200, headers: { "Content-Type": "image/png" } }),
        );
        secondFile = await secondSinglePromise;
      });
      expect(secondFile).toBeNull();

      // 4. Rejecting with AbortError also resolves to null
      let thirdSinglePromise!: Promise<File | null>;
      act(() => {
        thirdSinglePromise = result.current.importSingleUrl("https://example.com/third.png");
      });
      let thirdFile: File | null = undefined as unknown as File | null;
      await act(async () => {
        fetchUrlsResolvers[3]?.reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
        thirdFile = await thirdSinglePromise;
      });
      expect(thirdFile).toBeNull();
    });

    it("ignores duplicate single-URL submit while in flight and does not show urlFetchFailed when importSingleUrl resolves to null (#3703)", async () => {
      let fetchCalls = 0;
      let rejectFetch: ((err: Error) => void) | undefined;
      vi.stubGlobal(
        "fetch",
        vi.fn(() => {
          fetchCalls += 1;
          return new Promise<Response>((_resolve, reject) => {
            rejectFetch = reject;
          });
        }),
      );

      const onUrlImport = vi.fn();
      render(<Dropzone onUrlImport={onUrlImport} fileFilter={isImageFile} />);

      const input = screen.getByPlaceholderText(en.dropzone.urlPlaceholder) as HTMLInputElement;
      fireEvent.change(input, { target: { value: "https://example.com/a.png" } });
      fireEvent.keyDown(input, { key: "Enter" });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(fetchCalls).toBe(1);

      await act(async () => {
        rejectFetch?.(Object.assign(new Error("Aborted"), { name: "AbortError" }));
      });

      expect(screen.queryByText(en.dropzone.urlFetchFailed)).toBeNull();
      expect(onUrlImport).not.toHaveBeenCalled();
    });

    it("pauses Dropzone error auto-clear while UrlImportModal is open on partial download failure and starts the 5s timer on close (#3516)", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/photo.png",
                      filename: "photo.png",
                      size: 16,
                      downloadUrl: "https://example.com/dl/photo.png",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          return Promise.resolve(new Response("Not found", { status: 404 }));
        }),
      );

      const onUrlImport = vi.fn();
      render(<Dropzone onUrlImport={onUrlImport} fileFilter={isImageFile} />);

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      pasteViaFiles([makeFile("notes.txt", "text/plain")]);
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: en.dropzone.importMultipleUrls }));
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/photo.png" },
      });
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));
      });

      const addBtn = within(dialog).getByRole("button", { name: "Add 1 Files" });
      await act(async () => {
        fireEvent.click(addBtn);
      });

      expect(within(dialog).getByTitle(en.urlImport.retryButton)).toBeDefined();
      expect(onUrlImport).not.toHaveBeenCalled();
      expect(within(dialog).getByText("photo.png")).toBeDefined();
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();

      // Waiting > 5 seconds while UrlImportModal remains open must not auto-clear the Dropzone error.
      act(() => {
        vi.advanceTimersByTime(10_000);
      });
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();

      // Closing UrlImportModal starts the 5-second auto-dismiss timer so the user sees the error.
      fireEvent.click(within(dialog).getByRole("button", { name: en.common.close }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();

      // Re-opening UrlImportModal mid-countdown cancels the active timer until the modal closes again.
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: en.dropzone.importMultipleUrls }));
      const reopenedDialog = screen.getByRole("dialog");
      act(() => {
        vi.advanceTimersByTime(10_000);
      });
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();

      fireEvent.click(within(reopenedDialog).getByRole("button", { name: en.common.close }));
      expect(screen.queryByRole("dialog")).toBeNull();

      act(() => {
        vi.advanceTimersByTime(4999);
      });
      expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(screen.queryByText(en.dropzone.unsupportedFileType)).toBeNull();
    });

    it("marks fileFilter-rejected entries as failed in UrlImportModal and preserves their error when a failed sibling URL is retried and imported (#3731)", async () => {
      let fetchUrlsCalls = 0;
      let photoDownloadCalls = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            fetchUrlsCalls += 1;
            const body = JSON.parse(String(init?.body ?? "{}")) as { urls: string[] };
            if (fetchUrlsCalls === 1) {
              return Promise.resolve(
                new Response(
                  JSON.stringify({
                    results: [
                      {
                        success: true,
                        url: "https://example.com/notes.txt",
                        filename: "notes.txt",
                        size: 12,
                        downloadUrl: "https://example.com/dl/notes.txt",
                      },
                      {
                        success: true,
                        url: "https://example.com/photo.png",
                        filename: "photo.png",
                        size: 16,
                        downloadUrl: "https://example.com/dl/photo.png",
                      },
                    ],
                  }),
                  { status: 200, headers: { "Content-Type": "application/json" } },
                ),
              );
            }
            expect(body.urls).toEqual(["https://example.com/photo.png"]);
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/photo.png",
                      filename: "photo.png",
                      size: 16,
                      downloadUrl: "https://example.com/dl/photo.png",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          if (url.endsWith("/dl/notes.txt")) {
            return Promise.resolve(
              new Response("hello world", {
                status: 200,
                headers: { "Content-Type": "text/plain" },
              }),
            );
          }
          photoDownloadCalls += 1;
          if (photoDownloadCalls === 1) {
            return Promise.resolve(new Response("Not found", { status: 404 }));
          }
          return Promise.resolve(
            new Response("png-data", {
              status: 200,
              headers: { "Content-Type": "image/png" },
            }),
          );
        }),
      );

      const onUrlImport = vi.fn();
      render(<Dropzone onUrlImport={onUrlImport} fileFilter={isImageFile} />);

      fireEvent.click(screen.getByRole("button", { name: en.dropzone.importMultipleUrls }));
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/notes.txt\nhttps://example.com/photo.png" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      // Step 2: First click of Add 2 Files: notes.txt downloads (200 text/plain) and fails checkFile;
      // photo.png fails download (404). Both stay in UrlImportModal as failed with their errors.
      const firstAddBtn = await within(dialog).findByRole("button", { name: "Add 2 Files" });
      fireEvent.click(firstAddBtn);

      await waitFor(() => {
        expect(within(dialog).getAllByTitle(en.urlImport.retryButton)).toHaveLength(2);
      });
      expect(onUrlImport).not.toHaveBeenCalled();
      expect(within(dialog).getByText("notes.txt")).toBeDefined();
      expect(within(dialog).getByText(en.dropzone.unsupportedFileType)).toBeDefined();
      expect(within(dialog).getByText("photo.png")).toBeDefined();
      expect(
        within(dialog).getByText(en.urlImport.downloadFailed.replace("{status}", "404")),
      ).toBeDefined();
      expect(within(dialog).getByText("0 ready")).toBeDefined();

      // Step 3: Retry photo.png (index 1), then click Add 1 Files.
      const retryButtons = within(dialog).getAllByTitle(en.urlImport.retryButton);
      fireEvent.click(retryButtons[1]);

      const secondAddBtn = (await within(dialog).findByRole("button", {
        name: "Add 1 Files",
      })) as HTMLButtonElement;
      expect(secondAddBtn.disabled).toBe(false);
      // notes.txt error is still displayed before clicking Add 1 Files.
      expect(within(dialog).getByText("notes.txt")).toBeDefined();
      expect(within(dialog).getByText(en.dropzone.unsupportedFileType)).toBeDefined();

      fireEvent.click(secondAddBtn);

      await waitFor(() => {
        expect(onUrlImport).toHaveBeenCalledTimes(1);
      });
      expect(onUrlImport.mock.calls[0][0].name).toBe("photo.png");

      // Modal stays open; photo.png is removed while notes.txt and its unsupported error remain visible.
      expect(screen.getByRole("dialog")).toBe(dialog);
      expect(within(dialog).queryByText("photo.png")).toBeNull();
      expect(within(dialog).getByText("notes.txt")).toBeDefined();
      expect(within(dialog).getByText(en.dropzone.unsupportedFileType)).toBeDefined();
      expect(within(dialog).getAllByTitle(en.urlImport.retryButton)).toHaveLength(1);
    });

    it("uses latest fileFilter and unsupportedMessage props in UrlImportModal when updated while addReadyFiles is in flight (#3731)", async () => {
      let resolveDownload: ((res: Response) => void) | undefined;
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/notes.txt",
                      filename: "notes.txt",
                      size: 12,
                      downloadUrl: "https://example.com/dl/notes.txt",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          return new Promise<Response>((resolve) => {
            resolveDownload = resolve;
          });
        }),
      );

      const onImport = vi.fn();
      const onClose = vi.fn();
      const { rerender } = render(
        <UrlImportModal
          onClose={onClose}
          onImport={onImport}
          fileFilter={() => true}
          unsupportedMessage="Initial message"
        />,
      );

      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByRole("textbox"), {
        target: { value: "https://example.com/notes.txt" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: en.urlImport.importButton }));

      const addBtn = await within(dialog).findByRole("button", { name: "Add 1 Files" });
      fireEvent.click(addBtn);
      expect(resolveDownload).toBeTypeOf("function");

      // Update fileFilter and unsupportedMessage while download is in flight.
      rerender(
        <UrlImportModal
          onClose={onClose}
          onImport={onImport}
          fileFilter={isImageFile}
          unsupportedMessage="SVG files only"
        />,
      );

      await act(async () => {
        resolveDownload?.(
          new Response("hello world", {
            status: 200,
            headers: { "Content-Type": "text/plain" },
          }),
        );
      });

      await waitFor(() => {
        expect(within(dialog).getByText("SVG files only")).toBeDefined();
      });
      expect(onImport).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it("filters downloaded files in useUrlImport.addReadyFiles with custom or fallback unsupportedMessage and preserves non-contiguous indices (#3731)", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/api/v1/fetch-urls")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  results: [
                    {
                      success: true,
                      url: "https://example.com/notes.txt",
                      filename: "notes.txt",
                      size: 12,
                      downloadUrl: "https://example.com/dl/notes.txt",
                    },
                    {
                      success: true,
                      url: "https://example.com/photo.png",
                      filename: "photo.png",
                      size: 16,
                      downloadUrl: "https://example.com/dl/photo.png",
                    },
                    {
                      success: true,
                      url: "https://example.com/missing.png",
                      filename: "missing.png",
                      size: 16,
                      downloadUrl: "https://example.com/dl/missing.png",
                    },
                  ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
            );
          }
          if (url.endsWith("/dl/notes.txt")) {
            return Promise.resolve(
              new Response("hello world", {
                status: 200,
                headers: { "Content-Type": "text/plain" },
              }),
            );
          }
          if (url.endsWith("/dl/photo.png")) {
            return Promise.resolve(
              new Response("png-data", {
                status: 200,
                headers: { "Content-Type": "image/png" },
              }),
            );
          }
          return Promise.resolve(new Response("Not found", { status: 404 }));
        }),
      );

      const { result, rerender } = renderHook(
        (props: { unsupportedMessage?: string }) =>
          useUrlImport({
            fileFilter: isImageFile,
            unsupportedMessage: props.unsupportedMessage,
          }),
        { initialProps: { unsupportedMessage: "" } },
      );

      await act(async () => {
        await result.current.importUrls([
          "https://example.com/notes.txt",
          "https://example.com/photo.png",
          "https://example.com/missing.png",
        ]);
      });

      let files!: AddReadyFilesResult;
      await act(async () => {
        files = await result.current.addReadyFiles();
      });

      expect(files.map((f: File) => f.name)).toEqual(["photo.png"]);
      expect(files.fulfilledIndices).toEqual([1]);
      expect(files.failedCount).toBe(2);
      expect(result.current.entries).toEqual([
        expect.objectContaining({
          url: "https://example.com/notes.txt",
          status: "failed",
          error: en.dropzone.unsupportedFileType,
        }),
        expect.objectContaining({
          url: "https://example.com/photo.png",
          status: "ready",
          filename: "photo.png",
        }),
        expect.objectContaining({
          url: "https://example.com/missing.png",
          status: "failed",
          error: en.urlImport.downloadFailed.replace("{status}", "404"),
        }),
      ]);

      // Retry notes.txt with a custom unsupportedMessage and verify the custom message is recorded.
      rerender({ unsupportedMessage: "PNG, JPG" });
      await act(async () => {
        await result.current.retryUrl(0);
      });
      act(() => {
        result.current.removeEntries(files.fulfilledIndices);
      });
      await act(async () => {
        files = await result.current.addReadyFiles();
      });
      expect(files).toHaveLength(0);
      expect(files.failedCount).toBe(1);
      expect(result.current.entries[0]).toEqual(
        expect.objectContaining({
          url: "https://example.com/notes.txt",
          status: "failed",
          error: "PNG, JPG",
        }),
      );
    });

    it("delegates opening the bulk URL modal via onBulkModalOpenChange and pauses error auto-clear while bulkModalOpen is true (#3751)", () => {
      vi.useFakeTimers();
      try {
        const onBulkModalOpenChange = vi.fn();
        const { rerender } = render(
          <Dropzone
            onUrlImport={vi.fn()}
            fileFilter={isImageFile}
            bulkModalOpen={false}
            onBulkModalOpenChange={onBulkModalOpenChange}
          />,
        );

        const zone = screen.getByRole("region", { name: en.a11y.fileDropZone });
        fireEvent.drop(zone, {
          dataTransfer: { files: [new File(["txt"], "notes.txt", { type: "text/plain" })] },
        });
        expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();

        fireEvent.click(screen.getByRole("button", { name: en.dropzone.importMultipleUrls }));
        expect(onBulkModalOpenChange).toHaveBeenCalledTimes(1);
        expect(onBulkModalOpenChange).toHaveBeenCalledWith(true);
        // Controlled Dropzone does not render an internal UrlImportModal of its own.
        expect(screen.queryByRole("dialog")).toBeNull();

        rerender(
          <Dropzone
            onUrlImport={vi.fn()}
            fileFilter={isImageFile}
            bulkModalOpen={true}
            onBulkModalOpenChange={onBulkModalOpenChange}
          />,
        );
        act(() => {
          vi.advanceTimersByTime(10_000);
        });
        expect(screen.getByText(en.dropzone.unsupportedFileType)).toBeDefined();

        rerender(
          <Dropzone
            onUrlImport={vi.fn()}
            fileFilter={isImageFile}
            bulkModalOpen={false}
            onBulkModalOpenChange={onBulkModalOpenChange}
          />,
        );
        act(() => {
          vi.advanceTimersByTime(5000);
        });
        expect(screen.queryByText(en.dropzone.unsupportedFileType)).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe("per-file upload size limit (#5435)", () => {
  function fileWithSize(name: string, size: number, type = "image/png"): File {
    const file = new File(["x"], name, { type });
    Object.defineProperty(file, "size", { value: size });
    return file;
  }

  it("shows the limit under the formats line", () => {
    render(<Dropzone maxFileSizeMb={25} />);

    expect(screen.getByText("Up to 25 MB per file")).toBeDefined();
  });

  it("shows nothing when the instance is unlimited", () => {
    render(<Dropzone maxFileSizeMb={0} />);

    expect(screen.queryByText(/per file/)).toBeNull();
  });

  it("rejects an oversized drop before upload, naming the file and limit", () => {
    const onFiles = vi.fn();
    render(<Dropzone onFiles={onFiles} maxFileSizeMb={10} />);
    const zone = screen.getByLabelText("File drop zone");

    fireEvent.drop(zone, {
      dataTransfer: makeDataTransfer([fileWithSize("huge.png", 11 * 1024 * 1024)]),
    });

    expect(onFiles).not.toHaveBeenCalled();
    expect(screen.getByText("huge.png is larger than the 10 MB upload limit.")).toBeDefined();
  });

  it("accepts a file exactly at the limit", () => {
    const onFiles = vi.fn();
    render(<Dropzone onFiles={onFiles} maxFileSizeMb={10} />);
    const zone = screen.getByLabelText("File drop zone");
    const atLimit = fileWithSize("exact.png", 10 * 1024 * 1024);

    fireEvent.drop(zone, { dataTransfer: makeDataTransfer([atLimit]) });

    expect(onFiles).toHaveBeenCalledWith([atLimit]);
    expect(screen.queryByText(/upload limit/)).toBeNull();
  });

  it("checks files from the picker too", () => {
    const onFiles = vi.fn();
    const getInput = spyFileInput();
    render(<Dropzone onFiles={onFiles} maxFileSizeMb={10} />);

    fireEvent.click(screen.getByRole("button", { name: "Upload from computer" }));
    const input = getInput();
    if (!input) throw new Error("expected file input");
    Object.defineProperty(input, "files", {
      value: [fileWithSize("big.png", 12 * 1024 * 1024)],
      configurable: true,
    });
    act(() => {
      input.onchange?.({ target: input } as unknown as Event);
    });

    expect(onFiles).not.toHaveBeenCalled();
    expect(screen.getByText("big.png is larger than the 10 MB upload limit.")).toBeDefined();
  });

  it("checks pasted files too", () => {
    const onFiles = vi.fn();
    render(<Dropzone onFiles={onFiles} maxFileSizeMb={10} />);

    pasteViaFiles([fileWithSize("paste.png", 13 * 1024 * 1024)]);

    expect(onFiles).not.toHaveBeenCalled();
    expect(screen.getByText("paste.png is larger than the 10 MB upload limit.")).toBeDefined();
  });

  it("renders a sub-megabyte cap in KB instead of 0 MB", () => {
    render(<Dropzone maxFileSizeMb={0.5} />);

    expect(screen.getByText("Up to 512 KB per file")).toBeDefined();
  });
});
