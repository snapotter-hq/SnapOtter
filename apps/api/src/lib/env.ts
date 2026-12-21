import { isIP } from "node:net";
import { availableParallelism } from "node:os";
import {
  FEATURE_BUNDLES,
  isValidRoleName,
  normalizeRoleName,
  SUPPORTED_LOCALES,
  TOOLS,
} from "@snapotter/shared";
import { z } from "zod";
import { DEFAULT_TRUST_PROXY, parseTrustProxy } from "./trust-proxy.js";

// Operators type these by hand, so trim, casing, and `_` versus `-` are
// normalised before matching. A supported code keeps its canonical spelling
// (`zh_TW` becomes `zh-TW`). A near-miss such as `en-US` matches no supported
// code and falls back like any typo (#4265).
function normalizeLocaleCode(value: string): string {
  return value.trim().replace(/_/g, "-").toLowerCase();
}

let supportedLocalesByNormalizedCode: ReadonlyMap<string, string> | undefined;

function supportedLocaleMap(): ReadonlyMap<string, string> {
  supportedLocalesByNormalizedCode ??= new Map(
    SUPPORTED_LOCALES.map((locale) => [normalizeLocaleCode(locale.code), locale.code]),
  );
  return supportedLocalesByNormalizedCode;
}

export type ResolvedDefaultLocale = { locale: string; unsupported: boolean };

export type ParsedDisabledTools = { ids: string[]; unknown: string[] };

let knownToolIds: ReadonlySet<string> | undefined;

/**
 * Split DISABLED_TOOLS into the ids of tools that exist. The value is a
 * comma-separated list; surrounding whitespace, blanks, and repeated ids are
 * dropped. Ids that name no tool in the canonical TOOLS registry go to
 * `unknown` instead of failing the boot: a typo, or an id an upgrade removed,
 * must not stop the server. TOOLS includes the generated conversion and
 * compress presets, so a preset id is accepted as well as its base tool.
 */
export function parseDisabledToolsEnv(raw: string): ParsedDisabledTools {
  knownToolIds ??= new Set(TOOLS.map((tool) => tool.id));
  const ids: string[] = [];
  const unknown: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw.split(",")) {
    const id = entry.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (knownToolIds.has(id)) ids.push(id);
    else unknown.push(id);
  }
  return { ids, unknown };
}

/**
 * Parse AI_PRELOAD_BUNDLES for both the boot preload and the `features:preload`
 * CLI. Empty disables it, "all" selects every bundle, and anything else is a
 * comma-separated list of ids. An unknown id throws, so a typo fails loudly
 * instead of quietly installing nothing (#1048).
 */
export function parsePreloadBundleIds(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.toLowerCase() === "all") return Object.keys(FEATURE_BUNDLES);
  const ids = trimmed.split(",").map((id) => id.trim());
  const unknown = ids.filter((id) => !FEATURE_BUNDLES[id]);
  if (unknown.length > 0) {
    const listed = unknown.map((id) => (id === "" ? '""' : `"${id}"`)).join(", ");
    throw new Error(
      `AI_PRELOAD_BUNDLES names unknown bundle id(s) ${listed}; use "all" or a comma-separated list from: ${Object.keys(FEATURE_BUNDLES).join(", ")}`,
    );
  }
  return [...new Set(ids)];
}

/**
 * The supported locale code for a configured DEFAULT_LOCALE (#4265). A blank
 * value counts as unset, and an unknown or misspelled value falls back to `en`
 * with `unsupported` set so the boot can warn. The interface language is
 * cosmetic, so an unsupported value must not stop the server.
 */
export function resolveDefaultLocale(raw: string): ResolvedDefaultLocale {
  const normalized = normalizeLocaleCode(raw);
  if (!normalized) return { locale: "en", unsupported: false };
  const locale = supportedLocaleMap().get(normalized);
  return locale ? { locale, unsupported: false } : { locale: "en", unsupported: true };
}

/**
 * Whether a URL is https, read from the parsed scheme rather than a string
 * prefix, which an uppercase "HTTPS://" slips past (#1775). False for a value
 * that doesn't parse.
 */
export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value.trim()).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Whether a URL parses with an http: or https: scheme and a non-empty host.
 * A scheme-less value with a port ("keycloak.lan:8080/realms/x") parses with
 * protocol "keycloak.lan:" and an empty host, so both checks are needed (#1912, #2869).
 */
function isHttpOrHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return (url.protocol === "http:" || url.protocol === "https:") && url.host.length > 0;
  } catch {
    return false;
  }
}

function isLoopbackHostname(hostname: string): boolean {
  let cleaned = hostname.trim().toLowerCase();
  if (cleaned.startsWith("[") && cleaned.endsWith("]")) {
    cleaned = cleaned.slice(1, -1);
  }
  if (cleaned === "localhost" || cleaned === "::1") return true;
  if (isIP(cleaned) === 4 && cleaned.startsWith("127.")) return true;
  return false;
}

/**
 * Canonicalise EXTERNAL_URL to `${url.protocol}//${url.host}${url.pathname}`
 * with trailing slashes stripped when it is an http(s) URL with no credentials,
 * query string, or fragment (#1876). Scheme and host are lowercased (IDN hosts
 * punycoded), default ports (:80, :443) are dropped, and backslashes and dot
 * segments in the path are resolved, while the path's case is preserved so
 * BASE_PATH matching does not change. Anything else keeps its trimmed,
 * slash-stripped form so the SSO boot check still rejects it with its own
 * message.
 */
function normalizeExternalUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  try {
    const url = new URL(trimmed);
    if (
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password &&
      !/[?#]/.test(trimmed)
    ) {
      return `${url.protocol}//${url.host}${url.pathname}`.replace(/\/+$/, "");
    }
  } catch {
    // Keep the trimmed form so the SSO boot check still rejects it.
  }
  return trimmed;
}

// Lowercase only, so one instance never shows up in analytics under two spellings.
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// A timestamp an operator can read back without guessing which timezone it
// meant. Date.parse alone accepts "2026" and other ambiguous shapes.
const ISO_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

function isIsoTimestamp(value: string): boolean {
  return ISO_TIMESTAMP.test(value) && Number.isFinite(Date.parse(value));
}

