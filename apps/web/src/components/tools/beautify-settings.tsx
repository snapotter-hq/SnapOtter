import { ANALYTICS_EVENTS } from "@snapotter/shared";
import { Plus, Upload, X } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { CollapsibleSection } from "@/components/common/collapsible-section";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useSettleOnUnmount } from "@/hooks/use-settle-on-unmount";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { track } from "@/lib/analytics";
import { failedAnswerMessage, formatHeaders, userErrorMessage } from "@/lib/api";
import { appUrl, resolveServerUrls } from "@/lib/app-url";
import { FeedbackCategoryError, feedbackCategoryOf } from "@/lib/feedback";
import { format } from "@/lib/format";
import { displayStoredError, useFileStore } from "@/stores/file-store";

// -- Preset types -----------------------------------------------------------

interface GradientStop {
  color: string;
  position: number;
}

type PresetId =
  | "purple-haze"
  | "flamingo"
  | "ocean"
  | "midnight"
  | "mint"
  | "sunset"
  | "clean-white"
  | "no-background";

interface BeautifyPreset {
  id: PresetId;
  backgroundType: string;
  backgroundColor: string;
  gradientStops: GradientStop[];
  gradientAngle: number;
  padding: number;
  borderRadius: number;
  shadowPreset: string;
  frame: string;
}

// -- Presets ----------------------------------------------------------------

const PRESETS: BeautifyPreset[] = [
  {
    id: "purple-haze",
    backgroundType: "linear-gradient",
    backgroundColor: "#667eea",
    gradientStops: [
      { color: "#667eea", position: 0 },
      { color: "#764ba2", position: 100 },
    ],
    gradientAngle: 135,
    padding: 64,
    borderRadius: 12,
    shadowPreset: "subtle",
    frame: "macos-light",
  },
  {
    id: "flamingo",
    backgroundType: "linear-gradient",
    backgroundColor: "#f093fb",
    gradientStops: [
      { color: "#f093fb", position: 0 },
      { color: "#f5576c", position: 100 },
    ],
    gradientAngle: 135,
    padding: 48,
    borderRadius: 12,
    shadowPreset: "medium",
    frame: "none",
  },
  {
    id: "ocean",
    backgroundType: "linear-gradient",
    backgroundColor: "#4facfe",
    gradientStops: [
      { color: "#4facfe", position: 0 },
      { color: "#00f2fe", position: 100 },
    ],
    gradientAngle: 135,
    padding: 64,
    borderRadius: 12,
    shadowPreset: "subtle",
    frame: "browser-light",
  },
  {
    id: "midnight",
    backgroundType: "linear-gradient",
    backgroundColor: "#0f0c29",
    gradientStops: [
      { color: "#0f0c29", position: 0 },
      { color: "#302b63", position: 50 },
      { color: "#24243e", position: 100 },
    ],
    gradientAngle: 135,
    padding: 80,
    borderRadius: 16,
    shadowPreset: "dramatic",
    frame: "macos-dark",
  },
  {
    id: "mint",
    backgroundType: "linear-gradient",
    backgroundColor: "#43e97b",
    gradientStops: [
      { color: "#43e97b", position: 0 },
      { color: "#38f9d7", position: 100 },
    ],
    gradientAngle: 135,
    padding: 48,
    borderRadius: 12,
    shadowPreset: "subtle",
    frame: "none",
  },
  {
    id: "sunset",
    backgroundType: "linear-gradient",
    backgroundColor: "#fa709a",
    gradientStops: [
      { color: "#fa709a", position: 0 },
      { color: "#fee140", position: 100 },
    ],
    gradientAngle: 135,
    padding: 64,
    borderRadius: 12,
    shadowPreset: "medium",
    frame: "none",
  },
  {
    id: "clean-white",
    backgroundType: "solid",
    backgroundColor: "#f8fafc",
    gradientStops: [
      { color: "#f8fafc", position: 0 },
      { color: "#f8fafc", position: 100 },
    ],
    gradientAngle: 135,
    padding: 64,
    borderRadius: 12,
    shadowPreset: "subtle",
    frame: "macos-light",
  },
  {
    id: "no-background",
    backgroundType: "transparent",
    backgroundColor: "#ffffff",
    gradientStops: [
      { color: "#ffffff", position: 0 },
      { color: "#ffffff", position: 100 },
    ],
    gradientAngle: 135,
    padding: 0,
    borderRadius: 0,
    shadowPreset: "none",
    frame: "none",
  },
];

// -- Helpers ----------------------------------------------------------------

const SHADOW_CSS: Record<string, string> = {
  subtle: "0px 4px 20px rgba(0,0,0,0.2)",
  medium: "0px 10px 40px rgba(0,0,0,0.35)",
  dramatic: "0px 20px 80px rgba(0,0,0,0.5)",
};

function hexToRgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function buildPreviewStyle(
  settings: Record<string, unknown>,
  bgImageUrl?: string | null,
): React.CSSProperties {
  const bg = settings.backgroundType as string;
  let background: string | undefined;
  const extra: React.CSSProperties = {};

  if (bg === "solid") {
    background = settings.backgroundColor as string;
  } else if (bg === "linear-gradient") {
    const stops = settings.gradientStops as GradientStop[];
    const angle = settings.gradientAngle as number;
    background = `linear-gradient(${angle}deg, ${stops.map((s) => `${s.color} ${s.position}%`).join(", ")})`;
  } else if (bg === "radial-gradient") {
    const stops = settings.gradientStops as GradientStop[];
    background = `radial-gradient(circle, ${stops.map((s) => `${s.color} ${s.position}%`).join(", ")})`;
  } else if (bg === "image" && bgImageUrl) {
    extra.backgroundImage = `url("${bgImageUrl}")`;
    extra.backgroundSize = "cover";
    extra.backgroundPosition = "center";
  }

  const shadowPreset = settings.shadowPreset as string;
  let boxShadow: string | undefined;
  if (shadowPreset === "custom") {
    const blur = settings.shadowBlur as number;
    const ox = settings.shadowOffsetX as number;
    const oy = settings.shadowOffsetY as number;
    const color = settings.shadowColor as string;
    const opacity = (settings.shadowOpacity as number) / 100;
    boxShadow = `${ox}px ${oy}px ${blur}px ${hexToRgba(color, opacity)}`;
  } else if (shadowPreset !== "none") {
    boxShadow = SHADOW_CSS[shadowPreset];
  }

  const frame = settings.frame as string;
  const hasFrame = frame && frame !== "none";

  return {
    background,
    ...extra,
    padding: `${settings.padding}px`,
    borderRadius: hasFrame ? "0px" : `${settings.borderRadius}px`,
    boxShadow,
  };
}

function presetGradientCSS(preset: BeautifyPreset): string {
  if (preset.backgroundType === "transparent") return "transparent";
  if (preset.backgroundType === "solid") return preset.backgroundColor;
  const stops = preset.gradientStops.map((s) => `${s.color} ${s.position}%`).join(", ");
  return `linear-gradient(${preset.gradientAngle}deg, ${stops})`;
}

// -- Frame & watermark preview overlay --------------------------------------

const TRAFFIC_LIGHTS = [{ color: "#ff5f57" }, { color: "#febc2e" }, { color: "#28c840" }];

const DEVICE_LABELS: Record<string, string> = {
  iphone: "iPhone",
  macbook: "MacBook",
  ipad: "iPad",
};

function renderMacosFrame(isDark: boolean, title: string): React.ReactNode {
  return (
    <div
      data-testid="frame-preview-macos"
      style={{
        height: 36,
        background: isDark ? "#323233" : "#f1f0ef",
        borderBottom: `0.5px solid ${isDark ? "#555555" : "#c5c5c5"}`,
        borderRadius: "8px 8px 0 0",
        display: "flex",
        alignItems: "center",
        paddingLeft: 14,
        position: "relative",
        flexShrink: 0,
      }}
    >
      {TRAFFIC_LIGHTS.map((tl) => (
        <div
          key={tl.color}
          style={{
            width: 12,
            height: 12,
            borderRadius: "50%",
            background: tl.color,
            marginRight: 8,
          }}
        />
      ))}
      {title && (
        <span
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            textAlign: "center",
            fontSize: 12,
            color: isDark ? "#d4d4d4" : "#4b4b4b",
            pointerEvents: "none",
          }}
        >
          {title}
        </span>
      )}
    </div>
  );
}

function renderWindowsFrame(isDark: boolean, title: string): React.ReactNode {
  const btnColor = isDark ? "#999" : "#666";
  return (
    <div
      data-testid="frame-preview-windows"
      style={{
        height: 36,
        background: isDark ? "#2b2b2b" : "#f3f3f3",
        borderBottom: `0.5px solid ${isDark ? "#3a3a3a" : "#e0e0e0"}`,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        paddingLeft: 12,
        flexShrink: 0,
      }}
    >
      <span style={{ fontSize: 12, color: isDark ? "#ffffff" : "#1a1a1a" }}>{title}</span>
      <div style={{ display: "flex", height: "100%" }}>
        {["─", "□", "✕"].map((icon) => (
          <div
            key={icon}
            style={{
              width: 46,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: btnColor,
              fontSize: 12,
            }}
          >
            {icon}
          </div>
        ))}
      </div>
    </div>
  );
}

function renderBrowserFrame(isDark: boolean, title: string, newTabLabel: string): React.ReactNode {
  return (
    <div data-testid="frame-preview-browser" style={{ flexShrink: 0 }}>
      <div
        style={{
          height: 36,
          background: isDark ? "#323233" : "#f1f0ef",
          display: "flex",
          alignItems: "center",
          paddingLeft: 14,
          borderRadius: "8px 8px 0 0",
        }}
      >
        {TRAFFIC_LIGHTS.map((tl) => (
          <div
            key={tl.color}
            style={{
              width: 12,
              height: 12,
              borderRadius: "50%",
              background: tl.color,
              marginRight: 8,
            }}
          />
        ))}
        <div
          style={{
            marginLeft: 12,
            padding: "4px 16px",
            borderRadius: "6px 6px 0 0",
            background: isDark ? "#1e1e1e" : "#ffffff",
            fontSize: 11,
            color: isDark ? "#d4d4d4" : "#4b4b4b",
          }}
        >
          {title || newTabLabel}
        </div>
      </div>
      <div
        style={{
          height: 36,
          background: isDark ? "#1e1e1e" : "#ffffff",
          display: "flex",
          alignItems: "center",
          padding: "0 12px",
          borderTop: `0.5px solid ${isDark ? "#444" : "#e0e0e0"}`,
        }}
      >
        <div
          style={{
            flex: 1,
            background: isDark ? "#323233" : "#f1f0ef",
            borderRadius: 6,
            padding: "4px 10px",
            fontSize: 11,
            color: isDark ? "#999" : "#666",
            display: "flex",
            alignItems: "center",
            gap: 4,
          }}
        >
          <span style={{ fontSize: 10 }}>{"🔒"}</span>
          <span>example.com</span>
        </div>
      </div>
    </div>
  );
}

