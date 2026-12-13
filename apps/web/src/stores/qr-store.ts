import { create } from "zustand";

export type ContentType = "url" | "text" | "wifi" | "vcard" | "email" | "phone" | "sms";

export type DotType = "square" | "rounded" | "dots" | "classy" | "classy-rounded" | "extra-rounded";
export type CornerSquareType = "square" | "rounded" | "dot" | "extra-rounded";
export type CornerDotType = "square" | "rounded" | "dot";
export type ErrorCorrectionLevel = "L" | "M" | "Q" | "H";
export type DownloadFormat = "png" | "svg" | "jpeg" | "webp";

export interface WifiData {
  ssid: string;
  password: string;
  encryption: "WPA" | "WEP" | "nopass";
  hidden: boolean;
}

export interface VCardData {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  organization: string;
  title: string;
  url: string;
}

export interface EmailData {
  to: string;
  subject: string;
  body: string;
}

export interface SmsData {
  phone: string;
  message: string;
}

export interface QrState {
  // Content
  contentType: ContentType;
  textData: string;
  wifiData: WifiData;
  vcardData: VCardData;
  emailData: EmailData;
  phoneData: string;
  smsData: SmsData;

  // Style
  dotType: DotType;
  cornerSquareType: CornerSquareType;
  cornerDotType: CornerDotType;

  // Colors
  dotColor: string;
  dotGradientEnabled: boolean;
  dotGradientType: "linear" | "radial";
  dotGradientColor1: string;
  dotGradientColor2: string;
  dotGradientRotation: number;
  bgColor: string;
  bgTransparent: boolean;
  cornerSquareColor: string;
  cornerDotColor: string;
  useCustomCornerColors: boolean;

  // Logo
  logoFile: File | null;
  logoDataUrl: string | null;
  logoError: string | null;
  logoSize: number;
  logoMargin: number;
  hideBackgroundDots: boolean;

  // Output
  size: number;
  errorCorrection: ErrorCorrectionLevel;
  downloadFormat: DownloadFormat;

  // Actions
  setContentType: (t: ContentType) => void;
  setTextData: (v: string) => void;
  setWifiData: (v: Partial<WifiData>) => void;
  setVcardData: (v: Partial<VCardData>) => void;
  setEmailData: (v: Partial<EmailData>) => void;
  setPhoneData: (v: string) => void;
  setSmsData: (v: Partial<SmsData>) => void;
  setDotType: (v: DotType) => void;
  setCornerSquareType: (v: CornerSquareType) => void;
  setCornerDotType: (v: CornerDotType) => void;
  setDotColor: (v: string) => void;
  setDotGradientEnabled: (v: boolean) => void;
  setDotGradientType: (v: "linear" | "radial") => void;
  setDotGradientColor1: (v: string) => void;
  setDotGradientColor2: (v: string) => void;
  setDotGradientRotation: (v: number) => void;
  setBgColor: (v: string) => void;
  setBgTransparent: (v: boolean) => void;
  setCornerSquareColor: (v: string) => void;
  setCornerDotColor: (v: string) => void;
  setUseCustomCornerColors: (v: boolean) => void;
  setLogoFile: (f: File | null) => void;
  setLogoSize: (v: number) => void;
  setLogoMargin: (v: number) => void;
  setHideBackgroundDots: (v: boolean) => void;
  setSize: (v: number) => void;
  setErrorCorrection: (v: ErrorCorrectionLevel) => void;
  setDownloadFormat: (v: DownloadFormat) => void;
  reset: () => void;
}

const initialWifi: WifiData = {
  ssid: "",
  password: "",
  encryption: "WPA",
  hidden: false,
};
const initialVcard: VCardData = {
  firstName: "",
  lastName: "",
  phone: "",
  email: "",
  organization: "",
  title: "",
  url: "",
};
const initialEmail: EmailData = { to: "", subject: "", body: "" };
const initialSms: SmsData = { phone: "", message: "" };

