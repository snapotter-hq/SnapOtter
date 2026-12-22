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
import { displayOrigin, fullRect, unrotatedPageSize, visibleRect } from "@/lib/pdf-editor/crop";
import { displayRotation } from "@/lib/pdf-editor/page-geometry";
import {
  anchorAt,
  clampViewZoom,
  computeLayout,
  currentPageIndex,
  type FitMode,
  fitZoom,
  renderWindow,
  rotatedSize,
  scrollForAnchor,
  uYToViewOffset,
  type ViewportLayout,
  type ZoomAnchor,
  zoomStep,
} from "@/lib/pdf-editor/viewport-math";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { PageView } from "./page-view";
import { usePdfDocuments } from "./pdf-documents-context";
import "./tools";
import { inspectForRef } from "@/lib/pdf-editor/inspect-pages";
import { type SourcePageKey, useLazyInspect } from "./use-lazy-inspect";
import { usePinchZoom } from "./use-pinch-zoom";
import { useViewportKeys } from "./use-viewport-keys";
import { type ViewportActions, ViewportActionsProvider } from "./viewport-actions-context";

/** Commands the toolbar, status bar and panels send to the viewport. */
export interface ViewportHandle {
  /** Zoom keeping the point at client (x, y) still; the viewport centre by default. */
  zoomTo: (zoom: number, at?: { clientX: number; clientY: number }) => void;
  zoomStep: (direction: 1 | -1) => void;
  fit: (mode: FitMode) => void;
  /** Scroll a page to the top; `y` (U-space points down the page) brings that point to the top instead. */
  goToPage: (index: number, y?: number) => void;
}

const OVERSCAN = 1;
/** Initial "fit width" stops here on wide screens: a page blown up past 125% reads worse. */
const AUTO_FIT_MAX = 1.25;

