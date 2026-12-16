import { SafeError } from "@snapotter/shared";
import * as pdfjs from "pdfjs-dist";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { captureHandledError } from "@/lib/analytics";
import {
  MIN_BOX,
  moveRect,
  pointToFraction,
  rectFromDrag,
  resizeRect,
} from "@/lib/pdf-draw-geometry";
import { pdfDocumentOptions } from "@/lib/pdfjs-options";
import type { NormRect } from "@/lib/sign-geometry";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

const RENDER_SCALE = 1.5;
const AREA_PADDING = 32;
const MAX_CANVAS_PIXELS = 16_777_216;
// A drag shorter than this (px) was a click, not a box.
const CLICK_SLOP_PX = 4;

export interface DrawBox extends NormRect {
  id: string;
  page: number;
}

interface Props<T extends DrawBox> {
  fileUrl: string;
  items: T[];
  selectedId: string | null;
  /** When false a drag on empty page space only clears the selection. */
  drawEnabled: boolean;
  /** `rect.w`/`rect.h` are 0 for a plain click: the caller picks a default size. */
  onCreate: (page: number, rect: NormRect) => void;
  onChange: (id: string, rect: NormRect) => void;
  onSelect: (id: string | null) => void;
  /** Content drawn inside an item's box. `pxPerPt` converts font sizes to screen px. */
  renderItem: (item: T, ctx: { pxPerPt: number }) => ReactNode;
  itemClassName: (item: T, selected: boolean) => string;
  /** Test id of the page canvas, so each tool's specs address their own. */
  testId: string;
}

type Gesture =
  | { kind: "draw"; start: { x: number; y: number }; startPx: { x: number; y: number } }
  | { kind: "move"; id: string; origin: NormRect; start: { x: number; y: number } }
  | { kind: "resize"; id: string; origin: NormRect; start: { x: number; y: number } };

/**
 * One PDF page drawn with pdf.js plus a DOM overlay of boxes in page fractions.
 * pdf.js draws the page the way a viewer does (rotation and CropBox applied), so
 * the fractions are those of the displayed page, which is what the API expects.
 */
