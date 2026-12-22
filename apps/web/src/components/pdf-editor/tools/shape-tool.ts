import { isPointShape, shapeKind, shapeStyle } from "@/lib/pdf-editor/draw";
import {
  constrainShapePoint,
  maxPointsFor,
  minPointsFor,
  shapeObject,
} from "@/lib/pdf-editor/draw-objects";
import { newId } from "@/lib/pdf-editor/ids";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { createPointDrawer } from "./point-drawer";
import { registerToolHandler } from "./tool-handlers";

const options = () => usePdfEditorStore.getState().toolOptions;

export const shapeDrawer = createPointDrawer({
  cursor: "crosshair",
  resetKey: (state) => `${state.tool}:${shapeKind(state.toolOptions)}`,
  minPoints: () => minPointsFor(shapeKind(options())),
  maxPoints: () => maxPointsFor(shapeKind(options())),
  dragCommit: () => !isPointShape(shapeKind(options())),
  constrain: (points, p) => constrainShapePoint(shapeKind(options()), points, p),
  draft: (points, pageId) =>
    shapeObject(
      "draft-shape",
      pageId,
      shapeKind(options()),
      // A polygon needs three points to exist; its rubber band shows from two.
      points.length === 2 && minPointsFor(shapeKind(options())) === 3
        ? [points[0], points[1], points[1]]
        : points,
      shapeStyle(options()),
    ),
  commit: (points, geometry) => {
    const object = shapeObject(
      newId(),
      geometry.pageId,
      shapeKind(options()),
      points,
      shapeStyle(options()),
    );
    if (object) usePdfEditorStore.getState().addObject(object);
  },
});

registerToolHandler("shape", shapeDrawer.handler);