const validatedEnvSchema = z
  .object({
    PORT: z.coerce.number().default(1349),
    // The address the API binds. Containers keep 0.0.0.0 so published ports
    // work. Outside a container, or in one on the host network, the API shares
    // the machine's network, and 127.0.0.1 keeps it off the LAN. Anything but
    // an IP stops the boot, so an empty or mistyped value never quietly widens
    // the bind to 0.0.0.0. tcsh sets HOST to the machine name, so the message
    // shows the value it got.
    HOST: z
      .string()
      .default("0.0.0.0")
      .refine(
        (value) => isIP(value) !== 0,
        (value) => ({
          message: `HOST must be an IP address such as 0.0.0.0 or 127.0.0.1, not '${value}'. If you never set HOST, unset it (tcsh sets it to the machine name).`,
        }),
      ),
    // Lets a provisioning tool pick the instance id before first boot, so its
    // records match the instance's events. Used only while the settings row
    // doesn't exist; see lib/instance-id.ts.
    SNAPOTTER_INSTANCE_ID: z
      .string()
      .default("")
      .refine((value) => value === "" || UUID_V4.test(value), {
        message: "SNAPOTTER_INSTANCE_ID must be a lowercase UUIDv4",
      }),
    // "off" starts a new instance with analytics switched off, for any
    // deployment that wants opt-in. It only seeds a missing setting, so an
    // admin's later choice always stands.
    SNAPOTTER_ANALYTICS_DEFAULT: z.enum(["on", "off"]).default("on"),
    // Desktop app only. The shell sets both on every launch; see
    // lib/desktop-mode.ts.
    SNAPOTTER_DESKTOP: z.enum(["0", "1"]).default("0"),
    SNAPOTTER_DESKTOP_TOKEN: z.string().default(""),
    BASE_PATH: z
      .string()
      .default("")
      .transform((value) => value.replace(/\/$/, ""))
      .refine((value) => /^(\/[a-zA-Z0-9_-]+)*$/.test(value), {
        message:
          "BASE_PATH must be empty, /, or a path such as /snapotter (letters, digits, - and _)",
      })
      // Unprefixed requests stay routable (health checks, stripping proxies), so
      // a prefix that is also an app path would strip /api/v1/health itself.
      .refine((value) => !/^\/(api|assets)(\/|$)/.test(value), {
        message: "BASE_PATH cannot start with /api or /assets; those are SnapOtter's own paths",
      }),
    // true requires a login; false runs every request as the anonymous user;
    // optional lets anyone use the app as that anonymous user while a visible
    // sign-in entry still reaches an admin account (#132); sso disables local
    // password sign-in and sends the login page straight to the identity
    // provider (#781).
    AUTH_ENABLED: z.enum(["true", "false", "optional", "sso"]).default("true"),
    // The role the synthetic anonymous user gets while AUTH_ENABLED=false, and
    // while nobody is signed in on an AUTH_ENABLED=optional instance. The
    // default keeps every existing no-login install on admin; a restricted role
    // lets a public instance run tools without handing out instance settings or
    // a shared file library (#778). Blank counts as unset.
    ANONYMOUS_ROLE: z
      .string()
      .default("admin")
      .transform((value) => normalizeRoleName(value) || "admin")
      .refine(isValidRoleName, {
        message:
          "ANONYMOUS_ROLE must be a role name (2-30 lowercase letters, digits, hyphens, or underscores)",
      })
      .refine((value) => value !== "disabled" && !value.startsWith("disabled:"), {
        message: "ANONYMOUS_ROLE cannot name a disabled role",
      }),
    DEFAULT_USERNAME: z.string().default("admin"),
    DEFAULT_PASSWORD: z.string().default("admin"),
    SKIP_MUST_CHANGE_PASSWORD: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    STORAGE_MODE: z.enum(["local", "s3"]).default("local"),
    S3_BUCKET: z.string().default(""),
    S3_REGION: z.string().default("us-east-1"),
    S3_ENDPOINT: z.string().default(""),
    S3_ACCESS_KEY_ID: z.string().default(""),
    S3_SECRET_ACCESS_KEY: z.string().default(""),
    S3_FORCE_PATH_STYLE: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    S3_PREFIX: z.string().default(""),
    WEBDAV_SOURCE_URL: z.string().trim().default(""),
    WEBDAV_SOURCE_USERNAME: z.string().default(""),
    WEBDAV_SOURCE_PASSWORD: z.string().default(""),
    WEBDAV_SOURCE_NAME: z
      .string()
      .trim()
      .default("Nextcloud / WebDAV")
      .transform((v) => v || "Nextcloud / WebDAV"),
    S3_SOURCE_BUCKET: z.string().trim().default(""),
    S3_SOURCE_REGION: z
      .string()
      .trim()
      .default("us-east-1")
      .transform((v) => v || "us-east-1"),
    S3_SOURCE_ENDPOINT: z.string().trim().default(""),
    S3_SOURCE_ACCESS_KEY_ID: z.string().default(""),
    S3_SOURCE_SECRET_ACCESS_KEY: z.string().default(""),
    S3_SOURCE_FORCE_PATH_STYLE: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    S3_SOURCE_PREFIX: z.string().trim().default(""),
    S3_SOURCE_NAME: z
      .string()
      .trim()
      .default("S3")
      .transform((v) => v || "S3"),
    SNAPOTTER_LICENSE_KEY: z.string().default(""),
    FILE_MAX_AGE_HOURS: z.coerce.number().default(72),
    CLEANUP_INTERVAL_MINUTES: z.coerce.number().default(60),
    // How old a library blob with no user_files row must be before the orphan
    // sweep may delete it. The default covers an in-flight upload between the
    // blob write and the row insert. 0 disables the sweep.
    LIBRARY_ORPHAN_SWEEP_GRACE_HOURS: z.coerce.number().default(24),
    // Log the orphan sweep's candidates without deleting them.
    LIBRARY_ORPHAN_SWEEP_DRY_RUN: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    // These two defaults apply only to source and dev runs. docker/Dockerfile and
    // the published Compose files set both to 0 (unlimited), which is what the
    // image ships. apps/docs/guide/configuration.md states both values, so change
    // the docs too if either side moves.
    MAX_UPLOAD_SIZE_MB: z.coerce.number().default(100),
    MAX_BATCH_SIZE: z.coerce.number().default(100),
    // Most URLs one fetch-urls request may import. 0 = unlimited.
    MAX_URLS_PER_REQUEST: z.coerce.number().int().min(0).default(50),
    CONCURRENT_JOBS: z.coerce.number().default(0),
    MAX_MEGAPIXELS: z.coerce.number().default(0),
    // Largest image the OCR tools accept, in pixels. 0 removes the OCR-specific
    // cap; the image decoder's own ceiling still applies.
    MAX_OCR_INPUT_PIXELS: z.coerce.number().int().min(0).default(40_000_000),
    // Largest image or mask Object Eraser accepts for inpainting, in pixels.
    // 0 removes the inpainting-specific cap; the image decoder's own ceiling
    // still applies.
    MAX_INPAINT_INPUT_PIXELS: z.coerce.number().int().min(0).default(40_000_000),
    // Most PDF pages one ocr-pdf request may select, across both the Fast
    // Tesseract path and the accurate runtime. 0 = unlimited; the aggregate
    // output byte cap and the job deadline still bound a run.
    MAX_OCR_PDF_PAGES: z.coerce.number().int().min(0).default(50),
    // PDF editor limits. 0 = unlimited for the page and object caps; the job
    // deadline and upload size still bound a run.
    PDF_EDITOR_MAX_PAGES: z.coerce.number().int().min(0).default(2000),
    PDF_EDITOR_MAX_OBJECTS: z.coerce.number().int().min(0).default(20000),
    PDF_EDITOR_MAX_ASSET_MB: z.coerce.number().int().min(0).default(50),
    PDF_EDITOR_MAX_OPS_MB: z.coerce.number().int().min(1).default(16),
    PDF_EDITOR_MAX_SESSIONS_PER_USER: z.coerce.number().int().min(0).default(10),
    PDF_EDITOR_MAX_ASSETS_PER_SESSION: z.coerce.number().int().min(0).default(200),
    PDF_EDITOR_SESSION_TTL_HOURS: z.coerce.number().int().min(1).default(24),
    // Colon-separated directories searched for the editor's Noto fonts.
    PDF_EDITOR_FONT_DIRS: z
      .string()
      .default("/usr/share/fonts/truetype/noto:/usr/share/fonts/opentype/noto"),
    GIF_BG_MAX_FRAMES: z.coerce.number().default(150),
    RATE_LIMIT_PER_MIN: z.coerce.number().default(1000),
    API_KEYS_RATE_LIMIT_PER_MIN: z.coerce.number().default(30),
    // Batch requests carry many files each, so they get a lower ceiling than
    // single-tool calls. 0 = no batch-specific limit.
    BATCH_RATE_LIMIT_PER_MIN: z.coerce.number().default(20),
    DATABASE_URL: z.string().default("postgres://snapotter:snapotter@localhost:5432/snapotter"),
    // Privileged connection used only during boot, for migrations and for
    // granting the runtime role. When empty the app runs single-role: DATABASE_URL
    // does both jobs, exactly as it did before the split. Managed Postgres
    // (RDS, Supabase) usually cannot create roles, so single-role stays supported.
    DATABASE_MIGRATION_URL: z.string().default(""),
    // How long to wait for Postgres/Redis to accept connections at startup before
    // giving up. A dependency ordered but not yet ready (fresh boot) recovers within
    // this window instead of crash-looping. 0 = try once, fail fast.
    DB_STARTUP_TIMEOUT_MS: z.coerce.number().default(30_000),
    SQLITE_MIGRATE_PATH: z.string().default(""),
    DATA_DIR: z.string().default("./data"),
    FILES_STORAGE_PATH: z.string().default("./data/files"),
    WORKSPACE_PATH: z.string().default("./tmp/workspace"),
    // Operator-configured root directory for scheduled pipeline watch folders.
    // Empty (default) disables watch-folder schedules so API callers cannot point
    // a schedule at arbitrary host or container paths.
    WATCH_FOLDERS_ROOT: z.string().trim().default(""),
    DEFAULT_THEME: z.enum(["light", "dark", "system"]).default("light"),
    DEFAULT_LOCALE: z
      .string()
      .default("en")
      .transform((value) => resolveDefaultLocale(value).locale),
    DEFAULT_TOOL_VIEW: z.enum(["sidebar", "fullscreen"]).default("sidebar"),
    // Comma-separated tool ids seeded into the disabledTools setting on first
    // boot only; an admin's later Settings -> Tools choice always stands.
    // Unknown ids are dropped with a boot warning, never a fatal parse error.
    DISABLED_TOOLS: z
      .string()
      .default("")
      .transform((value) => parseDisabledToolsEnv(value).ids),
    // Operator switch that disables every Python sidecar tool at boot. Unlike
    // DISABLED_TOOLS this is not a setting an admin can override.
    DISABLE_AI_TOOLS: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
    // Opt-in strict GPU mode: AI_REQUIRE_GPU=1 fails an AI job with GPU_REQUIRED
    // when CUDA is unusable instead of letting it run on CPU.
    AI_REQUIRE_GPU: z
      .string()
      .default("")
      .transform((value) => ["1", "true", "yes", "on"].includes(value.trim().toLowerCase())),
    CORS_ORIGIN: z.string().default(""),
    MAX_USERS: z.coerce.number().default(0),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
    MAX_WORKER_THREADS: z.coerce.number().default(0),
    // Only the AI sidecar bridge honors this (packages/ai/src/bridge.ts reads it
    // from process.env). Worker job deadlines are JOB_TIMEOUT_FAST_S/_LONG_S.
    PROCESSING_TIMEOUT_S: z.coerce.number().default(0),
    // Optional remote AI worker running packages/ai/python/remote_server.py (#189).
    // Empty keeps all AI inference local. Non-loopback URLs require AI_REMOTE_TOKEN.
    AI_REMOTE_URL: z.string().default("").transform(normalizeExternalUrl),
    AI_REMOTE_TOKEN: z.string().trim().default(""),
    AI_REMOTE_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(50).max(300_000).default(15_000),
    AI_REMOTE_FALLBACK: z.enum(["local", "none"]).default("local"),
    MAX_PIPELINE_STEPS: z.coerce.number().default(20),
    MAX_PIPELINE_STEP_PIXELS: z.coerce.number().default(67_108_864),
    // Largest width x height the resize-style tools and other raster-output
    // tools may produce, in pixels. 0 lifts the pixel cap; the
    // 16383-per-side ceiling still applies. Pipeline runs also check
    // MAX_PIPELINE_STEP_PIXELS, so raise both there.
    MAX_RESIZE_OUTPUT_PIXELS: z.coerce.number().int().min(0).default(67_108_864),
    // Largest width x height content-aware resize accepts as input or output,
    // in pixels (25 MP). 0 lifts the pixel cap; the 16383-per-side ceiling and
    // the 2x enlargement ceiling still apply. See
    // packages/shared/src/content-aware-limits.ts.
    CONTENT_AWARE_MAX_PIXELS: z.coerce.number().int().min(0).default(25_000_000),
    // Seconds added to caire's timeout per source megapixel, with a 120 s
    // floor. 0 removes the per-image timeout; JOB_TIMEOUT_LONG_S still bounds
    // the job. caire recomputes its energy map per seam, so a deep carve on a
    // slow host needs far more than the old 10 s/MP (#6137).
    CONTENT_AWARE_TIMEOUT_S_PER_MP: z.coerce.number().min(0).default(80),
    MAX_CANVAS_PIXELS: z.coerce.number().default(0),
    MAX_SVG_SIZE_MB: z.coerce.number().default(50),
    MAX_SETTINGS_PAYLOAD_KB: z.coerce.number().int().min(0).default(64),
    MAX_SUBTITLE_SIZE_MB: z.coerce.number().min(0).default(1),
    // Largest input yaml-json and xml-to-csv accept, in MB; 0 = unlimited. The
    // shared upload limit still applies when this is 0.
    MAX_CONVERSION_INPUT_SIZE_MB: z.coerce.number().min(0).default(10),
    // Points Chart Maker will plot. 0 = no cap; the SVG grows with the point
    // count, so a large value costs memory and render time.
    MAX_CHART_DATA_POINTS: z.coerce.number().int().min(0).default(100),
    // Longest value edit-metadata writes into one tag, in characters. 0 = unlimited.
    MAX_METADATA_TAG_LENGTH: z.coerce.number().int().min(0).default(10_000),
    // Each axis of the split grid; 0 lifts the cap (the tile-product limit
    // still bounds one request).
    MAX_SPLIT_GRID: z.coerce.number().int().min(0).default(100),
    // Largest watermark image the Watermark Image tool accepts, in KB; 0 = no limit.
    MAX_LOGO_SIZE_KB: z.coerce.number().int().min(0).default(2048),
    MAX_STORAGE_PER_USER_MB: z.coerce.number().default(5000),
    MAX_WORKSPACE_SIZE_GB: z.coerce.number().default(10),
    // Max single-file AI jobs one user may have queued/processing at once. The
    // AI pool runs at concurrency 1, so this stops one user from starving it.
    // 0 = unlimited. Batch/pipeline AI are bounded separately and not counted.
    MAX_AI_JOBS_PER_USER: z.coerce.number().default(5),
    // Queue these AI bundles at boot, with no admin session or API key. Empty
    // (default) does nothing, which keeps an unattended host from downloading
    // 20+ GB nobody asked for. "all" selects every bundle; the preload skips a
    // host-incompatible OCR before queueing it. A typo fails the parse (#1048).
    AI_PRELOAD_BUNDLES: z
      .string()
      .default("")
      .transform((value, ctx) => {
        try {
          return parsePreloadBundleIds(value);
        } catch (error) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: error instanceof Error ? error.message : String(error),
          });
          return z.NEVER;
        }
      }),
    // Optional per-process address-space cap (MB) for the native media/doc
    // engines (ffmpeg, ghostscript, qpdf, libreoffice, pandoc, pdfcpu). 0 =
    // disabled (the container memory limit is the primary backstop). Not applied
    // to the AI sidecar (torch/CUDA reserve huge virtual space). See
    // packages/shared/src/server/subprocess-limit.ts.
    SUBPROCESS_MEMORY_LIMIT_MB: z.coerce.number().default(0),
    MAX_PDF_PAGES: z.coerce.number().default(0),
    MAX_VIDEO_DURATION_S: z.coerce.number().default(0),
    MAX_AUDIO_DURATION_S: z.coerce.number().default(0),
    // Stem separation holds the whole track in memory several times over, so it
    // has its own cap on top of MAX_AUDIO_DURATION_S; 0 = unlimited.
    STEM_MAX_DURATION_S: z.coerce.number().min(0).default(1200),
    // Reverse holds the whole clip in memory while the filter buffers frames,
    // so it has a cap of its own; 0 = unlimited. MAX_VIDEO_DURATION_S and the
    // job deadline still apply on top of it.
    REVERSE_VIDEO_MAX_DURATION_S: z.coerce.number().min(0).default(300),
    MAX_VIDEO_BITRATE_KBPS: z.coerce.number().default(0),
    // Video Upscale runs the image upscaler once per frame, so it is bounded by
    // what a GPU can finish: clip length, total frames and output size. Frames
    // sit on disk as PNGs while the job runs, which the output cap also bounds.
    // 0 = unlimited for each; MAX_VIDEO_DURATION_S and the job deadline still apply.
    VIDEO_UPSCALE_MAX_DURATION_S: z.coerce.number().min(0).default(30),
    VIDEO_UPSCALE_MAX_FRAMES: z.coerce.number().int().min(0).default(900),
    VIDEO_UPSCALE_MAX_OUTPUT_PIXELS: z.coerce.number().int().min(0).default(8_847_360),
    // Per-pass deadline for Ghostscript PDF tools (grayscale, PDF/A, compress).
    // 0 lifts it, matching LIBREOFFICE_TIMEOUT_S.
    GS_TIMEOUT_S: z.coerce.number().default(120),
    LIBREOFFICE_TIMEOUT_S: z.coerce.number().default(120),
    PREVIEW_TIMEOUT_S: z.coerce.number().default(300),
    SESSION_DURATION_HOURS: z.coerce.number().default(168),
    // Requests per minute per client IP on POST /api/auth/login. This is the
    // per-IP limiter (RATE_LIMITED), not the failed-password lockout, which
    // keys on the username via LOGIN_THROTTLE_MAX_FAILURES (LOGIN_THROTTLED).
    LOGIN_ATTEMPT_LIMIT: z.coerce.number().default(10),
    // Per-username sliding-window throttle on failed password logins: once a
    // username accumulates LOGIN_THROTTLE_MAX_FAILURES failures within
    // LOGIN_THROTTLE_WINDOW_S seconds, further attempts get 429 until the
    // oldest failures age out. 0 disables. DB-overridable via the
    // loginThrottleMaxFailures / loginThrottleWindowSeconds settings. Bounds
    // are enforced here so a bad value fails loudly at boot instead of
    // silently neutering the throttle (a window of 0 would wipe the window on
    // every recorded failure while the feature looks armed).
    LOGIN_THROTTLE_MAX_FAILURES: z.coerce.number().int().min(0).default(10),
    LOGIN_THROTTLE_WINDOW_S: z.coerce.number().int().min(1).default(900),
    // One default everywhere. A source build that never goes through the
    // Docker layer resolves to the same trust list the image bakes, so `pnpm
    // dev` and a bare `node` deployment cannot end up on a different
    // authentication boundary than a container. See lib/trust-proxy.ts.
    TRUST_PROXY: z.string().default(DEFAULT_TRUST_PROXY),
    // Break-glass for AUTH_ENABLED=sso (#781). When set to a future ISO 8601
    // timestamp, admin accounts may still sign in with a local password until
    // that moment, so a misconfigured identity provider cannot lock the owner
    // out for good. Empty disables it. It is time-limited on purpose and needs a
    // restart to change, so it cannot become a silent permanent bypass.
    SSO_BREAK_GLASS_UNTIL: z
      .string()
      .trim()
      .default("")
      .refine((value) => value === "" || isIsoTimestamp(value), {
        message:
          "SSO_BREAK_GLASS_UNTIL must be an ISO 8601 timestamp with a timezone, such as 2026-12-31T18:00:00Z, or empty",
      }),
    OIDC_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    OIDC_ISSUER_URL: z.string().trim().default(""),
    OIDC_CLIENT_ID: z.string().trim().default(""),
    OIDC_CLIENT_SECRET: z.string().trim().default(""),
    OIDC_SCOPES: z
      .string()
      .trim()
      .default("openid profile email")
      .transform((v) => v || "openid profile email"),
    OIDC_AUTO_CREATE_USERS: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    OIDC_DEFAULT_ROLE: z
      .string()
      .trim()
      .default("user")
      .transform((v) => v || "user"),
    OIDC_AUTO_LINK_USERS: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    OIDC_PROVIDER_NAME: z.string().trim().default(""),
    OIDC_CLOCK_TOLERANCE: z.coerce.number().min(0).max(300).default(30),
    OIDC_USERNAME_CLAIM: z
      .string()
      .trim()
      .default("preferred_username")
      .transform((v) => v || "preferred_username"),
    // RP-initiated logout at the provider. On by default so logging out of
    // SnapOtter also ends the IdP session. Turning it off keeps that session
    // alive, which suits a personal machine but not a shared one, where the
    // next person would land in the previous user's account (#1057).
    OIDC_RP_LOGOUT: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    // Where the provider sends the browser after ending its session. Empty
    // means the app's login page under EXTERNAL_URL, the historical default.
    // The value usually has to be pre-registered with the provider, so a bad
    // one fails on the IdP's error page rather than here (#1057).
    OIDC_POST_LOGOUT_URL: z.string().trim().default(""),
    SAML_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    SAML_ENTITY_ID: z.string().trim().default(""),
    SAML_CALLBACK_URL: z.string().trim().default(""),
    SAML_IDP_SSO_URL: z.string().trim().default(""),
    SAML_IDP_CERTIFICATE: z.string().trim().default(""),
    SAML_AUTO_CREATE_USERS: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    SAML_AUTO_LINK_USERS: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    SAML_DEFAULT_ROLE: z
      .string()
      .trim()
      .default("user")
      .transform((v) => v || "user"),
    SAML_PROVIDER_NAME: z.string().trim().default(""),
    SAML_USERNAME_ATTRIBUTE: z.string().trim().default(""),
    SAML_EMAIL_ATTRIBUTE: z
      .string()
      .trim()
      .default("email")
      .transform((v) => v || "email"),
    // Callback and logout URLs append a path to this, so a trailing slash
    // would double up into "//api/auth/..." (#1599), and non-canonical
    // spellings (uppercase scheme or host, default port, backslash, dot
    // segments) would give one origin several redirect URIs (#1876).
    EXTERNAL_URL: z.string().default("").transform(normalizeExternalUrl),
    COOKIE_SECRET: z.string().default(""),
    REDIS_URL: z.string().default("redis://localhost:6379"),
    SYNC_WAIT_MS: z.coerce.number().default(8000),
    JOB_TIMEOUT_FAST_S: z.coerce.number().default(120),
    JOB_TIMEOUT_LONG_S: z.coerce.number().default(7200),
    GDPR_EXPORT_TIMEOUT_MS: z.coerce.number().default(900_000),
    // AI bundle install watchdog. A wedged installer (dead download socket,
    // hung pip) otherwise holds the venv writer lock forever and blocks every
    // other install. STALL = max time with no progress frame before a kill;
    // MAX = absolute wall-clock ceiling. 0 disables that check.
    INSTALL_STALL_MS: z.coerce.number().default(1_200_000),
    INSTALL_MAX_MS: z.coerce.number().default(7_200_000),
    JOBS_RETENTION_DAYS: z.coerce.number().default(30),
    AUDIT_RETENTION_DAYS: z.coerce.number().default(0),
    // Largest page GET /api/v1/audit-log returns. A request over it gets a 400
    // that names the bound. 0 = unlimited, matching the other MAX_* vars.
    AUDIT_LOG_MAX_LIMIT: z.coerce.number().int().min(0).default(100),
    LOG_DIR: z.string().default("./data/logs"),
    SCRATCH_PATH: z.string().default(""),
    DATA_ENCRYPTION_KEY: z.string().default(""),
    DATA_ENCRYPTION_KEY_PREVIOUS: z.string().default(""),
  })
  .superRefine((data, ctx) => {
    // SSO-only mode has no local fallback, so booting it without a provider
    // would leave the login page with nothing to redirect to (#781).
    if (data.AUTH_ENABLED === "sso" && !data.OIDC_ENABLED && !data.SAML_ENABLED) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["AUTH_ENABLED"],
        message:
          "AUTH_ENABLED=sso requires an identity provider: set OIDC_ENABLED=true or SAML_ENABLED=true",
      });
    }
    if (data.STORAGE_MODE === "s3") {
      if (!data.S3_BUCKET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "S3_BUCKET is required when STORAGE_MODE=s3",
          path: ["S3_BUCKET"],
        });
      }
      if (!data.S3_ACCESS_KEY_ID) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "S3_ACCESS_KEY_ID is required when STORAGE_MODE=s3",
          path: ["S3_ACCESS_KEY_ID"],
        });
      }
      if (!data.S3_SECRET_ACCESS_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "S3_SECRET_ACCESS_KEY is required when STORAGE_MODE=s3",
          path: ["S3_SECRET_ACCESS_KEY"],
        });
      }
    }
    if (data.WEBDAV_SOURCE_URL) {
      if (!isHttpOrHttpsUrl(data.WEBDAV_SOURCE_URL) || /[?#]/.test(data.WEBDAV_SOURCE_URL)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "WEBDAV_SOURCE_URL must be an http(s) URL with no query string or fragment, such as https://cloud.example.com/remote.php/dav/files/alice",
          path: ["WEBDAV_SOURCE_URL"],
        });
      } else {
        const parsed = new URL(data.WEBDAV_SOURCE_URL);
        if (parsed.username || parsed.password) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message:
              "WEBDAV_SOURCE_URL must not contain a username or password; set WEBDAV_SOURCE_USERNAME and WEBDAV_SOURCE_PASSWORD instead",
            path: ["WEBDAV_SOURCE_URL"],
          });
        }
      }
    }
    if (data.WEBDAV_SOURCE_PASSWORD && !data.WEBDAV_SOURCE_USERNAME) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "WEBDAV_SOURCE_USERNAME is required when WEBDAV_SOURCE_PASSWORD is set",
        path: ["WEBDAV_SOURCE_USERNAME"],
      });
    }
    if (data.S3_SOURCE_BUCKET) {
      if (!data.S3_SOURCE_ACCESS_KEY_ID) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "S3_SOURCE_ACCESS_KEY_ID is required when S3_SOURCE_BUCKET is set",
          path: ["S3_SOURCE_ACCESS_KEY_ID"],
        });
      }
      if (!data.S3_SOURCE_SECRET_ACCESS_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "S3_SOURCE_SECRET_ACCESS_KEY is required when S3_SOURCE_BUCKET is set",
          path: ["S3_SOURCE_SECRET_ACCESS_KEY"],
        });
      }
      if (data.S3_SOURCE_ENDPOINT && !isHttpOrHttpsUrl(data.S3_SOURCE_ENDPOINT)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "S3_SOURCE_ENDPOINT must be an http(s) URL such as https://s3.example.com",
          path: ["S3_SOURCE_ENDPOINT"],
        });
      }
    }
    if (data.OIDC_ENABLED) {
      if (!data.OIDC_ISSUER_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "OIDC_ISSUER_URL is required when OIDC_ENABLED=true",
          path: ["OIDC_ISSUER_URL"],
        });
      } else if (!isHttpOrHttpsUrl(data.OIDC_ISSUER_URL)) {
        // Plain http stays allowed for LAN and dev setups (#1879 warns at boot).
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "OIDC_ISSUER_URL must be an http(s) URL such as https://auth.example.com/realms/myrealm",
          path: ["OIDC_ISSUER_URL"],
        });
      }
      if (!data.OIDC_CLIENT_ID) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "OIDC_CLIENT_ID is required when OIDC_ENABLED=true",
          path: ["OIDC_CLIENT_ID"],
        });
      }
      if (!data.OIDC_CLIENT_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "OIDC_CLIENT_SECRET is required when OIDC_ENABLED=true",
          path: ["OIDC_CLIENT_SECRET"],
        });
      }
      if (!data.EXTERNAL_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "EXTERNAL_URL is required when OIDC_ENABLED=true",
          path: ["EXTERNAL_URL"],
        });
      }
      // The IdP compares this against its registered post-logout redirect
      // URIs; a non-http(s) value can never be one, and a typo would only
      // surface as an IdP error page after the local session is gone (#1057).
      if (data.OIDC_POST_LOGOUT_URL && !isHttpOrHttpsUrl(data.OIDC_POST_LOGOUT_URL)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "OIDC_POST_LOGOUT_URL must be an http(s) URL such as https://example.com/login",
          path: ["OIDC_POST_LOGOUT_URL"],
        });
      }
    }
    if (data.SAML_ENABLED) {
      if (!data.SAML_IDP_SSO_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "SAML_IDP_SSO_URL is required when SAML_ENABLED=true",
          path: ["SAML_IDP_SSO_URL"],
        });
      } else if (!isHttpOrHttpsUrl(data.SAML_IDP_SSO_URL)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "SAML_IDP_SSO_URL must be an http(s) URL such as https://idp.example.com/sso",
          path: ["SAML_IDP_SSO_URL"],
        });
      }
      if (data.SAML_CALLBACK_URL && !isHttpOrHttpsUrl(data.SAML_CALLBACK_URL)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "SAML_CALLBACK_URL must be an http(s) URL such as https://example.com/api/auth/saml/callback",
          path: ["SAML_CALLBACK_URL"],
        });
      }
      if (!data.SAML_IDP_CERTIFICATE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "SAML_IDP_CERTIFICATE is required when SAML_ENABLED=true",
          path: ["SAML_IDP_CERTIFICATE"],
        });
      }
      if (!data.EXTERNAL_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "EXTERNAL_URL is required when SAML_ENABLED=true",
          path: ["EXTERNAL_URL"],
        });
      }
    }
    // SSO callbacks are built from EXTERNAL_URL while the state and session
    // cookies are scoped to BASE_PATH, so the two must name the same path or
    // every SSO login fails with a generic state mismatch.
    if ((data.OIDC_ENABLED || data.SAML_ENABLED) && data.EXTERNAL_URL) {
      let externalPath: string | null = null;
      try {
        const url = new URL(data.EXTERNAL_URL);
        if (url.username || url.password) {
          // Credentials would be copied into every redirect_uri, ACS URL, and
          // entity ID sent to the IdP (#1775).
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["EXTERNAL_URL"],
            message:
              "EXTERNAL_URL must not contain a username or password; use the public URL alone, such as https://example.com/snapotter",
          });
        } else if (
          // A path appended after a query string or fragment never reaches the
          // callback route, and an IdP can only redirect to http(s). The raw
          // check also catches a bare trailing "?" or "#", which URL drops.
          (url.protocol === "http:" || url.protocol === "https:") &&
          !/[?#]/.test(data.EXTERNAL_URL)
        ) {
          externalPath = url.pathname.replace(/\/$/, "");
        } else {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["EXTERNAL_URL"],
            message:
              "EXTERNAL_URL must be an http(s) URL with no query string or fragment, such as https://example.com/snapotter",
          });
        }
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["EXTERNAL_URL"],
          message: "EXTERNAL_URL must be an absolute URL such as https://example.com/snapotter",
        });
      }
      if (externalPath !== null && externalPath !== data.BASE_PATH) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["EXTERNAL_URL"],
          message: `EXTERNAL_URL path "${externalPath || "/"}" must match BASE_PATH "${data.BASE_PATH || "/"}" when SSO is enabled`,
        });
      }
    }
    if (data.DATA_ENCRYPTION_KEY) {
      if (!/^[0-9a-fA-F]{64}$/.test(data.DATA_ENCRYPTION_KEY)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["DATA_ENCRYPTION_KEY"],
          message: "DATA_ENCRYPTION_KEY must be a 64-character hex string (32 bytes)",
        });
      }
    }
    if (data.DATA_ENCRYPTION_KEY_PREVIOUS) {
      if (!/^[0-9a-fA-F]{64}$/.test(data.DATA_ENCRYPTION_KEY_PREVIOUS)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["DATA_ENCRYPTION_KEY_PREVIOUS"],
          message: "DATA_ENCRYPTION_KEY_PREVIOUS must be a 64-character hex string (32 bytes)",
        });
      }
    }
    // The token is the only thing between other local programs and an admin
    // API, so desktop mode refuses to boot with a weak or missing one.
    if (
      data.SNAPOTTER_DESKTOP === "1" &&
      !/^[A-Za-z0-9_-]{43,128}$/.test(data.SNAPOTTER_DESKTOP_TOKEN)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["SNAPOTTER_DESKTOP_TOKEN"],
        message:
          "SNAPOTTER_DESKTOP_TOKEN must be 43 to 128 URL-safe characters when SNAPOTTER_DESKTOP=1",
      });
    }
    if (data.AI_REMOTE_URL) {
      let remoteHost: string | null = null;
      try {
        const url = new URL(data.AI_REMOTE_URL);
        if (
          (url.protocol === "http:" || url.protocol === "https:") &&
          url.host.length > 0 &&
          !url.username &&
          !url.password &&
          !/[?#]/.test(data.AI_REMOTE_URL)
        ) {
          remoteHost = url.hostname;
        } else {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["AI_REMOTE_URL"],
            message:
              "AI_REMOTE_URL must be an http(s) URL with no credentials, query string, or fragment, such as http://gpu-host.lan:13590",
          });
        }
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["AI_REMOTE_URL"],
          message:
            "AI_REMOTE_URL must be an absolute http(s) URL such as http://gpu-host.lan:13590",
        });
      }
      if (remoteHost !== null && !isLoopbackHostname(remoteHost) && !data.AI_REMOTE_TOKEN) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["AI_REMOTE_TOKEN"],
          message: "AI_REMOTE_TOKEN is required when AI_REMOTE_URL points to a non-loopback host",
        });
      }
    }
    // Reject a hop-count TRUST_PROXY here, before anything connects, rather
    // than letting it throw out of Fastify() after migrations and Redis are
    // already up. parseTrustProxy stays the single source of truth.
    try {
      parseTrustProxy(data.TRUST_PROXY);
    } catch (err) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["TRUST_PROXY"],
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

