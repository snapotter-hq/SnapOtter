import type { TranslationKeys } from "@snapotter/shared";
import { currentLocale, currentTranslations } from "@/lib/current-translations";
import { format, plural } from "@/lib/format";

/** Words for a stored option id; an id this build doesn't know shows as stored. */
function optionLabel(labels: Record<string, string>, id: unknown): string {
  return labels[String(id)] ?? String(id);
}

export function getSettingsSummary(
  toolId: string,
  settings: Record<string, unknown>,
  t: TranslationKeys = currentTranslations(),
  locale: string = currentLocale(),
): string {
  const text = t.automate.stepSummary;
  switch (toolId) {
    case "resize": {
      if (settings.percentage) return `${settings.percentage}%`;
      if (settings.width && settings.height) return `${settings.width} x ${settings.height}`;
      if (settings.width) return format(text.width, { count: String(settings.width) });
      if (settings.height) return format(text.height, { count: String(settings.height) });
      return "";
    }
    case "compress": {
      if (settings.mode === "targetSize" && settings.targetSizeKb)
        return format(text.targetKb, { count: String(settings.targetSizeKb) });
      if (settings.mode === "minSize" && settings.minSizeKb)
        return format(text.minimumKb, { count: String(settings.minSizeKb) });
      if (settings.quality != null)
        return format(text.quality, { value: String(settings.quality) });
      return "";
    }
    case "convert": {
      if (settings.format) return String(settings.format).toUpperCase();
      return "";
    }
    case "rotate": {
      if (settings.angle != null) return `${settings.angle}\u00B0`;
      return "";
    }
    case "watermark-text": {
      if (settings.text) {
        const t = String(settings.text);
        return t.length > 25 ? `${t.slice(0, 24)}...` : t;
      }
      return "";
    }
    case "text-overlay": {
      if (settings.text) {
        const t = String(settings.text);
        return t.length > 25 ? `${t.slice(0, 24)}...` : t;
      }
      return "";
    }
    case "crop": {
      if (settings.width && settings.height) return `${settings.width} x ${settings.height}`;
      return "";
    }
    case "border": {
      if (settings.width) return format(text.border, { count: String(settings.width) });
      return "";
    }
    case "blur-faces":
      return text.blurFaces;
    case "remove-background":
      return text.removeBackground;
    case "strip-metadata":
      return text.stripExif;
    case "image-dpi": {
      if (settings.dpi) return `${settings.dpi} DPI`;
      return "";
    }
    case "upscale": {
      if (settings.scale) return `${settings.scale}x`;
      return "";
    }
    case "colorize": {
      const pct = settings.intensity != null ? Math.round(Number(settings.intensity) * 100) : 100;
      return format(text.intensity, { percent: pct });
    }
    case "convert-audio": {
      if (settings.mode === "targetSize" && settings.targetSizeKb) {
        const prefix = settings.format ? `${String(settings.format).toUpperCase()} · ` : "";
        return `${prefix}${format(text.targetKb, { count: String(settings.targetSizeKb) })}`;
      }
      if (settings.format) return String(settings.format).toUpperCase();
      return "";
    }
    case "convert-video": {
      if (settings.format) return String(settings.format).toUpperCase();
      return "";
    }
    case "compress-video": {
      if (settings.mode === "targetSize" && settings.targetSizeKb) {
        return `${settings.targetSizeKb} KB`;
      }
      if (settings.quality) return optionLabel(t.toolSettings["compress-video"], settings.quality);
      return "";
    }
    case "trim-video":
      return trimSummary(settings);
    case "video-to-gif": {
      if (settings.fps) return `${settings.fps} fps`;
      return "";
    }
    case "video-to-webp":
    case "video-to-avif": {
      if (settings.quality != null) return `Q${settings.quality}`;
      return "";
    }
    case "resize-video": {
      if (settings.preset && settings.preset !== "custom") return String(settings.preset);
      if (settings.width && settings.height) return `${settings.width}x${settings.height}`;
      if (settings.width) return format(text.width, { count: String(settings.width) });
      if (settings.height) return format(text.height, { count: String(settings.height) });
      return "";
    }
    case "crop-video": {
      if (settings.width && settings.height) return `${settings.width}x${settings.height}`;
      return "";
    }
    case "rotate-video": {
      if (settings.transform)
        return optionLabel(t.toolSettings["rotate-video"], settings.transform);
      return "";
    }
    case "change-fps": {
      if (settings.fps) return `${settings.fps} fps`;
      return "";
    }
    case "interpolate-video": {
      if (settings.mode === "multiplier" && settings.multiplier) return `${settings.multiplier}x`;
      if (settings.fps) return `${settings.fps} fps`;
      return "";
    }
    case "upscale-video": {
      return settings.scale ? `${settings.scale}x` : "";
    }
    case "video-color": {
      return text.adjusted;
    }
    case "video-speed": {
      if (settings.factor) return `${settings.factor}x`;
      return "";
    }
    case "aspect-pad": {
      const target =
        settings.target === "custom" && settings.ratioW && settings.ratioH
          ? `${settings.ratioW}:${settings.ratioH}`
          : settings.target;
      if (!target) return "";
      const fill =
        settings.fill && settings.fill !== "pad"
          ? optionLabel(
              {
                blur: t.toolSettings["aspect-pad"].fillBlur,
                crop: t.toolSettings["aspect-pad"].fillCrop,
              },
              settings.fill,
            )
          : "";
      return fill ? `${target} (${fill})` : String(target);
    }
    case "blur-pad": {
      if (settings.target) return String(settings.target);
      return "";
    }
    case "watermark-video": {
      if (settings.text) {
        const txt = String(settings.text);
        return txt.length > 25 ? `${txt.slice(0, 24)}...` : txt;
      }
      return "";
    }
    case "trim-audio":
      return trimSummary(settings);
    case "volume-adjust": {
      if (settings.gainDb != null) return `${settings.gainDb} dB`;
      return "";
    }
    case "audio-speed": {
      if (settings.factor != null) return `${settings.factor}x`;
      return "";
    }
    case "pitch-shift": {
      if (settings.semitones != null) return `${settings.semitones} st`;
      return "";
    }
    case "audio-channels": {
      if (settings.mode) return optionLabel(t.toolSettings["audio-channels"], settings.mode);
      return "";
    }
    case "ringtone-maker": {
      if (settings.durationS != null) return `${settings.durationS}s`;
      return "";
    }
    case "audio-metadata": {
      if (settings.strip) return text.strip;
      return "";
    }
    case "rotate-pdf": {
      if (settings.angle != null) return `${settings.angle}°`;
      return "";
    }
    case "convert-document":
    case "convert-presentation":
    case "convert-spreadsheet":
    case "epub-convert": {
      if (settings.format) return String(settings.format).toUpperCase();
      return "";
    }
    case "extract-pages": {
      return String(settings.range || "");
    }
    case "remove-pages": {
      return String(settings.pages || "");
    }
    case "organize-pdf": {
      return String(settings.order || "");
    }
    case "resize-pdf-pages": {
      if (settings.pageSize === "custom" && settings.width != null && settings.height != null)
        return `${settings.width} x ${settings.height} ${settings.unit ?? "in"}`;
      return settings.pageSize ? String(settings.pageSize) : "";
    }
    case "nup-pdf": {
      if (settings.perSheet != null)
        return format(text.pagesPerSheet, { count: String(settings.perSheet) });
      return "";
    }
    case "watermark-pdf": {
      if (settings.text) {
        const txt = String(settings.text);
        return txt.length > 25 ? `${txt.slice(0, 24)}...` : txt;
      }
      return "";
    }
    case "redact-pdf": {
      const terms = settings.terms as string[] | undefined;
      if (terms && terms.length > 0)
        return format(plural(terms.length, text.terms, locale), { count: terms.length });
      return "";
    }
    case "pdf-metadata": {
      if (settings.stripAll) return text.removeMetadata;
      if (settings.title || settings.author || settings.subject || settings.keywords)
        return text.metadata;
      return "";
    }
    case "compress-pdf": {
      if (settings.mode === "targetSize" && settings.targetSizeKb)
        return format(text.targetKb, { count: String(settings.targetSizeKb) });
      if (settings.quality != null)
        return format(text.quality, { value: String(settings.quality) });
      return "";
    }
    case "chart-maker": {
      if (settings.kind) {
        const labels = t.toolSettings["chart-maker"];
        return optionLabel(
          { bar: labels.kindBar, line: labels.kindLine, pie: labels.kindPie },
          settings.kind,
        );
      }
      return "";
    }
    default:
      return "";
  }
}

function trimSummary(settings: Record<string, unknown>): string {
  if (settings.mode === "ends") return `-${settings.cutStartS ?? 0}s / -${settings.cutEndS ?? 0}s`;
  if (settings.endS != null) return `${settings.startS ?? 0}-${settings.endS}s`;
  return "";
}
