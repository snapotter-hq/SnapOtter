import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type Carrier = "tone" | "noise";
type ChannelMode = "mono" | "stereo";

export function WaveformToAudioSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["waveform-to-audio"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("waveform-to-audio");

  const [duration, setDuration] = useState(5);
  const [carrier, setCarrier] = useState<Carrier>("tone");
  const [frequency, setFrequency] = useState(220);
  const [gainDb, setGainDb] = useState(0);
  const [channelMode, setChannelMode] = useState<ChannelMode>("mono");

  const presetSettings = useMemo(
    () => ({ duration, carrier, frequency, gainDb, channelMode }),
    [duration, carrier, frequency, gainDb, channelMode],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.duration != null) setDuration(Number(next.duration));
    if (typeof next.carrier === "string") setCarrier(next.carrier as Carrier);
    if (next.frequency != null) setFrequency(Number(next.frequency));
    if (next.gainDb != null) setGainDb(Number(next.gainDb));
    if (typeof next.channelMode === "string") setChannelMode(next.channelMode as ChannelMode);
  }, []);
  useToolPresetBridge("waveform-to-audio", presetSettings, applyPreset);

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;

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
      <p className="text-xs text-muted-foreground">{s.note}</p>

      <div>
        <label htmlFor="wta-duration" className="text-xs text-muted-foreground">
          {s.duration}
        </label>
        <input
          id="wta-duration"
          type="number"
          min={0.5}
          max={120}
          step={0.5}
          value={duration}
          onChange={(e) => setDuration(Number(e.target.value))}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
      </div>

      <div>
        <label htmlFor="wta-carrier" className="text-xs text-muted-foreground">
          {s.carrier}
        </label>
        <select
          id="wta-carrier"
          value={carrier}
          onChange={(e) => setCarrier(e.target.value as Carrier)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          <option value="tone">{s.carrierTone}</option>
          <option value="noise">{s.carrierNoise}</option>
        </select>
      </div>

      {carrier === "tone" && (
        <div>
          <label htmlFor="wta-frequency" className="text-xs text-muted-foreground">
            {s.frequency}
          </label>
          <input
            id="wta-frequency"
            type="number"
            min={40}
            max={12000}
            step={10}
            value={frequency}
            onChange={(e) => setFrequency(Number(e.target.value))}
            className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
          />
        </div>
      )}

      <div>
        <label htmlFor="wta-gain" className="text-xs text-muted-foreground">
          {s.gain}
        </label>
        <input
          id="wta-gain"
          type="number"
          min={-30}
          max={24}
          step={1}
          value={gainDb}
          onChange={(e) => setGainDb(Number(e.target.value))}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
      </div>

      <div>
        <label htmlFor="wta-channels" className="text-xs text-muted-foreground">
          {s.channelMode}
        </label>
        <select
          id="wta-channels"
          value={channelMode}
          onChange={(e) => setChannelMode(e.target.value as ChannelMode)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          <option value="mono">{s.channelModeMono}</option>
          <option value="stereo">{s.channelModeStereo}</option>
        </select>
        <p className="mt-0.5 text-xs text-muted-foreground">{s.channelModeHint}</p>
      </div>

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
          data-testid="waveform-to-audio-submit"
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