export type AuthMode = "required" | "optional" | "disabled" | "sso";

const envSchema = validatedEnvSchema.transform((data) => {
  const mode: AuthMode =
    data.AUTH_ENABLED === "false"
      ? "disabled"
      : data.AUTH_ENABLED === "optional"
        ? "optional"
        : data.AUTH_ENABLED === "sso"
          ? "sso"
          : "required";
  return {
    ...data,
    // The rest of the API keeps reading one boolean: true whenever a session
    // can exist (required or optional), false only when auth is off.
    AUTH_ENABLED: data.AUTH_ENABLED !== "false",
    AUTH_MODE: mode,
  };
});

export type Env = z.infer<typeof envSchema>;

/**
 * Whether anyone may use the app without a session while a visible sign-in
 * entry still reaches an account. A partial test mock without AUTH_MODE reads
 * as required, matching the historical behavior.
 */
export function isAuthOptional(parsed: Pick<Env, "AUTH_ENABLED" | "AUTH_MODE">): boolean {
  return parsed.AUTH_ENABLED && parsed.AUTH_MODE === "optional";
}

/**
 * Whether AUTH_ENABLED=sso turned off local password sign-in and made the
 * identity provider the only way in (#781). A partial test mock without
 * AUTH_MODE reads as required.
 */
