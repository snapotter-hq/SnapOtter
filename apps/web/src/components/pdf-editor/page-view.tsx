import {
  type InspectPage,
  type Matrix,
  type PageRef,
  pdfjsViewportTransform,
  type Rect,
  rectToViewport,
} from "@snapotter/shared";
import type { PDFPageProxy } from "pdfjs-dist";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { isAbortError } from "@/lib/pdf-editor/api";
import { getAssetBlob } from "@/lib/pdf-editor/assets";
import { countObjectsOutside } from "@/lib/pdf-editor/crop";
import { layerConfig } from "@/lib/pdf-editor/layers";
import {
  fallbackPageTransform,
  overlayMatrices,
  pageBoundsU,
  syntheticPageTransform,
} from "@/lib/pdf-editor/page-geometry";
import {
  createTextLayer,
  type PageTextLayer,
  releasePage,
  renderImagePage,
  renderPage,
} from "@/lib/pdf-editor/pdfjs-doc";
import { rotatedSize } from "@/lib/pdf-editor/viewport-math";
import { selectObjectsByPage, usePdfEditorStore } from "@/stores/pdf-editor-store";
import { CropOverlay } from "./crop-overlay";
import { FormLayer } from "./form-layer";
import { imageDropHandlers } from "./image-insert";
import { useLayersStore } from "./layers-store";
import { ObjectLayer } from "./object-layer";
import { BlendFrameProvider, MarkupBlendLayer } from "./objects/markup-object";
import { CANVAS_RENDERED_EVENT } from "./objects/text-edit-object";
import { type PageGeometry, PageGeometryProvider } from "./page-geometry-context";
import { PageMarksLayer } from "./page-marks-layer";
import type { LoadedPdf } from "./pdf-documents-context";
import { RedactSearchLayer } from "./redact-search-layer";
import { SearchLayer } from "./search-layer";
import { PAGE_ID_ATTRIBUTE, useRegisterPageGeometry } from "./text-selection-dom";
import { ToolCaptureLayer } from "./tool-capture-layer";
import {
  selectPageContextMenu,
  selectPageDoubleClick,
  selectPagePointerDown,
} from "./tools/select-tool";

/** A zoom gesture fires many scale changes; the canvas re-renders once it settles. */
export const RERENDER_DELAY_MS = 120;

interface PageViewProps {
  pageRef: PageRef;
  pageIndex: number;
  /** CSS pixel box of the displayed page (the crop, when the page is cropped). */
  width: number;
  height: number;
  /**
   * The part of the page that shows, in U-space, when it is cropped. The page
   * is still laid out and rendered whole; this only clips it, so objects
   * outside the crop stay in the document.
   */
  crop?: Rect | null;
  /** CSS pixels per PDF point. */
  scale: number;
  rotation: 0 | 90 | 180 | 270;
  /** The pdf.js document for a source page; absent for blank and image pages. */
  pdf: LoadedPdf | undefined;
  inspectPage: InspectPage | undefined;
}

/**
 * One page: the pdf.js canvas (page content only, annotations off), the
 * selectable text layer, the object overlay and the tool capture layer.
 * Mounted only while the page is inside the viewport's render window.
 *
 * Zoom and rotation move the text layer and overlay in the same frame; only
 * the canvas re-render waits for the gesture to settle, showing the old
 * bitmap stretched meanwhile.
 */
