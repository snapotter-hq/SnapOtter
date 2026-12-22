import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { assetObjectUrl } from "@/lib/pdf-editor/assets";
import type { PreviewFontCss } from "@/lib/pdf-editor/fonts";
import {
  type BatesSpec,
  batesItem,
  batesLabel,
  type HeaderFooterSpec,
  headerFooterItems,
  resolveTitle,
  type Size,
  selectedPages,
  type TextItem,
  todayIso,
  type WatermarkSpec,
  watermarkImageSize,
  watermarkPlacements,
  watermarkTextSize,
} from "@/lib/pdf-editor/page-marks";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { usePreviewFont } from "./objects/text-box-object";
import { usePageGeometry } from "./page-geometry-context";
import { usePageMarksStore } from "./page-marks-store";

const imageSizes = new Map<string, Size>();

/** Natural size of an uploaded watermark image, or null until it has decoded. */
function useImageSize(assetId: string | undefined): Size | null {
  const [size, setSize] = useState<Size | null>(assetId ? (imageSizes.get(assetId) ?? null) : null);
  useEffect(() => {
    if (!assetId) {
      setSize(null);
      return;
    }
    const known = imageSizes.get(assetId);
    if (known) {
      setSize(known);
      return;
    }
    const url = assetObjectUrl(assetId);
    if (!url) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      const next = { width: img.naturalWidth || 1, height: img.naturalHeight || 1 };
      imageSizes.set(assetId, next);
      if (!cancelled) setSize(next);
    };
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [assetId]);
  return size;
}

let measureContext: CanvasRenderingContext2D | null | undefined;

function textMeasurer(font: PreviewFontCss, size: number): (line: string) => number {
  if (measureContext === undefined) {
    measureContext =
      typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  }
  const ctx = measureContext;
  if (!ctx) return (line) => line.length * size * 0.55;
  ctx.font = `${font.fontStyle} ${font.fontWeight} ${size}px ${font.fontFamily}`;
  return (line) => ctx.measureText(line).width;
}

function itemStyle(item: TextItem, spec: { size: number; color: string }, font: PreviewFontCss) {
  return {
    position: "absolute",
    left: item.x,
    top: item.y,
    width: item.width,
    height: item.height,
    overflow: "hidden",
    color: spec.color,
    fontFamily: font.fontFamily,
    fontWeight: font.fontWeight,
    fontStyle: font.fontStyle,
    fontSize: spec.size,
    lineHeight: 1.2,
    textAlign: item.align,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  } satisfies CSSProperties;
}

function TextItems({
  items,
  spec,
  testId,
}: {
  items: TextItem[];
  spec: { size: number; color: string; font: HeaderFooterSpec["font"] };
  testId: string;
}) {
  const font = usePreviewFont(spec.font);
  return (
    <>
      {items.map((item) => (
        <div
          key={item.key}
          data-testid={testId}
          data-mark={item.key}
          style={itemStyle(item, spec, font)}
        >
          {item.text}
        </div>
      ))}
    </>
  );
}