export function isSsoOnly(parsed: Pick<Env, "AUTH_MODE">): boolean {
  return parsed.AUTH_MODE === "sso";
}

/**
 * Whether the time-limited break-glass window is open (#781). Only admin
 * accounts may use it, and only until SSO_BREAK_GLASS_UNTIL passes. An expired,
 * empty, or unparseable value reads as closed. `now` lets tests move the clock.
 */
export function isSsoBreakGlassActive(
  parsed: Pick<Env, "AUTH_MODE" | "SSO_BREAK_GLASS_UNTIL">,
  now = Date.now(),
): boolean {
  if (!isSsoOnly(parsed) || !parsed.SSO_BREAK_GLASS_UNTIL) return false;
  const until = Date.parse(parsed.SSO_BREAK_GLASS_UNTIL);
  return Number.isFinite(until) && now < until;
}

/** Whether a field's schema parses a number, looking through default/optional/effects wrappers. */
function parsesNumber(field: z.ZodTypeAny): boolean {
  let schema = field;
  for (;;) {
    if (schema instanceof z.ZodNumber) return true;
    if (
      schema instanceof z.ZodDefault ||
      schema instanceof z.ZodOptional ||
      schema instanceof z.ZodNullable
    ) {
      schema = schema._def.innerType;
    } else if (schema instanceof z.ZodEffects) {
      schema = schema._def.schema;
    } else {
      return false;
    }
  }
}

