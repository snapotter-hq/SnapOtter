import { applyMatrix, type EditObject, type Point, type Rect } from "@snapotter/shared";
import {
  objectBounds,
  objectShape,
  rectCenter,
  rotatedCorners,
  rotatePoint,
  unionRects,
} from "@/lib/pdf-editor/hit-test";
import {
  HANDLES,
  type Handle,
  handlePoint,
  isRectObject,
  objectCaps,
  objectRotation,
} from "@/lib/pdf-editor/object-transform";
import { shapePath } from "./objects/shape-path";
import type { PageGeometry } from "./page-geometry-context";

/** Screen pixels between the frame's top edge and the rotate handle. */
const ROTATE_OFFSET_PX = 28;

interface Frame {
  box: Rect;
  rotation: number;
}

/** The box handles sit on: a single box object's own turned box, or the group's bounds. */
function selectionFrame(objects: readonly EditObject[]): Frame | null {
  if (objects.length === 1 && isRectObject(objects[0])) {
    return { box: objects[0].rect, rotation: objectRotation(objects[0]) };
  }
  const box = unionRects(objects.flatMap((object) => objectBounds(object) ?? []));
  return box ? { box, rotation: 0 } : null;
}

function cursorFor(center: Point, at: Point): string {
  const angle =
    ((((Math.atan2(at.y - center.y, at.x - center.x) * 180) / Math.PI) % 180) + 180) % 180;
  if (angle < 22.5 || angle >= 157.5) return "ew-resize";
  if (angle < 67.5) return "nwse-resize";
  if (angle < 112.5) return "ns-resize";
  return "nesw-resize";
}

function HandleDot({
  name,
  at,
  outward,
  cursor,
  round = false,
}: {
  name: Handle | "rotate";
  at: Point;
  /** Unit vector from the frame's centre through the handle, on screen. */
  outward: Point;
  cursor: string;
  round?: boolean;
}) {
  // The hit area slides outward by --pe-handle-out (pdf-editor.css) so a
  // 44 px touch target does not swallow drags that start on a small object.
  const shift = (k: number) => `calc(-50% + var(--pe-handle-out) * ${k.toFixed(4)})`;
  const back = (k: number) => `calc(var(--pe-handle-out) * ${(-k).toFixed(4)})`;
  return (
    <div
      data-pe-handle={name}
      data-testid={`pe-handle-${name}`}
      aria-hidden="true"
      className="pe-handle pointer-events-auto absolute flex items-center justify-center"
      style={{
        left: at.x,
        top: at.y,
        cursor,
        touchAction: "none",
        transform: `translate(${shift(outward.x)}, ${shift(outward.y)})`,
      }}
    >
      <span
        className={
          round
            ? "block h-2.5 w-2.5 rounded-full border border-primary bg-background shadow-sm"
            : "block h-2 w-2 border border-primary bg-background shadow-sm"
        }
        style={{ transform: `translate(${back(outward.x)}, ${back(outward.y)})` }}
      />
    </div>
  );
}

function unit(from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  return length > 0 ? { x: dx / length, y: dy / length } : { x: 0, y: -1 };
}

/**
 * The selection frame of one page: an outline per selected object, then the
 * handles. Handles are in screen pixels so they keep their size at any zoom;
 * on coarse pointers their hit area grows to 44 px (pdf-editor.css).
 */
export function TransformHandles({
  objects,
  geometry,
  interactive,
}: {
  objects: readonly EditObject[];
  geometry: PageGeometry;
  interactive: boolean;
}) {
  const frame = selectionFrame(objects);
  if (!frame) return null;
  const m = geometry.uToViewport;
  const toScreen = (p: Point) => applyMatrix(m, p);
  const center = rectCenter(frame.box);
  const corners = rotatedCorners(frame.box, frame.rotation).map(toScreen);
  const caps = objects.map(objectCaps);
  const resizable = caps.every((c) => c.resizable);
  const rotatable = objects.length === 1 && caps[0].rotate !== "none";
  const centerScreen = toScreen(center);

  const handleAt = (h: Handle) =>
    toScreen(rotatePoint(handlePoint(frame.box, h), center, frame.rotation));
  const top = handleAt("n");
  const outward = { x: top.x - centerScreen.x, y: top.y - centerScreen.y };
  const length = Math.hypot(outward.x, outward.y) || 1;
  const rotateAt = {
    x: top.x + (outward.x / length) * ROTATE_OFFSET_PX,
    y: top.y + (outward.y / length) * ROTATE_OFFSET_PX,
  };

  return (
    <div data-testid="pe-selection" data-count={objects.length} className="absolute inset-0">
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-visible"
        width={geometry.width}
        height={geometry.height}
      >
        {objects.length > 1 &&
          objects.map((object) => {
            const shape = objectShape(object);
            if (!shape) return null;
            return (
              <path
                key={object.id}
                d={shapePath(shape).d}
                transform={`matrix(${m.join(" ")})`}
                fill="none"
                className="stroke-primary"
                strokeWidth={1 / geometry.scale}
              />
            );
          })}
        <polygon
          className="pe-focus-ring stroke-primary/40"
          points={corners.map((p) => `${p.x},${p.y}`).join(" ")}
          fill="none"
          strokeWidth={6}
          strokeLinejoin="round"
        />
        <polygon
          data-testid="pe-selection-frame"
          points={corners.map((p) => `${p.x},${p.y}`).join(" ")}
          fill="none"
          className="stroke-primary"
          strokeWidth={1}
          strokeDasharray={objects.length > 1 ? "4 3" : undefined}
        />
        {interactive && rotatable && (
          <line
            x1={top.x}
            y1={top.y}
            x2={rotateAt.x}
            y2={rotateAt.y}
            className="stroke-primary"
            strokeWidth={1}
          />
        )}
      </svg>
      {interactive &&
        resizable &&
        HANDLES.map((h) => {
          const at = handleAt(h);
          return (
            <HandleDot
              key={h}
              name={h}
              at={at}
              outward={unit(centerScreen, at)}
              cursor={cursorFor(centerScreen, at)}
            />
          );
        })}
      {interactive && rotatable && (
        <HandleDot
          name="rotate"
          at={rotateAt}
          outward={unit(centerScreen, rotateAt)}
          cursor="grab"
          round
        />
      )}
    </div>
  );
}
