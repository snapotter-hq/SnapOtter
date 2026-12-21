import type { PageRef } from "@snapotter/shared";
import {
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { isEditableTarget } from "@/lib/pdf-editor/keyboard";
import { displayRotation } from "@/lib/pdf-editor/page-geometry";
import {
  anchorAt,
  clampViewZoom,
  computeLayout,
  currentPageIndex,
  type FitMode,
  fitZoom,
  type PageSize,
  renderWindow,
  rotatedSize,
  scrollForAnchor,
  type ViewportLayout,
  wheelZoomFactor,
  type ZoomAnchor,
  zoomStep,
} from "@/lib/pdf-editor/viewport-math";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { PageView } from "./page-view";
import { type PdfDocuments, usePdfDocuments } from "./pdf-documents-context";
import { useLazyInspect } from "./use-lazy-inspect";

/** Commands the toolbar, status bar and panels send to the viewport. */
export interface ViewportHandle {
  /** Zoom keeping the point at client (x, y) still; the viewport centre by default. */
  zoomTo: (zoom: number, at?: { clientX: number; clientY: number }) => void;
  zoomStep: (direction: 1 | -1) => void;
  fit: (mode: FitMode) => void;
  goToPage: (index: number) => void;
}

const OVERSCAN = 1;
/** Initial "fit width" stops here on wide screens: a page blown up past 125% reads worse. */
const AUTO_FIT_MAX = 1.25;

type PendingScroll =
  | { kind: "point"; anchor: ZoomAnchor; px: number; py: number }
  | { kind: "page"; index: number };

function unrotatedSize(ref: PageRef, documents: PdfDocuments): PageSize {
  if (ref.kind !== "source") return { width: ref.width, height: ref.height };
  const view = documents.get(ref.source)?.pages[ref.index]?.view;
  if (!view) return { width: 612, height: 792 };
  return { width: view[2] - view[0], height: view[3] - view[1] };
}

interface DocumentViewportProps {
  handleRef?: Ref<ViewportHandle>;
  compact?: boolean;
}

export function DocumentViewport({ handleRef, compact = false }: DocumentViewportProps) {
  const { t } = useTranslation();
  const documents = usePdfDocuments();
  const pages = usePdfEditorStore((s) => s.doc.pages);
  const zoom = usePdfEditorStore((s) => s.zoom);
  const viewRotation = usePdfEditorStore((s) => s.viewRotation);
  const inspectPages = usePdfEditorStore((s) => s.inspect.pages);
  const sessionId = usePdfEditorStore((s) => s.session?.id ?? null);
  const setZoom = usePdfEditorStore((s) => s.setZoom);
  const setCurrentPage = usePdfEditorStore((s) => s.setCurrentPage);

  const gap = compact ? 8 : 16;
  const padding = compact ? 8 : 24;
  const containerRef = useRef<HTMLElement>(null);
  const [container, setContainer] = useState({ width: 0, height: 0 });
  const [visible, setVisible] = useState<ReadonlySet<number>>(() => new Set());

  const rotations = useMemo(
    () => pages.map((ref) => displayRotation(ref.rotate, viewRotation)),
    [pages, viewRotation],
  );
  const sizes = useMemo(
    () =>
      pages.map((ref, i) => {
        const base = unrotatedSize(ref, documents);
        return rotatedSize(base.width, base.height, rotations[i]);
      }),
    [pages, documents, rotations],
  );
  const layout = useMemo(
    () => computeLayout(sizes, zoom, container.width, { gap, padding }),
    [sizes, zoom, container.width, gap, padding],
  );

  // Latest values for event handlers bound once.
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const sizesRef = useRef(sizes);
  sizesRef.current = sizes;
  const containerSizeRef = useRef(container);
  containerSizeRef.current = container;

  /**
   * Where the scroll goes after the next layout: a document point held under
   * a viewport point (zoom), or a page's top edge (fit, first open).
   */
  const pendingScrollRef = useRef<PendingScroll | null>(null);
  const fitModeRef = useRef<FitMode | "auto" | null>("auto");
  const prevLayoutRef = useRef<ViewportLayout | null>(null);

  const basePageCount = documents.get("base")?.pages.length ?? 0;
  const requestInspect = useLazyInspect(sessionId, basePageCount);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setContainer({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  /** Zoom with the document point under viewport point (px, py) held still. */
  const applyZoom = useCallback(
    (next: number, px?: number, py?: number) => {
      const el = containerRef.current;
      const target = clampViewZoom(next);
      if (!el || Math.abs(target - zoomRef.current) < 1e-4) return;
      const x = px ?? el.clientWidth / 2;
      const y = py ?? el.clientHeight / 2;
      pendingScrollRef.current = {
        kind: "point",
        anchor: anchorAt(layoutRef.current, el.scrollLeft, el.scrollTop, x, y),
        px: x,
        py: y,
      };
      setZoom(target);
    },
    [setZoom],
  );

  const goToPage = useCallback(
    (index: number) => {
      const el = containerRef.current;
      const box = layoutRef.current.pages[index];
      if (!el || !box) return;
      el.scrollTop = Math.max(0, box.top - gap);
      setCurrentPage(index);
    },
    [gap, setCurrentPage],
  );

  /** Fit the current page; "page" (and the first open) also brings its top edge into view. */
  const fitTo = useCallback(
    (mode: FitMode, options: { cap?: number; snap?: boolean } = {}) => {
      const { width, height } = containerSizeRef.current;
      if (!containerRef.current || width === 0) return;
      const index = usePdfEditorStore.getState().currentPage;
      const size = sizesRef.current[index] ?? sizesRef.current[0];
      if (!size) return;
      const fitted = fitZoom(mode, size, { width, height }, padding);
      const target = clampViewZoom(options.cap ? Math.min(options.cap, fitted) : fitted);
      const snap = options.snap ?? mode === "page";
      if (Math.abs(target - zoomRef.current) < 1e-4) {
        if (snap) goToPage(index);
        return;
      }
      if (snap) {
        pendingScrollRef.current = { kind: "page", index };
        setZoom(target);
      } else {
        applyZoom(target);
      }
    },
    [applyZoom, goToPage, padding, setZoom],
  );

  // Keep the anchored point still across a layout change (zoom, rotation, resize).
  useLayoutEffect(() => {
    const el = containerRef.current;
    const prev = prevLayoutRef.current;
    prevLayoutRef.current = layout;
    if (!el) return;
    const pending = pendingScrollRef.current;
    pendingScrollRef.current = null;
    if (pending?.kind === "point") {
      const next = scrollForAnchor(layout, pending.anchor, pending.px, pending.py);
      el.scrollLeft = next.left;
      el.scrollTop = next.top;
    } else if (pending?.kind === "page") {
      const box = layout.pages[pending.index];
      if (box) {
        el.scrollTop = Math.max(0, box.top - gap);
        el.scrollLeft = Math.max(0, (layout.width - el.clientWidth) / 2);
      }
    } else if (prev && prev.pages.length === layout.pages.length && prev.width !== layout.width) {
      // A resize recentres pages; hold the top-left document point.
      const anchor = anchorAt(prev, el.scrollLeft, el.scrollTop, 0, 0);
      const next = scrollForAnchor(layout, anchor, 0, 0);
      el.scrollLeft = Math.max(0, next.left);
    }
    setCurrentPage(currentPageIndex(layout, el.scrollTop, el.clientHeight));
  }, [layout, gap, setCurrentPage]);

  // Fit on first layout, and again on resize while a fit mode is active.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a height change must refit "page" mode; fitTo reads it from a ref
  useEffect(() => {
    if (container.width === 0 || sizes.length === 0) return;
    const mode = fitModeRef.current;
    if (mode === "auto") {
      fitModeRef.current = compact ? "width" : null;
      fitTo("width", { cap: compact ? undefined : AUTO_FIT_MAX, snap: true });
    } else if (mode) {
      fitTo(mode);
    }
  }, [container.width, container.height, sizes.length, compact, fitTo]);

  // A view rotation changes every page box; keep the current page in view.
  const firstRotationRef = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on rotation changes only
  useLayoutEffect(() => {
    if (firstRotationRef.current) {
      firstRotationRef.current = false;
      return;
    }
    goToPage(usePdfEditorStore.getState().currentPage);
  }, [viewRotation]);

  useImperativeHandle(
    handleRef,
    () => ({
      zoomTo: (next, at) => {
        fitModeRef.current = null;
        const rect = containerRef.current?.getBoundingClientRect();
        if (at && rect) applyZoom(next, at.clientX - rect.left, at.clientY - rect.top);
        else applyZoom(next);
      },
      zoomStep: (direction) => {
        fitModeRef.current = null;
        applyZoom(zoomStep(zoomRef.current, direction));
      },
      fit: (mode) => {
        fitModeRef.current = mode;
        fitTo(mode);
      },
      goToPage,
    }),
    [applyZoom, fitTo, goToPage],
  );

  // Current page from the scroll position.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      setCurrentPage(currentPageIndex(layoutRef.current, el.scrollTop, el.clientHeight));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [setCurrentPage]);

  // ctrl/cmd + wheel (and trackpad pinch, which Chromium reports the same way).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      fitModeRef.current = null;
      const rect = el.getBoundingClientRect();
      applyZoom(
        zoomRef.current * wheelZoomFactor(event.deltaY, event.deltaMode),
        event.clientX - rect.left,
        event.clientY - rect.top,
      );
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [applyZoom]);

  // Two-finger pinch. Touch events rather than pointer events: a browser that
  // starts panning cancels the pointers, while a non-passive touchmove can
  // claim the gesture (the same approach as the pdf.js viewer).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let pinch: { distance: number; zoom: number; anchor: ZoomAnchor } | null = null;
    let frame = 0;
    let latest: { zoom: number; px: number; py: number } | null = null;
    const midpoint = (touches: TouchList) => {
      const rect = el.getBoundingClientRect();
      return {
        x: (touches[0].clientX + touches[1].clientX) / 2 - rect.left,
        y: (touches[0].clientY + touches[1].clientY) / 2 - rect.top,
      };
    };
    const spread = (touches: TouchList) =>
      Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
    const flush = () => {
      frame = 0;
      if (!pinch || !latest) return;
      pendingScrollRef.current = {
        kind: "point",
        anchor: pinch.anchor,
        px: latest.px,
        py: latest.py,
      };
      setZoom(clampViewZoom(latest.zoom));
    };
    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      const mid = midpoint(event.touches);
      fitModeRef.current = null;
      pinch = {
        distance: Math.max(1, spread(event.touches)),
        zoom: zoomRef.current,
        anchor: anchorAt(layoutRef.current, el.scrollLeft, el.scrollTop, mid.x, mid.y),
      };
    };
    const onMove = (event: TouchEvent) => {
      if (!pinch || event.touches.length !== 2) return;
      event.preventDefault();
      const mid = midpoint(event.touches);
      latest = {
        zoom: (pinch.zoom * spread(event.touches)) / pinch.distance,
        px: mid.x,
        py: mid.y,
      };
      if (!frame) frame = requestAnimationFrame(flush);
    };
    const onEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) {
        pinch = null;
        latest = null;
      }
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [setZoom]);

  // Keyboard: page navigation and zoom. Ignored while typing in a field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || isEditableTarget(event.target)) return;
      if (document.querySelector('[aria-modal="true"]:not([hidden])')) return;
      const mod = event.ctrlKey || event.metaKey;
      const current = usePdfEditorStore.getState().currentPage;
      const last = layoutRef.current.pages.length - 1;
      let handled = true;
      switch (event.key) {
        case "PageDown":
          goToPage(Math.min(last, current + 1));
          break;
        case "PageUp":
          goToPage(Math.max(0, current - 1));
          break;
        case "Home":
          goToPage(0);
          break;
        case "End":
          goToPage(last);
          break;
        case "+":
        case "=":
          fitModeRef.current = null;
          applyZoom(zoomStep(zoomRef.current, 1));
          break;
        case "-":
        case "_":
          fitModeRef.current = null;
          applyZoom(zoomStep(zoomRef.current, -1));
          break;
        case "0":
          fitModeRef.current = "page";
          fitTo("page");
          break;
        case "1":
          if (!mod) {
            handled = false;
            break;
          }
          fitModeRef.current = null;
          applyZoom(1);
          break;
        case "2":
          if (!mod) {
            handled = false;
            break;
          }
          fitModeRef.current = "width";
          fitTo("width");
          break;
        default:
          handled = false;
      }
      if (handled) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [applyZoom, fitTo, goToPage]);

  // Which pages intersect the scroll area (with a margin), for the render window.
  const pageElsRef = useRef(new Map<string, HTMLDivElement>());
  const observerRef = useRef<IntersectionObserver | null>(null);
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const seen = new Set<number>();
    const observer = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const entry of entries) {
          const index = Number((entry.target as HTMLElement).dataset.pageIndex);
          if (entry.isIntersecting && !seen.has(index)) {
            seen.add(index);
            changed = true;
          } else if (!entry.isIntersecting && seen.delete(index)) {
            changed = true;
          }
        }
        if (changed) setVisible(new Set(seen));
      },
      { root, rootMargin: "25% 0px" },
    );
    observerRef.current = observer;
    for (const el of pageElsRef.current.values()) observer.observe(el);
    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, []);

  // One stable callback per page id: a fresh callback each render would
  // unobserve and re-observe every page, and each observe reports again.
  const refCallbacksRef = useRef(new Map<string, (el: HTMLDivElement | null) => void>());
  const pageRefCallback = (pageId: string) => {
    let callback = refCallbacksRef.current.get(pageId);
    if (!callback) {
      callback = (el) => {
        const els = pageElsRef.current;
        const previous = els.get(pageId);
        if (previous && previous !== el) {
          observerRef.current?.unobserve(previous);
          els.delete(pageId);
        }
        if (el) {
          els.set(pageId, el);
          observerRef.current?.observe(el);
        } else {
          refCallbacksRef.current.delete(pageId);
        }
      };
      refCallbacksRef.current.set(pageId, callback);
    }
    return callback;
  };

  const range = useMemo(() => renderWindow(visible, pages.length, OVERSCAN), [visible, pages]);

  useEffect(() => {
    if (!range) return;
    const wanted: number[] = [];
    for (let i = range.from; i <= range.to; i++) {
      const ref = pages[i];
      if (ref?.kind === "source" && ref.source === "base") wanted.push(ref.index);
    }
    requestInspect(wanted);
  }, [range, pages, requestInspect]);

  return (
    <section
      ref={containerRef}
      data-testid="pe-viewport"
      aria-label={t.pdfEditor.viewport.label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the scroll area takes focus so arrow keys scroll it
      tabIndex={0}
      className="pdf-editor-viewport absolute inset-0 overflow-auto overscroll-contain outline-none [touch-action:pan-x_pan-y]"
    >
      <div className="relative" style={{ width: layout.width, height: layout.height }}>
        {pages.map((ref, index) => {
          const box = layout.pages[index];
          if (!box) return null;
          const inWindow = range !== null && index >= range.from && index <= range.to;
          return (
            <div
              key={ref.id}
              ref={pageRefCallback(ref.id)}
              data-testid={`pe-page-${index + 1}`}
              data-page-index={index}
              className="absolute bg-white shadow-md ring-1 ring-black/10"
              style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
            >
              <span className="sr-only">
                {format(t.pdfEditor.viewport.page, { page: index + 1 })}
              </span>
              {inWindow && (
                <PageView
                  pageRef={ref}
                  pageIndex={index}
                  width={box.width}
                  height={box.height}
                  scale={layout.scale}
                  rotation={rotations[index]}
                  pdf={ref.kind === "source" ? documents.get(ref.source) : undefined}
                  inspectPage={
                    ref.kind === "source" && ref.source === "base"
                      ? inspectPages.get(ref.index)
                      : undefined
                  }
                />
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
