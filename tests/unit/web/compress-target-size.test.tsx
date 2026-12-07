// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal(
  "URL",
  Object.assign(class extends URL {}, {
    createObjectURL: vi.fn(() => "blob:fake-url"),
    revokeObjectURL: vi.fn(),
  }),
);

vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: vi.fn(() => false),
  fetchDecodedPreview: vi.fn(() => Promise.resolve(null)),
}));

const processor = {
  processFiles: vi.fn(),
  processAllFiles: vi.fn(),
  processing: false,
  error: null,
  downloadUrl: null,
  originalSize: null,
  processedSize: null,
  progress: { phase: "idle", stage: null, percent: 0, elapsed: 0 },
};

vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => processor,
}));

import {
  CompressControls,
  CompressResizeNote,
  CompressSettings,
} from "@/components/tools/compress-settings";
import { type ResultNotes, useFileStore } from "@/stores/file-store";

afterEach(cleanup);

describe("CompressControls target size units (#1272)", () => {
  it("sends 1 MB as 1000 KB, matching the server's decimal KB", () => {
    const onChange = vi.fn();
    render(<CompressControls onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Target Size" }));
    fireEvent.change(screen.getByLabelText("Target Size"), { target: { value: "2" } });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "MB" } });

    expect(onChange).toHaveBeenLastCalledWith({ mode: "targetSize", targetSizeKb: 2000 });
  });
});

// #5439: the default mode must be runnable on arrival, so a freshly loaded
// file does not land on a disabled Compress button with no explanation.
describe("CompressSettings default mode (#5439)", () => {
  beforeEach(() => {
    useFileStore.getState().reset();
    useFileStore
      .getState()
      .setFiles([new File([new ArrayBuffer(8)], "a.jpg", { type: "image/jpeg" })]);
  });

  it("enables Compress on a loaded file without touching anything", () => {
    render(<CompressSettings />);

    expect(screen.getByTestId("compress-submit")).toBeEnabled();
  });

  it("still disables Compress in target size mode with an empty field", () => {
    render(<CompressSettings />);

    fireEvent.click(screen.getByRole("button", { name: "Target Size" }));

    expect(screen.getByTestId("compress-submit")).toBeDisabled();
  });

  it("says why Compress is disabled in target size mode", () => {
    render(<CompressSettings />);

    fireEvent.click(screen.getByRole("button", { name: "Target Size" }));

    const submit = screen.getByTestId("compress-submit");
    const reason = screen.getByTestId("compress-submit-reason");
    expect(reason.textContent).toBe("Enter a target size");
    expect(submit.getAttribute("aria-describedby")).toBe(reason.id);
  });
});

describe("CompressSettings disabled reason with no file", () => {
  beforeEach(() => {
    useFileStore.getState().reset();
  });

  it("does not name a reason when only the file is missing", () => {
    render(<CompressSettings />);

    expect(screen.getByTestId("compress-submit")).toBeDisabled();
    expect(screen.queryByTestId("compress-submit-reason")).toBeNull();
  });
});

describe("CompressControls preloaded settings (#5439)", () => {
  // A pipeline step owns its settings: onChange writes them back to the store.
  function PreloadedHarness() {
    const [settings, setSettings] = useState<Record<string, unknown>>({
      mode: "targetSize",
      targetSizeKb: 200,
    });
    return (
      <>
        <CompressControls settings={settings} onChange={setSettings} />
        <output data-testid="parent-settings">{JSON.stringify(settings)}</output>
      </>
    );
  }

  it("leaves a pipeline step's preloaded mode and size untouched by the default", () => {
    render(<PreloadedHarness />);

    expect((screen.getByLabelText("Target Size") as HTMLInputElement).value).toBe("200");
    expect(screen.getByTestId("parent-settings").textContent).toBe(
      JSON.stringify({ mode: "targetSize", targetSizeKb: 200 }),
    );
  });
});

// The note reads the selected file's own result (#1292): a batch settles each
// entry with its notes, and the panel adds a summary across the batch.
describe("CompressResizeNote (#1272, #1292)", () => {
  function stageResults(notes: Array<ResultNotes | null>, selected = 0) {
    const files = notes.map(
      (_, i) => new File([new ArrayBuffer(8)], `f${i}.jpg`, { type: "image/jpeg" }),
    );
    useFileStore.getState().setFiles(files);
    notes.forEach((resultNotes, i) => {
      useFileStore.getState().updateEntry(i, {
        status: "completed",
        processedUrl: `blob:result-${i}`,
        resultNotes,
      });
    });
    useFileStore.getState().setSelectedIndex(selected);
  }

  beforeEach(() => {
    useFileStore.getState().reset();
  });

  it("says the image was shrunk, to what, and for which target", () => {
    stageResults([{ targetKb: 20, resizedTo: { width: 400, height: 300 } }]);
    render(<CompressResizeNote />);

    expect(screen.getByText("Resized to 400 × 300 to fit 20 KB")).toBeTruthy();
    expect(screen.queryByText(/of 1 images/)).toBeNull();
  });

  it("stays silent when quality alone reached the target", () => {
    stageResults([{ targetKb: 20 }]);
    const { container } = render(<CompressResizeNote />);

    expect(container.textContent).toBe("");
  });

  it("stays silent without a result", () => {
    useFileStore
      .getState()
      .setFiles([new File([new ArrayBuffer(8)], "a.jpg", { type: "image/jpeg" })]);
    const { container } = render(<CompressResizeNote />);

    expect(container.textContent).toBe("");
  });

  it("sums up a batch and speaks for the selected file", () => {
    const resized = { targetKb: 20, resizedTo: { width: 800, height: 600 } };
    stageResults(
      [{ targetKb: 20 }, resized, { targetKb: 20, resizedTo: { width: 640, height: 480 } }],
      1,
    );
    render(<CompressResizeNote />);

    expect(screen.getByText("2 of 3 images were scaled down to fit 20 KB.")).toBeTruthy();
    expect(screen.getByText("Resized to 800 × 600 to fit 20 KB")).toBeTruthy();
  });

  it("keeps the batch summary but no per-file line for a file that fit", () => {
    stageResults([{ targetKb: 20 }, { targetKb: 20, resizedTo: { width: 800, height: 600 } }], 0);
    render(<CompressResizeNote />);

    expect(screen.getByText("1 of 2 images were scaled down to fit 20 KB.")).toBeTruthy();
    expect(screen.queryByText(/Resized to/)).toBeNull();
  });
});
