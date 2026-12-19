import {
  MOCKUP_DEFAULT_CUSTOM_CORNERS,
  MOCKUP_TEMPLATES,
  type MockupQuad,
} from "@snapotter/shared";
import { useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { useFileStore } from "@/stores/file-store";

type Fit = "cover" | "contain" | "stretch";
type BackgroundType = "transparent" | "solid" | "linear-gradient" | "radial-gradient";
type ShadowPreset = "none" | "subtle" | "medium" | "dramatic";
type OutputFormat = "png" | "jpeg" | "webp";

const TEMPLATE_NAME_KEYS = {
  iphone: "templateIphone",
  "iphone-dark": "templateIphoneDark",
  ipad: "templateIpad",
  "ipad-dark": "templateIpadDark",
  macbook: "templateMacbook",
  "macbook-dark": "templateMacbookDark",
  "phone-tilted": "templatePhoneTilted",
  monitor: "templateMonitor",
  "poster-frame": "templatePosterFrame",
  "poster-angled": "templatePosterAngled",
  mug: "templateMug",
  tshirt: "templateTshirt",
  custom: "templateCustom",
} as const;

const CORNER_KEYS = [
  "cornerTopLeft",
  "cornerTopRight",
  "cornerBottomRight",
  "cornerBottomLeft",
] as const;

/** A schematic of the template: its canvas outline and where the design lands. */
function TemplateSketch({ id }: { id: string }) {
  const spec = MOCKUP_TEMPLATES.find((t) => t.id === id);
  if (!spec) {
    return (
      <svg viewBox="0 0 100 100" className="h-12 w-12" aria-hidden="true">
        <rect
          x="8"
          y="8"
          width="84"
          height="84"
          rx="6"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeDasharray="8 6"
        />
        <circle cx="30" cy="30" r="5" fill="currentColor" />
        <circle cx="70" cy="30" r="5" fill="currentColor" />
        <circle cx="70" cy="70" r="5" fill="currentColor" />
        <circle cx="30" cy="70" r="5" fill="currentColor" />
      </svg>
    );
  }
  const points = spec.quad.map((p) => `${p.x * spec.width},${p.y * spec.height}`).join(" ");
  return (
    <svg viewBox={`0 0 ${spec.width} ${spec.height}`} className="h-12 w-12" aria-hidden="true">
      <rect
        width={spec.width}
        height={spec.height}
        rx={spec.width * 0.04}
        fill="currentColor"
        opacity="0.12"
      />
      <polygon points={points} fill="currentColor" opacity="0.7" />
    </svg>
  );
}

function segmentClass(active: boolean) {
  return `flex-1 text-xs py-1.5 rounded ${
    active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
  }`;
}

export function MockupGeneratorSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["mockup-generator"];
  const { files } = useFileStore();
  const { processFiles, processing, error, downloadUrl, progress } =
    useToolProcessor("mockup-generator");

  const [template, setTemplate] = useState<string>("iphone");
  const [corners, setCorners] = useState<MockupQuad>(MOCKUP_DEFAULT_CUSTOM_CORNERS);
  const [fit, setFit] = useState<Fit>("cover");
  const [backgroundType, setBackgroundType] = useState<BackgroundType>("transparent");
  const [backgroundColor, setBackgroundColor] = useState("#f3f4f6");
  const [padding, setPadding] = useState(0);
  const [shadowPreset, setShadowPreset] = useState<ShadowPreset>("none");
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("png");

  const isCustom = template === "custom";
  const neededFiles = isCustom ? 2 : 1;
  const canProcess = files.length >= neededFiles && !processing;

  const setCorner = (index: number, axis: "x" | "y", percent: number) => {
    const value = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0)) / 100;
    setCorners(
      (prev) =>
        prev.map((p, i) => (i === index ? { ...p, [axis]: value } : p)) as unknown as MockupQuad,
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canProcess) return;
    // The design is always the first file; custom mode sends the template as the second.
    // Anything beyond that would make the server reject the request.
    processFiles(files.slice(0, neededFiles), {
      template,
      customCorners: corners,
      fit,
      backgroundType,
      backgroundColor,
      padding,
      shadowPreset,
      outputFormat,
    });
  };

  const templateOptions = [...MOCKUP_TEMPLATES.map((m) => m.id), "custom"];

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <span className="text-xs text-muted-foreground">{s.template}</span>
        <fieldset
          className="grid grid-cols-3 gap-1.5 mt-1 min-w-0 border-0 p-0 m-0"
          aria-label={s.template}
        >
          {templateOptions.map((id) => {
            const active = template === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => setTemplate(id)}
                data-testid={`mockup-template-${id}`}
                className={`flex flex-col items-center gap-1 rounded border p-1.5 text-[11px] leading-tight text-center ${
                  active
                    ? "border-primary bg-primary/10 text-foreground"
                    : "border-border text-muted-foreground hover:bg-muted"
                }`}
              >
                <TemplateSketch id={id} />
                {s[TEMPLATE_NAME_KEYS[id as keyof typeof TEMPLATE_NAME_KEYS]]}
              </button>
            );
          })}
        </fieldset>
      </div>

      {isCustom && (
        <div className="space-y-2" data-testid="mockup-custom-corners">
          <p className="text-xs text-muted-foreground">{s.customHint}</p>
          {files.length < 2 && (
            <p className="text-xs text-destructive-ink">{s.customNeedsTemplate}</p>
          )}
          <div className="grid grid-cols-2 gap-2">
            {corners.map((corner, i) => (
              <div key={CORNER_KEYS[i]}>
                <span className="text-xs text-muted-foreground">{s[CORNER_KEYS[i]]}</span>
                <div className="flex gap-1 mt-0.5">
                  {(["x", "y"] as const).map((axis) => (
                    <input
                      key={axis}
                      type="number"
                      min={0}
                      max={100}
                      step={0.1}
                      aria-label={`${s[CORNER_KEYS[i]]} ${axis.toUpperCase()} %`}
                      value={Math.round(corner[axis] * 1000) / 10}
                      onChange={(e) => setCorner(i, axis, Number(e.target.value))}
                      data-testid={`mockup-corner-${i}-${axis}`}
                      className="w-full px-2 py-1 rounded border border-border bg-background text-xs text-foreground font-mono"
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <span className="text-xs text-muted-foreground">{s.fit}</span>
        <div className="flex gap-1 mt-1">
          {(
            [
              ["cover", s.fitCover],
              ["contain", s.fitContain],
              ["stretch", s.fitStretch],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setFit(value)}
              className={segmentClass(fit === value)}
              data-testid={`mockup-fit-${value}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <span className="text-xs text-muted-foreground">{s.background}</span>
        <div className="grid grid-cols-2 gap-1 mt-1">
          {(
            [
              ["transparent", s.backgroundTransparent],
              ["solid", s.backgroundSolid],
              ["linear-gradient", s.backgroundLinear],
              ["radial-gradient", s.backgroundRadial],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setBackgroundType(value)}
              className={segmentClass(backgroundType === value)}
              data-testid={`mockup-background-${value}`}
            >
              {label}
            </button>
          ))}
        </div>
        {backgroundType === "solid" && (
          <div className="flex items-center gap-2 mt-2">
            <input
              type="color"
              aria-label={s.backgroundColor}
              value={backgroundColor}
              onChange={(e) => setBackgroundColor(e.target.value)}
              className="w-8 h-8 rounded border border-border shrink-0"
            />
            <input
              type="text"
              aria-label={s.backgroundColor}
              value={backgroundColor}
              onChange={(e) => setBackgroundColor(e.target.value)}
              className="flex-1 px-2 py-1 rounded border border-border bg-background text-xs text-foreground font-mono"
            />
          </div>
        )}
      </div>

      <div>
        <div className="flex justify-between items-center">
          <label htmlFor="mockup-padding" className="text-xs text-muted-foreground">
            {s.padding}
          </label>
          <span className="text-xs font-mono text-foreground">{padding}px</span>
        </div>
        <input
          id="mockup-padding"
          type="range"
          min={0}
          max={256}
          value={padding}
          onChange={(e) => setPadding(Number(e.target.value))}
          className="w-full mt-1"
        />
      </div>

      <div>
        <span className="text-xs text-muted-foreground">{s.shadow}</span>
        <div className="flex gap-1 mt-1">
          {(
            [
              ["none", s.shadowNone],
              ["subtle", s.shadowSubtle],
              ["medium", s.shadowMedium],
              ["dramatic", s.shadowDramatic],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setShadowPreset(value)}
              className={segmentClass(shadowPreset === value)}
              data-testid={`mockup-shadow-${value}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <span className="text-xs text-muted-foreground">{s.format}</span>
        <div className="flex gap-1 mt-1">
          {(["png", "webp", "jpeg"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setOutputFormat(f)}
              className={segmentClass(outputFormat === f)}
              data-testid={`mockup-format-${f}`}
            >
              {f.toUpperCase()}
            </button>
          ))}
        </div>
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
          type="submit"
          data-testid="mockup-generator-submit"
          disabled={!canProcess}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {s.submit}
        </button>
      )}

      {downloadUrl && <ResultDownloadLink href={downloadUrl} testId="mockup-generator-download" />}
    </form>
  );
}