const DEFAULTS = {
  contentType: "url" as ContentType,
  textData: "",
  wifiData: { ...initialWifi },
  vcardData: { ...initialVcard },
  emailData: { ...initialEmail },
  phoneData: "",
  smsData: { ...initialSms },
  dotType: "rounded" as DotType,
  cornerSquareType: "rounded" as CornerSquareType,
  cornerDotType: "rounded" as CornerDotType,
  dotColor: "#000000",
  dotGradientEnabled: false,
  dotGradientType: "linear" as const,
  dotGradientColor1: "#000000",
  dotGradientColor2: "#4338ca",
  dotGradientRotation: 0,
  bgColor: "#FFFFFF",
  bgTransparent: false,
  cornerSquareColor: "#000000",
  cornerDotColor: "#000000",
  useCustomCornerColors: false,
  logoFile: null as File | null,
  logoDataUrl: null as string | null,
  logoError: null as string | null,
  logoSize: 0.4,
  logoMargin: 5,
  hideBackgroundDots: true,
  size: 1000,
  errorCorrection: "Q" as ErrorCorrectionLevel,
  downloadFormat: "png" as DownloadFormat,
};

export const useQrStore = create<QrState>((set) => ({
  ...DEFAULTS,

  setContentType: (t) => set({ contentType: t }),
  setTextData: (v) => set({ textData: v }),
  setWifiData: (v) => set((s) => ({ wifiData: { ...s.wifiData, ...v } })),
  setVcardData: (v) => set((s) => ({ vcardData: { ...s.vcardData, ...v } })),
  setEmailData: (v) => set((s) => ({ emailData: { ...s.emailData, ...v } })),
  setPhoneData: (v) => set({ phoneData: v }),
  setSmsData: (v) => set((s) => ({ smsData: { ...s.smsData, ...v } })),
  setDotType: (v) => set({ dotType: v }),
  setCornerSquareType: (v) => set({ cornerSquareType: v }),
  setCornerDotType: (v) => set({ cornerDotType: v }),
  setDotColor: (v) => set({ dotColor: v }),
  setDotGradientEnabled: (v) => set({ dotGradientEnabled: v }),
  setDotGradientType: (v) => set({ dotGradientType: v }),
  setDotGradientColor1: (v) => set({ dotGradientColor1: v }),
  setDotGradientColor2: (v) => set({ dotGradientColor2: v }),
  setDotGradientRotation: (v) => set({ dotGradientRotation: v }),
  setBgColor: (v) => set({ bgColor: v }),
  setBgTransparent: (v) => set({ bgTransparent: v }),
  setCornerSquareColor: (v) => set({ cornerSquareColor: v }),
  setCornerDotColor: (v) => set({ cornerDotColor: v }),
  setUseCustomCornerColors: (v) => set({ useCustomCornerColors: v }),
  setLogoFile: (f) => {
    if (!f) {
      set({ logoFile: null, logoDataUrl: null, logoError: null });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUri = reader.result as string;
      if (dataUri.length > 700000) {
        set({
          logoFile: null,
          logoDataUrl: null,
          logoError: "Logo image is too large (max ~500 KB). Please use a smaller image.",
        });
        return;
      }
      set({ logoFile: f, logoDataUrl: dataUri, logoError: null });
    };
    reader.readAsDataURL(f);
  },
  setLogoSize: (v) => set({ logoSize: v }),
  setLogoMargin: (v) => set({ logoMargin: v }),
  setHideBackgroundDots: (v) => set({ hideBackgroundDots: v }),
  setSize: (v) => set({ size: v }),
  setErrorCorrection: (v) => set({ errorCorrection: v }),
  setDownloadFormat: (v) => set({ downloadFormat: v }),
  reset: () =>
    set({
      ...DEFAULTS,
      wifiData: { ...initialWifi },
      vcardData: { ...initialVcard },
      emailData: { ...initialEmail },
      smsData: { ...initialSms },
    }),
}));

/**
 * Encodes the current store state into the string payload for the QR code.
 */
