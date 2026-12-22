import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  type DragStartEvent,
  KeyboardCode,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { PageRef } from "@snapotter/shared";
import {
  CopyPlus,
  FileOutput,
  FilePlus2,
  FileSymlink,
  ImagePlus,
  MoreHorizontal,
  Replace,
  RotateCcw,
  RotateCw,
  Trash2,
  X,
} from "lucide-react";
import {
  memo,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { isAbortError } from "@/lib/pdf-editor/api";
import { assetObjectUrl } from "@/lib/pdf-editor/assets";
import { type Rotation, rectToDisplayFrame, visibleRect } from "@/lib/pdf-editor/crop";
import { pdfEditorErrorMessage } from "@/lib/pdf-editor/error-messages";
import { inspectForRef } from "@/lib/pdf-editor/inspect-pages";
import { displayRotation } from "@/lib/pdf-editor/page-geometry";
import { dropIndex, stepIndex } from "@/lib/pdf-editor/page-ops";
import { renderThumbnail } from "@/lib/pdf-editor/pdfjs-doc";
import { rotatedSize } from "@/lib/pdf-editor/viewport-math";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { LeftPanelTabProps } from "../left-panel-tabs";
import {
  addInsertedPdf,
  currentPageSize,
  deletePages,
  deletesEveryPage,
  duplicateTargets,
  editedCount,
  imagePixels,
  insertBlankPage,
  insertImagePage,
  insertPdfPages,
  pageTargets,
  replaceWithPdfPage,
  rotateTargets,
} from "../page-actions";
import { usePageSelection } from "../page-selection-store";
import { type LoadedPdf, useLoadInsertedPdf, usePdfDocuments } from "../pdf-documents-context";
import { usePdfSave } from "../use-pdf-save";
import { BlankPageDialog, ImagePageDialog, PdfPagePicker } from "./page-dialogs";

const THUMB_WIDTH = 120;
const MENU_EDGE_PX = 8;
/** A touch drag that ends this close to where it started was a long press. */
const LONG_PRESS_SLOP_PX = 8;

type ClickMode = "single" | "toggle" | "range";

interface ThumbnailProps {
  pageRef: PageRef;
  index: number;
  rotation: Rotation;
  pdf: LoadedPdf | undefined;
  label: string | null;
  current: boolean;
  selected: boolean;
  root: HTMLElement | null;
  onClick: (id: string, index: number, mode: ClickMode, touch: boolean) => void;
  onMenu: (id: string, x: number, y: number) => void;
  onStep: (id: string, step: -1 | 1) => void;
}

function useThumbnailSource(
  pageRef: PageRef,
  pdf: LoadedPdf | undefined,
  rotation: Rotation,
  visible: boolean,
): string | null {
  const [src, setSrc] = useState<string | null>(null);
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
  if (pageRef.kind === "image") return assetObjectUrl(pageRef.assetId);
  return pageRef.kind === "source" ? src : null;
}

const Thumbnail = memo(function Thumbnail({
  pageRef,
  index,
  rotation,
  pdf,
  label,
  current,
  selected,
  root,
  onClick,
  onMenu,
  onStep,
}: ThumbnailProps) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: pageRef.id,
  });
  const elRef = useRef<HTMLButtonElement | null>(null);
  const touchRef = useRef(false);
  const [visible, setVisible] = useState(false);
  const src = useThumbnailSource(pageRef, pdf, rotation, visible);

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
  // An image page's picture is drawn upright and turned with the page here,
  // the way the server places it on an unrotated page and then rotates it.
  const imageTurn = pageRef.kind === "image" ? rotation : 0;

  useEffect(() => {
    const el = elRef.current;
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
    const el = elRef.current;
    if (!current || !el || !root) return;
    const box = el.getBoundingClientRect();
    const frame = root.getBoundingClientRect();
    if (box.top < frame.top) root.scrollTop += box.top - frame.top - 8;
    else if (box.bottom > frame.bottom) root.scrollTop += box.bottom - frame.bottom + 8;
  }, [current, root]);

  const name = label
    ? format(t.pdfEditor.pages.thumbnailLabeled, { page: index + 1, label })
    : format(t.pdfEditor.pages.thumbnail, { page: index + 1 });

  return (
    <li>
      <button
        ref={(el) => {
          elRef.current = el;
          setNodeRef(el);
        }}
        type="button"
        data-testid={`pe-pages-thumb-${index + 1}`}
        data-page-id={pageRef.id}
        data-current={current ? "true" : "false"}
        data-selected={selected ? "true" : "false"}
        data-dragging={isDragging ? "true" : "false"}
        data-rotation={pageRef.rotate}
        {...attributes}
        {...listeners}
        aria-current={current ? "page" : undefined}
        aria-pressed={selected}
        aria-label={name}
        onKeyDown={(event) => {
          if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
            event.preventDefault();
            onStep(pageRef.id, event.key === "ArrowUp" ? -1 : 1);
            return;
          }
          listeners?.onKeyDown?.(event);
        }}
        onPointerDown={(event) => {
          touchRef.current = event.pointerType === "touch";
          listeners?.onPointerDown?.(event);
        }}
        onClick={(event: ReactMouseEvent) => {
          const mode: ClickMode = event.shiftKey
            ? "range"
            : event.ctrlKey || event.metaKey
              ? "toggle"
              : "single";
          onClick(pageRef.id, index, mode, touchRef.current);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          // A long press on touch starts selecting (see the drag end), not the menu.
          if (touchRef.current) return;
          onMenu(pageRef.id, event.clientX, event.clientY);
        }}
        style={{
          transform: CSS.Transform.toString(transform),
          transition,
          WebkitTouchCallout: "none",
        }}
        className={cn(
          "group flex w-full touch-manipulation select-none flex-col items-center gap-1.5 rounded-lg p-2 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
          selected && "bg-primary/10",
          isDragging && "opacity-40",
        )}
      >
        <span
          className={cn(
            "relative block overflow-hidden rounded-sm bg-white shadow-sm ring-1 transition-shadow",
            current || selected ? "ring-2 ring-primary" : "ring-black/10 group-hover:ring-black/20",
          )}
          style={{ width: THUMB_WIDTH, height: thumbHeight }}
        >
          {src && (
            <img
              data-testid="pe-pages-thumb-image"
              src={src}
              alt=""
              className={
                shown || imageTurn ? "absolute max-w-none" : "h-full w-full object-contain"
              }
              style={
                shown
                  ? {
                      width: full.width * zoomK,
                      height: full.height * zoomK,
                      left: -shown.x0 * zoomK,
                      top: -shown.y0 * zoomK,
                      ...(imageTurn ? { transform: `rotate(${imageTurn}deg)` } : {}),
                    }
                  : imageTurn
                    ? turnedImageStyle(base, imageTurn, THUMB_WIDTH / full.width)
                    : undefined
              }
              draggable={false}
            />
          )}
        </span>
        <span
          className={cn(
            "flex max-w-full flex-col items-center text-xs tabular-nums",
            current ? "font-medium text-foreground" : "text-muted-foreground",
          )}
        >
          <span>{index + 1}</span>
          {label && (
            <span data-testid="pe-pages-thumb-label" className="max-w-full truncate text-[10px]">
              {label}
            </span>
          )}
        </span>
      </button>
    </li>
  );
});

