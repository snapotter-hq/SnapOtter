import { ChevronDown, ChevronRight, Droplets } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format, formatGib } from "@/lib/format";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";

type OutputFormat = "png" | "webp";

// ── Shared controls (used by both standalone page and pipeline steps) ──

export interface TransparencyFixerControlsProps {
  settings: Record<string, unknown>;
  onChange: (settings: Record<string, unknown>) => void;
}

export function TransparencyFixerControls({
  settings: initialSettings,
  onChange,
}: TransparencyFixerControlsProps) {
  const { t } = useTranslation();
  const [defringe, setDefringe] = useState(30);
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("png");
  const [removeWatermark, setRemoveWatermark] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initialSettings || initializedRef.current) return;
    initializedRef.current = true;
    if (initialSettings.defringe != null) setDefringe(Number(initialSettings.defringe));
    if (initialSettings.outputFormat === "png" || initialSettings.outputFormat === "webp") {
      setOutputFormat(initialSettings.outputFormat);
    }
    if (initialSettings.removeWatermark != null) {
      setRemoveWatermark(Boolean(initialSettings.removeWatermark));
    }
  }, [initialSettings]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    onChangeRef.current({ defringe, outputFormat, removeWatermark });
  }, [defringe, outputFormat, removeWatermark]);

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {t.toolSettings["transparency-fixer"].description}
      </p>

      {/* Remove Watermark toggle */}
      <div className="flex items-center justify-between py-1">
        <div className="flex items-center gap-2">
          <Droplets className="h-3.5 w-3.5 text-muted-foreground" />
          <div>
            <p className="text-xs font-medium">
              {t.toolSettings["transparency-fixer"].removeWatermark}
            </p>
            <p className="text-[10px] text-muted-foreground">
              {t.toolSettings["transparency-fixer"].removeWatermarkHelp}
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          data-testid="remove-watermark-toggle"
          aria-checked={removeWatermark}
          onClick={() => setRemoveWatermark(!removeWatermark)}
          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
            removeWatermark ? "bg-primary" : "bg-muted"
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
              removeWatermark ? "translate-x-4.5" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      {/* Advanced toggle */}
      <button
        type="button"
        onClick={() => setAdvancedOpen(!advancedOpen)}
        className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground w-full pt-1"
      >
        {advancedOpen ? (
          <ChevronDown className="h-3 w-3" />
        ) : (
          <ChevronRight className="h-3 w-3 rtl:rotate-180" />
        )}
        {t.toolSettings["transparency-fixer"].advanced}
      </button>

      {advancedOpen && (
        <div className="space-y-3 ps-1">
          {/* Defringe slider */}
          <div>
            <div className="flex justify-between items-center">
              <span className="text-xs text-muted-foreground">
                {t.toolSettings["transparency-fixer"].defringe}
              </span>
              <span className="text-xs font-mono text-foreground tabular-nums w-8 text-end">
                {defringe}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={defringe}
              onChange={(e) => setDefringe(Number(e.target.value))}
              className="w-full mt-0.5"
            />
          </div>

          {/* Output Format dropdown */}
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              {t.toolSettings["transparency-fixer"].outputFormat}
            </p>
            <select
              value={outputFormat}
              onChange={(e) => setOutputFormat(e.target.value as OutputFormat)}
              className="px-2 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground"
            >
              <option value="png">PNG</option>
              <option value="webp">{t.toolSettings["transparency-fixer"].webp}</option>
            </select>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Standalone tool page wrapper ──

export function TransparencyFixerSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const onnxCpuOnly = useFeaturesStore((s) => s.onnxCpuOnly);
  const unavailable = useFeaturesStore((s) => s.toolUnavailableReasons["transparency-fixer"]);
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("transparency-fixer");
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const { applyKey } = useToolPresetBridge("transparency-fixer", settings, setSettings);

  const handleProcess = () => {
    if (unavailable) return;
    if (files.length > 1) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;
  const unavailableMessage = unavailable
    ? format(t.toolSettings["transparency-fixer"].insufficientMemory, {
        requiredGb: formatGib(unavailable.requiredMemoryBytes),
        limitGb: formatGib(unavailable.limitBytes),
      })
    : null;

  return (
    <div className="space-y-4">
      <TransparencyFixerControls key={applyKey} settings={settings} onChange={setSettings} />

      {unavailableMessage && (
        <p
          className="text-xs text-muted-foreground rounded-lg border border-border bg-muted/40 px-3 py-2"
          data-testid="transparency-fixer-unavailable"
        >
          {unavailableMessage}
        </p>
      )}

      {!unavailableMessage && onnxCpuOnly && (
        <p className="text-xs text-muted-foreground" data-testid="transparency-fixer-cpu-warning">
          {t.toolSettings["transparency-fixer"].cpuTimeWarning}
        </p>
      )}

      {/* Error */}
      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {/* Process button / progress */}
      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={
            hasMultiple
              ? format(t.toolSettings["transparency-fixer"].progressLabelBatch, {
                  count: files.length,
                })
              : t.toolSettings["transparency-fixer"].progressLabel
          }
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="button"
          data-testid="transparency-fixer-submit"
          onClick={handleProcess}
          disabled={!hasFile || processing || !!unavailable}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {hasMultiple
            ? format(t.toolSettings["transparency-fixer"].submitBatch, { count: files.length })
            : t.toolSettings["transparency-fixer"].submit}
        </button>
      )}
    </div>
  );
}
