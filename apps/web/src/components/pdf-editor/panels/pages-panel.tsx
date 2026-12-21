import type { PageRef } from "@snapotter/shared";
import { memo, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { isAbortError } from "@/lib/pdf-editor/api";
import { type Rotation, rectToDisplayFrame, visibleRect } from "@/lib/pdf-editor/crop";
import { displayRotation } from "@/lib/pdf-editor/page-geometry";
import { renderThumbnail } from "@/lib/pdf-editor/pdfjs-doc";
import { rotatedSize } from "@/lib/pdf-editor/viewport-math";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { LeftPanelTabProps } from "../left-panel-tabs";
import { type LoadedPdf, usePdfDocuments } from "../pdf-documents-context";

const THUMB_WIDTH = 120;

interface ThumbnailProps {
  pageRef: PageRef;
  index: number;
  rotation: Rotation;
  pdf: LoadedPdf | undefined;
  current: boolean;
  root: HTMLElement | null;
  onSelect: (index: number) => void;
}

const Thumbnail = memo(function Thumbnail({
  pageRef,
  index,
  rotation,
  pdf,
  current,
  root,
  onSelect,
}: ThumbnailProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const [src, setSrc] = useState<string | null>(null);

  const info = pageRef.kind === "source" ? pdf?.pages[pageRef.index] : undefined;
  const base =
    pageRef.kind === "source"
      ? info
        ? { width: info.view[2] - info.view[0], height: info.view[3] - info.view[1] }
        : { width: 612, height: 792 }
      : { width: pageRef.width, height: pageRef.height };
  // A cropped page shows only its crop: the full-page thumbnail is shifted and
  // scaled inside a clipping box the size of the crop.
  const crop = pageRef.cropBox ? visibleRect(pageRef.cropBox, base) : null;
  const shown = crop ? rectToDisplayFrame(crop, base, rotation) : null;
  const full = rotatedSize(base.width, base.height, rotation);
  const size = shown ? { width: shown.x1 - shown.x0, height: shown.y1 - shown.y0 } : full;
  const thumbHeight = Math.round((THUMB_WIDTH * size.height) / size.width);
  const zoomK = THUMB_WIDTH / size.width;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setVisible(true);
      },
      { root, rootMargin: "200px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [root]);

  // Follow the viewport's current page. Not scrollIntoView: that also scrolls
  // the editor's overflow-hidden ancestors.
  useEffect(() => {
    const el = ref.current;
    if (!current || !el || !root) return;
    const box = el.getBoundingClientRect();
    const frame = root.getBoundingClientRect();
    if (box.top < frame.top) root.scrollTop += box.top - frame.top - 8;
    else if (box.bottom > frame.bottom) root.scrollTop += box.bottom - frame.bottom + 8;
  }, [current, root]);

  useEffect(() => {
    if (!visible || !pdf || pageRef.kind !== "source") return;
    const controller = new AbortController();
    pdf.proxy
      .getPage(pageRef.index + 1)
      .then((page) =>
        renderThumbnail(page, { rotation, width: THUMB_WIDTH * 2, signal: controller.signal }),
      )
      .then((thumb) => setSrc(thumb.dataUrl))
      .catch((err: unknown) => {
        if (!isAbortError(err)) setSrc(null);
      });
    return () => controller.abort();
  }, [visible, pdf, pageRef, rotation]);

  const label = format(t.pdfEditor.panels.pageThumbnail, { page: index + 1 });
  return (
    <li>
      <button
        ref={ref}
        type="button"
        data-testid={`pe-pages-thumb-${index + 1}`}
        data-current={current ? "true" : "false"}
        aria-current={current ? "page" : undefined}
        aria-label={label}
        onClick={() => onSelect(index)}
        className="group flex w-full flex-col items-center gap-1.5 rounded-lg p-2 hover:bg-muted"
      >
        <span
          className={cn(
            "relative block overflow-hidden rounded-sm bg-white shadow-sm ring-1 transition-shadow",
            current ? "ring-2 ring-primary" : "ring-black/10 group-hover:ring-black/20",
          )}
          style={{ width: THUMB_WIDTH, height: thumbHeight }}
        >
          {src && (
            <img
              data-testid="pe-pages-thumb-image"
              src={src}
              alt=""
              className={shown ? "absolute max-w-none" : "h-full w-full object-contain"}
              style={
                shown
                  ? {
                      width: full.width * zoomK,
                      height: full.height * zoomK,
                      left: -shown.x0 * zoomK,
                      top: -shown.y0 * zoomK,
                    }
                  : undefined
              }
              draggable={false}
            />
          )}
        </span>
        <span
          className={cn(
            "text-xs tabular-nums",
            current ? "font-medium text-foreground" : "text-muted-foreground",
          )}
        >
          {index + 1}
        </span>
      </button>
    </li>
  );
});

/** Read-only thumbnail list; reordering and page actions belong to the pages task. */
export function PagesPanel({ onSelectPage }: LeftPanelTabProps) {
  const documents = usePdfDocuments();
  const pages = usePdfEditorStore((s) => s.doc.pages);
  const viewRotation = usePdfEditorStore((s) => s.viewRotation);
  const currentPage = usePdfEditorStore((s) => s.currentPage);
  const [root, setRoot] = useState<HTMLElement | null>(null);

  return (
    <div ref={setRoot} data-testid="pe-panel-pages" className="h-full overflow-y-auto px-2 py-2">
      <ol className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-1">
        {pages.map((ref, index) => (
          <Thumbnail
            key={ref.id}
            pageRef={ref}
            index={index}
            rotation={displayRotation(ref.rotate, viewRotation)}
            pdf={ref.kind === "source" ? documents.get(ref.source) : undefined}
            current={index === currentPage}
            root={root}
            onSelect={onSelectPage}
          />
        ))}
      </ol>
    </div>
  );
}