function renderDeviceFrame(
  isDark: boolean,
  deviceType: string,
  frameLabelTemplate: string,
): React.ReactNode {
  const label = DEVICE_LABELS[deviceType] || deviceType;
  return (
    <div
      data-testid={`frame-preview-${deviceType}`}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "6px 12px",
        background: isDark ? "#1d1d1f" : "#e8e8e8",
        borderRadius: "12px 12px 0 0",
        flexShrink: 0,
      }}
    >
      <span
        style={{
          fontSize: 11,
          color: isDark ? "#999" : "#666",
          letterSpacing: "0.5px",
          textTransform: "uppercase" as const,
        }}
      >
        {format(frameLabelTemplate, { label })}
      </span>
    </div>
  );
}

const WATERMARK_POS_STYLES: Record<string, React.CSSProperties> = {
  "top-left": { top: 8, left: 8 },
  "top-right": { top: 8, right: 8 },
  center: { top: "50%", left: "50%", transform: "translate(-50%, -50%)" },
  "bottom-left": { bottom: 8, left: 8 },
  "bottom-right": { bottom: 8, right: 8 },
};

function renderWatermark(text: string, position: string, opacity: number): React.ReactNode {
  return (
    <div
      data-testid="watermark-preview"
      style={{
        position: "absolute",
        ...WATERMARK_POS_STYLES[position],
        color: "#ffffff",
        fontSize: 14,
        fontWeight: 600,
        opacity: opacity / 100,
        textShadow: "0 1px 3px rgba(0,0,0,0.5)",
        pointerEvents: "none",
        whiteSpace: "nowrap",
      }}
    >
      {text}
    </div>
  );
}

function renderFramePreview(
  frame: string,
  title: string,
  labels: { newTab: string; frameLabel: string },
  watermarkText?: string,
  watermarkPosition?: string,
  watermarkOpacity?: number,
): React.ReactNode {
  let frameNode: React.ReactNode = null;
  let watermarkNode: React.ReactNode = null;

  if (frame !== "none") {
    const isDark = frame.endsWith("-dark");
    const type = frame.replace(/-(?:light|dark)$/, "");

    if (type === "macos") frameNode = renderMacosFrame(isDark, title);
    else if (type === "windows") frameNode = renderWindowsFrame(isDark, title);
    else if (type === "browser") frameNode = renderBrowserFrame(isDark, title, labels.newTab);
    else frameNode = renderDeviceFrame(isDark, type, labels.frameLabel);
  }

  if (watermarkText) {
    watermarkNode = renderWatermark(
      watermarkText,
      watermarkPosition || "bottom-right",
      watermarkOpacity ?? 50,
    );
  }

  if (!frameNode && !watermarkNode) return null;
  return (
    <>
      {frameNode}
      {watermarkNode}
    </>
  );
}

// -- Background tab types ---------------------------------------------------

type BackgroundTab = "linear-gradient" | "radial-gradient" | "solid" | "image" | "transparent";
type FrameType = "none" | "macos" | "windows" | "browser" | "iphone" | "macbook" | "ipad";
type FrameTheme = "light" | "dark";
type ShadowChip = "none" | "subtle" | "medium" | "dramatic" | "custom";
type SocialChip =
  | "none"
  | "twitter"
  | "linkedin"
  | "instagram-square"
  | "instagram-story"
  | "facebook"
  | "producthunt";

type WatermarkPosition = "top-left" | "top-right" | "center" | "bottom-left" | "bottom-right";

// Display labels are built inside BeautifyControls from translations, keyed by these values.
const BACKGROUND_TABS: BackgroundTab[] = ["linear-gradient", "solid", "image", "transparent"];

const FRAME_TYPES: FrameType[] = [
  "none",
  "macos",
  "windows",
  "browser",
  "iphone",
  "macbook",
  "ipad",
];

const SHADOW_CHIPS: ShadowChip[] = ["none", "subtle", "medium", "dramatic", "custom"];

const SOCIAL_CHIPS: SocialChip[] = [
  "none",
  "twitter",
  "linkedin",
  "instagram-square",
  "instagram-story",
  "facebook",
  "producthunt",
];

const WATERMARK_POSITIONS: WatermarkPosition[] = [
  "top-left",
  "top-right",
  "center",
  "bottom-left",
  "bottom-right",
];

// -- Controls ---------------------------------------------------------------

export interface BeautifyControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
  onImageStyle?: (style: React.CSSProperties | null) => void;
  onImageOverlay?: (children: React.ReactNode) => void;
  onBackgroundImage?: (file: File | null) => void;
}