// Read from the schema, so a new numeric variable is covered without a second list.
const NUMERIC_ENV_KEYS = Object.entries(validatedEnvSchema.innerType().shape)
  .filter(([, field]) => parsesNumber(field))
  .map(([name]) => name);

/**
 * A blank numeric variable means "unset". Zod's `.default()` only applies to
 * `undefined`, and `Number("")` is 0, so a blank `PORT=` (a Compose `${PORT}`
 * with the variable unset, an empty field in a container manager's form) bound
 * a random port and a blank limit silently lifted it (#4499). Only numeric
 * keys are touched: a blank HOST must still stop the boot.
 */
function blankNumbersAsUnset(rawEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...rawEnv };
  for (const name of NUMERIC_ENV_KEYS) {
    if (env[name] !== undefined && env[name].trim() === "") delete env[name];
  }
  return env;
}

export function loadEnv(rawEnv: NodeJS.ProcessEnv = process.env): Env {
  return envSchema.parse(blankNumbersAsUnset(rawEnv));
}

/**
 * The AI bridge reads PROCESSING_TIMEOUT_S straight from process.env, where an
 * unset value used to mean a 600 s cap while the parsed default here is 0
 * (unlimited). Write the parsed value back when the variable is unset or blank
 * so both sides see one default (#4313).
 */
