import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import {
  FailedScannedPdfOcrHandoff,
  ScannedPdfOcrHandoff,
} from "@/components/common/scanned-pdf-ocr-handoff";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type Mode = "tables" | "text";
type Output = "xlsx" | "csv";

interface TableSettings {
  mode: Mode;
  output: Output;
  pages: string;
}

const DEFAULTS: TableSettings = { mode: "tables", output: "xlsx", pages: "" };

const inputClass =
  "w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground placeholder:text-muted-foreground";

interface TableFieldsProps {
  idPrefix: string;
  value: TableSettings;
  onChange: (next: TableSettings) => void;
}

function TableFields({ idPrefix, value, onChange }: TableFieldsProps) {
  const { t } = useTranslation();
  const s = t.toolSettings["pdf-to-excel"];
  const set = <K extends keyof TableSettings>(key: K, v: TableSettings[K]) =>
    onChange({ ...value, [key]: v });

  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs text-muted-foreground mb-1.5">{s.mode}</p>
        <div className="grid grid-cols-2 gap-1">
          {(["tables", "text"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => set("mode", mode)}
              aria-pressed={value.mode === mode}
              data-testid={`${idPrefix}-mode-${mode}`}
              className={`px-2 py-1.5 rounded text-xs font-medium transition-colors ${
                value.mode === mode
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-muted/80"
              }`}
            >
              {mode === "tables" ? s.modeTables : s.modeText}
            </button>
          ))}
        </div>
        <p className="text-[10px] text-muted-foreground mt-1">
          {value.mode === "tables" ? s.modeTablesHint : s.modeTextHint}
        </p>
      </div>

      <div>
        <label htmlFor={`${idPrefix}-output`} className="text-xs text-muted-foreground">
          {s.output}
        </label>
        <select
          id={`${idPrefix}-output`}
          data-testid={`${idPrefix}-output`}
          value={value.output}
          onChange={(e) => set("output", e.target.value as Output)}
          className={inputClass}
        >
          <option value="xlsx">{s.outputXlsx}</option>
          <option value="csv">{s.outputCsv}</option>
        </select>
      </div>

      <div>
        <label htmlFor={`${idPrefix}-pages`} className="text-xs text-muted-foreground">
          {s.pages}
        </label>
        <input
          id={`${idPrefix}-pages`}
          data-testid={`${idPrefix}-pages`}
          type="text"
          value={value.pages}
          onChange={(e) => set("pages", e.target.value)}
          placeholder={s.pagesPlaceholder}
          className={inputClass}
        />
        <p className="text-[10px] text-muted-foreground mt-1">{s.pagesHint}</p>
      </div>
    </div>
  );
}

export function PdfToExcelSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["pdf-to-excel"];
  const { files, currentEntry } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("pdf-to-excel");

  const [settings, setSettings] = useState<TableSettings>(DEFAULTS);

  const presetSettings = useMemo<Record<string, unknown>>(() => ({ ...settings }), [settings]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    setSettings((prev) => ({
      ...prev,
      ...(next.mode === "tables" || next.mode === "text" ? { mode: next.mode } : {}),
      ...(next.output === "xlsx" || next.output === "csv" ? { output: next.output } : {}),
      ...(typeof next.pages === "string" ? { pages: next.pages } : {}),
    }));
  }, []);
  useToolPresetBridge("pdf-to-excel", presetSettings, applyPreset);

  // Pages that came back with no text at all are reported per file, so a mixed
  // batch says which pages it could not read rather than dropping them quietly.
  const scanned =
    currentEntry?.status === "completed" ? currentEntry.resultNotes?.scannedPages : null;

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;

  const handleProcess = () => {
    if (hasMultiple) {
      processAllFiles(files, { ...settings });
    } else {
      processFiles(files, { ...settings });
    }
  };

  return (
    <div className="space-y-4">
      <TableFields idPrefix="pte" value={settings} onChange={setSettings} />

      {error && <p className="text-xs text-destructive-ink">{error}</p>}
      <ScannedPdfOcrHandoff hint={s.scannedHint} label={s.runOcr} testId="pdf-to-excel-run-ocr" />
      <FailedScannedPdfOcrHandoff
        hint={s.scannedHint}
        label={s.runOcr}
        testId="pdf-to-excel-run-ocr-failed"
      />

      {scanned && (
        <p className="text-xs text-muted-foreground" data-testid="pdf-to-excel-scanned-pages">
          {format(s.scannedPages, { count: scanned.count, total: scanned.total })}
        </p>
      )}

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
          data-testid="pdf-to-excel-submit"
          onClick={handleProcess}
          disabled={!hasFile || processing}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(s.submitBatch, { count: files.length }) : s.submit}
        </button>
      )}
    </div>
  );
}

export interface PdfToExcelControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

export function PdfToExcelControls({ settings: initial, onChange }: PdfToExcelControlsProps) {
  const [settings, setSettings] = useState<TableSettings>(DEFAULTS);

  const presetSettings = useMemo<Record<string, unknown>>(() => ({ ...settings }), [settings]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    setSettings((prev) => ({
      ...prev,
      ...(next.mode === "tables" || next.mode === "text" ? { mode: next.mode } : {}),
      ...(next.output === "xlsx" || next.output === "csv" ? { output: next.output } : {}),
      ...(typeof next.pages === "string" ? { pages: next.pages } : {}),
    }));
  }, []);
  useToolPresetBridge("pdf-to-excel", presetSettings, applyPreset);

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initial || initializedRef.current) return;
    initializedRef.current = true;
    setSettings((prev) => ({
      mode: initial.mode === "text" || initial.mode === "tables" ? initial.mode : prev.mode,
      output: initial.output === "csv" || initial.output === "xlsx" ? initial.output : prev.output,
      pages: initial.pages != null ? String(initial.pages) : prev.pages,
    }));
  }, [initial]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    onChangeRef.current?.({ ...settings });
  }, [settings]);

  return <TableFields idPrefix="ptec" value={settings} onChange={setSettings} />;
}
