// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("@/lib/tool-presets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tool-presets")>();
  return {
    ...actual,
    listToolPresets: vi.fn(),
  };
});

vi.mock("@/components/editor/editor-canvas", () => ({
  EditorCanvas: ({
    disableContextMenu,
    defaultTextFontSize,
  }: {
    disableContextMenu?: boolean;
    defaultTextFontSize?: number;
  }) => (
    <div
      data-testid="mock-editor-canvas"
      data-disable-context={String(Boolean(disableContextMenu))}
      data-text-font-size={String(defaultTextFontSize ?? 24)}
    />
  ),
  editorStageRefHolder: { current: null },
}));

vi.mock("@/components/editor/stage-capture", () => ({
  captureAnnotationsOverlayCanvas: vi.fn(),
  captureHasPixels: vi.fn(() => true),
  classifyCaptureError: vi.fn(() => null),
}));

import { editorStageRefHolder } from "@/components/editor/editor-canvas";
import {
  captureAnnotationsOverlayCanvas,
  captureHasPixels,
} from "@/components/editor/stage-capture";
import { AnnotateCanvas } from "@/components/tools/annotate-canvas";
import { AnnotateSettings } from "@/components/tools/annotate-settings";
import { ToolPresetProvider, ToolPresetsBar } from "@/components/tools/tool-presets";
import { I18nProvider } from "@/contexts/i18n-context";
import { listToolPresets } from "@/lib/tool-presets";
import { useAnnotateStore } from "@/stores/annotate-store";
import { useEditorStore } from "@/stores/editor-store";
import { useFileStore } from "@/stores/file-store";
import { stubBlobUrls } from "../../helpers/jsdom-globals.js";

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <MemoryRouter>
      <I18nProvider>
        <ToolPresetProvider>{ui}</ToolPresetProvider>
      </I18nProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  stubBlobUrls();
  processor.processFiles.mockClear();
  vi.mocked(captureAnnotationsOverlayCanvas).mockReset();
  vi.mocked(captureHasPixels).mockReturnValue(true);
  useFileStore.getState().reset();
  useAnnotateStore.getState().resetAll();
  vi.mocked(listToolPresets).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  editorStageRefHolder.current = null;
});