export function encodeQrData(state: QrState): string {
  switch (state.contentType) {
    case "url":
    case "text":
      return state.textData;
    case "wifi": {
      const w = state.wifiData;
      return `WIFI:T:${w.encryption};S:${w.ssid};P:${w.password};H:${w.hidden};;`;
    }
    case "vcard": {
      const v = state.vcardData;
      const lines = [
        "BEGIN:VCARD",
        "VERSION:3.0",
        `N:${v.lastName};${v.firstName}`,
        `FN:${[v.firstName, v.lastName].filter(Boolean).join(" ")}`,
      ];
      if (v.phone) lines.push(`TEL:${v.phone}`);
      if (v.email) lines.push(`EMAIL:${v.email}`);
      if (v.organization) lines.push(`ORG:${v.organization}`);
      if (v.title) lines.push(`TITLE:${v.title}`);
      if (v.url) lines.push(`URL:${v.url}`);
      lines.push("END:VCARD");
      return lines.join("\n");
    }
    case "email": {
      const e = state.emailData;
      const params = [];
      if (e.subject) params.push(`subject=${encodeURIComponent(e.subject)}`);
      if (e.body) params.push(`body=${encodeURIComponent(e.body)}`);
      return `mailto:${e.to}${params.length ? `?${params.join("&")}` : ""}`;
    }
    case "phone":
      return `tel:${state.phoneData}`;
    case "sms": {
      const s = state.smsData;
      return `smsto:${s.phone}:${s.message}`;
    }
  }
}

// ── Saved presets ────────────────────────────────────────────────────

const CONTENT_TYPE_VALUES: ContentType[] = [
  "url",
  "text",
  "wifi",
  "vcard",
  "email",
  "phone",
  "sms",
];
const DOT_TYPES: DotType[] = [
  "square",
  "rounded",
  "dots",
  "classy",
  "classy-rounded",
  "extra-rounded",
];
const CORNER_SQUARE_TYPES: CornerSquareType[] = ["square", "rounded", "dot", "extra-rounded"];
const CORNER_DOT_TYPES: CornerDotType[] = ["square", "rounded", "dot"];
const ERROR_CORRECTION_LEVELS: ErrorCorrectionLevel[] = ["L", "M", "Q", "H"];
const DOWNLOAD_FORMATS: DownloadFormat[] = ["png", "svg", "jpeg", "webp"];

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function flag(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function amount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function recordOf<T>(value: unknown): Partial<T> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Partial<T>)
    : undefined;
}

/**
 * The QR state a preset restores. Uploaded logo bytes stay out: a preset
 * payload is capped at 16 KB and a logo data URL can reach ~500 KB, so the
 * logo itself is re-uploaded after loading a style.
 */
export function qrPresetSettings(state: QrState): Record<string, unknown> {
  return {
    contentType: state.contentType,
    textData: state.textData,
    wifiData: state.wifiData,
    vcardData: state.vcardData,
    emailData: state.emailData,
    phoneData: state.phoneData,
    smsData: state.smsData,
    dotType: state.dotType,
    cornerSquareType: state.cornerSquareType,
    cornerDotType: state.cornerDotType,
    dotColor: state.dotColor,
    dotGradientEnabled: state.dotGradientEnabled,
    dotGradientType: state.dotGradientType,
    dotGradientColor1: state.dotGradientColor1,
    dotGradientColor2: state.dotGradientColor2,
    dotGradientRotation: state.dotGradientRotation,
    bgColor: state.bgColor,
    bgTransparent: state.bgTransparent,
    cornerSquareColor: state.cornerSquareColor,
    cornerDotColor: state.cornerDotColor,
    useCustomCornerColors: state.useCustomCornerColors,
    logoSize: state.logoSize,
    logoMargin: state.logoMargin,
    hideBackgroundDots: state.hideBackgroundDots,
    size: state.size,
    errorCorrection: state.errorCorrection,
    downloadFormat: state.downloadFormat,
  };
}

