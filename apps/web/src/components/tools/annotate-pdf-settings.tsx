import { useCallback, useEffect, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { type DrawBox, PdfDrawCanvas } from "@/components/tools/pdf-draw-canvas";
import { PdfDrawDialog } from "@/components/tools/pdf-draw-dialog";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import type { NormRect } from "@/lib/sign-geometry";
import { useObjectUrl } from "@/lib/use-object-url";
import { safeRandomUUID } from "@/lib/uuid";
import { useFileStore } from "@/stores/file-store";

type Kind = "text" | "rect" | "line";
type FontFamily = "helv" | "tiro" | "cour";

type Item = DrawBox &
  (
    | {
        kind: "text";
        text: string;
        fontSize: number;
        font: FontFamily;
        bold: boolean;
        color: string;
      }
    | { kind: "rect"; color: string; fill: string | null; strokeWidth: number }
    | { kind: "line"; color: string; strokeWidth: number; flip: boolean }
  );

// What a plain click drops on the page, per tool.
const CLICK_SIZE: Record<Kind, { w: number; h: number }> = {
  text: { w: 0.3, h: 0.06 },
  rect: { w: 0.25, h: 0.1 },
  line: { w: 0.25, h: 0 },
};
// The API takes Latin text only (PyMuPDF's built-in fonts).
const LATIN_TEXT = /^[\n\u0020-\u007E\u00A0-\u00FF]*$/;

function newItem(kind: Kind, page: number, rect: NormRect): Item {
  const click = rect.w === 0 && rect.h === 0;
  const size = click ? CLICK_SIZE[kind] : rect;
  const box = {
    id: safeRandomUUID(),
    page,
    x: click ? Math.min(rect.x, 1 - size.w) : rect.x,
    y: click ? Math.min(rect.y, 1 - size.h) : rect.y,
    w: size.w,
    h: size.h,
  };
  if (kind === "text") {
    return {
      ...box,
      kind,
      text: "",
      fontSize: 14,
      font: "helv",
      bold: false,
      color: "#000000",
    };
  }
  if (kind === "rect") return { ...box, kind, color: "#000000", fill: null, strokeWidth: 2 };
  return { ...box, kind, color: "#000000", strokeWidth: 2, flip: false };
}

/** The wire shape: ids dropped, and a text item with nothing in it dropped too. */
function toApiItems(items: Item[]) {
  return items
    .filter((item) => item.kind !== "text" || item.text.trim().length > 0)
    .map(({ id: _id, ...rest }) => rest);
}

function ItemPreview({ item, pxPerPt }: { item: Item; pxPerPt: number }) {
  if (item.kind === "text") {
    const family =
      item.font === "cour"
        ? "ui-monospace, monospace"
        : item.font === "tiro"
          ? "Georgia, serif"
          : "system-ui, sans-serif";
    return (
      <div
        className="h-full w-full overflow-hidden whitespace-pre-wrap leading-tight"
        style={{
          color: item.color,
          fontSize: item.fontSize * pxPerPt,
          fontWeight: item.bold ? 700 : 400,
          fontFamily: family,
        }}
      >
        {item.text}
      </div>
    );
  }
  if (item.kind === "line") {
    return (
      <svg
        className="h-full w-full overflow-visible"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <line
          x1="0"
          y1={item.flip ? 100 : 0}
          x2="100"
          y2={item.flip ? 0 : 100}
          stroke={item.color}
          strokeWidth={item.strokeWidth * pxPerPt}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  }
  return (
    <div
      className="h-full w-full"
      style={{
        border: `${item.strokeWidth * pxPerPt}px solid ${item.color}`,
        background: item.fill ?? "transparent",
      }}
    />
  );
}

function ItemFields({ item, onPatch }: { item: Item; onPatch: (patch: Partial<Item>) => void }) {
  const { t } = useTranslation();
  const s = t.toolSettings["pdf-draw"];
  const patch = (p: Record<string, unknown>) => onPatch(p as Partial<Item>);
  const field = "w-full mt-0.5 px-2 py-1 rounded border border-border bg-background text-sm";
  return (
    <div className="space-y-2" data-testid="annotate-pdf-fields">
      {item.kind === "text" && (
        <>
          <label className="block text-xs text-muted-foreground">
            {s.textLabel}
            <textarea
              data-testid="annotate-pdf-text"
              rows={3}
              value={item.text}
              onChange={(e) => patch({ text: e.target.value })}
              className={field}
            />
          </label>
          {!LATIN_TEXT.test(item.text) && (
            <p className="text-[10px] text-destructive-ink">{s.latinOnly}</p>
          )}
          <label className="block text-xs text-muted-foreground">
            {s.fontSize}
            <input
              type="number"
              min={4}
              max={144}
              value={item.fontSize}
              onChange={(e) =>
                patch({ fontSize: Math.min(144, Math.max(4, Number(e.target.value) || 12)) })
              }
              className={field}
            />
          </label>
          <label className="block text-xs text-muted-foreground">
            {s.font}
            <select
              value={item.font}
              onChange={(e) => patch({ font: e.target.value as FontFamily })}
              className={field}
            >
              <option value="helv">{s.fontSans}</option>
              <option value="tiro">{s.fontSerif}</option>
              <option value="cour">{s.fontMono}</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={item.bold}
              onChange={(e) => patch({ bold: e.target.checked })}
            />
            {s.bold}
          </label>
        </>
      )}
      <label className="block text-xs text-muted-foreground">
        {s.color}
        <input
          type="color"
          value={item.color}
          onChange={(e) => patch({ color: e.target.value })}
          className="mt-0.5 block h-8 w-full rounded border border-border bg-background"
        />
      </label>
      {item.kind === "rect" && (
        <div className="space-y-1">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={item.fill !== null}
              onChange={(e) => patch({ fill: e.target.checked ? "#ffff00" : null })}
            />
            {s.fillBox}
          </label>
          {item.fill !== null && (
            <input
              type="color"
              aria-label={s.fillBox}
              value={item.fill}
              onChange={(e) => patch({ fill: e.target.value })}
              className="block h-8 w-full rounded border border-border bg-background"
            />
          )}
        </div>
      )}
      {item.kind !== "text" && (
        <label className="block text-xs text-muted-foreground">
          {s.strokeWidth}
          <input
            type="number"
            min={item.kind === "line" ? 0.25 : 0}
            max={24}
            step={0.5}
            value={item.strokeWidth}
            onChange={(e) =>
              patch({ strokeWidth: Math.min(24, Math.max(0, Number(e.target.value) || 0)) })
            }
            className={field}
          />
        </label>
      )}
      {item.kind === "line" && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={item.flip}
            onChange={(e) => patch({ flip: e.target.checked })}
          />
          {s.flipLine}
        </label>
      )}
    </div>
  );
}

/** The place-text-and-shapes editor. Edits a copy; Done hands it back. */
function ItemEditor({
  fileUrl,
  initial,
  onDone,
  onCancel,
}: {
  fileUrl: string;
  initial: Item[];
  onDone: (items: Item[]) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const s = t.toolSettings["pdf-draw"];
  const [items, setItems] = useState<Item[]>(initial);
  const [tool, setTool] = useState<Kind>("text");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = items.find((item) => item.id === selectedId) ?? null;

  const remove = useCallback((id: string | null) => {
    if (!id) return;
    setItems((prev) => prev.filter((item) => item.id !== id));
    setSelectedId(null);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const el = e.target as HTMLElement | null;
      // Backspace in a field edits the field, not the page.
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT"))
        return;
      remove(selectedId);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, remove]);

  const tools: Array<{ kind: Kind; label: string }> = [
    { kind: "text", label: s.toolText },
    { kind: "rect", label: s.toolRect },
    { kind: "line", label: s.toolLine },
  ];

  return (
    <PdfDrawDialog
      title={s.annotateTitle}
      hint={s.hintAnnotate}
      onDone={() => onDone(items)}
      onCancel={onCancel}
      panel={
        <>
          <div className="flex gap-1" role="toolbar" aria-label={s.annotateTitle}>
            {tools.map(({ kind, label }) => (
              <button
                key={kind}
                type="button"
                data-testid={`annotate-pdf-tool-${kind}`}
                aria-pressed={tool === kind}
                onClick={() => setTool(kind)}
                className={`flex-1 rounded-lg border px-2 py-1.5 text-sm ${
                  tool === kind
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {selected && (
            <ItemFields
              item={selected}
              onPatch={(patch) =>
                setItems((prev) =>
                  prev.map((item) =>
                    item.id === selected.id ? ({ ...item, ...patch } as Item) : item,
                  ),
                )
              }
            />
          )}
          <button
            type="button"
            disabled={!selectedId}
            onClick={() => remove(selectedId)}
            className="w-full rounded-lg border border-border px-3 py-1.5 text-sm text-foreground disabled:opacity-40"
          >
            {s.deleteSelected}
          </button>
        </>
      }
    >
      <PdfDrawCanvas
        fileUrl={fileUrl}
        items={items}
        selectedId={selectedId}
        drawEnabled
        onCreate={(page, rect) => {
          const item = newItem(tool, page, rect);
          setItems((prev) => [...prev, item]);
          setSelectedId(item.id);
        }}
        onChange={(id, rect) =>
          setItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...rect } : item)))
        }
        onSelect={setSelectedId}
        renderItem={(item, { pxPerPt }) => <ItemPreview item={item} pxPerPt={pxPerPt} />}
        itemClassName={(item, isSelected) =>
          `cursor-move ${item.kind === "text" ? "border border-dashed" : ""} ${
            isSelected ? "ring-2 ring-primary border-primary" : "border-primary/40"
          }`
        }
        testId="annotate-pdf-canvas"
      />
    </PdfDrawDialog>
  );
}

export function AnnotatePdfSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["annotate-pdf"];
  const { files } = useFileStore();
  const { processFiles, processing, error, progress } = useToolProcessor("annotate-pdf");
  const [items, setItems] = useState<Item[]>([]);
  const [editorOpen, setEditorOpen] = useState(false);

  // Items sit on one document's pages, so they only make sense for a single file.
  const hasFile = files.length === 1;
  const firstFile = files[0];
  const fileUrl = useObjectUrl(hasFile ? firstFile : undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: clear the items when the file changes
  useEffect(() => setItems([]), [firstFile]);

  const apiItems = useMemo(() => toApiItems(items), [items]);
  const blocked = items.some((item) => item.kind === "text" && !LATIN_TEXT.test(item.text));

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{s.addsNewOnly}</p>

      {files.length > 1 && <p className="text-xs text-muted-foreground">{s.oneFileOnly}</p>}

      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="annotate-pdf-open"
          disabled={!hasFile || !fileUrl}
          onClick={() => setEditorOpen(true)}
          className="rounded-lg border border-border px-3 py-1.5 text-sm text-foreground disabled:opacity-50"
        >
          {s.openEditor}
        </button>
        {items.length > 0 && (
          <>
            <span data-testid="annotate-pdf-item-count" className="text-xs text-muted-foreground">
              {format(s.itemCount, { count: items.length })}
            </span>
            <button
              type="button"
              onClick={() => setItems([])}
              className="text-xs text-muted-foreground underline"
            >
              {s.clearItems}
            </button>
          </>
        )}
      </div>

      {editorOpen && fileUrl && (
        <ItemEditor
          fileUrl={fileUrl}
          initial={items}
          onDone={(next) => {
            setItems(next);
            setEditorOpen(false);
          }}
          onCancel={() => setEditorOpen(false)}
        />
      )}

      {blocked && (
        <p className="text-xs text-destructive-ink">{t.toolSettings["pdf-draw"].latinOnly}</p>
      )}
      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={s.progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="button"
          data-testid="annotate-pdf-submit"
          onClick={() => processFiles(files, { items: apiItems })}
          disabled={!hasFile || processing || apiItems.length === 0 || blocked}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {s.submit}
        </button>
      )}
    </div>
  );
}