export function publishSidecarEnv(parsed: Env, target: NodeJS.ProcessEnv = process.env): void {
  if (!target.PROCESSING_TIMEOUT_S?.trim()) {
    target.PROCESSING_TIMEOUT_S = String(parsed.PROCESSING_TIMEOUT_S);
  }
  if (!target.AI_REMOTE_CONNECT_TIMEOUT_MS?.trim()) {
    target.AI_REMOTE_CONNECT_TIMEOUT_MS = String(parsed.AI_REMOTE_CONNECT_TIMEOUT_MS);
  }
  if (!target.AI_REMOTE_FALLBACK?.trim()) {
    target.AI_REMOTE_FALLBACK = parsed.AI_REMOTE_FALLBACK;
  }
  if (!target.AI_REQUIRE_GPU?.trim()) {
    target.AI_REQUIRE_GPU = parsed.AI_REQUIRE_GPU ? "1" : "0";
  }
}

/**
 * Log once at boot when DEFAULT_LOCALE names a locale SnapOtter doesn't ship
 * (#4265). Env parsing already fell back to `en`, so this only makes the typo
 * visible. A blank value counts as unset and stays quiet, like a blank numeric
 * variable.
 */
export function warnIfDefaultLocaleUnsupported(
  log: { warn: (obj: Record<string, unknown>, msg: string) => void },
  rawEnv: NodeJS.ProcessEnv = process.env,
): void {
  const configured = rawEnv.DEFAULT_LOCALE;
  if (configured === undefined) return;
  if (!resolveDefaultLocale(configured).unsupported) return;
  log.warn(
    { configuredDefaultLocale: configured, fallbackLocale: "en" },
    `DEFAULT_LOCALE ${JSON.stringify(configured)} is not a supported locale; using "en". Supported codes: ${SUPPORTED_LOCALES.map((locale) => locale.code).join(", ")}.`,
  );
}

