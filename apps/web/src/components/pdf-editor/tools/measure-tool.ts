import { DEFAULT_SHAPE_STYLE } from "@/lib/pdf-editor/draw";
import {
  constrainMeasurePoint,
  measureObject,
  minMeasurePoints,
  shapeObject,
} from "@/lib/pdf-editor/draw-objects";
import { newId } from "@/lib/pdf-editor/ids";
import { measureKind, measureStyle } from "@/lib/pdf-editor/measure";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useMeasureUi } from "../measure-store";
import { createPointDrawer } from "./point-drawer";
import { registerToolHandler } from "./tool-handlers";

const state = () => usePdfEditorStore.getState();
const calibrating = () => useMeasureUi.getState().calibrating;

/** The line drawn to calibrate is shown as a dashed accent line, not a measurement. */
const CALIBRATION_STYLE = { ...DEFAULT_SHAPE_STYLE, color: "#2563eb", dash: [6, 4] };

export const measureDrawer = createPointDrawer({
  cursor: "crosshair",
  resetKey: (s) => `${s.tool}:${measureKind(s.toolOptions)}:${calibrating()}`,
  minPoints: () => (calibrating() ? 2 : minMeasurePoints(measureKind(state().toolOptions))),
  maxPoints: () => (calibrating() ? 2 : 1000),
  // Two points are a distance; only a distance can be drawn by dragging.
  dragCommit: () => calibrating() || measureKind(state().toolOptions) === "distance",
  constrain: (points, p) => constrainMeasurePoint(points, p),
  // Without a scale the first press opens the scale dialog instead of drawing.
  canStart: () => {
    if (calibrating() || state().measureScale) return true;
    useMeasureUi.getState().openDialog();
    return false;
  },
  draft: (points, pageId) => {
    if (calibrating()) {
      return shapeObject("draft-calibration", pageId, "line", points, CALIBRATION_STYLE);
    }
    const scale = state().measureScale;
    if (!scale || points.length < 2) return null;
    const kind = measureKind(state().toolOptions);
    return measureObject(
      "draft-measure",
      pageId,
      kind,
      // An area needs three points to exist; its rubber band shows from two.
      kind === "area" && points.length === 2 ? [points[0], points[1], points[1]] : points,
      scale,
      measureStyle(state().toolOptions),
    );
  },
  commit: (points, geometry) => {
    if (calibrating()) {
      const length = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
      if (length > 0) useMeasureUi.getState().finishCalibration(length);
      else useMeasureUi.getState().cancelCalibration();
      return;
    }
    const scale = state().measureScale;
    if (!scale) return;
    const object = measureObject(
      newId(),
      geometry.pageId,
      measureKind(state().toolOptions),
      points,
      scale,
      measureStyle(state().toolOptions),
    );
    if (object) state().addObject(object);
  },
});

registerToolHandler("measure", measureDrawer.handler);
