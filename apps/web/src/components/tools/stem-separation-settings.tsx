import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type StemMode = "two-stem" | "four-stem";
type StemModel = "htdemucs" | "htdemucs_ft";
type StemFormat = "mp3" | "wav" | "flac";

const FORMATS: ReadonlyArray<{ value: StemFormat; label: string }> = [
  { value: "mp3", label: "MP3" },
  { value: "wav", label: "WAV" },
  { value: "flac", label: "FLAC" },
];

export function StemSeparationSettings() {
  const { t } = useTranslation();
  const ts = t.toolSettings["stem-separation"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("stem-separation");

  const [mode, setMode] = useState<StemMode>("two-stem");
  const [model, setModel] = useState<StemModel>("htdemucs");
  const [outputFormat, setOutputFormat] = useState<StemFormat>("mp3");

  const presetSettings = useMemo(
    () => ({ mode, model, outputFormat }),
    [mode, model, outputFormat],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.mode === "two-stem" || next.mode === "four-stem") setMode(next.mode);
    if (next.model === "htdemucs" || next.model === "htdemucs_ft") setModel(next.model);
    if (
      next.outputFormat === "mp3" ||
      next.outputFormat === "wav" ||
      next.outputFormat === "flac"
    ) {
      setOutputFormat(next.outputFormat);
    }
  }, []);
  useToolPresetBridge("stem-separation", presetSettings, applyPreset);

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasMultiple) {
      processAllFiles(files, presetSettings);
    } else {
      processFiles(files, presetSettings);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor="ss-mode" className="mb-1.5 block text-sm font-medium">
          {ts.modeLabel}
        </label>
        <select
          id="ss-mode"
          data-testid="stem-separation-mode"
          value={mode}
          onChange={(e) => setMode(e.target.value as StemMode)}
          className="border-border bg-background w-full rounded-md border px-3 py-2 text-sm"
        >
          <option value="two-stem">{ts.modeTwoStem}</option>
          <option value="four-stem">{ts.modeFourStem}</option>
        </select>
        <p className="text-muted-foreground mt-1.5 text-xs">{ts.modeHint}</p>
      </div>

      <div>
        <label htmlFor="ss-model" className="mb-1.5 block text-sm font-medium">
          {ts.modelLabel}
        </label>
        <select
          id="ss-model"
          data-testid="stem-separation-model"
          value={model}
          onChange={(e) => setModel(e.target.value as StemModel)}
          className="border-border bg-background w-full rounded-md border px-3 py-2 text-sm"
        >
          <option value="htdemucs">{ts.modelStandard}</option>
          <option value="htdemucs_ft">{ts.modelHigh}</option>
        </select>
        <p className="text-muted-foreground mt-1.5 text-xs">{ts.modelHint}</p>
      </div>

      <div>
        <label htmlFor="ss-format" className="mb-1.5 block text-sm font-medium">
          {ts.formatLabel}
        </label>
        <select
          id="ss-format"
          data-testid="stem-separation-format"
          value={outputFormat}
          onChange={(e) => setOutputFormat(e.target.value as StemFormat)}
          className="border-border bg-background w-full rounded-md border px-3 py-2 text-sm"
        >
          {FORMATS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {processing && progress ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={ts.progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="submit"
          data-testid="stem-separation-submit"
          disabled={!hasFile || processing}
          className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted w-full rounded-md px-4 py-2 text-sm font-medium disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(ts.submitBatch, { count: files.length }) : ts.submit}
        </button>
      )}

      {error && (
        <div className="text-destructive rounded-md bg-red-50 p-3 text-sm dark:bg-red-950">
          {error}
        </div>
      )}
    </form>
  );
}
