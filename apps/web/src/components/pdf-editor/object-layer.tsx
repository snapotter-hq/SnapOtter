import { applyMatrix, type EditObject, type InspectAnnot } from "@snapotter/shared";
import { memo, useMemo } from "react";
import { useMediaQuery } from "@/hooks/use-mobile";
import {
  HIT_TOLERANCE_COARSE_PX,
  HIT_TOLERANCE_PX,
  objectShape,
  tolerance,
} from "@/lib/pdf-editor/hit-test";
import { objectCaps } from "@/lib/pdf-editor/object-transform";
import {
  EMPTY_PAGE_OBJECTS,
  selectEditableObjectsByPage,
  selectExistingDisplayMap,
  usePdfEditorStore,
} from "@/stores/pdf-editor-store";
import { useDrawStore } from "./draw-store";
import { EditTextLayer } from "./edit-text-layer";
import { activeObjectId, useEditingStore } from "./editing-store";
import { ExistingLinks } from "./objects/link-object";
import { objectRenderer } from "./objects/registry";
import { shapePath, shapeStrokeWidth } from "./objects/shape-path";
import { type PageGeometry, usePageGeometry } from "./page-geometry-context";
import { useSelectionOverlay } from "./selection-overlay-store";
import { TransformHandles } from "./transform-handles";

const ObjectView = memo(function ObjectView({
  object,
  geometry,
  selected,
  existing,
}: {
  object: EditObject;
  geometry: PageGeometry;
  selected: boolean;
  /** Set when the object shows an annotation already in the PDF. */
  existing?: InspectAnnot;
}) {
  const Renderer = objectRenderer(object.type);
  return (
    <div
      data-testid={existing ? "pe-existing-annot" : "pe-object"}
      data-object-id={object.id}
      data-object-type={object.type}
      data-xref={existing?.xref}
      data-annot-type={existing?.type}
      data-selected={selected ? "true" : "false"}
      className="contents"
    >
      <Renderer object={object} geometry={geometry} selected={selected} />
    </div>
  );
});

const HitProxy = memo(function HitProxy({
  object,
  slack,
}: {
  object: EditObject;
  /** Extra stroke width, in U-space, that the pointer may miss by. */
  slack: number;
}) {
  const caps = objectCaps(object);
  const shape = objectShape(object);
  if (!shape || !caps.selectable) return null;
  const { d, area } = shapePath(shape);
  return (
    <path
      data-pe-hit={object.id}
      data-testid="pe-object-hit"
      data-object-id={object.id}
      d={d}
      fill="transparent"
      stroke="transparent"
      strokeWidth={shapeStrokeWidth(shape) + slack}
      strokeLinecap="round"
      strokeLinejoin="round"
      pointerEvents={area ? "all" : "stroke"}
      style={{ touchAction: "none", cursor: caps.movable ? "move" : "default" }}
    />
  );
});

/**
 * Invisible copies of each object's shape that take the pointer for the
 * select tool, widened by the hit tolerance (larger for fingers) so thin
 * strokes are easy to grab. They are the only part of the layer that
 * receives pointer events, so text between objects stays selectable. Each
 * proxy is memoised on its object, so a drag re-renders only what moves.
 */
function HitProxies({
  objects,
  geometry,
}: {
  objects: readonly EditObject[];
  geometry: PageGeometry;
}) {
  const coarse = useMediaQuery("(pointer: coarse)");
  const slack = 2 * tolerance(coarse ? HIT_TOLERANCE_COARSE_PX : HIT_TOLERANCE_PX, geometry.scale);
  return (
    <svg
      aria-hidden="true"
      data-testid="pe-hit-layer"
      className="pointer-events-none absolute inset-0 overflow-visible"
      width={geometry.width}
      height={geometry.height}
      style={{ touchAction: "none" }}
    >
      <g transform={`matrix(${geometry.uToViewport.join(" ")})`}>
        {objects.map((object) => (
          <HitProxy key={object.id} object={object} slack={slack} />
        ))}
      </g>
    </svg>
  );
}

