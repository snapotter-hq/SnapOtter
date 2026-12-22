import type { Rect } from "@snapotter/shared";
import { FileUp, GitCompare, ListChecks, Minus, Plus, ScanLine, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { useMobile } from "@/hooks/use-mobile";
import { format } from "@/lib/format";
import { type CompareHunk, comparePageText } from "@/lib/pdf-editor/compare-pages";
import { isPasswordError } from "@/lib/pdf-editor/error-messages";
import { PageDiffer } from "@/lib/pdf-editor/page-diff";
import { loadPdf } from "@/lib/pdf-editor/pdfjs-doc";
import { disposeDiffWorker } from "@/lib/pdf-editor/pixel-diff-client";
import {
  CSS_UNITS,
  clampViewZoom,
  MAX_VIEW_ZOOM,
  MIN_VIEW_ZOOM,
  rotatedSize,
  ZOOM_PRESETS,
} from "@/lib/pdf-editor/viewport-math";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { CompareCell, type Highlight } from "./compare-page-cell";
import { useCompareUi } from "./compare-store";
import { PasswordDialog } from "./password-dialog";
import {
  type LoadedPdf,
  readPageInfo,
  type SourcePageInfo,
  usePdfDocuments,
} from "./pdf-documents-context";

/*
 * Compare the open document against a second PDF picked from disk. The second
 * file is read in the browser and never uploaded. The open document is compared
 * as it was opened (the session source, base content only): edits are overlay
 * objects the server applies at save, so they are not part of either side.
 * Both sides share one scroll area with a row per page pair, so scroll and zoom
 * stay in sync by construction and unequal page sizes cannot drift apart.
 */

const PADDING = 16;
const GAP = 16;
const HEADER_HEIGHT = 28;

interface SecondPdf extends LoadedPdf {
  id: number;
  name: string;
}

function pageSize(info: SourcePageInfo | undefined) {
  if (!info) return null;
  return rotatedSize(info.view[2] - info.view[0], info.view[3] - info.view[1], info.rotate);
}

function nextZoom(zoom: number, direction: 1 | -1): number {
  const presets = ZOOM_PRESETS;
  const next =
    direction === 1
      ? presets.find((p) => p > zoom + 1e-3)
      : [...presets].reverse().find((p) => p < zoom - 1e-3);
  return clampViewZoom(next ?? zoom);
}

function clip(text: string, max = 80): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function CompareView() {
  const open = useCompareUi((s) => s.open);
  return open ? <CompareSession /> : null;
}

function CompareSession() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.compare;
  const base = usePdfDocuments().get("base") ?? null;
  const filename = usePdfEditorStore((s) => s.session?.filename ?? "");
  const closeCompare = useCompareUi((s) => s.closeCompare);
  const [second, setSecond] = useState<SecondPdf | null>(null);
  const [pending, setPending] = useState<{ file: File; wrong: boolean } | null>(null);
  const [error, setError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Focus moves in on open, stays in while open and goes back where it was on close.
  useFocusTrap(dialogRef, true);
  const secondRef = useRef<SecondPdf | null>(null);
  const loadRef = useRef(0);

  const dropSecond = useCallback(() => {
    const old = secondRef.current;
    secondRef.current = null;
    if (old) void old.proxy.loadingTask.destroy().catch(() => {});
  }, []);

  useEffect(
    () => () => {
      loadRef.current++;
      dropSecond();
      disposeDiffWorker();
    },
    [dropSecond],
  );

  const load = useCallback(
    async (file: File, password?: string) => {
      const run = ++loadRef.current;
      setError(false);
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const proxy = await loadPdf(bytes, password ? { password } : {});
        const pages = await readPageInfo(proxy);
        if (run !== loadRef.current) {
          void proxy.loadingTask.destroy().catch(() => {});
          return;
        }
        dropSecond();
        const loaded = { id: run, proxy, pages, name: file.name };
        secondRef.current = loaded;
        setPending(null);
        setSecond(loaded);
      } catch (err) {
        if (run !== loadRef.current) return;
        if (isPasswordError(err)) setPending({ file, wrong: err.code === "WRONG_PASSWORD" });
        else {
          setPending(null);
          setError(true);
        }
      }
    },
    [dropSecond],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || pending) return;
      event.preventDefault();
      closeCompare();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, closeCompare]);

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={labels.title}
      data-testid="pe-compare"
      className="fixed inset-0 z-[60] flex h-dvh flex-col bg-background pt-[env(safe-area-inset-top)]"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-border px-2 py-1.5">
        <button
          type="button"
          data-testid="pe-compare-close"
          onClick={closeCompare}
          className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-sm text-foreground hover:bg-muted"
        >
          <X size={16} aria-hidden="true" />
          {labels.back}
        </button>
        <h2 className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-foreground">
          <GitCompare size={15} className="shrink-0 text-primary" aria-hidden="true" />
          <span className="truncate">{labels.title}</span>
        </h2>
        <div className="flex-1" />
        {second && (
          <button
            type="button"
            data-testid="pe-compare-choose-another"
            onClick={() => inputRef.current?.click()}
            className="flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-sm text-foreground hover:bg-muted"
          >
            <FileUp size={15} aria-hidden="true" />
            <span className="hidden sm:inline">{labels.chooseAnother}</span>
          </button>
        )}
      </header>
      <input
        ref={inputRef}
        data-testid="pe-compare-input"
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void load(file);
        }}
      />
      {base && second ? (
        <CompareBody key={second.id} left={base} leftName={filename} right={second} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="max-w-sm text-sm text-muted-foreground">{labels.sourceNote}</p>
          <button
            type="button"
            data-testid="pe-compare-choose"
            onClick={() => inputRef.current?.click()}
            className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            <FileUp size={16} aria-hidden="true" />
            {labels.choose}
          </button>
          <p className="max-w-sm text-xs text-muted-foreground">{labels.chooseHint}</p>
          {error && (
            <p role="alert" data-testid="pe-compare-error" className="text-sm text-destructive-ink">
              {labels.unreadable}
            </p>
          )}
        </div>
      )}
      {pending && (
        <PasswordDialog
          filename={pending.file.name}
          wrong={pending.wrong}
          onSubmit={(password) => void load(pending.file, password)}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}

interface CompareBodyProps {
  left: LoadedPdf;
  leftName: string;
  right: SecondPdf;
}

function CompareBody({ left, leftName, right }: CompareBodyProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.compare;
  const isMobile = useMobile();
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [paneWidth, setPaneWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const fittedRef = useRef(false);
  const [showDiff, setShowDiff] = useState(false);
  const [side, setSide] = useState<"a" | "b">("b");
  const [listOpen, setListOpen] = useState(!isMobile);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [differ, setDiffer] = useState<PageDiffer | null>(null);
  const [pixelChanged, setPixelChanged] = useState<ReadonlyMap<number, number>>(new Map());
  const [hunksByPage, setHunksByPage] = useState<ReadonlyMap<number, readonly CompareHunk[]>>(
    new Map(),
  );

  const countA = left.pages.length;
  const countB = right.pages.length;
  const common = Math.min(countA, countB);
  const total = Math.max(countA, countB);
  const columns = isMobile ? 1 : 2;

  useEffect(() => {
    if (!scroller) return;
    const observer = new ResizeObserver(([entry]) => setPaneWidth(entry.contentRect.width));
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [scroller]);

  const widest = useMemo(() => {
    let max = 1;
    for (const info of [...left.pages, ...right.pages]) {
      const size = pageSize(info);
      if (size) max = Math.max(max, size.width);
    }
    return max;
  }, [left.pages, right.pages]);

  const fit = useCallback(() => {
    const available = paneWidth - 2 * PADDING - (columns - 1) * GAP;
    if (available <= 0) return;
    setZoom(clampViewZoom(Math.min(1, available / (columns * widest * CSS_UNITS))));
  }, [paneWidth, columns, widest]);

  useEffect(() => {
    if (fittedRef.current || paneWidth <= 0) return;
    fittedRef.current = true;
    fit();
  }, [paneWidth, fit]);

  useEffect(() => {
    const created = new PageDiffer(left.proxy, right.proxy);
    setDiffer(created);
    return () => created.close();
  }, [left.proxy, right.proxy]);

  // The pixel pass renders every page pair, so it only runs while Differences
  // is on; pages it already did keep their result when it is turned off.
  const pixelChangedRef = useRef(pixelChanged);
  pixelChangedRef.current = pixelChanged;
  useEffect(() => {
    if (!differ || !showDiff) return;
    let cancelled = false;
    void (async () => {
      for (let i = 0; i < common && !cancelled; i++) {
        if (pixelChangedRef.current.has(i)) continue;
        try {
          const diff = await differ.compute(i);
          if (cancelled) return;
          setPixelChanged((prev) => new Map(prev).set(i, diff.changed));
        } catch {
          // A page that fails to render is left unmarked rather than stopping the rest.
          if (cancelled) return;
          setPixelChanged((prev) => new Map(prev).set(i, 0));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [differ, common, showDiff]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      for (let i = 0; i < common && !cancelled; i++) {
        let hunks: CompareHunk[] = [];
        try {
          hunks = await comparePageText(left.proxy, right.proxy, i);
        } catch {
          // Unreadable text on one page leaves that page to the pixel diff.
        }
        if (cancelled) return;
        setHunksByPage((prev) => new Map(prev).set(i, hunks));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [left.proxy, right.proxy, common]);

  const hunks = useMemo(() => {
    const all: CompareHunk[] = [];
    for (let i = 0; i < common; i++) all.push(...(hunksByPage.get(i) ?? []));
    return all;
  }, [hunksByPage, common]);

  /** "textSame": no text changes, and the pixel pass (Differences) has not looked yet. */
  const pageState = (index: number): "changed" | "same" | "textSame" | "pending" => {
    if (index >= common) return "changed";
    const pixels = pixelChanged.get(index);
    const text = hunksByPage.get(index);
    if ((pixels ?? 0) > 0 || (text?.length ?? 0) > 0) return "changed";
    if (text === undefined) return "pending";
    if (pixels !== undefined) return "same";
    return showDiff ? "pending" : "textSame";
  };

  let analysed = 0;
  let changedPages = 0;
  for (let i = 0; i < total; i++) {
    const state = pageState(i);
    if (state !== "pending") analysed++;
    if (state === "changed") changedPages++;
  }
  const analysing = analysed < total;

  const scale = zoom * CSS_UNITS;
  const columnWidth = widest * scale;
  const active = hunks.find((h) => h.id === activeId) ?? null;

  const highlightsFor = (which: "a" | "b", page: number): Highlight[] => {
    if (!active || active.page !== page) return [];
    const text = which === "a" ? active.a : active.b;
    const boxes: Rect[] = which === "a" ? active.aRects : active.bRects;
    const anchors: Rect[] = which === "a" ? active.aAnchorRects : active.bAnchorRects;
    const tone = which === "a" ? "delete" : "insert";
    if (text) return boxes.map((rect) => ({ rect, tone }));
    return anchors.map((rect) => ({ rect, tone: "anchor" }));
  };

  const jumpTo = (hunk: CompareHunk) => {
    setActiveId(hunk.id);
    if (isMobile) {
      setSide(hunk.a && !hunk.b ? "a" : "b");
      setListOpen(false);
    }
    const row = contentRef.current?.querySelector<HTMLElement>(
      `[data-testid="pe-compare-row-${hunk.page + 1}"]`,
    );
    const focus = (hunk.b ? hunk.bRects : hunk.aRects)[0] ?? hunk.aRects[0] ?? hunk.bRects[0];
    if (!row || !scroller) return;
    const top = row.offsetTop + HEADER_HEIGHT + (focus ? focus.y0 * scale : 0) - 120;
    scroller.scrollTo({ top: Math.max(0, top) });
  };

  const toolButton =
    "flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-sm hover:bg-muted";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        data-testid="pe-compare-toolbar"
        className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-2 py-1.5"
      >
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            data-testid="pe-compare-zoom-out"
            aria-label={t.pdfEditor.toolbar.zoomOut}
            title={t.pdfEditor.toolbar.zoomOut}
            disabled={zoom <= MIN_VIEW_ZOOM + 1e-3}
            onClick={() => setZoom((z) => nextZoom(z, -1))}
            className="flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-muted disabled:opacity-40"
          >
            <Minus size={15} />
          </button>
          <button
            type="button"
            data-testid="pe-compare-zoom-value"
            aria-label={labels.zoomFit}
            title={labels.zoomFit}
            onClick={fit}
            className="h-8 min-w-14 rounded px-1.5 text-xs tabular-nums text-foreground hover:bg-muted"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            data-testid="pe-compare-zoom-in"
            aria-label={t.pdfEditor.toolbar.zoomIn}
            title={t.pdfEditor.toolbar.zoomIn}
            disabled={zoom >= MAX_VIEW_ZOOM - 1e-3}
            onClick={() => setZoom((z) => nextZoom(z, 1))}
            className="flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-muted disabled:opacity-40"
          >
            <Plus size={15} />
          </button>
        </div>
        <button
          type="button"
          data-testid="pe-compare-diff-toggle"
          aria-pressed={showDiff}
          onClick={() => setShowDiff((v) => !v)}
          className={cn(
            toolButton,
            showDiff
              ? "border-primary bg-primary/10 text-foreground"
              : "border-border text-muted-foreground",
          )}
        >
          <ScanLine size={15} aria-hidden="true" />
          {labels.differences}
        </button>
        {isMobile && (
          <fieldset className="m-0 flex min-w-0 overflow-hidden rounded-lg border border-border p-0">
            {(["a", "b"] as const).map((which) => (
              <button
                key={which}
                type="button"
                data-testid={`pe-compare-side-${which}`}
                aria-pressed={side === which}
                onClick={() => setSide(which)}
                className={cn(
                  "h-8 px-2.5 text-sm",
                  side === which ? "bg-muted text-foreground" : "text-muted-foreground",
                )}
              >
                {which === "a" ? labels.original : labels.compared}
              </button>
            ))}
          </fieldset>
        )}
        <button
          type="button"
          data-testid="pe-compare-list-toggle"
          aria-pressed={listOpen}
          onClick={() => setListOpen((v) => !v)}
          className={cn(
            toolButton,
            listOpen
              ? "border-primary bg-primary/10 text-foreground"
              : "border-border text-muted-foreground",
          )}
        >
          <ListChecks size={15} aria-hidden="true" />
          {listOpen ? labels.hideList : labels.showList}
        </button>
        <span
          data-testid={analysing ? "pe-compare-progress" : "pe-compare-summary"}
          aria-live="polite"
          className="ms-auto text-xs tabular-nums text-muted-foreground"
        >
          {analysing
            ? format(labels.analysing, { done: analysed, total })
            : format(showDiff ? labels.summary : labels.summaryText, {
                changed: changedPages,
                total,
              })}
        </span>
      </div>
      {countA !== countB && (
        <p
          data-testid="pe-compare-count-note"
          className="shrink-0 border-b border-border bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground"
        >
          {format(labels.countMismatch, { a: countA, b: countB })}
        </p>
      )}
      <div className={cn("flex min-h-0 flex-1", isMobile ? "flex-col" : "flex-row")}>
        <div
          ref={setScroller}
          data-testid="pe-compare-scroller"
          className="min-h-0 min-w-0 flex-1 overflow-auto bg-muted/40"
        >
          <div
            ref={contentRef}
            className="relative mx-auto w-max min-w-full"
            style={{ padding: PADDING }}
          >
            <div
              className="sticky top-0 z-10 mx-auto flex w-max bg-background/90 text-xs font-medium text-foreground"
              style={{ gap: GAP, height: HEADER_HEIGHT }}
            >
              {(isMobile ? [side] : (["a", "b"] as const)).map((which) => (
                <div
                  key={which}
                  data-testid={`pe-compare-label-${which}`}
                  className="flex items-center justify-center truncate px-2"
                  style={{ width: columnWidth }}
                  title={which === "a" ? leftName : right.name}
                >
                  <span className="truncate">{which === "a" ? leftName : right.name}</span>
                </div>
              ))}
            </div>
            {Array.from({ length: total }, (_, index) => {
              const n = index + 1;
              const state = pageState(index);
              const infoA = left.pages[index];
              const infoB = right.pages[index];
              const sizeA = pageSize(infoA);
              const sizeB = pageSize(infoB);
              const fallback = sizeA ?? sizeB ?? { width: 612, height: 792 };
              return (
                <section
                  key={n}
                  data-testid={`pe-compare-row-${n}`}
                  data-state={state}
                  className="mx-auto mb-6 w-max"
                >
                  <div
                    className="flex items-center justify-center gap-2 text-xs text-muted-foreground"
                    style={{ height: HEADER_HEIGHT }}
                  >
                    <span>{format(labels.page, { page: n })}</span>
                    {state === "changed" && (
                      <span
                        data-testid={`pe-compare-changed-${n}`}
                        className="rounded-full bg-destructive/10 px-2 py-0.5 font-medium text-destructive-ink"
                      >
                        {labels.changed}
                      </span>
                    )}
                    {state === "textSame" && (
                      <span
                        data-testid={`pe-compare-text-same-${n}`}
                        className="rounded-full bg-muted px-2 py-0.5"
                      >
                        {labels.noTextChange}
                      </span>
                    )}
                    {state === "same" && (
                      <span
                        data-testid={`pe-compare-same-${n}`}
                        className="rounded-full bg-muted px-2 py-0.5"
                      >
                        {labels.identical}
                      </span>
                    )}
                  </div>
                  <div className="flex justify-center" style={{ gap: GAP }}>
                    {(isMobile ? [side] : (["a", "b"] as const)).map((which) => (
                      <div
                        key={which}
                        className="flex justify-center"
                        style={{ width: columnWidth }}
                      >
                        <CompareCell
                          proxy={
                            which === "a" ? (infoA ? left.proxy : null) : infoB ? right.proxy : null
                          }
                          size={which === "a" ? sizeA : sizeB}
                          placeholder={fallback}
                          index={index}
                          side={which}
                          scale={scale}
                          root={scroller}
                          differ={differ}
                          showDiff={showDiff}
                          highlights={highlightsFor(which, index)}
                          pageLabel={format(
                            which === "a" ? labels.pageOriginal : labels.pageCompared,
                            {
                              page: n,
                            },
                          )}
                          missingLabel={format(labels.noPage, { page: n })}
                        />
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
        {listOpen && (
          <aside
            data-testid="pe-compare-list"
            aria-label={labels.changes}
            className={cn(
              "shrink-0 overflow-auto border-border bg-background",
              isMobile ? "max-h-[40%] border-t" : "w-72 border-s",
            )}
          >
            <h3 className="sticky top-0 border-b border-border bg-background px-3 py-2 text-xs font-semibold text-foreground">
              {labels.changes} ({hunks.length})
            </h3>
            {hunks.length === 0 ? (
              <p data-testid="pe-compare-list-empty" className="p-3 text-xs text-muted-foreground">
                {analysing
                  ? format(labels.analysing, { done: analysed, total })
                  : showDiff
                    ? labels.noTextChanges
                    : labels.noTextChangesVisual}
              </p>
            ) : (
              <ul>
                {hunks.map((hunk, i) => (
                  <li key={hunk.id} className="border-b border-border">
                    <button
                      type="button"
                      data-testid={`pe-compare-hunk-${i}`}
                      data-kind={hunk.kind}
                      aria-current={hunk.id === activeId}
                      onClick={() => jumpTo(hunk)}
                      className={cn(
                        "block w-full px-3 py-2 text-start text-xs hover:bg-muted",
                        hunk.id === activeId && "bg-muted",
                      )}
                    >
                      <span className="mb-0.5 block text-muted-foreground">
                        {format(labels.page, { page: hunk.page + 1 })}
                        {" · "}
                        {hunk.kind === "insert"
                          ? labels.added
                          : hunk.kind === "delete"
                            ? labels.removed
                            : labels.replaced}
                      </span>
                      <span className="block break-words text-foreground">
                        <span className="text-muted-foreground">{clip(hunk.before, 40)} </span>
                        {hunk.deleted && (
                          <del
                            data-testid="pe-compare-hunk-deleted"
                            className="rounded bg-red-500/15 px-0.5 text-red-700 dark:text-red-300"
                          >
                            {clip(hunk.deleted)}
                          </del>
                        )}{" "}
                        {hunk.inserted && (
                          <ins
                            data-testid="pe-compare-hunk-inserted"
                            className="rounded bg-green-500/15 px-0.5 text-green-700 no-underline dark:text-green-300"
                          >
                            {clip(hunk.inserted)}
                          </ins>
                        )}
                        <span className="text-muted-foreground"> {clip(hunk.after, 40)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