export function BeautifyControls({
  settings: initialSettings,
  onChange,
  onImageStyle,
  onImageOverlay,
  onBackgroundImage,
}: BeautifyControlsProps) {
  const { t } = useTranslation();
  const bt = t.toolSettings.beautify;
  const presetNames: Record<PresetId, string> = {
    "purple-haze": bt.presetPurpleHaze,
    flamingo: bt.presetFlamingo,
    ocean: bt.presetOcean,
    midnight: bt.presetMidnight,
    mint: bt.presetMint,
    sunset: bt.presetSunset,
    "clean-white": bt.presetCleanWhite,
    "no-background": bt.presetNoBackground,
  };
  const backgroundTabLabels: Partial<Record<BackgroundTab, string>> = {
    "linear-gradient": bt.bgGradient,
    solid: bt.bgSolid,
    image: bt.bgImage,
    transparent: bt.none,
  };
  const frameTypeLabels: Record<FrameType, string> = {
    none: bt.none,
    macos: "macOS",
    windows: "Windows",
    browser: bt.frameBrowser,
    iphone: "iPhone",
    macbook: "MacBook",
    ipad: "iPad",
  };
  const shadowLabels: Record<ShadowChip, string> = {
    none: bt.none,
    subtle: bt.shadowSubtle,
    medium: bt.shadowMedium,
    dramatic: bt.shadowDramatic,
    custom: bt.shadowCustom,
  };
  const socialLabels: Record<SocialChip, string> = {
    none: bt.socialOriginal,
    twitter: "X/Twitter",
    linkedin: "LinkedIn",
    "instagram-square": bt.socialIgSquare,
    "instagram-story": bt.socialIgStory,
    facebook: "Facebook",
    producthunt: "Product Hunt",
  };
  const watermarkPositionLabels: Record<WatermarkPosition, string> = {
    "top-left": bt.positionTopLeft,
    "top-right": bt.positionTopRight,
    center: bt.positionCenter,
    "bottom-left": bt.positionBottomLeft,
    "bottom-right": bt.positionBottomRight,
  };
  // State
  const [selectedPreset, setSelectedPreset] = useState<PresetId | null>("purple-haze");
  const [backgroundType, setBackgroundType] = useState<BackgroundTab>("linear-gradient");
  const [backgroundColor, setBackgroundColor] = useState("#667eea");
  const [gradientStops, setGradientStops] = useState<GradientStop[]>([
    { color: "#667eea", position: 0 },
    { color: "#764ba2", position: 100 },
  ]);
  const [gradientAngle, setGradientAngle] = useState(135);
  const [gradientMode, setGradientMode] = useState<"linear" | "radial">("linear");
  const [bgImageFile, setBgImageFile] = useState<File | null>(null);
  const [bgImageUrl, setBgImageUrl] = useState<string | null>(null);
  const bgInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (bgImageFile) {
      const url = URL.createObjectURL(bgImageFile);
      setBgImageUrl(url);
      return () => URL.revokeObjectURL(url);
    }
    setBgImageUrl(null);
  }, [bgImageFile]);

  const [frameType, setFrameType] = useState<FrameType>("macos");
  const [frameTheme, setFrameTheme] = useState<FrameTheme>("light");
  const [frameTitle, setFrameTitle] = useState("");

  const [padding, setPadding] = useState(64);
  const [borderRadius, setBorderRadius] = useState(12);

  const [shadowPreset, setShadowPreset] = useState<ShadowChip>("subtle");
  const [shadowBlur, setShadowBlur] = useState(20);
  const [shadowOffsetX, setShadowOffsetX] = useState(0);
  const [shadowOffsetY, setShadowOffsetY] = useState(10);
  const [shadowColor, setShadowColor] = useState("#000000");
  const [shadowOpacity, setShadowOpacity] = useState(30);

  const [socialPreset, setSocialPreset] = useState<SocialChip>("none");

  const [watermarkText, setWatermarkText] = useState("");
  const [watermarkPosition, setWatermarkPosition] = useState("bottom-right");
  const [watermarkOpacity, setWatermarkOpacity] = useState(50);

  // Initialize from external settings
  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initialSettings || initializedRef.current) return;
    initializedRef.current = true;
    if (initialSettings.backgroundType != null)
      setBackgroundType(initialSettings.backgroundType as BackgroundTab);
    if (initialSettings.backgroundColor != null)
      setBackgroundColor(String(initialSettings.backgroundColor));
    if (initialSettings.gradientStops != null)
      setGradientStops(initialSettings.gradientStops as GradientStop[]);
    if (initialSettings.gradientAngle != null)
      setGradientAngle(Number(initialSettings.gradientAngle));
    if (initialSettings.padding != null) setPadding(Number(initialSettings.padding));
    if (initialSettings.borderRadius != null) setBorderRadius(Number(initialSettings.borderRadius));
    if (initialSettings.shadowPreset != null)
      setShadowPreset(initialSettings.shadowPreset as ShadowChip);
  }, [initialSettings]);

  // Refs for stable callbacks
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  const onImageStyleRef = useRef(onImageStyle);
  useEffect(() => {
    onImageStyleRef.current = onImageStyle;
  });

  const onBgImageRef = useRef(onBackgroundImage);
  useEffect(() => {
    onBgImageRef.current = onBackgroundImage;
  });

  const onOverlayRef = useRef(onImageOverlay);
  useEffect(() => {
    onOverlayRef.current = onImageOverlay;
  });

  // Resolve frame string from type + theme
  const resolvedFrame = frameType === "none" ? "none" : (`${frameType}-${frameTheme}` as const);

  // Resolve background type from tab + gradient mode
  const resolvedBgType: string =
    backgroundType === "linear-gradient" || backgroundType === "radial-gradient"
      ? gradientMode === "radial"
        ? "radial-gradient"
        : "linear-gradient"
      : backgroundType;

  // Propagate changes to parent and apply live preview.
  useEffect(() => {
    const vals: Record<string, unknown> = {
      backgroundType: resolvedBgType,
      backgroundColor,
      gradientStops,
      gradientAngle,
      padding,
      borderRadius,
      shadowPreset,
      shadowBlur,
      shadowOffsetX,
      shadowOffsetY,
      shadowColor,
      shadowOpacity,
      frame: resolvedFrame,
      frameTitle: frameTitle || undefined,
      socialPreset,
      watermarkText: watermarkText || undefined,
      watermarkPosition,
      watermarkOpacity,
    };
    onChangeRef.current?.(vals);
    onImageStyleRef.current?.(buildPreviewStyle(vals, bgImageUrl));
    onOverlayRef.current?.(
      renderFramePreview(
        resolvedFrame,
        frameTitle,
        { newTab: bt.newTab, frameLabel: bt.frameLabel },
        watermarkText,
        watermarkPosition,
        watermarkOpacity,
      ),
    );
    return () => {
      onImageStyleRef.current?.(null);
      onOverlayRef.current?.(null);
    };
  }, [
    resolvedBgType,
    backgroundColor,
    gradientStops,
    gradientAngle,
    padding,
    borderRadius,
    shadowPreset,
    shadowBlur,
    shadowOffsetX,
    shadowOffsetY,
    shadowColor,
    shadowOpacity,
    resolvedFrame,
    frameTitle,
    socialPreset,
    watermarkText,
    watermarkPosition,
    watermarkOpacity,
    bgImageUrl,
    bt.newTab,
    bt.frameLabel,
  ]);

  const clearPreset = () => setSelectedPreset(null);

  const applyPreset = (preset: BeautifyPreset) => {
    setSelectedPreset(preset.id);
    const bgTab: BackgroundTab =
      preset.backgroundType === "radial-gradient"
        ? "linear-gradient"
        : (preset.backgroundType as BackgroundTab);
    setBackgroundType(bgTab);
    setGradientMode(preset.backgroundType === "radial-gradient" ? "radial" : "linear");
    setBackgroundColor(preset.backgroundColor);
    setGradientStops(preset.gradientStops);
    setGradientAngle(preset.gradientAngle);
    setPadding(preset.padding);
    setBorderRadius(preset.borderRadius);
    setShadowPreset(preset.shadowPreset as ShadowChip);

    // Parse frame into type + theme
    if (preset.frame === "none") {
      setFrameType("none");
    } else {
      const parts = preset.frame.split("-");
      const theme = parts.pop() as FrameTheme;
      const type = parts.join("-") as FrameType;
      setFrameType(type);
      setFrameTheme(theme);
    }
  };

  const handleStopColorChange = (index: number, color: string) => {
    clearPreset();
    setGradientStops((prev) => prev.map((s, i) => (i === index ? { ...s, color } : s)));
  };

  const handleAddStop = () => {
    clearPreset();
    setGradientStops((prev) => [...prev, { color: "#ffffff", position: 50 }]);
  };

  const handleRemoveStop = (index: number) => {
    if (gradientStops.length <= 2) return;
    clearPreset();
    setGradientStops((prev) => prev.filter((_, i) => i !== index));
  };

  const hasFrameTitle = frameType === "macos" || frameType === "windows" || frameType === "browser";

  return (
    <div className="space-y-3">
      {/* 1. Quick Presets */}
      <CollapsibleSection title={bt.quickPresets} defaultOpen>
        <div className="grid grid-cols-4 gap-1.5">
          {PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => applyPreset(preset)}
              className={`flex flex-col items-center gap-1 py-1.5 px-1 rounded transition-colors ${
                selectedPreset === preset.id
                  ? "bg-primary/10 ring-1 ring-primary-ink"
                  : "bg-muted hover:bg-muted/80"
              }`}
            >
              <div
                className="w-full h-5 rounded-sm border border-border/50"
                style={{ background: presetGradientCSS(preset) }}
              />
              <span className="text-[10px] text-muted-foreground leading-tight truncate w-full text-center">
                {presetNames[preset.id]}
              </span>
            </button>
          ))}
        </div>
      </CollapsibleSection>

      {/* 2. Background */}
      <CollapsibleSection title={bt.background} defaultOpen>
        <div className="space-y-3">
          {/* Tab buttons */}
          <div className="flex gap-1">
            {BACKGROUND_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  clearPreset();
                  setBackgroundType(tab);
                  if (tab === "linear-gradient" || tab === "radial-gradient") {
                    setGradientMode("linear");
                  }
                }}
                className={`flex-1 text-[11px] py-1.5 rounded transition-colors ${
                  (backgroundType === "linear-gradient" || backgroundType === "radial-gradient") &&
                  (tab === "linear-gradient" || tab === "radial-gradient")
                    ? "bg-primary text-primary-foreground"
                    : backgroundType === tab
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                }`}
              >
                {backgroundTabLabels[tab]}
              </button>
            ))}
          </div>

          {/* Gradient mode */}
          {(backgroundType === "linear-gradient" || backgroundType === "radial-gradient") && (
            <div className="space-y-3">
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => {
                    clearPreset();
                    setGradientMode("linear");
                  }}
                  className={`flex-1 text-[11px] py-1 rounded transition-colors ${
                    gradientMode === "linear"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {bt.linear}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearPreset();
                    setGradientMode("radial");
                  }}
                  className={`flex-1 text-[11px] py-1 rounded transition-colors ${
                    gradientMode === "radial"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {bt.radial}
                </button>
              </div>

              {/* Color stops */}
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">{bt.colorStops}</p>
                {gradientStops.map((stop, i) => (
                  <div key={`${stop.color}-${stop.position}`} className="flex items-center gap-2">
                    <input
                      type="color"
                      value={stop.color}
                      onChange={(e) => handleStopColorChange(i, e.target.value)}
                      className="h-6 w-6 rounded border border-border cursor-pointer appearance-none bg-transparent shrink-0"
                    />
                    <span className="text-[11px] text-muted-foreground font-mono w-16">
                      {stop.color}
                    </span>
                    {gradientStops.length > 2 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveStop(i)}
                        className="ms-auto p-0.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={handleAddStop}
                  className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Plus className="h-3 w-3" />
                  {bt.addStop}
                </button>
              </div>

              {/* Angle (linear only) */}
              {gradientMode === "linear" && (
                <div>
                  <div className="flex justify-between items-center">
                    <label
                      htmlFor="beautify-gradient-angle"
                      className="text-xs text-muted-foreground"
                    >
                      {bt.angle}
                    </label>
                    <span className="text-xs font-mono text-foreground">{gradientAngle}deg</span>
                  </div>
                  <input
                    id="beautify-gradient-angle"
                    type="range"
                    min={0}
                    max={360}
                    value={gradientAngle}
                    onChange={(e) => {
                      clearPreset();
                      setGradientAngle(Number(e.target.value));
                    }}
                    className="w-full mt-1"
                  />
                </div>
              )}
            </div>
          )}

          {/* Solid mode */}
          {backgroundType === "solid" && (
            <div>
              <label htmlFor="beautify-bg-color" className="text-xs text-muted-foreground">
                {bt.color}
              </label>
              <div className="flex items-center gap-2 mt-1">
                <input
                  id="beautify-bg-color"
                  type="color"
                  value={backgroundColor}
                  onChange={(e) => {
                    clearPreset();
                    setBackgroundColor(e.target.value);
                  }}
                  className="h-6 w-6 rounded border border-border cursor-pointer appearance-none bg-transparent"
                />
                <span className="text-[11px] text-muted-foreground font-mono">
                  {backgroundColor}
                </span>
              </div>
            </div>
          )}

          {/* Image mode */}
          {backgroundType === "image" && (
            <div>
              <input
                ref={bgInputRef}
                type="file"
                accept="image/*,.avif,.heic,.heif,.hif"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  setBgImageFile(file);
                  onBgImageRef.current?.(file);
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => bgInputRef.current?.click()}
                className="w-full px-2 py-2 rounded border border-dashed border-border bg-background text-sm text-muted-foreground hover:text-foreground flex items-center justify-center gap-2"
              >
                <Upload className="h-4 w-4" />
                {bgImageFile ? bgImageFile.name : bt.chooseBackgroundImage}
              </button>
            </div>
          )}
        </div>
      </CollapsibleSection>

      {/* 3. Device Frame */}
      <CollapsibleSection title={bt.deviceFrame} defaultOpen>
        <div className="space-y-3">
          <div className="grid grid-cols-4 gap-1">
            {FRAME_TYPES.map((ft) => (
              <button
                key={ft}
                type="button"
                onClick={() => {
                  clearPreset();
                  setFrameType(ft);
                }}
                className={`text-[11px] py-1.5 rounded transition-colors ${
                  frameType === ft
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:text-foreground"
                }`}
              >
                {frameTypeLabels[ft]}
              </button>
            ))}
          </div>

          {frameType !== "none" && (
            <>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => {
                    clearPreset();
                    setFrameTheme("light");
                  }}
                  className={`flex-1 text-[11px] py-1 rounded transition-colors ${
                    frameTheme === "light"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {bt.light}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearPreset();
                    setFrameTheme("dark");
                  }}
                  className={`flex-1 text-[11px] py-1 rounded transition-colors ${
                    frameTheme === "dark"
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {bt.dark}
                </button>
              </div>

              {hasFrameTitle && (
                <div>
                  <label htmlFor="beautify-frame-title" className="text-xs text-muted-foreground">
                    {bt.title}
                  </label>
                  <input
                    id="beautify-frame-title"
                    type="text"
                    value={frameTitle}
                    onChange={(e) => setFrameTitle(e.target.value)}
                    placeholder={bt.windowTitle}
                    className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
                  />
                </div>
              )}
            </>
          )}
        </div>
      </CollapsibleSection>

      {/* 4. Spacing */}
      <CollapsibleSection title={bt.spacing} defaultOpen>
        <div className="space-y-3">
          <div>
            <div className="flex justify-between items-center">
              <label htmlFor="beautify-padding" className="text-xs text-muted-foreground">
                {bt.padding}
              </label>
              <span className="text-xs font-mono text-foreground">{padding}px</span>
            </div>
            <input
              id="beautify-padding"
              type="range"
              min={0}
              max={256}
              value={padding}
              onChange={(e) => {
                clearPreset();
                setPadding(Number(e.target.value));
              }}
              className="w-full mt-1"
            />
          </div>

          <div>
            <div className="flex justify-between items-center">
              <label htmlFor="beautify-border-radius" className="text-xs text-muted-foreground">
                {bt.borderRadius}
              </label>
              <span className="text-xs font-mono text-foreground">{borderRadius}px</span>
            </div>
            <input
              id="beautify-border-radius"
              type="range"
              min={0}
              max={64}
              value={borderRadius}
              onChange={(e) => {
                clearPreset();
                setBorderRadius(Number(e.target.value));
              }}
              className="w-full mt-1"
            />
          </div>
        </div>
      </CollapsibleSection>

      {/* 5. Shadow */}
      <CollapsibleSection title={bt.shadow} defaultOpen>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1">
            {SHADOW_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => {
                  clearPreset();
                  setShadowPreset(chip);
                }}
                className={`text-[11px] px-2.5 py-1 rounded transition-colors ${
                  shadowPreset === chip
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:text-foreground"
                }`}
              >
                {shadowLabels[chip]}
              </button>
            ))}
          </div>

          {shadowPreset === "custom" && (
            <div className="space-y-3">
              <div>
                <div className="flex justify-between items-center">
                  <label htmlFor="beautify-shadow-blur" className="text-xs text-muted-foreground">
                    {bt.blur}
                  </label>
                  <span className="text-xs font-mono text-foreground">{shadowBlur}px</span>
                </div>
                <input
                  id="beautify-shadow-blur"
                  type="range"
                  min={0}
                  max={100}
                  value={shadowBlur}
                  onChange={(e) => setShadowBlur(Number(e.target.value))}
                  className="w-full mt-1"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex justify-between items-center">
                    <label htmlFor="beautify-shadow-x" className="text-xs text-muted-foreground">
                      {bt.offsetX}
                    </label>
                    <span className="text-xs font-mono text-foreground">{shadowOffsetX}</span>
                  </div>
                  <input
                    id="beautify-shadow-x"
                    type="range"
                    min={-50}
                    max={50}
                    value={shadowOffsetX}
                    onChange={(e) => setShadowOffsetX(Number(e.target.value))}
                    className="w-full mt-1"
                  />
                </div>
                <div>
                  <div className="flex justify-between items-center">
                    <label htmlFor="beautify-shadow-y" className="text-xs text-muted-foreground">
                      {bt.offsetY}
                    </label>
                    <span className="text-xs font-mono text-foreground">{shadowOffsetY}</span>
                  </div>
                  <input
                    id="beautify-shadow-y"
                    type="range"
                    min={-50}
                    max={50}
                    value={shadowOffsetY}
                    onChange={(e) => setShadowOffsetY(Number(e.target.value))}
                    className="w-full mt-1"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="beautify-shadow-color" className="text-xs text-muted-foreground">
                  {bt.color}
                </label>
                <div className="flex items-center gap-2 mt-1">
                  <input
                    id="beautify-shadow-color"
                    type="color"
                    value={shadowColor}
                    onChange={(e) => setShadowColor(e.target.value)}
                    className="h-6 w-6 rounded border border-border cursor-pointer appearance-none bg-transparent"
                  />
                  <span className="text-[11px] text-muted-foreground font-mono">{shadowColor}</span>
                </div>
              </div>

              <div>
                <div className="flex justify-between items-center">
                  <label
                    htmlFor="beautify-shadow-opacity"
                    className="text-xs text-muted-foreground"
                  >
                    {bt.opacity}
                  </label>
                  <span className="text-xs font-mono text-foreground">{shadowOpacity}%</span>
                </div>
                <input
                  id="beautify-shadow-opacity"
                  type="range"
                  min={0}
                  max={100}
                  value={shadowOpacity}
                  onChange={(e) => setShadowOpacity(Number(e.target.value))}
                  className="w-full mt-1"
                />
              </div>
            </div>
          )}
        </div>
      </CollapsibleSection>

      {/* 6. Export Size */}
      <CollapsibleSection title={bt.exportSize}>
        <div className="flex flex-wrap gap-1">
          {SOCIAL_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => {
                clearPreset();
                setSocialPreset(chip);
              }}
              className={`text-[11px] px-2.5 py-1 rounded transition-colors ${
                socialPreset === chip
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              }`}
            >
              {socialLabels[chip]}
            </button>
          ))}
        </div>
      </CollapsibleSection>

      {/* 7. Watermark */}
      <CollapsibleSection title={bt.watermark}>
        <div className="space-y-3">
          <div>
            <label htmlFor="beautify-watermark-text" className="text-xs text-muted-foreground">
              {bt.text}
            </label>
            <input
              id="beautify-watermark-text"
              type="text"
              value={watermarkText}
              onChange={(e) => setWatermarkText(e.target.value)}
              placeholder={bt.yourWatermarkText}
              className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
            />
          </div>

          <div>
            <label htmlFor="beautify-watermark-position" className="text-xs text-muted-foreground">
              {bt.position}
            </label>
            <select
              id="beautify-watermark-position"
              value={watermarkPosition}
              onChange={(e) => setWatermarkPosition(e.target.value)}
              className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
            >
              {WATERMARK_POSITIONS.map((pos) => (
                <option key={pos} value={pos}>
                  {watermarkPositionLabels[pos]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex justify-between items-center">
              <label htmlFor="beautify-watermark-opacity" className="text-xs text-muted-foreground">
                {bt.opacity}
              </label>
              <span className="text-xs font-mono text-foreground">{watermarkOpacity}%</span>
            </div>
            <input
              id="beautify-watermark-opacity"
              type="range"
              min={0}
              max={100}
              value={watermarkOpacity}
              onChange={(e) => setWatermarkOpacity(Number(e.target.value))}
              className="w-full mt-1"
            />
          </div>
        </div>
      </CollapsibleSection>
    </div>
  );
}

// -- Settings Panel ---------------------------------------------------------

interface BeautifyResponse {
  jobId?: string | null;
  downloadUrl: string;
  previewUrl?: string | null;
  originalSize?: number | null;
  processedSize?: number | null;
}

function isOptionalUrl(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || (typeof value === "string" && value.length > 0);
}

function isOptionalSize(value: unknown): value is number | null | undefined {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "number" && Number.isFinite(value) && value >= 0)
  );
}

