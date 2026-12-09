import { ANALYTICS_EVENTS, TOOL_SETTING_LIMITS, type TranslationKeys } from "@snapotter/shared";
import {
  Contact,
  Download,
  Globe,
  ImagePlus,
  Mail,
  MessageSquare,
  Phone,
  Type,
  Wifi,
  X,
} from "lucide-react";
import QRCodeStyling from "qr-code-styling";
import { useCallback, useRef } from "react";
import { CollapsibleSection } from "@/components/common/collapsible-section";
import { useTranslation } from "@/contexts/i18n-context";
import { track } from "@/lib/analytics";
import {
  type ContentType,
  type CornerDotType,
  type CornerSquareType,
  type DotType,
  type DownloadFormat,
  encodeQrData,
  useQrStore,
} from "@/stores/qr-store";

type QrKey = keyof TranslationKeys["toolSettings"]["qr-generate"];

// ── Content type tab definitions ─────────────────────────────────────

// Each content type id doubles as its label key under toolSettings["qr-generate"].
const CONTENT_TYPES: {
  id: ContentType & QrKey;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "url", icon: Globe },
  { id: "text", icon: Type },
  { id: "wifi", icon: Wifi },
  { id: "vcard", icon: Contact },
  { id: "email", icon: Mail },
  { id: "phone", icon: Phone },
  { id: "sms", icon: MessageSquare },
];

// ── Style option definitions ─────────────────────────────────────────

const DOT_TYPES: { value: DotType; labelKey: QrKey }[] = [
  { value: "square", labelKey: "styleSquare" },
  { value: "rounded", labelKey: "styleRounded" },
  { value: "dots", labelKey: "styleDots" },
  { value: "classy", labelKey: "styleClassy" },
  { value: "classy-rounded", labelKey: "styleClassyRounded" },
  { value: "extra-rounded", labelKey: "styleExtraRounded" },
];

const CORNER_SQUARE_TYPES: { value: CornerSquareType; labelKey: QrKey }[] = [
  { value: "square", labelKey: "styleSquare" },
  { value: "rounded", labelKey: "styleRounded" },
  { value: "dot", labelKey: "styleDot" },
  { value: "extra-rounded", labelKey: "styleExtraRounded" },
];

const CORNER_DOT_TYPES: { value: CornerDotType; labelKey: QrKey }[] = [
  { value: "square", labelKey: "styleSquare" },
  { value: "rounded", labelKey: "styleRounded" },
  { value: "dot", labelKey: "styleDot" },
];

const DOWNLOAD_FORMATS: { value: DownloadFormat; label: string; descKey: QrKey }[] = [
  { value: "png", label: "PNG", descKey: "formatDescPng" },
  { value: "svg", label: "SVG", descKey: "formatDescSvg" },
  { value: "jpeg", label: "JPEG", descKey: "formatDescJpeg" },
  { value: "webp", label: "WebP", descKey: "formatDescWebp" },
];

// ── Data entry forms per content type ────────────────────────────────

const INPUT_CLASS =
  "w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground";
const TEXTAREA_CLASS = `${INPUT_CLASS} resize-none`;

function UrlForm() {
  const { t } = useTranslation();
  const { textData, setTextData } = useQrStore();
  return (
    <div>
      <label htmlFor="qr-url" className="text-xs text-muted-foreground">
        URL
      </label>
      <input
        id="qr-url"
        type="url"
        value={textData}
        onChange={(e) => setTextData(e.target.value)}
        placeholder={t.toolSettings["qr-generate"].httpsExampleCom}
        className={INPUT_CLASS}
        data-testid="qr-input-url"
      />
    </div>
  );
}

function TextForm() {
  const { t } = useTranslation();
  const { textData, setTextData } = useQrStore();
  return (
    <div>
      <label htmlFor="qr-text" className="text-xs text-muted-foreground">
        {t.toolSettings["qr-generate"].text}
      </label>
      <textarea
        id="qr-text"
        value={textData}
        onChange={(e) => setTextData(e.target.value)}
        placeholder={t.toolSettings["qr-generate"].enterAnyText}
        rows={3}
        className={TEXTAREA_CLASS}
        data-testid="qr-input-text"
      />
    </div>
  );
}