/**
 * Log once at boot when DISABLED_TOOLS names ids the tool registry doesn't
 * have, mirroring DEFAULT_LOCALE's warning. Parsing already dropped them, so
 * this only makes the typo, or an id an upgrade removed, visible.
 */
export function warnIfDisabledToolsUnknown(
  log: { warn: (obj: Record<string, unknown>, msg: string) => void },
  rawEnv: NodeJS.ProcessEnv = process.env,
): void {
  const configured = rawEnv.DISABLED_TOOLS;
  if (!configured?.trim()) return;
  const { unknown } = parseDisabledToolsEnv(configured);
  if (unknown.length === 0) return;
  log.warn(
    { unknownDisabledTools: unknown },
    `DISABLED_TOOLS names ${unknown.length} id(s) that are not in the tool registry: ${unknown.join(", ")}. They are ignored. Known ids are still disabled at first boot.`,
  );
}

/**
 * Log once at boot when SSO is on and EXTERNAL_URL was rewritten to its
 * canonical form (#1876). Trailing slashes and surrounding whitespace are
 * stripped either way (#1599), so only a change to the URL itself (uppercase
 * scheme or host, an explicit :80/:443 default port, a backslash, dot
 * segments, or an IDN host) warns. An IdP that registered the previous
 * spelling from SP metadata or an allowlist needs the canonical URL, or
 * SAML_ENTITY_ID pinned to the previous entity ID.
 */