function isBeautifyResponse(value: unknown): value is BeautifyResponse {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  return (
    typeof data.downloadUrl === "string" &&
    data.downloadUrl.length > 0 &&
    isOptionalUrl(data.previewUrl) &&
    isOptionalSize(data.originalSize) &&
    isOptionalSize(data.processedSize)
  );
}

export function BeautifySettings({
  onImageStyle,
  onImageOverlay,
}: {
  onImageStyle?: (style: React.CSSProperties | null) => void;
  onImageOverlay?: (children: React.ReactNode) => void;
}) {
  const { t } = useTranslation();
  const { files, currentEntry, setProcessing, setError, setJobId } = useFileStore();
  const { processFiles, processAllFiles, processing, error, downloadUrl, progress } =
    useToolProcessor("beautify");

  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const { applyKey } = useToolPresetBridge("beautify", settings, setSettings);
  const [bgImageFile, setBgImageFile] = useState<File | null>(null);
  const [manualDownloadByEntry, setManualDownloadByEntry] = useState<Record<string, string>>({});
  const [manualProcessing, setManualProcessing] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useSettleOnUnmount(
    () => abortRef.current !== null,
    () => abortRef.current?.abort(),
  );

  const handleSettingsChange = useCallback((s: Record<string, unknown>) => {
    setSettings(s);
  }, []);

  const handleBgImageChange = useCallback((file: File | null) => {
    setBgImageFile(file);
  }, []);

  const hasFile = files.length > 0;
  const isImageBg = settings.backgroundType === "image";
  const isProcessing = processing || manualProcessing;
  const displayError = displayStoredError(
    currentEntry?.error ?? error,
    t.tools.processing.canceled,
  );
  const manualDownloadUrl =
    currentEntry && currentEntry.processedUrl !== null
      ? (manualDownloadByEntry[currentEntry.id] ?? null)
      : null;
  const displayDownloadUrl = manualDownloadUrl || downloadUrl;

  const handleProcess = async () => {
    if (!hasFile) return;

    // For image background mode, use manual FormData (like compose-settings)
    if (isImageBg && bgImageFile) {
      const { entries, selectedIndex } = useFileStore.getState();
      const capturedEntry = entries[selectedIndex] ?? entries[0];
      if (!capturedEntry) return;
      const entryId = capturedEntry.id;

      track(ANALYTICS_EVENTS.TOOL_STARTED, {
        tool_id: "beautify",
        is_batch: false,
        file_count: 1,
      });

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setManualProcessing(true);
      setProcessing(true);
      setError(null);
      setManualDownloadByEntry((prev) => {
        if (!(entryId in prev)) return prev;
        const next = { ...prev };
        delete next[entryId];
        return next;
      });
      if (
        capturedEntry.processedUrl !== null ||
        capturedEntry.processedPreviewUrl !== null ||
        capturedEntry.processedSize !== null ||
        capturedEntry.status !== "pending" ||
        capturedEntry.error !== null
      ) {
        if (capturedEntry.processedUrl?.startsWith("blob:")) {
          URL.revokeObjectURL(capturedEntry.processedUrl);
        }
        useFileStore.getState().updateEntryById(entryId, {
          processedUrl: null,
          processedPreviewUrl: null,
          processedFilename: null,
          processedSize: null,
          status: "pending",
          error: null,
        });
      }

      let storeReset = false;
      const unsubscribe = useFileStore.subscribe((state) => {
        if (
          !state.processing ||
          !state.entries.some((e) => e.id === capturedEntry.id && e.file === capturedEntry.file)
        ) {
          storeReset = true;
          if (abortRef.current === controller) {
            abortRef.current = null;
            setManualProcessing(false);
          }
          unsubscribe();
          if (state.processing) {
            setProcessing(false);
          }
          controller.abort();
        }
      });
      controller.signal.addEventListener("abort", unsubscribe, { once: true });

      try {
        const formData = new FormData();
        formData.append("file", capturedEntry.file);
        formData.append("backgroundImage", bgImageFile);
        formData.append("settings", JSON.stringify(settings));

        const res = await fetch(appUrl("/api/v1/tools/image/beautify"), {
          method: "POST",
          headers: formatHeaders(),
          body: formData,
          signal: controller.signal,
        }).catch((err: unknown) => {
          if (err instanceof DOMException && err.name === "AbortError") throw err;
          throw new FeedbackCategoryError(
            userErrorMessage(t, err, t.errors.network),
            "upload_error",
          );
        });

        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          const message = failedAnswerMessage(
            t,
            body,
            res.status,
            format(t.toolSettings.beautify.processingFailedStatus, { status: res.status }),
          );
          throw res.status === 413
            ? new FeedbackCategoryError(message, "upload_error")
            : new Error(message);
        }

        const raw = await res.json().catch((err: unknown) => {
          if (err instanceof SyntaxError) return null;
          throw err;
        });
        if (controller.signal.aborted || storeReset) return;
        const result = resolveServerUrls(raw);
        if (!isBeautifyResponse(result)) {
          throw new FeedbackCategoryError(t.errors.invalidServerResponse, "processing_error");
        }
        if (typeof result.jobId === "string" && result.jobId) {
          setJobId(result.jobId);
        }
        useFileStore.getState().updateEntryById(entryId, {
          processedUrl: result.downloadUrl,
          processedPreviewUrl: result.previewUrl ?? null,
          processedFilename: null,
          status: "completed",
          ...(result.originalSize != null ? { originalSize: result.originalSize } : {}),
          processedSize: result.processedSize ?? null,
        });
        setManualDownloadByEntry((prev) => ({
          ...prev,
          [entryId]: result.downloadUrl,
        }));
      } catch (err) {
        if (
          controller.signal.aborted ||
          storeReset ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        unsubscribe();
        useFileStore.getState().updateEntryById(entryId, {
          processedUrl: null,
          processedPreviewUrl: null,
          processedFilename: null,
          processedSize: null,
          status: "failed",
          error: userErrorMessage(t, err, t.toolSettings.beautify.processingFailed),
          errorCategory: feedbackCategoryOf(err),
        });
      } finally {
        unsubscribe();
        if (abortRef.current === controller) {
          abortRef.current = null;
          setManualProcessing(false);
        }
        if (!controller.signal.aborted && !storeReset) {
          setProcessing(false);
        }
      }
      return;
    }

    // Standard processing via useToolProcessor
    abortRef.current?.abort();
    abortRef.current = null;
    setManualProcessing(false);
    setManualDownloadByEntry({});
    if (files.length > 1) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasFile && !isProcessing) handleProcess();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <BeautifyControls
        key={applyKey}
        settings={settings}
        onChange={handleSettingsChange}
        onImageStyle={onImageStyle}
        onImageOverlay={onImageOverlay}
        onBackgroundImage={handleBgImageChange}
      />

      {displayError && <p className="text-xs text-destructive-ink">{displayError}</p>}

      {processing && !manualProcessing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={t.toolSettings.beautify.progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="submit"
          data-testid="beautify-submit"
          disabled={!hasFile || isProcessing}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {manualProcessing
            ? t.toolSettings.beautify.processing
            : files.length > 1
              ? format(t.toolSettings.beautify.submitBatch, { count: files.length })
              : t.toolSettings.beautify.submit}
        </button>
      )}

      {displayDownloadUrl && (
        <ResultDownloadLink
          href={displayDownloadUrl}
          testId="beautify-download"
          claimEntryId={currentEntry?.id}
        />
      )}
    </form>
  );
}