type PendingScroll =
  | { kind: "point"; anchor: ZoomAnchor; px: number; py: number }
  | { kind: "page"; index: number };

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
  // The crop tool shows whole pages, so a crop can be widened as well as narrowed.
  const tool = usePdfEditorStore((s) => s.tool);
  const crops = useMemo(
    () =>
      pages.map((ref) =>
        ref.cropBox && tool !== "crop"
          ? visibleRect(ref.cropBox, unrotatedPageSize(ref, documents))
          : null,
      ),
    [pages, documents, tool],
  );
  const sizes = useMemo(
    () =>
      pages.map((ref, i) => {
        const base = unrotatedPageSize(ref, documents);
        const crop = crops[i];
        const width = crop ? crop.x1 - crop.x0 : base.width;
        const height = crop ? crop.y1 - crop.y0 : base.height;
        return rotatedSize(width, height, rotations[i]);
      }),
    [pages, documents, rotations, crops],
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
  const prevPageIdsRef = useRef<readonly string[]>([]);
  const prevCropsRef = useRef(crops);
  const prevCroppingRef = useRef(tool === "crop");
  // Latest page data for the layout effect, which must not re-run when only these change.
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const documentsRef = useRef(documents);
  documentsRef.current = documents;
  const rotationsRef = useRef(rotations);
  rotationsRef.current = rotations;
  const cropsRef = useRef(crops);
  cropsRef.current = crops;

  const requestInspect = useLazyInspect(sessionId, documents);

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
    (index: number, y?: number) => {
      const el = containerRef.current;
      const box = layoutRef.current.pages[index];
      if (!el || !box) return;
      const ref = pagesRef.current[index];
      const visible =
        cropsRef.current[index] ??
        (ref ? fullRect(unrotatedPageSize(ref, documentsRef.current)) : null);
      const offset =
        y !== undefined && visible
          ? uYToViewOffset(y, layoutRef.current.scale, rotationsRef.current[index] ?? 0, visible)
          : 0;
      el.scrollTop = Math.max(0, box.top - gap + offset);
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
    const prevIds = prevPageIdsRef.current;
    const ids = pagesRef.current.map((ref) => ref.id);
    prevPageIdsRef.current = ids;
    const prevCrops = prevCropsRef.current;
    prevCropsRef.current = crops;
    const cropToggled = prevCroppingRef.current !== (tool === "crop");
    prevCroppingRef.current = tool === "crop";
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
    } else if (prev && prevIds.length > 0 && !sameOrder(prevIds, ids)) {
      // Pages moved, came or went: follow the page at the top of the view to
      // where it is now (or, when it went, hold that position in the list).
      const anchor = anchorAt(prev, el.scrollLeft, el.scrollTop, 0, 0);
      const moved = ids.indexOf(prevIds[anchor.pageIndex] ?? "");
      const next = scrollForAnchor(
        layout,
        moved >= 0
          ? { ...anchor, pageIndex: moved }
          : { pageIndex: Math.min(anchor.pageIndex, ids.length - 1), x: 0, y: 0 },
        0,
        0,
      );
      el.scrollTop = Math.max(0, next.top);
    } else if (cropToggled && prev && prev.pages.length === layout.pages.length) {
      // The crop tool shows whole pages and every other tool the cropped ones:
      // keep the content at the top of the view still across the swap.
      const anchor = anchorAt(prev, el.scrollLeft, el.scrollTop, 0, 0);
      const ref = pagesRef.current[anchor.pageIndex];
      if (ref) {
        const size = unrotatedPageSize(ref, documentsRef.current);
        const rotation = rotationsRef.current[anchor.pageIndex];
        const before = displayOrigin(prevCrops[anchor.pageIndex], size, rotation);
        const after = displayOrigin(crops[anchor.pageIndex], size, rotation);
        const next = scrollForAnchor(
          layout,
          { ...anchor, x: anchor.x + before.x - after.x, y: anchor.y + before.y - after.y },
          0,
          0,
        );
        el.scrollTop = Math.max(0, next.top);
        el.scrollLeft = Math.max(0, next.left);
      }
    } else if (prev && prev.pages.length === layout.pages.length && prev.width !== layout.width) {
      // A resize recentres pages; hold the top-left document point.
      const anchor = anchorAt(prev, el.scrollLeft, el.scrollTop, 0, 0);
      const next = scrollForAnchor(layout, anchor, 0, 0);
      el.scrollLeft = Math.max(0, next.left);
    }
    setCurrentPage(currentPageIndex(layout, el.scrollTop, el.clientHeight));
  }, [layout, gap, setCurrentPage, crops, tool]);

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

  // The anchor a pinch holds under the fingers, taken when it starts.
  const pinchAnchorRef = useRef<ZoomAnchor | null>(null);
  usePinchZoom(containerRef, {
    getZoom: () => zoomRef.current,
    onStart: (x, y) => {
      const el = containerRef.current;
      if (!el) return;
      fitModeRef.current = null;
      pinchAnchorRef.current = anchorAt(layoutRef.current, el.scrollLeft, el.scrollTop, x, y);
    },
    onZoom: (next, x, y) => {
      const anchor = pinchAnchorRef.current;
      if (!anchor) return;
      pendingScrollRef.current = { kind: "point", anchor, px: x, py: y };
      setZoom(clampViewZoom(next));
    },
    onWheelZoom: (factor, x, y) => {
      fitModeRef.current = null;
      applyZoom(zoomRef.current * factor, x, y);
    },
  });

  useViewportKeys((command) => {
    const current = usePdfEditorStore.getState().currentPage;
    const last = layoutRef.current.pages.length - 1;
    switch (command.kind) {
      case "page": {
        const to = {
          next: Math.min(last, current + 1),
          previous: Math.max(0, current - 1),
          first: 0,
          last,
        };
        goToPage(to[command.to]);
        break;
      }
      case "zoom":
        fitModeRef.current = null;
        applyZoom(zoomStep(zoomRef.current, command.direction));
        break;
      case "fit":
        fitModeRef.current = command.mode;
        fitTo(command.mode);
        break;
      case "actual":
        fitModeRef.current = null;
        applyZoom(1);
        break;
    }
  });

  const viewportActions = useMemo<ViewportActions>(
    () => ({
      scrollBy: (dx, dy) => containerRef.current?.scrollBy(dx, dy),
    }),
    [],
  );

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
    const wanted: SourcePageKey[] = [];
    for (let i = range.from; i <= range.to; i++) {
      const ref = pages[i];
      if (ref?.kind === "source") wanted.push({ source: ref.source, index: ref.index });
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
      <ViewportActionsProvider value={viewportActions}>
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
                    crop={crops[index]}
                    scale={layout.scale}
                    rotation={rotations[index]}
                    pdf={ref.kind === "source" ? documents.get(ref.source) : undefined}
                    inspectPage={inspectForRef(ref, inspectPages)}
                  />
                )}
              </div>
            );
          })}
        </div>
      </ViewportActionsProvider>
    </section>
  );
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
