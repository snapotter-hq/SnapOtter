import { formatTargetKb, kbToBytes } from "@snapotter/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type AudioFormat = "mp3" | "wav" | "ogg" | "flac" | "m4a";
type AudioMode = "bitrate" | "targetSize";
type SizeUnit = "KB" | "MB";

const FORMATS: AudioFormat[] = ["mp3", "wav", "ogg", "flac", "m4a"];
// Target size derives a constant bitrate, so only the CBR formats can honour
// it. Vorbis is VBR in the route and FLAC/WAV are lossless.
const TARGET_FORMATS: AudioFormat[] = ["mp3", "m4a"];

const BITRATE_OPTIONS = [96, 128, 192, 256, 320] as const;

const SAMPLE_RATE_OPTIONS = [8000, 16000, 22050, 32000, 44100, 48000, 96000] as const;

// libmp3lame caps at 48 kHz, so MP3 output must not offer 96 kHz.
function sampleRatesFor(format: AudioFormat): number[] {
  return format === "mp3"
    ? SAMPLE_RATE_OPTIONS.filter((r) => r <= 48000)
    : [...SAMPLE_RATE_OPTIONS];
}

// libmp3lame also caps the bitrate at low rates (64 kbps at 8 kHz, 160 kbps at
// 16/22.05 kHz) and would clamp silently; offer only combinations it honors.
function bitratesFor(format: AudioFormat, sampleRate: number): number[] {
  if (format !== "mp3" || !sampleRate || sampleRate >= 32000) return [...BITRATE_OPTIONS];
  if (sampleRate === 8000) return [32, 48, 64];
  return BITRATE_OPTIONS.filter((b) => b <= 160);
}

function reconcileBitrate(bitrateKbps: number, options: number[]): number {
  if (options.includes(bitrateKbps)) return bitrateKbps;
  return options.includes(192) ? 192 : options[options.length - 1];
}

function toTargetKb(value: string, unit: SizeUnit): number {
  const n = Number(value);
  return unit === "MB" ? n * 1000 : n;
}

/** Payload for the route: bitrate mode stays exactly as it was before #1061. */
function buildSettings(
  format: AudioFormat,
  mode: AudioMode,
  bitrateKbps: number,
  targetKb: number,
  sampleRate: number,
): Record<string, unknown> {
  return {
    format,
    ...(mode === "targetSize"
      ? targetKb > 0
        ? { mode, targetSizeKb: targetKb }
        : { mode }
      : { bitrateKbps }),
    ...(sampleRate ? { sampleRate } : {}),
  };
}