function WifiForm() {
  const { t } = useTranslation();
  const { wifiData, setWifiData } = useQrStore();
  return (
    <div className="space-y-2">
      <div>
        <label htmlFor="qr-wifi-ssid" className="text-xs text-muted-foreground">
          {t.toolSettings["qr-generate"].networkNameSsid}
        </label>
        <input
          id="qr-wifi-ssid"
          type="text"
          value={wifiData.ssid}
          onChange={(e) => setWifiData({ ssid: e.target.value })}
          placeholder="MyNetwork"
          className={INPUT_CLASS}
        />
      </div>
      <div>
        <label htmlFor="qr-wifi-password" className="text-xs text-muted-foreground">
          {t.toolSettings["qr-generate"].password}
        </label>
        <input
          id="qr-wifi-password"
          type="text"
          value={wifiData.password}
          onChange={(e) => setWifiData({ password: e.target.value })}
          placeholder={t.toolSettings["qr-generate"].password}
          className={INPUT_CLASS}
        />
      </div>
      <div>
        <label htmlFor="qr-wifi-encryption" className="text-xs text-muted-foreground">
          {t.toolSettings["qr-generate"].encryption}
        </label>
        <select
          id="qr-wifi-encryption"
          value={wifiData.encryption}
          onChange={(e) => setWifiData({ encryption: e.target.value as "WPA" | "WEP" | "nopass" })}
          className={INPUT_CLASS}
        >
          <option value="WPA">WPA / WPA2</option>
          <option value="WEP">WEP</option>
          <option value="nopass">{t.toolSettings["qr-generate"].none}</option>
        </select>
      </div>
      <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
        <input
          type="checkbox"
          checked={wifiData.hidden}
          onChange={(e) => setWifiData({ hidden: e.target.checked })}
          className="rounded border-border"
        />
        {t.toolSettings["qr-generate"].hiddenNetwork}
      </label>
    </div>
  );
}

function VCardForm() {
  const { t } = useTranslation();
  const qt = t.toolSettings["qr-generate"];
  const { vcardData, setVcardData } = useQrStore();
  const field = (label: string, key: keyof typeof vcardData, placeholder: string) => (
    <div key={key}>
      <label htmlFor={`qr-vcard-${key}`} className="text-xs text-muted-foreground">
        {label}
      </label>
      <input
        id={`qr-vcard-${key}`}
        type="text"
        value={vcardData[key]}
        onChange={(e) => setVcardData({ [key]: e.target.value })}
        placeholder={placeholder}
        className={INPUT_CLASS}
      />
    </div>
  );
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <div className="flex-1">
          {field(qt.vcardFirstName, "firstName", qt.vcardFirstNamePlaceholder)}
        </div>
        <div className="flex-1">
          {field(qt.vcardLastName, "lastName", qt.vcardLastNamePlaceholder)}
        </div>
      </div>
      {field(qt.phone, "phone", "+1 234 567 890")}
      {field(qt.email, "email", "john@example.com")}
      {field(qt.vcardOrganization, "organization", qt.vcardOrganizationPlaceholder)}
      {field(qt.vcardJobTitle, "title", qt.vcardJobTitlePlaceholder)}
      {field(qt.vcardWebsite, "url", qt.httpsExampleCom)}
    </div>
  );
}

function EmailForm() {
  const { t } = useTranslation();
  const { emailData, setEmailData } = useQrStore();
  return (
    <div className="space-y-2">
      <div>
        <label htmlFor="qr-email-to" className="text-xs text-muted-foreground">
          {t.toolSettings["qr-generate"].to}
        </label>
        <input
          id="qr-email-to"
          type="email"
          value={emailData.to}
          onChange={(e) => setEmailData({ to: e.target.value })}
          placeholder={t.toolSettings["qr-generate"].recipientExampleCom}
          className={INPUT_CLASS}
        />
      </div>
      <div>
        <label htmlFor="qr-email-subject" className="text-xs text-muted-foreground">
          {t.toolSettings["qr-generate"].subject}
        </label>
        <input
          id="qr-email-subject"
          type="text"
          value={emailData.subject}
          onChange={(e) => setEmailData({ subject: e.target.value })}
          placeholder={t.toolSettings["qr-generate"].subjectLine}
          className={INPUT_CLASS}
        />
      </div>
      <div>
        <label htmlFor="qr-email-body" className="text-xs text-muted-foreground">
          {t.toolSettings["qr-generate"].body}
        </label>
        <textarea
          id="qr-email-body"
          value={emailData.body}
          onChange={(e) => setEmailData({ body: e.target.value })}
          placeholder={t.toolSettings["qr-generate"].emailBody}
          rows={2}
          className={TEXTAREA_CLASS}
        />
      </div>
    </div>
  );
}

