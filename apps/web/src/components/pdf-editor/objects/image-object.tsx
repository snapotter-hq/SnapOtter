import { applyMatrix, type EditObject, type Point } from "@snapotter/shared";
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useRef,
  useState,
} from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { assetObjectUrl } from "@/lib/pdf-editor/assets";
import { type CropEdge, type CropFractions, cropImageEdge } from "@/lib/pdf-editor/placement";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useEditingStore } from "../editing-store";
import type { PageGeometry } from "../page-geometry-context";
import { GenericObject } from "./generic-object";
import type { ObjectRendererProps } from "./registry";

type ImageObjectType = Extract<EditObject, { type: "image" }>;

const FULL: CropFractions = { x0: 0, y0: 0, x1: 1, y1: 1 };
const CROP_EDGES: CropEdge[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const HANDLE_PX = 12;

function edgePosition(edge: CropEdge): { left: string; top: string } {
  const left = edge.includes("w") ? "0%" : edge.includes("e") ? "100%" : "50%";
  const top = edge.includes("n") ? "0%" : edge.includes("s") ? "100%" : "50%";
  return { left, top };
}

const EDGE_CURSOR: Record<CropEdge, string> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
};

/** The picture inside its box: the cropped part fills the box, the rest is clipped (or ghosted). */
function Picture({ url, image, ghost }: { url: string; image: ImageObjectType; ghost: boolean }) {
  const crop = image.crop ?? FULL;
  const w = image.rect.x1 - image.rect.x0;
  const h = image.rect.y1 - image.rect.y0;
  const fullW = w / Math.max(crop.x1 - crop.x0, 1e-6);
  const fullH = h / Math.max(crop.y1 - crop.y0, 1e-6);
  const style: CSSProperties = {
    position: "absolute",
    left: -crop.x0 * fullW,
    top: -crop.y0 * fullH,
    width: fullW,
    height: fullH,
    maxWidth: "none",
  };
  return (
    <>
      {ghost && (
        <img
          alt=""
          src={url}
          draggable={false}
          style={{ ...style, opacity: 0.35 }}
          className="pointer-events-none select-none"
        />
      )}
      <div className="absolute inset-0 overflow-hidden">
        <img
          alt=""
          src={url}
          draggable={false}
          data-testid="pe-image-picture"
          style={style}
          className="pointer-events-none select-none"
        />
      </div>
    </>
  );
}

function pointerToU(
  event: PointerEvent | ReactPointerEvent,
  page: Element,
  geometry: PageGeometry,
): Point {
  const box = page.getBoundingClientRect();
  return applyMatrix(geometry.viewportToU, {
    x: event.clientX - box.left,
    y: event.clientY - box.top,
  });
}

/** Crop handles on the box's edges; a drag previews here and commits once on release. */
function CropHandles({
  image,
  geometry,
  onPreview,
}: {
  image: ImageObjectType;
  geometry: PageGeometry;
  onPreview: (preview: Pick<ImageObjectType, "rect" | "crop"> | null) => void;
}) {
  const { t } = useTranslation();
  const drag = useRef<{
    edge: CropEdge;
    start: Point;
    page: Element;
    pointerId: number;
    original: ImageObjectType;
  } | null>(null);
  const size = HANDLE_PX / geometry.scale;

  const onDown = (edge: CropEdge) => (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.button > 0) return;
    const page = event.currentTarget.closest(".pdf-editor-page");
    if (!page) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = {
      edge,
      start: pointerToU(event, page, geometry),
      page,
      pointerId: event.pointerId,
      original: image,
    };
  };
  const result = (event: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return null;
    const p = pointerToU(event, d.page, geometry);
    return cropImageEdge(d.original, d.edge, { x: p.x - d.start.x, y: p.y - d.start.y });
  };

  return (
    <>
      {CROP_EDGES.map((edge) => {
        const at = edgePosition(edge);
        return (
          <span
            key={edge}
            role="presentation"
            data-testid={`pe-crop-${edge}`}
            title={t.pdfEditor.image.cropHandle}
            className="absolute rounded-[1px] border border-primary bg-background"
            style={{
              left: at.left,
              top: at.top,
              width: size,
              height: size,
              marginLeft: -size / 2,
              marginTop: -size / 2,
              borderWidth: 1 / geometry.scale,
              pointerEvents: "auto",
              touchAction: "none",
              cursor: EDGE_CURSOR[edge],
            }}
            onPointerDown={onDown(edge)}
            onPointerMove={(event) => {
              const next = result(event);
              if (next) onPreview(next);
            }}
            onPointerUp={(event) => {
              const next = result(event);
              drag.current = null;
              onPreview(null);
              if (next) usePdfEditorStore.getState().updateObject(image.id, next);
            }}
            onPointerCancel={() => {
              drag.current = null;
              onPreview(null);
            }}
          />
        );
      })}
    </>
  );
}

export function ImageObject({ object, geometry }: ObjectRendererProps) {
  const stored = object as ImageObjectType;
  const cropping = useEditingStore((s) => s.croppingId === stored.id);
  const [preview, setPreview] = useState<Pick<ImageObjectType, "rect" | "crop"> | null>(null);
  const image = preview ? { ...stored, ...preview } : stored;
  const url = assetObjectUrl(image.assetId);
  if (!url) return <GenericObject object={object} geometry={geometry} selected={false} />;
  const { rect } = image;
  return (
    <div
      data-testid="pe-image"
      data-pe-editing={cropping ? "crop" : undefined}
      data-cropping={cropping ? "true" : "false"}
      className="pointer-events-none absolute"
      style={{
        left: rect.x0,
        top: rect.y0,
        width: rect.x1 - rect.x0,
        height: rect.y1 - rect.y0,
        transform: image.rotation ? `rotate(${image.rotation}deg)` : undefined,
        transformOrigin: "50% 50%",
        opacity: cropping ? 1 : image.opacity,
        outline: cropping
          ? `${1 / geometry.scale}px solid var(--color-primary, #f97316)`
          : undefined,
      }}
    >
      <Picture url={url} image={image} ghost={cropping} />
      {cropping && <CropHandles image={image} geometry={geometry} onPreview={setPreview} />}
    </div>
  );
}