describe("AnnotateCanvas and AnnotateSettings", () => {
  it("seeds screenshot-friendly red arrow defaults into useEditorStore and strips editor context menu", () => {
    renderWithProviders(
      <AnnotateCanvas entryId="e1" imageSrc="blob:screen" naturalWidth={800} naturalHeight={600} />,
    );

    expect(screen.getByTestId("mock-editor-canvas")).toHaveAttribute(
      "data-disable-context",
      "true",
    );
    const editorState = useEditorStore.getState();
    expect(editorState.activeTool).toBe("shape-arrow");
    expect(editorState.shapeStroke).toBe("#EF4444");
    expect(editorState.shapeFill).toBeNull();
    expect(editorState.shapeStrokeWidth).toBe(4);
    expect(editorState.sourceImageUrl).toBe("blob:screen");
    expect(editorState.canvasSize).toEqual({ width: 800, height: 600 });
  });

  it("resets useEditorStore cleanly on unmount so annotate state does not leak into /editor", () => {
    const { unmount } = renderWithProviders(
      <AnnotateCanvas entryId="e1" imageSrc="blob:screen" naturalWidth={800} naturalHeight={600} />,
    );
    act(() => {
      useEditorStore.getState().addObject({
        id: "arrow-1",
        type: "arrow",
        layerId: "layer-1",
        attrs: {
          points: [10, 10, 100, 100],
          fill: "#EF4444",
          stroke: "#EF4444",
          strokeWidth: 4,
          pointerLength: 15,
          pointerWidth: 12,
          rotation: 0,
          opacity: 1,
        },
      });
    });

    unmount();

    const editorState = useEditorStore.getState();
    expect(editorState.sourceImageUrl).toBeNull();
    expect(editorState.objects).toEqual([]);
    expect(editorState.activeTool).toBe("move");
    expect(editorState.isDirty).toBe(false);
  });

  it("ignores single-letter tool shortcuts while typing inside a text field", () => {
    renderWithProviders(
      <div>
        <textarea data-testid="inline-text" />
        <AnnotateCanvas
          entryId="e1"
          imageSrc="blob:screen"
          naturalWidth={800}
          naturalHeight={600}
        />
      </div>,
    );

    const textarea = screen.getByTestId("inline-text");
    fireEvent.keyDown(textarea, { key: "v" });
    expect(useAnnotateStore.getState().tool).toBe("arrow");

    fireEvent.keyDown(document, { key: "r" });
    expect(useAnnotateStore.getState().tool).toBe("rect");
  });

  it("disables submit when no annotations exist and sends _overlayFile when applying", async () => {
    const file = new File(["img"], "shot.png", { type: "image/png" });
    useFileStore.getState().setFiles([file]);
    const entry = useFileStore.getState().entries[0];

    renderWithProviders(
      <div>
        <AnnotateCanvas
          entryId={entry.id}
          imageSrc="blob:screen"
          naturalWidth={400}
          naturalHeight={300}
        />
        <AnnotateSettings />
      </div>,
    );

    const submit = screen.getByTestId("annotate-submit");
    expect(submit).toBeDisabled();

    act(() => {
      useEditorStore.getState().addObject({
        id: "a1",
        type: "arrow",
        layerId: "layer-1",
        attrs: {
          points: [10, 10, 80, 80],
          fill: "#EF4444",
          stroke: "#EF4444",
          strokeWidth: 4,
          pointerLength: 15,
          pointerWidth: 12,
          rotation: 0,
          opacity: 1,
        },
      });
    });

    expect(submit).toBeEnabled();

    const fakeBlob = new Blob(["png"], { type: "image/png" });
    const fakeCanvas = {
      width: 400,
      height: 300,
      toBlob: (cb: (b: Blob | null) => void) => cb(fakeBlob),
    } as unknown as HTMLCanvasElement;
    vi.mocked(captureAnnotationsOverlayCanvas).mockReturnValue(fakeCanvas);
    editorStageRefHolder.current = {} as never;

    await act(async () => {
      fireEvent.click(submit);
    });

    expect(captureAnnotationsOverlayCanvas).toHaveBeenCalledWith(
      editorStageRefHolder.current,
      400,
      300,
    );
    expect(processor.processFiles).toHaveBeenCalledTimes(1);
    const [submittedFiles, submittedSettings] = processor.processFiles.mock.calls[0];
    expect(submittedFiles).toEqual([file]);
    expect(submittedSettings.format).toBe("auto");
    expect(submittedSettings._overlayFile).toBeInstanceOf(File);
  });

  it("applies tint fill as translucent rgba while keeping selected shape stroke opaque", () => {
    act(() => {
      useEditorStore.getState().addObject({
        id: "r1",
        type: "rect",
        layerId: "layer-1",
        attrs: {
          x: 10,
          y: 10,
          width: 80,
          height: 50,
          stroke: "#EF4444",
          strokeWidth: 4,
          cornerRadius: 0,
          rotation: 0,
          opacity: 1,
        },
      });
      useEditorStore.setState({ selectedObjectIds: ["r1"] });
      useAnnotateStore.getState().setFillMode("tint");
      useAnnotateStore.getState().setColor("#22C55E");
    });

    const updated = useEditorStore.getState().objects.find((o) => o.id === "r1");
    expect(updated?.attrs).toMatchObject({
      stroke: "#22C55E",
      fill: "rgba(34, 197, 94, 0.25)",
      opacity: 1,
    });
  });

  it("restores style and format settings when a saved annotate preset is loaded", async () => {
    vi.mocked(listToolPresets).mockResolvedValue([
      {
        id: "preset-1",
        toolId: "annotate",
        name: "Blue Callout",
        settings: {
          color: "#3B82F6",
          fillMode: "solid",
          strokeWidth: 8,
          fontSize: 40,
          blurSize: 48,
          blurStrength: 80,
          format: "webp",
          quality: 82,
        },
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ]);

    renderWithProviders(
      <div>
        <ToolPresetsBar />
        <AnnotateSettings />
      </div>,
    );

    fireEvent.click(await screen.findByText("Presets"));
    fireEvent.click(await screen.findByText("Blue Callout"));

    const state = useAnnotateStore.getState();
    expect(state.color).toBe("#3B82F6");
    expect(state.fillMode).toBe("solid");
    expect(state.strokeWidth).toBe(8);
    expect(state.fontSize).toBe(40);
    expect(state.blurSize).toBe(48);
    expect(state.blurStrength).toBe(80);
    expect(state.outputFormat).toBe("webp");
    expect(state.quality).toBe(82);
  });
});
