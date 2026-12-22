import { useEffect, useId, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { format } from "@/lib/format";
import { isAbortError } from "@/lib/pdf-editor/api";
import { type BlankSizeChoice, blankPageSize, type LengthUnit } from "@/lib/pdf-editor/page-ops";
import { renderThumbnail } from "@/lib/pdf-editor/pdfjs-doc";
import { cn } from "@/lib/utils";
import type { InsertWhere } from "../page-actions";
import type { LoadedPdf } from "../pdf-documents-context";

const UNITS: readonly LengthUnit[] = ["mm", "cm", "in", "pt"];
const FIELD =
  "w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground";

export function BlankPageDialog({
  current,
  onInsert,
  onCancel,
}: {
  current: { width: number; height: number };
  onInsert: (size: { width: number; height: number }) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const l = t.pdfEditor.pages;
  const id = useId();
  const [kind, setKind] = useState<BlankSizeChoice["kind"]>("current");
  const [width, setWidth] = useState("210");
  const [height, setHeight] = useState("297");
  const [unit, setUnit] = useState<LengthUnit>("mm");
  const choice: BlankSizeChoice =
    kind === "custom"
      ? { kind, width: Number(width), height: Number(height), unit }
      : ({ kind } as BlankSizeChoice);
  const size = blankPageSize(choice, current);
  const unitLabel: Record<LengthUnit, string> = {
    mm: l.unitMm,
    cm: l.unitCm,
    in: l.unitIn,
    pt: l.unitPt,
  };
  const options: Array<[BlankSizeChoice["kind"], string]> = [
    ["current", l.sizeCurrent],
    ["a4", l.sizeA4],
    ["letter", l.sizeLetter],
    ["custom", l.sizeCustom],
  ];

  return (
    <ConfirmDialog
      title={l.blankTitle}
      body=""
      confirmLabel={l.insert}
      confirmTone="primary"
      confirmDisabled={size === null}
      onConfirm={() => {
        if (size) onInsert(size);
      }}
      onCancel={onCancel}
    >
      <fieldset data-testid="pe-blank-dialog" className="space-y-2 text-sm">
        {options.map(([value, label]) => (
          <label key={value} className="flex items-center gap-2">
            <input
              type="radio"
              name={`${id}-size`}
              value={value}
              data-testid={`pe-blank-size-${value}`}
              checked={kind === value}
              onChange={() => setKind(value)}
            />
            {label}
          </label>
        ))}
        {kind === "custom" && (
          <div className="grid grid-cols-3 gap-2 pt-1">
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{l.width}</span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                data-testid="pe-blank-width"
                value={width}
                onChange={(e) => setWidth(e.target.value)}
                className={FIELD}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{l.height}</span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                data-testid="pe-blank-height"
                value={height}
                onChange={(e) => setHeight(e.target.value)}
                className={FIELD}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{l.unit}</span>
              <select
                data-testid="pe-blank-unit"
                value={unit}
                onChange={(e) => setUnit(e.target.value as LengthUnit)}
                className={FIELD}
              >
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {unitLabel[u]}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {size === null && (
          <p role="alert" className="text-xs text-destructive">
            {l.sizeInvalid}
          </p>
        )}
      </fieldset>
    </ConfirmDialog>
  );
}

export function ImagePageDialog({
  pixels,
  onInsert,
  onCancel,
}: {
  pixels: { width: number; height: number };
  onInsert: (mode: "dpi" | "a4") => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const l = t.pdfEditor.pages;
  const id = useId();
  const [mode, setMode] = useState<"dpi" | "a4">("dpi");
  const mm = (px: number) => Math.round((px / 150) * 25.4);
  return (
    <ConfirmDialog
      title={l.imageTitle}
      body=""
      confirmLabel={l.insert}
      confirmTone="primary"
      onConfirm={() => onInsert(mode)}
      onCancel={onCancel}
    >
      <fieldset data-testid="pe-image-page-dialog" className="space-y-2 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name={`${id}-mode`}
            data-testid="pe-image-page-dpi"
            checked={mode === "dpi"}
            onChange={() => setMode("dpi")}
          />
          {format(l.imageDpi, { width: mm(pixels.width), height: mm(pixels.height) })}
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name={`${id}-mode`}
            data-testid="pe-image-page-a4"
            checked={mode === "a4"}
            onChange={() => setMode("a4")}
          />
          {l.imageA4}
        </label>
      </fieldset>
    </ConfirmDialog>
  );
}

const PICK_THUMB_WIDTH = 96;

function PickThumbnail({
  loaded,
  index,
  root,
}: {
  loaded: LoadedPdf;
  index: number;
  root: HTMLElement | null;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  const info = loaded.pages[index];
  const turned = info && (info.rotate === 90 || info.rotate === 270);
  const w = info ? info.view[2] - info.view[0] : 612;
  const h = info ? info.view[3] - info.view[1] : 792;
  const ratio = turned ? w / h : h / w;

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

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    loaded.proxy
      .getPage(index + 1)
      .then((page) =>
        renderThumbnail(page, { width: PICK_THUMB_WIDTH * 2, signal: controller.signal }),
      )
      .then((thumb) => setSrc(thumb.dataUrl))
      .catch((err: unknown) => {
        if (!isAbortError(err)) setSrc(null);
      });
    return () => controller.abort();
  }, [visible, loaded, index]);

  return (
    <span
      ref={ref}
      className="relative block overflow-hidden rounded-sm bg-white shadow-sm ring-1 ring-black/10"
      style={{ width: PICK_THUMB_WIDTH, height: Math.round(PICK_THUMB_WIDTH * ratio) }}
    >
      {src && <img src={src} alt="" className="h-full w-full object-contain" draggable={false} />}
    </span>
  );
}

/**
 * Pick pages of an uploaded PDF by their thumbnails: several to insert
 * (before or after the selected pages), or one to replace a page with.
 */
export function PdfPagePicker({
  filename,
  loaded,
  single,
  title,
  hint,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  filename: string;
  loaded: LoadedPdf;
  /** Replace mode: exactly one page, no position choice. */
  single: boolean;
  title: string;
  hint: string;
  confirmLabel: string;
  onConfirm: (indexes: number[], where: InsertWhere) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const l = t.pdfEditor.pages;
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [grid, setGrid] = useState<HTMLElement | null>(null);
  const total = loaded.pages.length;
  const [picked, setPicked] = useState<ReadonlySet<number>>(
    () => new Set(single ? [0] : Array.from({ length: total }, (_, i) => i)),
  );
  const [where, setWhere] = useState<InsertWhere>("after");
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  const toggle = (index: number) =>
    setPicked((prev) => {
      if (single) return new Set([index]);
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the wrapper only keeps clicks from reaching the window
    // biome-ignore lint/a11y/useKeyWithClickEvents: no keyboard action, the dialog inside owns the controls
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center"
      onClick={(e) => e.stopPropagation()}
    >
      <div aria-hidden="true" className="absolute inset-0 bg-black/60" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-hint`}
        data-testid="pe-page-picker"
        className="relative z-10 mx-4 flex max-h-[85dvh] w-full max-w-2xl flex-col rounded-xl border border-border bg-background p-5 text-start shadow-xl"
      >
        <h2 id={`${id}-title`} className="text-sm font-semibold text-foreground">
          {title}
        </h2>
        <p id={`${id}-hint`} className="mt-1 text-sm text-muted-foreground">
          {hint}
        </p>
        {!single && (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
            <button
              type="button"
              data-testid="pe-picker-all"
              className="rounded px-2 py-1 hover:bg-muted"
              onClick={() => setPicked(new Set(Array.from({ length: total }, (_, i) => i)))}
            >
              {l.selectAll}
            </button>
            <button
              type="button"
              data-testid="pe-picker-none"
              className="rounded px-2 py-1 hover:bg-muted"
              onClick={() => setPicked(new Set())}
            >
              {l.selectNone}
            </button>
            <span className="ms-auto text-muted-foreground" aria-live="polite">
              {format(l.pickedCount, { count: picked.size, total })}
            </span>
          </div>
        )}
        <ul
          ref={setGrid}
          className="mt-3 grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2 overflow-y-auto p-1"
        >
          {loaded.pages.map((_, index) => {
            const on = picked.has(index);
            const label = format(l.sourcePage, { page: index + 1, filename });
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: a PDF's pages are fixed for the dialog's life
              <li key={index}>
                <label
                  className={cn(
                    "flex cursor-pointer flex-col items-center gap-1 rounded-lg p-2 hover:bg-muted",
                    on && "bg-primary/10",
                  )}
                >
                  <PickThumbnail loaded={loaded} index={index} root={grid} />
                  <span className="flex items-center gap-1.5 text-xs tabular-nums">
                    <input
                      type={single ? "radio" : "checkbox"}
                      name={`${id}-pick`}
                      data-testid={`pe-picker-page-${index + 1}`}
                      aria-label={label}
                      checked={on}
                      onChange={() => toggle(index)}
                    />
                    {index + 1}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        {!single && (
          <fieldset className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <legend className="sr-only">{l.where}</legend>
            {(["before", "after"] as const).map((value) => (
              <label key={value} className="flex items-center gap-2">
                <input
                  type="radio"
                  name={`${id}-where`}
                  data-testid={`pe-picker-${value}`}
                  checked={where === value}
                  onChange={() => setWhere(value)}
                />
                {value === "before" ? l.before : l.after}
              </label>
            ))}
          </fieldset>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-muted"
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            data-testid="pe-picker-confirm"
            disabled={picked.size === 0}
            onClick={() =>
              onConfirm(
                [...picked].sort((a, b) => a - b),
                where,
              )
            }
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