/** Load a saved preset back into the store, keeping the uploaded logo as is. */
export function applyQrPresetSettings(next: Record<string, unknown>): void {
  const state = useQrStore.getState();
  const patch: Partial<QrState> = {};

  const contentType = oneOf(next.contentType, CONTENT_TYPE_VALUES);
  if (contentType) patch.contentType = contentType;
  const textData = text(next.textData);
  if (textData !== undefined) patch.textData = textData;
  const phoneData = text(next.phoneData);
  if (phoneData !== undefined) patch.phoneData = phoneData;

  const wifiData = recordOf<WifiData>(next.wifiData);
  if (wifiData) patch.wifiData = { ...state.wifiData, ...wifiData };
  const vcardData = recordOf<VCardData>(next.vcardData);
  if (vcardData) patch.vcardData = { ...state.vcardData, ...vcardData };
  const emailData = recordOf<EmailData>(next.emailData);
  if (emailData) patch.emailData = { ...state.emailData, ...emailData };
  const smsData = recordOf<SmsData>(next.smsData);
  if (smsData) patch.smsData = { ...state.smsData, ...smsData };

  const dotType = oneOf(next.dotType, DOT_TYPES);
  if (dotType) patch.dotType = dotType;
  const cornerSquareType = oneOf(next.cornerSquareType, CORNER_SQUARE_TYPES);
  if (cornerSquareType) patch.cornerSquareType = cornerSquareType;
  const cornerDotType = oneOf(next.cornerDotType, CORNER_DOT_TYPES);
  if (cornerDotType) patch.cornerDotType = cornerDotType;

  const dotColor = text(next.dotColor);
  if (dotColor !== undefined) patch.dotColor = dotColor;
  const dotGradientType = oneOf(next.dotGradientType, ["linear", "radial"] as const);
  if (dotGradientType) patch.dotGradientType = dotGradientType;
  const dotGradientColor1 = text(next.dotGradientColor1);
  if (dotGradientColor1 !== undefined) patch.dotGradientColor1 = dotGradientColor1;
  const dotGradientColor2 = text(next.dotGradientColor2);
  if (dotGradientColor2 !== undefined) patch.dotGradientColor2 = dotGradientColor2;
  const dotGradientRotation = amount(next.dotGradientRotation);
  if (dotGradientRotation !== undefined) patch.dotGradientRotation = dotGradientRotation;

  const bgColor = text(next.bgColor);
  if (bgColor !== undefined) patch.bgColor = bgColor;
  const cornerSquareColor = text(next.cornerSquareColor);
  if (cornerSquareColor !== undefined) patch.cornerSquareColor = cornerSquareColor;
  const cornerDotColor = text(next.cornerDotColor);
  if (cornerDotColor !== undefined) patch.cornerDotColor = cornerDotColor;

  const dotGradientEnabled = flag(next.dotGradientEnabled);
  if (dotGradientEnabled !== undefined) patch.dotGradientEnabled = dotGradientEnabled;
  const bgTransparent = flag(next.bgTransparent);
  if (bgTransparent !== undefined) patch.bgTransparent = bgTransparent;
  const useCustomCornerColors = flag(next.useCustomCornerColors);
  if (useCustomCornerColors !== undefined) patch.useCustomCornerColors = useCustomCornerColors;
  const hideBackgroundDots = flag(next.hideBackgroundDots);
  if (hideBackgroundDots !== undefined) patch.hideBackgroundDots = hideBackgroundDots;

  const logoSize = amount(next.logoSize);
  if (logoSize !== undefined) patch.logoSize = logoSize;
  const logoMargin = amount(next.logoMargin);
  if (logoMargin !== undefined) patch.logoMargin = logoMargin;
  const size = amount(next.size);
  if (size !== undefined) patch.size = size;

  const errorCorrection = oneOf(next.errorCorrection, ERROR_CORRECTION_LEVELS);
  if (errorCorrection) patch.errorCorrection = errorCorrection;
  const downloadFormat = oneOf(next.downloadFormat, DOWNLOAD_FORMATS);
  if (downloadFormat) patch.downloadFormat = downloadFormat;

  useQrStore.setState(patch);
}
