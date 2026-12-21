import {
  type InspectPage,
  type Matrix,
  type PageRef,
  pdfjsViewportTransform,
} from "@snapotter/shared";
import type { PDFPageProxy } from "pdfjs-dist";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { isAbortError } from "@/lib/pdf-editor/api";
import { fallbackPageTransform, syntheticPageTransform } from "@/lib/pdf-editor/page-geometry";
import {
  createTextLayer,
  type PageTextLayer,
  releasePage,
  renderPage,
} from "@/lib/pdf-editor/pdfjs-doc";
import { ObjectLayer } from "./object-layer";
import type { LoadedPdf } from "./pdf-documents-context";

/** A zoom gesture fires many scale changes; re-render once it settles. */
const RERENDER_DELAY_MS = 120;

interface PageViewProps {
  pageRef: PageRef;
  pageIndex: number;
  /** CSS pixel box of the displayed page. */
  width: number;
  height: number;
  /** CSS pixels per PDF point. */
  scale: number;
  rotation: 0 | 90 | 180 | 270;
  /** The pdf.js document for a source page; absent for blank and image pages. */
  pdf: LoadedPdf | undefined;
  inspectPage: InspectPage | undefined;
}

/**
 * One page: the pdf.js canvas (page content only, annotations off), the
 * selectable text layer, and the object overlay. Mounted only while the page
 * is inside the viewport's render window.
 */
export const PageView = memo(function PageView({
  pageRef,
  pageIndex,
  width,
  height,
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
  const [rendered, setRendered] = useState(pageRef.kind !== "source");
  const [failed, setFailed] = useState(false);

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
      textLayerRef.current?.cancel();
      textLayerRef.current = null;
      if (loaded) releasePage(loaded);
    };
  }, [pdf, sourceIndex]);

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
        });
        // Draw into a fresh canvas and swap it in, so a zoom shows the old
        // bitmap stretched until the sharp one is ready instead of a blank page.
        canvas.style.width = "100%";
        canvas.style.height = "100%";
        canvasHostRef.current?.replaceChildren(canvas);
        renderedOnceRef.current = true;
        setRendered(true);
        setFailed(false);
        const host = textHostRef.current;
        if (!host) return;
        if (textLayerRef.current) textLayerRef.current.update(result.viewport);
        else textLayerRef.current = createTextLayer(page, host, result.viewport);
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
  }, [page, scale, rotation]);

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

  const viewportTransform = useMemo(
    () => pdfjsViewportTransform(view, scale, rotation),
    [view, scale, rotation],
  );

  return (
    <div
      className="pdf-editor-page absolute inset-0 overflow-hidden"
      data-rendered={rendered ? "true" : "false"}
      data-inspected={inspectPage ? "true" : "false"}
    >
      <div ref={canvasHostRef} className="absolute inset-0 z-0" />
      <div ref={textHostRef} className="z-[1]" />
      <ObjectLayer
        pageId={pageRef.id}
        pageIndex={pageIndex}
        width={width}
        height={height}
        scale={scale}
        rotation={rotation}
        pageTransform={pageTransform}
        viewportTransform={viewportTransform}
      />
      {failed && (
        <div
          role="alert"
          data-testid="pe-page-error"
          className="absolute inset-0 z-[3] flex items-center justify-center p-4 text-center text-sm text-muted-foreground"
        >
          {t.pdfEditor.errors.renderFailed}
        </div>
      )}
    </div>
  );
});