function PhoneForm() {
  const { t } = useTranslation();
  const { phoneData, setPhoneData } = useQrStore();
  return (
    <div>
      <label htmlFor="qr-phone" className="text-xs text-muted-foreground">
        {t.toolSettings["qr-generate"].phoneNumber}
      </label>
      <input
        id="qr-phone"
        type="tel"
        value={phoneData}
        onChange={(e) => setPhoneData(e.target.value)}
        placeholder="+1 234 567 890"
        className={INPUT_CLASS}
      />
    </div>
  );
}

function SmsForm() {
  const { t } = useTranslation();
  const { smsData, setSmsData } = useQrStore();
  return (
    <div className="space-y-2">
      <div>
        <label htmlFor="qr-sms-phone" className="text-xs text-muted-foreground">
          {t.toolSettings["qr-generate"].phoneNumber}
        </label>
        <input
          id="qr-sms-phone"
          type="tel"
          value={smsData.phone}
          onChange={(e) => setSmsData({ phone: e.target.value })}
          placeholder="+1 234 567 890"
          className={INPUT_CLASS}
        />
      </div>
      <div>
        <label htmlFor="qr-sms-message" className="text-xs text-muted-foreground">
          {t.toolSettings["qr-generate"].message}
        </label>
        <textarea
          id="qr-sms-message"
          value={smsData.message}
          onChange={(e) => setSmsData({ message: e.target.value })}
          placeholder={t.toolSettings["qr-generate"].yourMessage}
          rows={2}
          className={TEXTAREA_CLASS}
        />
      </div>
    </div>
  );
}

const FORM_MAP: Record<ContentType, React.ComponentType> = {
  url: UrlForm,
  text: TextForm,
  wifi: WifiForm,
  vcard: VCardForm,
  email: EmailForm,
  phone: PhoneForm,
  sms: SmsForm,
};

// ── Pill button helpers ──────────────────────────────────────────────