function WatermarkInstances({ spec, view }: { spec: WatermarkSpec; view: Size }) {
  const font = usePreviewFont(spec.font);
  const image = useImageSize(spec.kind === "image" ? spec.assetId : undefined);
  const url = spec.kind === "image" && spec.assetId ? assetObjectUrl(spec.assetId) : null;
  const instance = useMemo<Size | null>(() => {
    if (spec.kind === "text") {
      return spec.text.trim() === ""
        ? null
        : watermarkTextSize(spec.text, spec.size, textMeasurer(font, spec.size));
    }
    return image ? watermarkImageSize(image, view, spec.position) : null;
  }, [spec, font, image, view]);
  if (!instance) return null;
  const places = watermarkPlacements(spec, view, instance);
  return (
    <>
      {places.map((place) => (
        <div
          key={`${place.cx}:${place.cy}`}
          data-testid="pe-watermark-preview"
          style={{
            position: "absolute",
            left: place.cx - instance.width / 2,
            top: place.cy - instance.height / 2,
            width: instance.width,
            height: instance.height,
            transform: `rotate(${spec.rotation}deg)`,
            opacity: spec.opacity,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {spec.kind === "text" ? (
            <span
              style={{
                color: spec.color,
                fontFamily: font.fontFamily,
                fontWeight: font.fontWeight,
                fontStyle: font.fontStyle,
                fontSize: spec.size,
                lineHeight: 1.2,
                textAlign: "center",
                whiteSpace: "pre",
              }}
            >
              {spec.text}
            </span>
          ) : (
            url && <img src={url} alt="" draggable={false} className="h-full w-full" />
          )}
        </div>
      ))}
    </>
  );
}

/** Frame turning the layout (the page's own rotation) by the view rotation. */
function frameTransform(viewRotation: number, layout: Size, scale: number): string {
  const w = layout.width * scale;
  const h = layout.height * scale;
  const place =
    viewRotation === 90
      ? `translate(${h}px, 0) rotate(90deg)`
      : viewRotation === 180
        ? `translate(${w}px, ${h}px) rotate(180deg)`
        : viewRotation === 270
          ? `translate(0, ${w}px) rotate(270deg)`
          : "";
  return `${place} scale(${scale})`.trim();
}

/**
 * Live preview of the header and footer, Bates number and watermark on one
 * page, drawn from the document ops (or the open dialog's draft). It is laid
 * out in the page's displayed frame, in points, the way the server places the
 * marks, so rotated pages read upright. Under-the-content watermarks are
 * multiplied onto the page, which shows them through white paper and leaves
 * dark content on top.
 */
export function PageMarksLayer({ pageRotate }: { pageRotate: number }) {
  const geometry = usePageGeometry();
  const ops = usePdfEditorStore((s) => s.doc.document);
  const total = usePdfEditorStore((s) => s.doc.pages.length);
  const fileTitle = usePdfEditorStore((s) => s.inspect.document?.metadata.title ?? "");
  const draftHeaderFooter = usePageMarksStore((s) => s.draftHeaderFooter);
  const draftBates = usePageMarksStore((s) => s.draftBates);
  const draftWatermark = usePageMarksStore((s) => s.draftWatermark);
  const open = usePageMarksStore((s) => s.open);

  const headerFooter: HeaderFooterSpec | null =
    open === "headerFooter" ? draftHeaderFooter : ops.headerFooter;
  const bates: BatesSpec | null = open === "bates" ? draftBates : ops.bates;
  const watermark: WatermarkSpec | null = open === "watermark" ? draftWatermark : ops.watermark;
  const date = useMemo(() => todayIso(), []);

  if (!headerFooter && !bates && !watermark) return null;

  const viewRotation = (((geometry.rotation - pageRotate) % 360) + 360) % 360;
  const rotatedView = viewRotation === 90 || viewRotation === 270;
  const frameW = (rotatedView ? geometry.height : geometry.width) / geometry.scale;
  const frameH = (rotatedView ? geometry.width : geometry.height) / geometry.scale;
  const layout: Size = { width: frameW, height: frameH };
  const index = geometry.pageIndex;
  const title = resolveTitle(ops, fileTitle);

  const hfItems =
    headerFooter && selectedPages(headerFooter.pages, total, headerFooter.skipFirst).includes(index)
      ? headerFooterItems(headerFooter, layout, { page: index + 1, pages: total, date, title })
      : [];
  const batesPages = bates ? selectedPages(bates.pages, total) : [];
  const batesOrdinal = batesPages.indexOf(index);
  const batesItems =
    bates && batesOrdinal >= 0 ? [batesItem(bates, layout, batesLabel(bates, batesOrdinal))] : [];
  const watermarkOn = watermark ? selectedPages(watermark.pages, total).includes(index) : false;

  const frame: CSSProperties = {
    position: "absolute",
    left: 0,
    top: 0,
    width: layout.width,
    height: layout.height,
    transformOrigin: "0 0",
    transform: frameTransform(viewRotation, layout, geometry.scale),
  };

  return (
    <div
      data-testid="pe-page-marks"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[1] select-none overflow-hidden"
    >
      {watermark && watermarkOn && (
        <div
          data-layer={watermark.layer}
          style={{
            position: "absolute",
            inset: 0,
            mixBlendMode: watermark.layer === "under" ? "multiply" : "normal",
          }}
        >
          <div style={frame}>
            <WatermarkInstances spec={watermark} view={layout} />
          </div>
        </div>
      )}
      {(hfItems.length > 0 || batesItems.length > 0) && (
        <div style={frame}>
          {headerFooter && (
            <TextItems items={hfItems} spec={headerFooter} testId="pe-header-footer-preview" />
          )}
          {bates && <TextItems items={batesItems} spec={bates} testId="pe-bates-preview" />}
        </div>
      )}
    </div>
  );
}