export const PageView = memo(function PageView({
  pageRef,
  pageIndex,
  width,
  height,
  crop = null,
  scale,
  rotation,
  pdf,
  inspectPage,
}: PageViewProps) {
  const { t } = useTranslation();
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const textHostRef = useRef<HTMLDivElement>(null);
  const textLayerRef = useRef<PageTextLayer | null>(null);
  const renderedOnceRef = useRef(false);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [rendered, setRendered] = useState(pageRef.kind === "blank");
  const [failed, setFailed] = useState(false);
  const lastRotationRef = useRef(rotation);
  const viewRef = useRef({ scale, rotation });
  viewRef.current = { scale, rotation };

  const layersVersion = useLayersStore((s) => s.version);
  const sourceIndex = pageRef.kind === "source" ? pageRef.index : -1;
  const sourceInfo = pdf && sourceIndex >= 0 ? pdf.pages[sourceIndex] : undefined;

  useEffect(() => {
    if (!pdf || sourceIndex < 0) return;
    let cancelled = false;
    let loaded: PDFPageProxy | null = null;
    pdf.proxy.getPage(sourceIndex + 1).then(
      (p) => {
        loaded = p;
        if (!cancelled) setPage(p);
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
      if (loaded) releasePage(loaded);
    };
  }, [pdf, sourceIndex]);

  // The text layer is built once per page, at whatever view is current.
  useEffect(() => {
    const host = textHostRef.current;
    if (!page || !host) return;
    const layer = createTextLayer(page, host, page.getViewport(viewRef.current));
    layer.done.catch(() => {});
    textLayerRef.current = layer;
    lastRotationRef.current = viewRef.current.rotation;
    return () => {
      layer.cancel();
      host.replaceChildren();
      if (textLayerRef.current === layer) textLayerRef.current = null;
    };
  }, [page]);

  // Follow zoom and rotation before paint, so text never drifts off the canvas.
  useLayoutEffect(() => {
    const textLayer = textLayerRef.current;
    if (!page || !textLayer) return;
    textLayer.setScale(scale);
    if (lastRotationRef.current !== rotation) {
      lastRotationRef.current = rotation;
      textLayer.update(page.getViewport({ scale, rotation }));
    }
  }, [page, scale, rotation]);

  useEffect(() => {
    if (!page) return;
    const controller = new AbortController();
    const run = async () => {
      const canvas = document.createElement("canvas");
      canvas.dataset.testid = "pe-page-canvas";
      canvas.className = "absolute inset-0 block";
      try {
        const result = await renderPage(page, {
          scale,
          rotation,
          canvas,
          signal: controller.signal,
          optionalContentConfigPromise:
            layersVersion > 0 && pdf ? layerConfig(pdf.proxy) : undefined,
        });
        // Draw into a fresh canvas and swap it in, so a zoom shows the old
        // bitmap stretched until the sharp one is ready instead of a blank page.
        canvas.style.width = "100%";
        canvas.style.height = "100%";
        canvasHostRef.current?.replaceChildren(canvas);
        canvasHostRef.current?.dispatchEvent(new Event(CANVAS_RENDERED_EVENT, { bubbles: true }));
        renderedOnceRef.current = true;
        setRendered(true);
        setFailed(false);
        // Re-measure each run's horizontal fit at the settled scale.
        textLayerRef.current?.update(result.viewport);
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        setFailed(true);
      }
    };
    const timer = window.setTimeout(run, renderedOnceRef.current ? RERENDER_DELAY_MS : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [page, scale, rotation, pdf, layersVersion]);

  // An image page draws its asset the way the server will place it.
  const imageWidth = pageRef.kind === "image" ? pageRef.width : 0;
  const imageHeight = pageRef.kind === "image" ? pageRef.height : 0;
  const imageAsset = pageRef.kind === "image" ? pageRef.assetId : null;
  useEffect(() => {
    if (!imageAsset) return;
    const blob = getAssetBlob(imageAsset);
    if (!blob) {
      setFailed(true);
      return;
    }
    const controller = new AbortController();
    const run = async () => {
      const canvas = document.createElement("canvas");
      canvas.dataset.testid = "pe-page-canvas";
      canvas.className = "absolute inset-0 block";
      try {
        await renderImagePage(blob, {
          pageWidth: imageWidth,
          pageHeight: imageHeight,
          rotate: rotation,
          scale,
          canvas,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        canvas.style.width = "100%";
        canvas.style.height = "100%";
        canvasHostRef.current?.replaceChildren(canvas);
        renderedOnceRef.current = true;
        setRendered(true);
        setFailed(false);
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        setFailed(true);
      }
    };
    const timer = window.setTimeout(run, renderedOnceRef.current ? RERENDER_DELAY_MS : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [imageAsset, imageWidth, imageHeight, scale, rotation]);

  const view = useMemo<[number, number, number, number]>(() => {
    if (sourceInfo) return sourceInfo.view;
    if (pageRef.kind === "source") return [0, 0, 612, 792];
    return [0, 0, pageRef.width, pageRef.height];
  }, [sourceInfo, pageRef]);

  const pageTransform = useMemo<Matrix>(() => {
    if (inspectPage) return inspectPage.transform;
    if (pageRef.kind === "source") return fallbackPageTransform(view);
    return syntheticPageTransform(pageRef.height);
  }, [inspectPage, pageRef, view]);

  // The whole page is laid out and drawn at its own size; a crop only clips it.
  const frame = useMemo(() => {
    if (!crop) return { width, height };
    const full = rotatedSize(view[2] - view[0], view[3] - view[1], rotation);
    return { width: full.width * scale, height: full.height * scale };
  }, [crop, width, height, view, rotation, scale]);

  const geometry = useMemo<PageGeometry>(() => {
    const { uToViewport, viewportToU } = overlayMatrices(
      pageTransform,
      pdfjsViewportTransform(view, scale, rotation),
    );
    return {
      pageId: pageRef.id,
      pageIndex,
      width: frame.width,
      height: frame.height,
      scale,
      rotation,
      uToViewport,
      viewportToU,
    };
  }, [pageRef.id, pageIndex, frame, scale, rotation, pageTransform, view]);

  const clip = useMemo(
    () => (crop ? rectToViewport(geometry.uToViewport, crop) : null),
    [crop, geometry.uToViewport],
  );

  useRegisterPageGeometry(geometry);
  const [blendFrame, setBlendFrame] = useState<HTMLDivElement | null>(null);

  const setPageBounds = usePdfEditorStore((s) => s.setPageBounds);
  useEffect(() => {
    setPageBounds(
      geometry.pageId,
      crop ?? pageBoundsU(geometry.viewportToU, geometry.width, geometry.height),
    );
  }, [geometry, crop, setPageBounds]);
  const tool = usePdfEditorStore((s) => s.tool);
  const pageObjects = usePdfEditorStore((s) => selectObjectsByPage(s).get(pageRef.id));
  const hiddenObjects = useMemo(
    () => (crop && pageObjects ? countObjectsOutside(pageObjects, crop) : 0),
    [crop, pageObjects],
  );

  return (
    <PageGeometryProvider value={geometry}>
      <div className="pe-crop-clip absolute inset-0 overflow-hidden">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the page delegates select-tool pointer input to objects and handles; keyboard editing goes through the selection shortcuts */}
        <div
          className="pdf-editor-page absolute overflow-hidden"
          style={{
            left: clip ? -clip.x0 : 0,
            top: clip ? -clip.y0 : 0,
            width: frame.width,
            height: frame.height,
          }}
          data-rendered={rendered ? "true" : "false"}
          data-inspected={inspectPage ? "true" : "false"}
          {...{ [PAGE_ID_ATTRIBUTE]: pageRef.id }}
          onPointerDown={(event) => selectPagePointerDown(event, geometry)}
          onContextMenu={selectPageContextMenu}
          onDoubleClick={selectPageDoubleClick}
          {...imageDropHandlers(geometry)}
        >
          <div ref={canvasHostRef} className="absolute inset-0 z-0" />
          <div ref={textHostRef} data-testid="pe-page-text" />
          <PageMarksLayer pageRotate={pageRef.rotate} />
          <SearchLayer />
          <RedactSearchLayer />
          <FormLayer pageRef={pageRef} />
          <MarkupBlendLayer ref={setBlendFrame} />
          <BlendFrameProvider value={blendFrame}>
            <ObjectLayer />
          </BlendFrameProvider>
          <ToolCaptureLayer />
          {tool === "crop" && <CropOverlay />}
          {failed && (
            <div
              role="alert"
              data-testid="pe-page-error"
              className="absolute inset-0 z-[4] flex items-center justify-center p-4 text-center text-sm text-muted-foreground"
            >
              {t.pdfEditor.errors.renderFailed}
            </div>
          )}
        </div>
        {hiddenObjects > 0 && (
          <output
            data-testid="pe-crop-hidden-count"
            className="pointer-events-none absolute start-1 bottom-1 z-[6] rounded bg-foreground/80 px-1.5 py-0.5 text-[11px] text-background"
          >
            {format(t.pdfEditor.crop.outside, { count: hiddenObjects })}
          </output>
        )}
      </div>
    </PageGeometryProvider>
  );
});