function PillButton({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-[10px] py-1.5 rounded transition-colors ${
        selected
          ? "bg-primary text-primary-foreground"
          : "bg-muted text-muted-foreground hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

// ── Main settings component ──────────────────────────────────────────

export function QrGenerateSettings() {
  const { t } = useTranslation();
  const store = useQrStore();
  const logoInputRef = useRef<HTMLInputElement>(null);

  const hasData = !!encodeQrData(store);

  const handleDownload = useCallback(() => {
    const data = encodeQrData(store);
    if (!data) return;

    track(ANALYTICS_EVENTS.TOOL_STARTED, {
      tool_id: "qr-generate",
      is_batch: false,
      file_count: 1,
    });

    const qr = new QRCodeStyling({
      width: store.size,
      height: store.size,
      data,
      margin: 8,
      qrOptions: { errorCorrectionLevel: store.errorCorrection },
      dotsOptions: {
        type: store.dotType,
        ...(store.dotGradientEnabled
          ? {
              gradient: {
                type: store.dotGradientType,
                rotation: store.dotGradientRotation * (Math.PI / 180),
                colorStops: [
                  { offset: 0, color: store.dotGradientColor1 },
                  { offset: 1, color: store.dotGradientColor2 },
                ],
              },
            }
          : { color: store.dotColor }),
      },
      cornersSquareOptions: {
        type: store.cornerSquareType,
        color: store.useCustomCornerColors ? store.cornerSquareColor : undefined,
      },
      cornersDotOptions: {
        type: store.cornerDotType,
        color: store.useCustomCornerColors ? store.cornerDotColor : undefined,
      },
      backgroundOptions: store.bgTransparent ? { color: "transparent" } : { color: store.bgColor },
      image: store.logoDataUrl || "",
      imageOptions: {
        hideBackgroundDots: store.hideBackgroundDots,
        imageSize: store.logoSize,
        margin: store.logoMargin,
      },
    } as never);

    qr.download({
      name: "qrcode",
      extension: store.downloadFormat,
    });
    track(ANALYTICS_EVENTS.RESULT_DOWNLOADED, { tool_id: "qr-generate" });
  }, [store]);

  const handleLogoUpload = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      store.setLogoFile(file ?? null);
    },
    [store],
  );

  const ContentForm = FORM_MAP[store.contentType];

  return (
    <div className="space-y-4">
      {/* ── Content type tabs ── */}
      <div className="flex flex-wrap gap-1">
        {CONTENT_TYPES.map(({ id, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => store.setContentType(id)}
            className={`flex items-center gap-1 px-2 py-1 rounded text-xs transition-colors ${
              store.contentType === id
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon className="h-3 w-3" />
            {t.toolSettings["qr-generate"][id]}
          </button>
        ))}
      </div>

      {/* ── Data entry form ── */}
      <ContentForm />

      {/* ── Style section ── */}
      <CollapsibleSection title={t.toolSettings["qr-generate"].style} defaultOpen>
        <div className="space-y-3">
          <div>
            <span className="text-xs text-muted-foreground mb-1.5 block">
              {t.toolSettings["qr-generate"].dotPattern}
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {DOT_TYPES.map(({ value, labelKey }) => (
                <PillButton
                  key={value}
                  selected={store.dotType === value}
                  onClick={() => store.setDotType(value)}
                >
                  {t.toolSettings["qr-generate"][labelKey]}
                </PillButton>
              ))}
            </div>
          </div>
          <div>
            <span className="text-xs text-muted-foreground mb-1.5 block">
              {t.toolSettings["qr-generate"].cornerSquare}
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {CORNER_SQUARE_TYPES.map(({ value, labelKey }) => (
                <PillButton
                  key={value}
                  selected={store.cornerSquareType === value}
                  onClick={() => store.setCornerSquareType(value)}
                >
                  {t.toolSettings["qr-generate"][labelKey]}
                </PillButton>
              ))}
            </div>
          </div>
          <div>
            <span className="text-xs text-muted-foreground mb-1.5 block">
              {t.toolSettings["qr-generate"].cornerDot}
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {CORNER_DOT_TYPES.map(({ value, labelKey }) => (
                <PillButton
                  key={value}
                  selected={store.cornerDotType === value}
                  onClick={() => store.setCornerDotType(value)}
                >
                  {t.toolSettings["qr-generate"][labelKey]}
                </PillButton>
              ))}
            </div>
          </div>
        </div>
      </CollapsibleSection>

      {/* ── Colors section ── */}
      <CollapsibleSection title={t.toolSettings["qr-generate"].colors}>
        <div className="space-y-3">
          <div>
            <span className="text-xs text-muted-foreground">
              {t.toolSettings["qr-generate"].dotColor}
            </span>
            <div className="flex items-center gap-2 mt-0.5">
              <input
                type="color"
                value={store.dotColor}
                onChange={(e) => store.setDotColor(e.target.value)}
                className="w-8 h-8 rounded border border-border shrink-0"
                disabled={store.dotGradientEnabled}
              />
              <input
                type="text"
                value={store.dotColor}
                onChange={(e) => store.setDotColor(e.target.value)}
                className="flex-1 px-2 py-1 rounded border border-border bg-background text-xs text-foreground font-mono"
                disabled={store.dotGradientEnabled}
              />
            </div>
          </div>

          {/* Gradient toggle */}
          <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={store.dotGradientEnabled}
              onChange={(e) => store.setDotGradientEnabled(e.target.checked)}
              className="rounded border-border"
            />
            {t.toolSettings["qr-generate"].useGradient}
          </label>

          {store.dotGradientEnabled && (
            <div className="space-y-2 ps-2 border-s-2 border-primary/20 ms-1">
              <div className="flex gap-2">
                <div className="flex-1">
                  <label htmlFor="qr-gradient-from" className="text-[10px] text-muted-foreground">
                    {t.toolSettings["qr-generate"].from}
                  </label>
                  <input
                    id="qr-gradient-from"
                    type="color"
                    value={store.dotGradientColor1}
                    onChange={(e) => store.setDotGradientColor1(e.target.value)}
                    className="w-full h-7 rounded border border-border"
                  />
                </div>
                <div className="flex-1">
                  <label htmlFor="qr-gradient-to" className="text-[10px] text-muted-foreground">
                    {t.toolSettings["qr-generate"].to}
                  </label>
                  <input
                    id="qr-gradient-to"
                    type="color"
                    value={store.dotGradientColor2}
                    onChange={(e) => store.setDotGradientColor2(e.target.value)}
                    className="w-full h-7 rounded border border-border"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <PillButton
                  selected={store.dotGradientType === "linear"}
                  onClick={() => store.setDotGradientType("linear")}
                >
                  {t.toolSettings["qr-generate"].linear}
                </PillButton>
                <PillButton
                  selected={store.dotGradientType === "radial"}
                  onClick={() => store.setDotGradientType("radial")}
                >
                  {t.toolSettings["qr-generate"].radial}
                </PillButton>
              </div>
              {store.dotGradientType === "linear" && (
                <div>
                  <div className="flex justify-between items-center">
                    <label
                      htmlFor="qr-gradient-rotation"
                      className="text-[10px] text-muted-foreground"
                    >
                      {t.toolSettings["qr-generate"].rotation}
                    </label>
                    <span className="text-[10px] font-mono text-foreground">
                      {store.dotGradientRotation}&deg;
                    </span>
                  </div>
                  <input
                    id="qr-gradient-rotation"
                    type="range"
                    min={0}
                    max={360}
                    step={15}
                    value={store.dotGradientRotation}
                    onChange={(e) => store.setDotGradientRotation(Number(e.target.value))}
                    className="w-full mt-0.5"
                  />
                </div>
              )}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">
                {t.toolSettings["qr-generate"].background}
              </span>
              <label className="flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={store.bgTransparent}
                  onChange={(e) => store.setBgTransparent(e.target.checked)}
                  className="rounded border-border"
                />
                {t.toolSettings["qr-generate"].transparent}
              </label>
            </div>
            {!store.bgTransparent && (
              <div className="flex items-center gap-2 mt-0.5">
                <input
                  type="color"
                  value={store.bgColor}
                  onChange={(e) => store.setBgColor(e.target.value)}
                  className="w-8 h-8 rounded border border-border shrink-0"
                />
                <input
                  type="text"
                  value={store.bgColor}
                  onChange={(e) => store.setBgColor(e.target.value)}
                  className="flex-1 px-2 py-1 rounded border border-border bg-background text-xs text-foreground font-mono"
                />
              </div>
            )}
          </div>

          {/* Custom corner colors */}
          <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={store.useCustomCornerColors}
              onChange={(e) => store.setUseCustomCornerColors(e.target.checked)}
              className="rounded border-border"
            />
            {t.toolSettings["qr-generate"].customCornerColors}
          </label>

          {store.useCustomCornerColors && (
            <div className="flex gap-2">
              <div className="flex-1">
                <label
                  htmlFor="qr-corner-square-color"
                  className="text-[10px] text-muted-foreground"
                >
                  {t.toolSettings["qr-generate"].cornerSquare}
                </label>
                <input
                  id="qr-corner-square-color"
                  type="color"
                  value={store.cornerSquareColor}
                  onChange={(e) => store.setCornerSquareColor(e.target.value)}
                  className="w-full h-7 rounded border border-border"
                />
              </div>
              <div className="flex-1">
                <label htmlFor="qr-corner-dot-color" className="text-[10px] text-muted-foreground">
                  {t.toolSettings["qr-generate"].cornerDot}
                </label>
                <input
                  id="qr-corner-dot-color"
                  type="color"
                  value={store.cornerDotColor}
                  onChange={(e) => store.setCornerDotColor(e.target.value)}
                  className="w-full h-7 rounded border border-border"
                />
              </div>
            </div>
          )}
        </div>
      </CollapsibleSection>

      {/* ── Logo section ── */}
      <CollapsibleSection title={t.toolSettings["qr-generate"].logo}>
        <div className="space-y-3">
          <input
            ref={logoInputRef}
            type="file"
            accept="image/png,image/jpeg"
            onChange={handleLogoUpload}
            className="hidden"
          />
          {store.logoError && <p className="text-xs text-destructive-ink">{store.logoError}</p>}
          {store.logoDataUrl ? (
            <div className="flex items-center gap-2">
              <img
                src={store.logoDataUrl}
                alt={t.toolSettings["qr-generate"].logo}
                className="w-10 h-10 rounded border border-border object-contain"
              />
              <span className="flex-1 text-xs text-foreground truncate">
                {store.logoFile?.name}
              </span>
              <button
                type="button"
                onClick={() => store.setLogoFile(null)}
                className="p-1 rounded hover:bg-muted"
              >
                <X className="h-3 w-3 text-muted-foreground" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => logoInputRef.current?.click()}
              className="w-full py-3 rounded-lg border-2 border-dashed border-border text-xs text-muted-foreground hover:border-primary/40 hover:text-foreground transition-colors flex items-center justify-center gap-2"
            >
              <ImagePlus className="h-4 w-4" />
              {t.toolSettings["qr-generate"].addLogoImage}
            </button>
          )}

          {store.logoDataUrl && (
            <>
              <div>
                <div className="flex justify-between items-center">
                  <label htmlFor="qr-logo-size" className="text-xs text-muted-foreground">
                    {t.toolSettings["qr-generate"].logoSize}
                  </label>
                  <span className="text-xs font-mono text-foreground">
                    {Math.round(store.logoSize * 100)}%
                  </span>
                </div>
                <input
                  id="qr-logo-size"
                  type="range"
                  min={0.1}
                  max={0.5}
                  step={0.05}
                  value={store.logoSize}
                  onChange={(e) => store.setLogoSize(Number(e.target.value))}
                  className="w-full mt-0.5"
                />
              </div>
              <div>
                <div className="flex justify-between items-center">
                  <label htmlFor="qr-logo-margin" className="text-xs text-muted-foreground">
                    {t.toolSettings["qr-generate"].logoMargin}
                  </label>
                  <span className="text-xs font-mono text-foreground">{store.logoMargin}px</span>
                </div>
                <input
                  id="qr-logo-margin"
                  type="range"
                  min={0}
                  max={20}
                  step={1}
                  value={store.logoMargin}
                  onChange={(e) => store.setLogoMargin(Number(e.target.value))}
                  className="w-full mt-0.5"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={store.hideBackgroundDots}
                  onChange={(e) => store.setHideBackgroundDots(e.target.checked)}
                  className="rounded border-border"
                />
                {t.toolSettings["qr-generate"].cleanAreaBehindLogo}
              </label>
            </>
          )}
        </div>
      </CollapsibleSection>

      {/* ── Download section ── */}
      <CollapsibleSection title={t.common.download} defaultOpen>
        <div className="space-y-3">
          <div>
            <span className="text-xs text-muted-foreground mb-1.5 block">
              {t.toolSettings["qr-generate"].format}
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {DOWNLOAD_FORMATS.map(({ value, label, descKey }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => store.setDownloadFormat(value)}
                  className={`text-start px-2 py-1.5 rounded transition-colors ${
                    store.downloadFormat === value
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span className="text-xs font-medium">{label}</span>
                  <span
                    className={`block text-[10px] ${
                      store.downloadFormat === value
                        ? "text-primary-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    {t.toolSettings["qr-generate"][descKey]}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex justify-between items-center">
              <label htmlFor="qr-size" className="text-xs text-muted-foreground">
                {t.toolSettings["qr-generate"].size}
              </label>
              <span className="text-xs font-mono text-foreground">{store.size}px</span>
            </div>
            <input
              id="qr-size"
              type="range"
              min={200}
              max={TOOL_SETTING_LIMITS["qr-generate"].size}
              step={100}
              value={store.size}
              onChange={(e) => store.setSize(Number(e.target.value))}
              className="w-full mt-0.5"
            />
          </div>

          <div>
            <label htmlFor="qr-error-correction" className="text-xs text-muted-foreground">
              {t.toolSettings["qr-generate"].errorCorrection}
            </label>
            <select
              id="qr-error-correction"
              value={store.errorCorrection}
              onChange={(e) => store.setErrorCorrection(e.target.value as "L" | "M" | "Q" | "H")}
              className={INPUT_CLASS}
            >
              <option value="L">{t.toolSettings["qr-generate"].low7MaxDensity}</option>
              <option value="M">{t.toolSettings["qr-generate"].medium15GeneralUse}</option>
              <option value="Q">{t.toolSettings["qr-generate"].quartile25WithSmallLogo}</option>
              <option value="H">{t.toolSettings["qr-generate"].high30WithLargeLogo}</option>
            </select>
          </div>

          <button
            type="button"
            data-testid="qr-generate-download"
            onClick={handleDownload}
            disabled={!hasData}
            className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            <Download className="h-4 w-4" />
            {t.toolSettings["qr-generate"].download}
          </button>
        </div>
      </CollapsibleSection>
    </div>
  );
}