export function ConvertAudioSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["convert-audio"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("convert-audio");

  const [mode, setMode] = useState<AudioMode>("bitrate");
  const [outFormat, setOutFormat] = useState<AudioFormat>("mp3");
  const [bitrateKbps, setBitrateKbps] = useState(192);
  const [targetSizeValue, setTargetSizeValue] = useState("");
  const [sizeUnit, setSizeUnit] = useState<SizeUnit>("MB");
  // 0 = preserve the source sample rate (omit the setting).
  const [sampleRate, setSampleRate] = useState(0);

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;
  const targetKb = toTargetKb(targetSizeValue, sizeUnit);
  const canProcess = mode === "bitrate" || targetKb > 0;

  const presetSettings = useMemo(
    () => buildSettings(outFormat, mode, bitrateKbps, targetKb, sampleRate),
    [outFormat, mode, bitrateKbps, targetKb, sampleRate],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (typeof next.format === "string") setOutFormat(next.format as AudioFormat);
    if (next.mode === "bitrate" || next.mode === "targetSize") setMode(next.mode);
    if (next.bitrateKbps != null) setBitrateKbps(Number(next.bitrateKbps));
    if (next.sampleRate != null) setSampleRate(Number(next.sampleRate));
    if (next.targetSizeKb != null) {
      setSizeUnit("KB");
      setTargetSizeValue(String(next.targetSizeKb));
    }
  }, []);
  useToolPresetBridge("convert-audio", presetSettings, applyPreset);

  const handleFormatChange = (format: AudioFormat) => {
    setOutFormat(format);
    const rate = sampleRatesFor(format).includes(sampleRate) ? sampleRate : 0;
    if (rate !== sampleRate) setSampleRate(rate);
    setBitrateKbps((b) => reconcileBitrate(b, bitratesFor(format, rate)));
  };

  const handleModeChange = (next: AudioMode) => {
    setMode(next);
    // Lossless and VBR formats cannot hit a size, so target mode only offers
    // the CBR pair. Switching to it moves an unsupported format to MP3.
    if (next === "targetSize" && !TARGET_FORMATS.includes(outFormat)) {
      handleFormatChange("mp3");
    }
  };

  const handleSampleRateChange = (rate: number) => {
    setSampleRate(rate);
    setBitrateKbps((b) => reconcileBitrate(b, bitratesFor(outFormat, rate)));
  };

  const handleProcess = () => {
    const settings = presetSettings;
    if (hasMultiple) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-medium text-muted-foreground">{s.mode}</p>
        <div className="flex gap-1 mt-1">
          <button
            type="button"
            onClick={() => handleModeChange("bitrate")}
            aria-pressed={mode === "bitrate"}
            className={`flex-1 text-xs py-1.5 rounded ${mode === "bitrate" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {s.modeBitrate}
          </button>
          <button
            type="button"
            onClick={() => handleModeChange("targetSize")}
            aria-pressed={mode === "targetSize"}
            className={`flex-1 text-xs py-1.5 rounded ${mode === "targetSize" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {s.modeTargetSize}
          </button>
        </div>
      </div>

      <div>
        <label htmlFor="ca-format" className="text-xs text-muted-foreground">
          {s.format}
        </label>
        <select
          id="ca-format"
          value={outFormat}
          onChange={(e) => handleFormatChange(e.target.value as AudioFormat)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          {(mode === "targetSize" ? TARGET_FORMATS : FORMATS).map((f) => (
            <option key={f} value={f}>
              {f.toUpperCase()}
            </option>
          ))}
        </select>
      </div>

      {mode === "targetSize" ? (
        <div>
          <label htmlFor="ca-target-size" className="text-xs text-muted-foreground">
            {s.targetSize}
          </label>
          <div className="flex gap-1.5 mt-0.5">
            <input
              id="ca-target-size"
              type="number"
              value={targetSizeValue}
              onChange={(e) => setTargetSizeValue(e.target.value)}
              min={1}
              placeholder={format(t.common.examplePlaceholder, {
                value: sizeUnit === "KB" ? "200" : "10",
              })}
              className="flex-1 min-w-0 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <select
              aria-label={s.targetSize}
              value={sizeUnit}
              onChange={(e) => setSizeUnit(e.target.value as SizeUnit)}
              className="px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
            >
              <option value="KB">KB</option>
              <option value="MB">MB</option>
            </select>
          </div>
          <div className="flex gap-1 mt-1">
            {[5, 10, 25].map((mb) => (
              <button
                key={mb}
                type="button"
                onClick={() => {
                  setSizeUnit("MB");
                  setTargetSizeValue(String(mb));
                }}
                className="flex-1 px-2 py-1 rounded border border-border text-xs text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                {mb} MB
              </button>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1">{s.targetSizeHint}</p>
        </div>
      ) : (
        <div>
          <label htmlFor="ca-bitrate" className="text-xs text-muted-foreground">
            {s.bitrate}
          </label>
          <select
            id="ca-bitrate"
            value={bitrateKbps}
            onChange={(e) => setBitrateKbps(Number(e.target.value))}
            className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
          >
            {bitratesFor(outFormat, sampleRate).map((br) => (
              <option key={br} value={br}>
                {br} kbps
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <label htmlFor="ca-samplerate" className="text-xs text-muted-foreground">
          {s.sampleRate}
        </label>
        <select
          id="ca-samplerate"
          value={sampleRate}
          onChange={(e) => handleSampleRateChange(Number(e.target.value))}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          <option value={0}>{s.sampleRatePreserve}</option>
          {sampleRatesFor(outFormat).map((r) => (
            <option key={r} value={r}>
              {r} Hz
            </option>
          ))}
        </select>
      </div>

      <ConvertAudioTargetNote />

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
          data-testid="convert-audio-submit"
          onClick={handleProcess}
          disabled={!hasFile || processing || !canProcess}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(s.submitBatch, { count: files.length }) : s.submit}
        </button>
      )}
    </div>
  );
}

/**
 * The target-size verdict for the selected file (#1061). Target mode refuses a
 * size it cannot reach, so a completed run always met the target; the note
 * says what the size landed at. Batch entries don't carry a met verdict, so
 * this only shows for a single run.
 */
function ConvertAudioTargetNote() {
  const { t } = useTranslation();
  const s = t.toolSettings["convert-audio"];
  const { entries, currentEntry } = useFileStore();
  const done = currentEntry?.status === "completed";
  const notes = done ? currentEntry.resultNotes : null;
  const targetKb = notes?.targetKb;
  const achieved = done ? currentEntry.processedSize : null;
  if (entries.length > 1 || targetKb == null || notes?.targetMet !== true || achieved == null) {
    return null;
  }
  return (
    <p className="text-xs text-success-ink" data-testid="convert-audio-target-note">
      {format(s.targetReached, {
        size: formatTargetKb(achieved),
        target: formatTargetKb(kbToBytes(targetKb)),
      })}
    </p>
  );
}

export interface ConvertAudioControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

export function ConvertAudioControls({ settings: initial, onChange }: ConvertAudioControlsProps) {
  const { t } = useTranslation();
  const s = t.toolSettings["convert-audio"];
  const [mode, setMode] = useState<AudioMode>("bitrate");
  const [outFormat, setOutFormat] = useState<AudioFormat>("mp3");
  const [bitrateKbps, setBitrateKbps] = useState(192);
  const [targetSizeValue, setTargetSizeValue] = useState("");
  const [sizeUnit, setSizeUnit] = useState<SizeUnit>("MB");
  // 0 = preserve the source sample rate (omit the setting).
  const [sampleRate, setSampleRate] = useState(0);

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initial || initializedRef.current) return;
    initializedRef.current = true;
    const format = initial.format != null ? (initial.format as AudioFormat) : "mp3";
    if (initial.format != null) setOutFormat(format);
    if (initial.mode === "targetSize") setMode("targetSize");
    // Stored targets are always KB, so a seeded value must not be read as MB.
    if (initial.targetSizeKb != null) {
      setTargetSizeValue(String(initial.targetSizeKb));
      setSizeUnit("KB");
    }
    // Sanitize stored values so the selects always show what will be emitted:
    // a rate the UI cannot represent falls back to preserve-original.
    const rawRate = initial.sampleRate != null ? Number(initial.sampleRate) : 0;
    const rate = sampleRatesFor(format).includes(rawRate) ? rawRate : 0;
    if (rate) setSampleRate(rate);
    if (initial.bitrateKbps != null) {
      setBitrateKbps(reconcileBitrate(Number(initial.bitrateKbps), bitratesFor(format, rate)));
    }
  }, [initial]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    onChangeRef.current?.(
      buildSettings(
        outFormat,
        mode,
        bitrateKbps,
        toTargetKb(targetSizeValue, sizeUnit),
        sampleRate,
      ),
    );
  }, [outFormat, mode, bitrateKbps, targetSizeValue, sizeUnit, sampleRate]);

  const handleFormatChange = (format: AudioFormat) => {
    setOutFormat(format);
    const rate = sampleRatesFor(format).includes(sampleRate) ? sampleRate : 0;
    if (rate !== sampleRate) setSampleRate(rate);
    setBitrateKbps((b) => reconcileBitrate(b, bitratesFor(format, rate)));
  };

  const handleModeChange = (next: AudioMode) => {
    setMode(next);
    if (next === "targetSize" && !TARGET_FORMATS.includes(outFormat)) {
      handleFormatChange("mp3");
    }
  };

  const handleSampleRateChange = (rate: number) => {
    setSampleRate(rate);
    setBitrateKbps((b) => reconcileBitrate(b, bitratesFor(outFormat, rate)));
  };

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-medium text-muted-foreground">{s.mode}</p>
        <div className="flex gap-1 mt-1">
          <button
            type="button"
            onClick={() => handleModeChange("bitrate")}
            aria-pressed={mode === "bitrate"}
            className={`flex-1 text-xs py-1.5 rounded ${mode === "bitrate" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {s.modeBitrate}
          </button>
          <button
            type="button"
            onClick={() => handleModeChange("targetSize")}
            aria-pressed={mode === "targetSize"}
            className={`flex-1 text-xs py-1.5 rounded ${mode === "targetSize" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {s.modeTargetSize}
          </button>
        </div>
      </div>

      <div>
        <label htmlFor="ca-format" className="text-xs text-muted-foreground">
          {s.format}
        </label>
        <select
          id="ca-format"
          value={outFormat}
          onChange={(e) => handleFormatChange(e.target.value as AudioFormat)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          {(mode === "targetSize" ? TARGET_FORMATS : FORMATS).map((f) => (
            <option key={f} value={f}>
              {f.toUpperCase()}
            </option>
          ))}
        </select>
      </div>

      {mode === "targetSize" ? (
        <div>
          <label htmlFor="ca-target-size" className="text-xs text-muted-foreground">
            {s.targetSize}
          </label>
          <div className="flex gap-1.5 mt-0.5">
            <input
              id="ca-target-size"
              type="number"
              value={targetSizeValue}
              onChange={(e) => setTargetSizeValue(e.target.value)}
              min={1}
              placeholder={format(t.common.examplePlaceholder, {
                value: sizeUnit === "KB" ? "200" : "10",
              })}
              className="flex-1 min-w-0 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <select
              aria-label={s.targetSize}
              value={sizeUnit}
              onChange={(e) => setSizeUnit(e.target.value as SizeUnit)}
              className="px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
            >
              <option value="KB">KB</option>
              <option value="MB">MB</option>
            </select>
          </div>
          <div className="flex gap-1 mt-1">
            {[5, 10, 25].map((mb) => (
              <button
                key={mb}
                type="button"
                onClick={() => {
                  setSizeUnit("MB");
                  setTargetSizeValue(String(mb));
                }}
                className="flex-1 px-2 py-1 rounded border border-border text-xs text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                {mb} MB
              </button>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1">{s.targetSizeHint}</p>
        </div>
      ) : (
        <div>
          <label htmlFor="ca-bitrate" className="text-xs text-muted-foreground">
            {s.bitrate}
          </label>
          <select
            id="ca-bitrate"
            value={bitrateKbps}
            onChange={(e) => setBitrateKbps(Number(e.target.value))}
            className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
          >
            {bitratesFor(outFormat, sampleRate).map((br) => (
              <option key={br} value={br}>
                {br} kbps
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <label htmlFor="ca-samplerate" className="text-xs text-muted-foreground">
          {s.sampleRate}
        </label>
        <select
          id="ca-samplerate"
          value={sampleRate}
          onChange={(e) => handleSampleRateChange(Number(e.target.value))}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          <option value={0}>{s.sampleRatePreserve}</option>
          {sampleRatesFor(outFormat).map((r) => (
            <option key={r} value={r}>
              {r} Hz
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
