import type { Rect } from "@snapotter/shared";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { isAbortError } from "@/lib/pdf-editor/api";
import type { PageDiffer } from "@/lib/pdf-editor/page-diff";
import { releasePage, renderPage } from "@/lib/pdf-editor/pdfjs-doc";
import { cn } from "@/lib/utils";

export type HighlightTone = "delete" | "insert" | "anchor";

export interface Highlight {
  rect: Rect;
  tone: HighlightTone;
}

const TONE_CLASS: Record<HighlightTone, string> = {
  delete: "bg-red-500/30 ring-2 ring-red-600",
  insert: "bg-green-500/30 ring-2 ring-green-600",
  anchor: "ring-2 ring-amber-500",
};

interface CompareCellProps {
  proxy: PDFDocumentProxy | null;
  /** Displayed size in page points; null when this side has no such page. */
  size: { width: number; height: number } | null;
  /** Size to reserve for a missing page, from its counterpart. */
  placeholder: { width: number; height: number };
  index: number;
  side: "a" | "b";
  /** CSS pixels per page point. */
  scale: number;
  root: HTMLElement | null;
  differ: PageDiffer | null;
  showDiff: boolean;
  highlights: readonly Highlight[];
  /** Accessible name of the page image, e.g. "Page 3, original". */
  pageLabel: string;
  missingLabel: string;
}

/**
 * One page of one document. It draws only while near the scroll area and
 * frees its canvas when it leaves, so a long document costs a few canvases.
 */
export function CompareCell({
  proxy,
  size,
  placeholder,
  index,
  side,
  scale,
  root,
  differ,
  showDiff,
  highlights,
  pageLabel,
  missingLabel,
}: CompareCellProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [rendered, setRendered] = useState(false);
  /** Overlay raster size and its pixels per page point. */
  const [overlaySize, setOverlaySize] = useState<{ w: number; h: number; scale: number } | null>(
    null,
  );
  const present = proxy !== null && size !== null;

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || !root) return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
      root,
      rootMargin: "800px 0px",
    });
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [root]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !proxy) return;
    if (!near) {
      canvas.width = 0;
      canvas.height = 0;
      setRendered(false);
      return;
    }
    const controller = new AbortController();
    void (async () => {
      const page = await proxy.getPage(index + 1);
      try {
        await renderPage(page, { scale, canvas, signal: controller.signal });
        setRendered(true);
      } catch (err) {
        if (!isAbortError(err)) throw err;
      } finally {
        // Aborted renders too: the page keeps its operator list and fonts until released.
        releasePage(page);
      }
    })().catch(() => {});
    return () => controller.abort();
  }, [near, proxy, index, scale]);

  useEffect(() => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    if (!showDiff || !near || !differ || !present) {
      canvas.width = 0;
      canvas.height = 0;
      setOverlaySize(null);
      return;
    }
    let cancelled = false;
    differ
      .compute(index)
      .then((diff) => {
        if (cancelled) return;
        canvas.width = diff.width;
        canvas.height = diff.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.putImageData(
          new ImageData(diff.overlay as Uint8ClampedArray<ArrayBuffer>, diff.width, diff.height),
          0,
          0,
        );
        setOverlaySize({ w: diff.width, h: diff.height, scale: diff.scale });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showDiff, near, differ, index, present]);

  const box = size ?? placeholder;
  return (
    <div
      ref={wrapRef}
      data-testid={`pe-compare-${side}-${index + 1}`}
      data-rendered={rendered ? "true" : undefined}
      className={cn(
        "relative shrink-0",
        present ? "bg-white shadow-md" : "border border-dashed border-border",
      )}
      style={{ width: box.width * scale, height: box.height * scale }}
    >
      {present ? (
        <>
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={pageLabel}
            data-testid="pe-compare-canvas"
            className="block"
          />
          {/* The overlay raster has its own scale (96 dpi, less for large sheets). */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute start-0 top-0"
            style={overlaySize ? undefined : { display: "none" }}
          >
            <canvas
              ref={overlayRef}
              data-testid="pe-compare-overlay"
              style={
                overlaySize
                  ? {
                      width: (overlaySize.w * scale) / overlaySize.scale,
                      height: (overlaySize.h * scale) / overlaySize.scale,
                    }
                  : undefined
              }
            />
          </div>
          {highlights.map((h) => (
            <div
              // Rects of one change never repeat exactly on a page.
              key={`${h.tone}-${h.rect.x0}-${h.rect.y0}-${h.rect.x1}`}
              data-testid="pe-compare-highlight"
              data-tone={h.tone}
              aria-hidden="true"
              className={cn("pointer-events-none absolute rounded-sm", TONE_CLASS[h.tone])}
              style={{
                left: h.rect.x0 * scale,
                top: h.rect.y0 * scale,
                width: Math.max(2, (h.rect.x1 - h.rect.x0) * scale),
                height: Math.max(2, (h.rect.y1 - h.rect.y0) * scale),
              }}
            />
          ))}
        </>
      ) : (
        <div className="flex h-full items-center justify-center p-2 text-center text-xs text-muted-foreground">
          {missingLabel}
        </div>
      )}
    </div>
  );
}
