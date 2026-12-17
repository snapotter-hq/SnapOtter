import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { type DrawBox, PdfDrawCanvas } from "@/components/tools/pdf-draw-canvas";
import { PdfDrawDialog } from "@/components/tools/pdf-draw-dialog";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import type { NormRect } from "@/lib/sign-geometry";
import { useObjectUrl } from "@/lib/use-object-url";
import { safeRandomUUID } from "@/lib/uuid";
import { useFileStore } from "@/stores/file-store";

type Fill = "black" | "white";
type Area = DrawBox;

// What a plain click drops on the page: a box about the size of a line of text.
const CLICK_AREA = { w: 0.3, h: 0.04 };

function toApiAreas(areas: Area[]) {
  return areas.map(({ page, x, y, w, h }) => ({ page, x, y, w, h }));
}

/** The "draw boxes over what must go" editor. Edits a copy; Done hands it back. */
function AreaEditor({
  fileUrl,
  initial,
  fill,
  onDone,
  onCancel,
}: {
  fileUrl: string;
  initial: Area[];
  fill: Fill;
  onDone: (areas: Area[]) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const s = t.toolSettings["pdf-draw"];
  const [areas, setAreas] = useState<Area[]>(initial);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const remove = useCallback((id: string | null) => {
    if (!id) return;
    setAreas((prev) => prev.filter((a) => a.id !== id));
    setSelectedId(null);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      remove(selectedId);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, remove]);

  const create = (page: number, rect: NormRect) => {
    const box =
      rect.w === 0 && rect.h === 0
        ? {
            x: Math.min(rect.x, 1 - CLICK_AREA.w),
            y: Math.min(rect.y, 1 - CLICK_AREA.h),
            ...CLICK_AREA,
          }
        : rect;
    const id = safeRandomUUID();
    setAreas((prev) => [...prev, { id, page, ...box }]);
    setSelectedId(id);
  };

  return (
    <PdfDrawDialog
      title={s.redactTitle}
      hint={s.hintRedact}
      onDone={() => onDone(areas)}
      onCancel={onCancel}
      panel={
        <>
          <p className="text-xs text-muted-foreground">
            {format(s.areaCount, { count: areas.length })}
          </p>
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
        items={areas}
        selectedId={selectedId}
        drawEnabled
        onCreate={create}
        onChange={(id, rect) =>
          setAreas((prev) => prev.map((a) => (a.id === id ? { ...a, ...rect } : a)))
        }
        onSelect={setSelectedId}
        renderItem={() => null}
        itemClassName={(_, selected) =>
          `${fill === "white" ? "bg-white" : "bg-black"} opacity-80 cursor-move border ${
            selected ? "border-primary ring-2 ring-primary" : "border-primary/60"
          }`
        }
        testId="redact-pdf-canvas"
      />
    </PdfDrawDialog>
  );
}

export function RedactPdfSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["redact-pdf"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("redact-pdf");

  const [termsText, setTermsText] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [fill, setFill] = useState<Fill>("black");
  const [areas, setAreas] = useState<Area[]>([]);
  const [editorOpen, setEditorOpen] = useState(false);

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;
  // Areas are placed on one document's pages, so they only apply to a single file.
  const fileUrl = useObjectUrl(hasMultiple ? undefined : files[0]);
  const activeAreas = hasMultiple ? [] : areas;
  // A different document has different pages; marks from the old one would land on the wrong content.
  const firstFile = files[0];
  // biome-ignore lint/correctness/useExhaustiveDependencies: clear the marks when the file changes
  useEffect(() => setAreas([]), [firstFile]);

  const terms = useMemo(
    () =>
      termsText
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
    [termsText],
  );

  // Areas belong to one document's pages, so presets keep only the portable settings.
  const presetSettings = useMemo(
    () => ({ terms, caseSensitive, fill }),
    [terms, caseSensitive, fill],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (Array.isArray(next.terms)) {
      setTermsText(next.terms.filter((v): v is string => typeof v === "string").join("\n"));
    }
    if (next.caseSensitive != null) setCaseSensitive(Boolean(next.caseSensitive));
    if (next.fill === "black" || next.fill === "white") setFill(next.fill);
  }, []);
  useToolPresetBridge("redact-pdf", presetSettings, applyPreset);

  const handleProcess = () => {
    const settings = { ...presetSettings, areas: toApiAreas(activeAreas) };
    if (hasMultiple) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="rp-terms" className="text-xs text-muted-foreground">
          {s.terms}
        </label>
        <textarea
          id="rp-terms"
          rows={5}
          value={termsText}
          onChange={(e) => setTermsText(e.target.value)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
        <p className="text-[10px] text-muted-foreground mt-0.5">{s.termsHint}</p>
      </div>

      <div className="flex items-center gap-2">
        <input
          id="rp-case"
          type="checkbox"
          checked={caseSensitive}
          onChange={(e) => setCaseSensitive(e.target.checked)}
          className="rounded border-border"
        />
        <label htmlFor="rp-case" className="text-xs text-muted-foreground">
          {s.caseSensitive}
        </label>
      </div>

      <div className="space-y-2">
        <span className="text-xs text-muted-foreground">{s.areas}</span>
        <p className="text-[10px] text-muted-foreground">{s.areasHint}</p>
        {hasMultiple ? (
          <p className="text-[10px] text-muted-foreground">{s.areasOneFile}</p>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="redact-pdf-draw"
              disabled={!hasFile || !fileUrl}
              onClick={() => setEditorOpen(true)}
              className="rounded-lg border border-border px-3 py-1.5 text-sm text-foreground disabled:opacity-50"
            >
              {s.drawAreas}
            </button>
            {areas.length > 0 && (
              <>
                <span data-testid="redact-pdf-area-count" className="text-xs text-muted-foreground">
                  {format(s.areaCount, { count: areas.length })}
                </span>
                <button
                  type="button"
                  onClick={() => setAreas([])}
                  className="text-xs text-muted-foreground underline"
                >
                  {s.clearAreas}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <fieldset className="space-y-1">
        <legend className="text-xs text-muted-foreground">{s.fill}</legend>
        <div className="flex gap-4">
          {(["black", "white"] as const).map((value) => (
            <label key={value} className="flex items-center gap-1.5 text-xs text-foreground">
              <input
                type="radio"
                name="rp-fill"
                value={value}
                checked={fill === value}
                onChange={() => setFill(value)}
              />
              {value === "black" ? s.fillBlack : s.fillWhite}
            </label>
          ))}
        </div>
      </fieldset>

      {editorOpen && fileUrl && (
        <AreaEditor
          fileUrl={fileUrl}
          initial={areas}
          fill={fill}
          onDone={(next) => {
            setAreas(next);
            setEditorOpen(false);
          }}
          onCancel={() => setEditorOpen(false)}
        />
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
          data-testid="redact-pdf-submit"
          onClick={handleProcess}
          disabled={!hasFile || processing || (terms.length === 0 && activeAreas.length === 0)}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(s.submitBatch, { count: files.length }) : s.submit}
        </button>
      )}
    </div>
  );
}

export interface RedactPdfControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

export function RedactPdfControls({ settings: initial, onChange }: RedactPdfControlsProps) {
  const { t } = useTranslation();
  const s = t.toolSettings["redact-pdf"];
  const [termsText, setTermsText] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [fill, setFill] = useState<Fill>("black");

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initial || initializedRef.current) return;
    initializedRef.current = true;
    if (Array.isArray(initial.terms)) setTermsText((initial.terms as string[]).join(", "));
    if (initial.caseSensitive != null) setCaseSensitive(Boolean(initial.caseSensitive));
    if (initial.fill === "black" || initial.fill === "white") setFill(initial.fill);
  }, [initial]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    const terms = termsText
      .split(",")
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    onChangeRef.current?.({ terms, caseSensitive, fill });
  }, [termsText, caseSensitive, fill]);

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="rdc-terms" className="text-xs text-muted-foreground">
          {s.terms}
        </label>
        <input
          id="rdc-terms"
          type="text"
          value={termsText}
          onChange={(e) => setTermsText(e.target.value)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
      </div>
      <div className="flex items-center gap-2">
        <input
          id="rdc-case"
          type="checkbox"
          checked={caseSensitive}
          onChange={(e) => setCaseSensitive(e.target.checked)}
          className="rounded border-border"
        />
        <label htmlFor="rdc-case" className="text-xs text-muted-foreground">
          {s.caseSensitive}
        </label>
      </div>
      <div className="flex items-center gap-2">
        <label htmlFor="rdc-fill" className="text-xs text-muted-foreground">
          {s.fill}
        </label>
        <select
          id="rdc-fill"
          value={fill}
          onChange={(e) => setFill(e.target.value === "white" ? "white" : "black")}
          className="px-2 py-1 rounded border border-border bg-background text-sm text-foreground"
        >
          <option value="black">{s.fillBlack}</option>
          <option value="white">{s.fillWhite}</option>
        </select>
      </div>
    </div>
  );
}