function SnapGuides({ geometry }: { geometry: PageGeometry }) {
  const guides = useSelectionOverlay((s) =>
    s.guides?.pageId === geometry.pageId ? s.guides : null,
  );
  const marquee = useSelectionOverlay((s) =>
    s.marquee?.pageId === geometry.pageId ? s.marquee : null,
  );
  if (!guides && !marquee) return null;
  const m = geometry.uToViewport;
  const far = 1e5;
  const line = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const p = applyMatrix(m, a);
    const q = applyMatrix(m, b);
    return { x1: p.x, y1: p.y, x2: q.x, y2: q.y };
  };
  let marqueeBox: { x: number; y: number; width: number; height: number } | null = null;
  if (marquee) {
    const a = applyMatrix(m, { x: marquee.rect.x0, y: marquee.rect.y0 });
    const b = applyMatrix(m, { x: marquee.rect.x1, y: marquee.rect.y1 });
    marqueeBox = {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(b.x - a.x),
      height: Math.abs(b.y - a.y),
    };
  }
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
      width={geometry.width}
      height={geometry.height}
    >
      {guides?.x != null && (
        <line
          data-testid="pe-snap-guide"
          {...line({ x: guides.x, y: -far }, { x: guides.x, y: far })}
          className="stroke-pink-500"
          strokeWidth={1}
        />
      )}
      {guides?.y != null && (
        <line
          data-testid="pe-snap-guide"
          {...line({ x: -far, y: guides.y }, { x: far, y: guides.y })}
          className="stroke-pink-500"
          strokeWidth={1}
        />
      )}
      {marqueeBox && (
        <rect
          data-testid="pe-marquee"
          {...marqueeBox}
          className="fill-primary/10 stroke-primary"
          strokeWidth={1}
        />
      )}
    </svg>
  );
}

/**
 * The editable objects of one page, above the text layer and below the tool
 * capture layer: the PDF's own annotations (pdf.js paints pages without them,
 * see lib/pdf-editor/existing-annots.ts) and the editor's objects, each drawn
 * by its registered renderer (see objects/registry.ts), then the select tool's hit proxies, the selection
 * frame with its handles, and snap guides. The layer itself lets pointer
 * events through so text stays selectable; only hit proxies and handles take
 * them, and only while the select tool is active.
 */
export function ObjectLayer() {
  const geometry = usePageGeometry();
  // The PDF's own annotations come first, so the editor's objects draw over them.
  const stored = usePdfEditorStore(
    (s) => selectEditableObjectsByPage(s).get(geometry.pageId) ?? EMPTY_PAGE_OBJECTS,
  );
  const existing = usePdfEditorStore(selectExistingDisplayMap);
  const selection = usePdfEditorStore((s) => s.selection);
  const interactive = usePdfEditorStore((s) => s.tool === "select");
  const linkTool = usePdfEditorStore((s) => s.tool === "link");
  const editTextTool = usePdfEditorStore((s) => s.tool === "editText");
  // An object being typed into or cropped takes its own pointer input.
  const activeId = useEditingStore(activeObjectId);
  // Only the page a drag is on re-renders while it moves.
  const preview = useSelectionOverlay((s) =>
    s.previewPageId === geometry.pageId ? s.preview : null,
  );

  // The figure a drawing tool is drawing on this page, not yet an object.
  const draft = useDrawStore((s) => (s.draft?.pageId === geometry.pageId ? s.draft : null));
  const DraftRenderer = draft ? objectRenderer(draft.type) : null;

  const objects = useMemo(
    () => (preview ? stored.map((object) => preview.get(object.id) ?? object) : stored),
    [stored, preview],
  );
  const selectedSet = useMemo(() => new Set(selection), [selection]);
  const selected = useMemo(
    () => objects.filter((object) => selectedSet.has(object.id) && object.id !== activeId),
    [objects, selectedSet, activeId],
  );
  const hittable = useMemo(
    () => (activeId ? objects.filter((object) => object.id !== activeId) : objects),
    [objects, activeId],
  );

  return (
    <div
      data-testid="pe-page-overlay"
      data-page-id={geometry.pageId}
      className="pointer-events-none absolute inset-0 z-[2]"
      style={{ width: geometry.width, height: geometry.height }}
    >
      <div
        className="absolute h-0 w-0"
        // Page geometry is physical: left, not start, even in right-to-left layouts.
        style={{
          left: 0,
          top: 0,
          transform: `matrix(${geometry.uToViewport.join(",")})`,
          transformOrigin: "0 0",
        }}
      >
        {objects.map((object) => (
          <ObjectView
            key={object.id}
            object={object}
            geometry={geometry}
            selected={selectedSet.has(object.id)}
            existing={existing.get(object.id)?.annot}
          />
        ))}
        {draft && DraftRenderer && (
          <div data-testid="pe-draft" data-object-type={draft.type} className="contents">
            <DraftRenderer object={draft} geometry={geometry} selected={false} />
          </div>
        )}
        {linkTool && <ExistingLinks geometry={geometry} />}
        {editTextTool && <EditTextLayer />}
      </div>
      {interactive && hittable.length > 0 && <HitProxies objects={hittable} geometry={geometry} />}
      {selected.length > 0 && (
        <TransformHandles objects={selected} geometry={geometry} interactive={interactive} />
      )}
      <SnapGuides geometry={geometry} />
    </div>
  );
}