export function warnIfExternalUrlCanonicalized(
  log: { warn: (obj: Record<string, unknown>, msg: string) => void },
  rawEnv: NodeJS.ProcessEnv,
  parsedEnv: Pick<Env, "OIDC_ENABLED" | "SAML_ENABLED" | "EXTERNAL_URL">,
): void {
  if (!parsedEnv.OIDC_ENABLED && !parsedEnv.SAML_ENABLED) return;
  const configured = (rawEnv.EXTERNAL_URL ?? "").trim().replace(/\/+$/, "");
  if (!configured || configured === parsedEnv.EXTERNAL_URL) return;
  log.warn(
    { configuredExternalUrl: configured, canonicalExternalUrl: parsedEnv.EXTERNAL_URL },
    `EXTERNAL_URL "${configured}" was canonicalized to "${parsedEnv.EXTERNAL_URL}". SSO redirect URIs, SAML metadata, and post_logout_redirect_uri now use the canonical URL; update your identity provider or set SAML_ENTITY_ID="${configured}/api/auth/saml/metadata" to keep the previous SAML entity ID.`,
  );
}

export function resolveConcurrency(env: Env): number {
  if (Number.isFinite(env.CONCURRENT_JOBS) && env.CONCURRENT_JOBS >= 1) {
    return Math.floor(env.CONCURRENT_JOBS);
  }
  return Math.max(2, availableParallelism() - 1);
}

export function resolveWorkerThreads(env: Env): number {
  if (Number.isFinite(env.MAX_WORKER_THREADS) && env.MAX_WORKER_THREADS >= 1) {
    return Math.floor(env.MAX_WORKER_THREADS);
  }
  return Math.max(2, availableParallelism() - 1);
}

export function resolveSharpCacheOptions(
  env: Env,
): false | { memory: number; files: number; items: number } {
  if (resolveConcurrency(env) === 1) {
    return false;
  }
  return { memory: 16, files: 0, items: 20 };
}