/** An upright picture of `base` size turned by `turn` degrees inside its rotated box. */
function turnedImageStyle(
  base: { width: number; height: number },
  turn: Rotation,
  k: number,
): React.CSSProperties {
  const w = base.width * k;
  const h = base.height * k;
  const box = rotatedSize(w, h, turn);
  return {
    width: w,
    height: h,
    left: (box.width - w) / 2,
    top: (box.height - h) / 2,
    transform: `rotate(${turn}deg)`,
    objectFit: "contain",
  };
}

interface MenuItem {
  id: string;
  label: string;
  icon: ReactNode;
  run: () => void;
  disabled?: boolean;
}

function PageMenu({
  at,
  items,
  onClose,
}: {
  at: { x: number; y: number };
  items: MenuItem[];
  onClose: (returnFocus: boolean) => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPosition({
      left: Math.max(MENU_EDGE_PX, Math.min(at.x, window.innerWidth - width - MENU_EDGE_PX)),
      top: Math.max(MENU_EDGE_PX, Math.min(at.y, window.innerHeight - height - MENU_EDGE_PX)),
    });
  }, [at]);

  useEffect(() => {
    if (!position) return;
    ref.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)")?.focus();
  }, [position]);

  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [onClose]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const buttons = [
      ...(ref.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? []),
    ];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const focusAt = (i: number) => buttons[(i + buttons.length) % buttons.length]?.focus();
    switch (event.key) {
      case "ArrowDown":
        focusAt(at + 1);
        break;
      case "ArrowUp":
        focusAt(at - 1);
        break;
      case "Home":
        focusAt(0);
        break;
      case "End":
        focusAt(buttons.length - 1);
        break;
      case "Escape":
      case "Tab":
        onClose(true);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={t.pdfEditor.pages.menu}
      data-testid="pe-page-menu"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="fixed z-50 min-w-52 rounded-lg border border-border bg-card p-1 text-sm text-card-foreground shadow-lg"
      style={{
        left: position?.left ?? at.x,
        top: position?.top ?? at.y,
        visibility: position ? "visible" : "hidden",
      }}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          data-testid={`pe-page-menu-${item.id}`}
          disabled={item.disabled}
          onClick={() => {
            onClose(true);
            item.run();
          }}
          className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-start hover:bg-muted disabled:opacity-40 [&_svg]:h-4 [&_svg]:w-4"
        >
          {item.icon}
          {item.label}
        </button>
      ))}
    </div>
  );
}