export function PdfDrawCanvas<T extends DrawBox>({
  fileUrl,
  items,
  selectedId,
  drawEnabled,
  onCreate,
  onChange,
  onSelect,
  renderItem,
  itemClassName,
  testId,
}: Props<T>) {
  const { t } = useTranslation();
  const s = t.toolSettings["pdf-draw"];
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const docRef = useRef<pdfjs.PDFDocumentProxy | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const [page, setPage] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [pxPerPt, setPxPerPt] = useState(1);
  const [areaWidth, setAreaWidth] = useState(0);
  const [docReady, setDocReady] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [draft, setDraft] = useState<NormRect | null>(null);

  useEffect(() => {
    let cancelled = false;
    setDocReady(false);
    setLoadFailed(false);
    docRef.current = null;
    const task = pdfjs.getDocument({ url: fileUrl, ...pdfDocumentOptions() });
    (async () => {
      const doc = await task.promise;
      if (cancelled) return;
      docRef.current = doc;
      setPageCount(doc.numPages);
      setPage(0);
      setDocReady(true);
    })().catch(() => {
      if (!cancelled) setLoadFailed(true);
    });
    return () => {
      cancelled = true;
      task.destroy?.();
      docRef.current = null;
    };
  }, [fileUrl]);

  useEffect(() => {
    const root = rootRef.current;
    if (loadFailed || !root || typeof ResizeObserver === "undefined") return;
    setAreaWidth(root.clientWidth);
    const observer = new ResizeObserver(() => {
      if (rootRef.current) setAreaWidth(rootRef.current.clientWidth);
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [loadFailed]);

  useEffect(() => {
    if (!docReady) return;
    const doc = docRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas) return;
    let cancelled = false;
    let renderTask: pdfjs.RenderTask | undefined;
    (async () => {
      const pdfPage = await doc.getPage(page + 1);
      if (cancelled || docRef.current !== doc) return;
      const pts = pdfPage.getViewport({ scale: 1 });
      const measured = rootRef.current?.clientWidth ?? 0;
      const available = (areaWidth > 0 ? areaWidth : measured) - AREA_PADDING;
      const scale = available > 0 ? Math.min(RENDER_SCALE, available / pts.width) : RENDER_SCALE;
      const viewport = pdfPage.getViewport({ scale });
      const ratio = Math.max(
        1,
        Math.min(
          window.devicePixelRatio || 1,
          Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height)),
        ),
      );
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      setSize({ w: viewport.width, h: viewport.height });
      setPxPerPt(scale);
      renderTask = pdfPage.render({
        canvas,
        viewport,
        transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
      });
      await renderTask.promise;
    })().catch((cause: unknown) => {
      if (cancelled || docRef.current !== doc) return;
      setLoadFailed(true);
      void captureHandledError(
        new SafeError("PDF draw page failed to render", { kind: "operational", cause }),
        { error_class: "operational" },
      );
    });
    return () => {
      cancelled = true;
      renderTask?.cancel?.();
    };
  }, [page, docReady, areaWidth]);

  const fractionAt = (clientX: number, clientY: number) => {
    const rect = overlayRef.current?.getBoundingClientRect();
    return rect ? pointToFraction(clientX, clientY, rect) : { x: 0, y: 0 };
  };

  const onOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    onSelect(null);
    if (!drawEnabled) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    gestureRef.current = {
      kind: "draw",
      start: fractionAt(e.clientX, e.clientY),
      startPx: { x: e.clientX, y: e.clientY },
    };
  };

  const startItemGesture = (e: React.PointerEvent, item: T, kind: "move" | "resize") => {
    e.stopPropagation();
    onSelect(item.id);
    overlayRef.current?.setPointerCapture?.(e.pointerId);
    gestureRef.current = {
      kind,
      id: item.id,
      origin: { x: item.x, y: item.y, w: item.w, h: item.h },
      start: fractionAt(e.clientX, e.clientY),
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g) return;
    const now = fractionAt(e.clientX, e.clientY);
    if (g.kind === "draw") {
      setDraft(rectFromDrag(g.start, now));
    } else if (g.kind === "move") {
      onChange(g.id, moveRect(g.origin, now.x - g.start.x, now.y - g.start.y));
    } else {
      onChange(g.id, resizeRect(g.origin, now.x - g.start.x, now.y - g.start.y));
    }
  };

  const endGesture = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    gestureRef.current = null;
    if (g?.kind !== "draw") return;
    setDraft(null);
    const end = fractionAt(e.clientX, e.clientY);
    const moved = Math.hypot(e.clientX - g.startPx.x, e.clientY - g.startPx.y);
    if (moved < CLICK_SLOP_PX) {
      onCreate(page, { x: g.start.x, y: g.start.y, w: 0, h: 0 });
      return;
    }
    const rect = rectFromDrag(g.start, end);
    if (rect.w >= MIN_BOX || rect.h >= MIN_BOX) onCreate(page, rect);
  };

  if (loadFailed) {
    return (
      <div className="flex flex-1 items-center justify-center p-8">
        <p className="max-w-md text-center text-sm text-destructive-ink">{s.loadFailed}</p>
      </div>
    );
  }

  const pageItems = items.filter((item) => item.page === page);
  return (
    <div
      ref={rootRef}
      className="flex max-h-full min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-auto p-4 [scrollbar-gutter:stable]"
    >
      <div className="sticky top-0 z-10 mx-auto flex shrink-0 items-center gap-3 rounded-md border border-border bg-background px-3 py-1.5 text-sm text-muted-foreground">
        <button
          type="button"
          disabled={page === 0}
          onClick={() => setPage((p) => p - 1)}
          className="rounded border border-border px-2 py-1 disabled:opacity-40"
        >
          ‹ {t.tools.documentView.previousPage}
        </button>
        <span className="font-medium text-foreground">
          {page + 1} / {pageCount}
        </span>
        <button
          type="button"
          disabled={page >= pageCount - 1}
          onClick={() => setPage((p) => p + 1)}
          className="rounded border border-border px-2 py-1 disabled:opacity-40"
        >
          {t.tools.documentView.nextPage} ›
        </button>
      </div>
      <div className="relative mx-auto shrink-0" style={{ width: size.w, height: size.h }}>
        <canvas
          ref={canvasRef}
          data-testid={testId}
          className="rounded border border-border shadow"
        />
        <div
          ref={overlayRef}
          data-testid={`${testId}-overlay`}
          className={`absolute inset-0 touch-none ${drawEnabled ? "cursor-crosshair" : ""}`}
          onPointerDown={onOverlayPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endGesture}
          onPointerCancel={endGesture}
        >
          {pageItems.map((item) => {
            const selected = item.id === selectedId;
            return (
              <div
                key={item.id}
                data-testid={`${testId}-item`}
                className={`absolute ${itemClassName(item, selected)}`}
                style={{
                  left: `${item.x * 100}%`,
                  top: `${item.y * 100}%`,
                  width: `${item.w * 100}%`,
                  height: `${item.h * 100}%`,
                }}
                onPointerDown={(e) => startItemGesture(e, item, "move")}
              >
                {renderItem(item, { pxPerPt })}
                {selected && (
                  <div
                    data-testid={`${testId}-resize`}
                    className="absolute -bottom-1.5 -right-1.5 h-3 w-3 cursor-nwse-resize rounded-sm border border-primary bg-background"
                    onPointerDown={(e) => startItemGesture(e, item, "resize")}
                  />
                )}
              </div>
            );
          })}
          {draft && (
            <div
              className="pointer-events-none absolute border border-dashed border-primary bg-primary/10"
              style={{
                left: `${draft.x * 100}%`,
                top: `${draft.y * 100}%`,
                width: `${draft.w * 100}%`,
                height: `${draft.h * 100}%`,
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
