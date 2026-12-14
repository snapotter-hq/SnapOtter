// apps/web/src/components/editor/run-tool-handoff.ts

import type { Tool } from "@snapotter/shared";
import { toast } from "sonner";
import { editorStageRefHolder } from "@/components/editor/editor-canvas";
import {
  type CaptureFailureMessages,
  captureDocumentCanvas,
  captureHasPixels,
  classifyCaptureError,
  reportCaptureFailure,
} from "@/components/editor/stage-capture";
import { useEditorStore } from "@/stores/editor-store";
import { useFileStore } from "@/stores/file-store";

export interface RunToolHandoffMessages {
  capture: CaptureFailureMessages;
  encodeFailed: string;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        resolve(blob);
      }, "image/png");
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Flatten the current editor document as a PNG, place it in useFileStore, and
 * navigate to the chosen tool page with fromEditor state so NavigationGuard allows it.
 */
export async function handoffEditorCanvasToTool(
  tool: Tool,
  navigate: (to: string, opts?: { state?: unknown }) => void,
  messages: RunToolHandoffMessages,
): Promise<boolean> {
  const { rebaking, canvasSize } = useEditorStore.getState();
  if (rebaking) return false;
  const stage = editorStageRefHolder.current;
  if (!stage) return false;

  let blob: Blob | null = null;
  try {
    const canvas = captureDocumentCanvas(stage, canvasSize.width, canvasSize.height);
    if (!captureHasPixels(canvas)) {
      reportCaptureFailure("no-context", messages.capture);
      return false;
    }
    blob = await canvasToPngBlob(canvas);
  } catch (err) {
    const reason = classifyCaptureError(err);
    if (reason) {
      reportCaptureFailure(reason, messages.capture);
      return false;
    }
    console.error("Failed to flatten canvas for tool handoff:", err);
    toast.error(messages.encodeFailed);
    return false;
  }

  if (!blob || blob.size === 0) {
    reportCaptureFailure("no-context", messages.capture);
    return false;
  }

  const file = new File([blob], "editor-canvas.png", { type: "image/png" });
  useFileStore.getState().setFiles([file]);
  navigate(tool.route, { state: { fromLibrary: true, fromEditor: true } });
  return true;
}