type PanelDialog =
  | { kind: "delete"; ids: string[]; edited: number }
  | { kind: "blank" }
  | { kind: "insertPdf"; assetId: string; loaded: LoadedPdf; filename: string }
  | {
      kind: "replacePdf";
      assetId: string;
      loaded: LoadedPdf;
      filename: string;
      pageId: string;
      page: number;
    }
  | { kind: "image"; file: File; pixels: { width: number; height: number } };

/**
 * Sortable page thumbnails with selection and the page actions: rotate,
 * delete, duplicate, insert (blank, from a PDF, an image), extract and
 * replace. Every change is one undoable step.
 */
export function PagesPanel({ onSelectPage }: LeftPanelTabProps) {
  const { t } = useTranslation();
  const l = t.pdfEditor.pages;
  const documents = usePdfDocuments();
  const loadInsertedPdf = useLoadInsertedPdf();
  const pages = usePdfEditorStore((s) => s.doc.pages);
  const viewRotation = usePdfEditorStore((s) => s.viewRotation);
  const currentPage = usePdfEditorStore((s) => s.currentPage);
  const inspectPages = usePdfEditorStore((s) => s.inspect.pages);
  const selected = usePageSelection((s) => s.selection.ids);
  const touchSelecting = usePageSelection((s) => s.touchSelecting);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [dialog, setDialog] = useState<PanelDialog | null>(null);
  const [busy, setBusy] = useState(false);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const pdfModeRef = useRef<"insert" | "replace">("insert");
  const touchDragRef = useRef(false);
  // A long press may still be followed by a click; that click must not undo it.
  const longPressedRef = useRef(false);
  const { run: save, progress } = usePdfSave();

  const ids = useMemo(() => pages.map((page) => page.id), [pages]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    // Enter opens a page; Space picks it up and drops it.
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      // A smooth scroll of the panel lags the next key press, so a move made
      // while the list scrolls would land on the old position.
      scrollBehavior: "auto",
      keyboardCodes: {
        start: [KeyboardCode.Space],
        cancel: [KeyboardCode.Esc],
        end: [KeyboardCode.Space, KeyboardCode.Enter],
      },
    }),
  );

  const position = useCallback((id: unknown) => ids.indexOf(String(id)) + 1, [ids]);
  const announcements: Announcements = {
    onDragStart: ({ active }) => format(l.dragStart, { page: position(active.id) }),
    onDragOver: ({ active, over }) =>
      over
        ? format(l.dragOver, { page: position(active.id), position: position(over.id) })
        : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? format(l.dragEnd, { page: position(active.id), position: position(over.id) })
        : format(l.dragCancel, { page: position(active.id) }),
    onDragCancel: ({ active }) => format(l.dragCancel, { page: position(active.id) }),
  };

  const onDragStart = ({ activatorEvent }: DragStartEvent) => {
    touchDragRef.current =
      typeof TouchEvent !== "undefined" && activatorEvent instanceof TouchEvent;
    setMenu(null);
  };

  const onDragEnd = ({ active, over, delta }: DragEndEvent) => {
    const activeId = String(active.id);
    const still = Math.hypot(delta.x, delta.y) < LONG_PRESS_SLOP_PX;
    if (touchDragRef.current && still) {
      touchDragRef.current = false;
      longPressedRef.current = true;
      usePageSelection.getState().startTouchSelecting(activeId);
      return;
    }
    touchDragRef.current = false;
    if (!over) return;
    const moving = selectedSet.has(activeId) ? ids.filter((id) => selectedSet.has(id)) : [activeId];
    const to = dropIndex(ids, moving, activeId, String(over.id));
    if (to !== null) usePdfEditorStore.getState().movePages(moving, to);
  };

  const onThumbClick = useCallback(
    (id: string, index: number, mode: ClickMode, touch: boolean) => {
      if (longPressedRef.current) {
        longPressedRef.current = false;
        return;
      }
      const selection = usePageSelection.getState();
      const effective: ClickMode = touch && selection.touchSelecting ? "toggle" : mode;
      selection.click(id, effective);
      if (effective === "single") onSelectPage(index);
    },
    [onSelectPage],
  );

  const [moveNote, setMoveNote] = useState("");
  const onThumbStep = useCallback(
    (id: string, step: -1 | 1) => {
      const order = usePdfEditorStore.getState().doc.pages.map((page) => page.id);
      const chosen = usePageSelection.getState().selection.ids;
      const moving = chosen.includes(id) ? order.filter((x) => chosen.includes(x)) : [id];
      const to = stepIndex(order, moving, step);
      if (to === null) return;
      const was = order.indexOf(id);
      usePdfEditorStore.getState().movePages(moving, to);
      const now = usePdfEditorStore.getState().doc.pages.findIndex((page) => page.id === id);
      setMoveNote(format(l.dragEnd, { page: was + 1, position: now + 1 }));
    },
    [l.dragEnd],
  );

  const onThumbMenu = useCallback((id: string, x: number, y: number) => {
    const selection = usePageSelection.getState();
    if (!selection.selection.ids.includes(id)) selection.click(id, "single");
    setMenu({ x, y });
  }, []);

  const goTo = (index: number | null) => {
    if (index !== null) onSelectPage(index);
  };

  const fail = (err: unknown) => {
    if (isAbortError(err)) return;
    toast.error(format(l.addFailed, { reason: pdfEditorErrorMessage(t, err) }), {
      id: "pdf-editor-pages",
    });
  };

  const requestDelete = () => {
    const targets = pageTargets();
    if (targets.length === 0) return;
    if (deletesEveryPage(targets)) {
      toast.error(l.deleteAllBlocked, { id: "pdf-editor-pages" });
      return;
    }
    const edited = editedCount(targets);
    if (edited > 0) setDialog({ kind: "delete", ids: targets, edited });
    else deletePages(targets);
  };

  const pickPdf = (mode: "insert" | "replace") => {
    pdfModeRef.current = mode;
    pdfInputRef.current?.click();
  };

  const onPdfPicked = async (file: File | undefined) => {
    if (!file) return;
    const mode = pdfModeRef.current;
    const replaceId = mode === "replace" ? pageTargets()[0] : undefined;
    setBusy(true);
    const toastId = toast.loading(l.reading, { id: "pdf-editor-pages" });
    try {
      const { assetId, loaded } = await addInsertedPdf(file, loadInsertedPdf);
      toast.dismiss(toastId);
      if (mode === "replace" && replaceId) {
        const page = usePdfEditorStore.getState().doc.pages.findIndex((p) => p.id === replaceId);
        if (page < 0) return;
        setDialog({
          kind: "replacePdf",
          assetId,
          loaded,
          filename: file.name,
          pageId: replaceId,
          page: page + 1,
        });
      } else {
        setDialog({ kind: "insertPdf", assetId, loaded, filename: file.name });
      }
    } catch (err) {
      toast.dismiss(toastId);
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const onImagePicked = async (file: File | undefined) => {
    if (!file) return;
    try {
      setDialog({ kind: "image", file, pixels: await imagePixels(file) });
    } catch (err) {
      fail(err);
    }
  };

  const extract = () => {
    const targets = pageTargets();
    if (targets.length > 0) void save("download", { pageIds: targets });
  };

  const count = selected.length;
  const items: MenuItem[] = [
    { id: "rotateLeft", label: l.rotateLeft, icon: <RotateCcw />, run: () => rotateTargets(-90) },
    { id: "rotateRight", label: l.rotateRight, icon: <RotateCw />, run: () => rotateTargets(90) },
    { id: "duplicate", label: l.duplicate, icon: <CopyPlus />, run: duplicateTargets },
    { id: "delete", label: l.delete, icon: <Trash2 />, run: requestDelete },
    {
      id: "insertBlank",
      label: l.insertBlank,
      icon: <FilePlus2 />,
      run: () => setDialog({ kind: "blank" }),
    },
    {
      id: "insertPdf",
      label: l.insertPdf,
      icon: <FileSymlink />,
      run: () => pickPdf("insert"),
      disabled: busy,
    },
    {
      id: "insertImage",
      label: l.insertImage,
      icon: <ImagePlus />,
      run: () => imageInputRef.current?.click(),
    },
    {
      id: "extract",
      label: l.extract,
      icon: <FileOutput />,
      run: extract,
      disabled: progress !== null,
    },
    {
      id: "replace",
      label: l.replace,
      icon: <Replace />,
      run: () => pickPdf("replace"),
      disabled: busy || count > 1,
    },
  ];
  const toolbarIds = new Set(["rotateLeft", "rotateRight", "duplicate", "delete"]);

  return (
    <>
      <div className="flex h-full flex-col">
        <div
          role="toolbar"
          aria-label={l.actions}
          data-testid="pe-pages-toolbar"
          className="flex shrink-0 items-center gap-0.5 border-b border-border px-1.5 py-1"
        >
          {items
            .filter((item) => toolbarIds.has(item.id))
            .map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`pe-pages-${item.id}`}
                aria-label={item.label}
                title={item.label}
                disabled={item.disabled}
                onClick={item.run}
                className="flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 [&_svg]:h-4 [&_svg]:w-4"
              >
                {item.icon}
              </button>
            ))}
          <button
            type="button"
            data-testid="pe-pages-more"
            aria-label={l.more}
            title={l.more}
            aria-haspopup="menu"
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              setMenu({ x: box.left, y: box.bottom + 4 });
            }}
            className="flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:h-4 [&_svg]:w-4"
          >
            <MoreHorizontal />
          </button>
          {count > 0 && (
            <span className="ms-auto flex items-center gap-1 text-xs text-muted-foreground">
              <span data-testid="pe-pages-selected-count" aria-live="polite">
                {format(l.selectedCount, { count })}
              </span>
              <button
                type="button"
                data-testid="pe-pages-clear"
                aria-label={l.clearSelection}
                title={l.clearSelection}
                onClick={() => usePageSelection.getState().clear()}
                className="flex h-6 w-6 items-center justify-center rounded hover:bg-muted [&_svg]:h-3.5 [&_svg]:w-3.5"
              >
                <X />
              </button>
            </span>
          )}
        </div>
        <div
          ref={setRoot}
          data-testid="pe-panel-pages"
          data-touch-selecting={touchSelecting ? "true" : "false"}
          onPointerDownCapture={() => {
            longPressedRef.current = false;
          }}
          className="min-h-0 flex-1 overflow-y-auto px-2 py-2"
        >
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            accessibility={{
              announcements,
              screenReaderInstructions: { draggable: `${l.dragInstructions} ${l.stepHint}` },
            }}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onDragCancel={() => {
              touchDragRef.current = false;
            }}
          >
            <SortableContext items={ids} strategy={rectSortingStrategy}>
              <ol className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-1">
                {pages.map((ref, index) => {
                  const label = inspectForRef(ref, inspectPages)?.label ?? "";
                  return (
                    <Thumbnail
                      key={ref.id}
                      pageRef={ref}
                      index={index}
                      rotation={displayRotation(ref.rotate, viewRotation)}
                      pdf={ref.kind === "source" ? documents.get(ref.source) : undefined}
                      label={label && label !== String(index + 1) ? label : null}
                      current={index === currentPage}
                      selected={selectedSet.has(ref.id)}
                      root={root}
                      onClick={onThumbClick}
                      onMenu={onThumbMenu}
                      onStep={onThumbStep}
                    />
                  );
                })}
              </ol>
            </SortableContext>
          </DndContext>
          <p className="sr-only" aria-live="polite" data-testid="pe-pages-move-note">
            {moveNote}
          </p>
        </div>
      </div>
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        data-testid="pe-pages-pdf-input"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          void onPdfPicked(file);
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/svg+xml"
        data-testid="pe-pages-image-input"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          void onImagePicked(file);
        }}
      />
      {menu && (
        <PageMenu
          at={menu}
          items={items}
          onClose={(returnFocus) => {
            setMenu(null);
            if (returnFocus) root?.querySelector<HTMLElement>("[data-selected=true]")?.focus();
          }}
        />
      )}
      {dialog?.kind === "delete" && (
        <ConfirmDialog
          title={l.deleteTitle}
          body={format(l.deleteBody, { count: dialog.edited })}
          confirmLabel={l.deleteConfirm}
          onConfirm={() => {
            deletePages(dialog.ids);
            setDialog(null);
          }}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "blank" && (
        <BlankPageDialog
          current={currentPageSize(documents)}
          onInsert={(size) => {
            setDialog(null);
            goTo(insertBlankPage(size));
          }}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "insertPdf" && (
        <PdfPagePicker
          filename={dialog.filename}
          loaded={dialog.loaded}
          single={false}
          title={format(l.pickTitle, { filename: dialog.filename })}
          hint={l.pickHint}
          confirmLabel={l.insert}
          onConfirm={(indexes, where) => {
            setDialog(null);
            goTo(insertPdfPages(dialog.assetId, dialog.loaded, indexes, where));
          }}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "replacePdf" && (
        <PdfPagePicker
          filename={dialog.filename}
          loaded={dialog.loaded}
          single
          title={format(l.replaceTitle, { page: dialog.page })}
          hint={format(l.replaceHint, { filename: dialog.filename })}
          confirmLabel={l.replaceConfirm}
          onConfirm={([index]) => {
            setDialog(null);
            if (index !== undefined) {
              replaceWithPdfPage(dialog.pageId, dialog.assetId, dialog.loaded, index);
            }
          }}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "image" && (
        <ImagePageDialog
          pixels={dialog.pixels}
          onInsert={(mode) => {
            const { file } = dialog;
            setDialog(null);
            insertImagePage(file, mode).then(goTo, fail);
          }}
          onCancel={() => setDialog(null)}
        />
      )}
    </>
  );
}
