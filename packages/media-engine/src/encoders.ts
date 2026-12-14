import { spawnSync } from "node:child_process";
import { SafeError } from "@snapotter/shared";
import { resolveFfmpeg } from "./binaries.js";

export type EncoderTarget =
  | "h264"
  | "hevc"
  | "av1"
  | "vp9"
  | "aac"
  | "opus"
  | "mp3"
  | "vorbis"
  | "theora"
  | "webp"
  | "av1-alpha";

/**
 * The software encoder for each target. All but aac come from external
 * libraries, so a custom ffmpeg can be built without them. Tools go through
 * resolveEncoder (or softwareEncoder) rather than naming these, which is what
 * lets a missing one fail with a clear message instead of "Unknown encoder"
 * (#1270).
 */
const SOFTWARE: Record<EncoderTarget, string> = {
  h264: "libx264",
  hevc: "libx265",
  av1: "libsvtav1",
  vp9: "libvpx-vp9",
  aac: "aac",
  opus: "libopus",
  mp3: "libmp3lame",
  vorbis: "libvorbis",
  theora: "libtheora",
  webp: "libwebp_anim",
  // AV1 that can encode a single-plane stream, which an animated AVIF's alpha
  // plane travels as. libsvtav1 only encodes 4:2:0 (#4827).
  "av1-alpha": "libaom-av1",
};

const NVENC: Partial<Record<EncoderTarget, string>> = {
  h264: "h264_nvenc",
  hevc: "hevc_nvenc",
  av1: "av1_nvenc",
};

const VAAPI: Partial<Record<EncoderTarget, string>> = {
  h264: "h264_vaapi",
  hevc: "hevc_vaapi",
};

/** Default DRM render node for VAAPI hardware encoding on Linux (#3977). */
export const VAAPI_DEVICE = "/dev/dri/renderD128";

/** Filter chain that converts software frames to NV12 and uploads them to a VAAPI surface (#3977). */
export const VAAPI_FILTER = "format=nv12,hwupload";

const FAMILIES: Record<string, Partial<Record<EncoderTarget, string>>> = {
  nvenc: NVENC,
  vaapi: VAAPI,
};

/** The values SNAPOTTER_HW_ACCEL accepts. Single source for docs and logs. */
export const HW_ACCEL_FAMILIES = Object.keys(FAMILIES);

const ALL_TARGETS: EncoderTarget[] = [
  "h264",
  "hevc",
  "av1",
  "vp9",
  "aac",
  "opus",
  "mp3",
  "vorbis",
  "theora",
  "webp",
  "av1-alpha",
];

/**
 * The configured family map, or undefined.
 *
 * `Object.hasOwn` rather than a bare index: FAMILIES is an object literal, so
 * `FAMILIES["constructor"]` and `FAMILIES["__proto__"]` are truthy inherited
 * values. Without the guard, SNAPOTTER_HW_ACCEL=constructor reports as a
 * recognised family and the admin gets told their ffmpeg is deficient rather
 * than that they have a typo.
 */
function requestedFamily(): {
  name: string | null;
  map: Partial<Record<EncoderTarget, string>> | undefined;
} {
  const accel = (process.env.SNAPOTTER_HW_ACCEL ?? "").toLowerCase();
  if (!accel) return { name: null, map: undefined };
  return { name: accel, map: Object.hasOwn(FAMILIES, accel) ? FAMILIES[accel] : undefined };
}

/**
 * A row of the `ffmpeg -encoders` table: one leading space, six flag columns,
 * then the encoder name.
 *
 *     V....D libx264              libx264 H.264 / AVC ...
 *
 * The legend printed above the table has the same flag shape:
 *
 *     V..... = Video
 *
 * so matching on flags alone records "=" as an encoder. Requiring the name to
 * start alphanumeric rejects the legend without depending on the ` ------ `
 * separator, which is not guaranteed across builds.
 *
 * Fails safe: a future ffmpeg that adds a seventh flag column matches nothing,
 * which reads as "inventory unavailable" and sends callers to software.
 */
const ENCODER_ROW = /^\s[VAS][.A-Z]{5}\s+([A-Za-z0-9][\w.-]*)\s/;

const PROBE_TIMEOUT_MS = 10_000;
const PROBE_MAX_BUFFER = 4 * 1024 * 1024;

/** Encoder names listed by `ffmpeg -encoders`. */
export function parseEncoderNames(stdout: string): Set<string> {
  const names = new Set<string>();
  for (const line of stdout.split("\n")) {
    const match = ENCODER_ROW.exec(line);
    if (match) names.add(match[1]);
  }
  return names;
}

interface Probe {
  /**
   * The binary path the inventory was read from. Null when the binary could
   * not be located or when a test pinned the inventory.
   */
  bin: string | null;
  /**
   * Null when the list could not be read. The hardware gate treats that as
   * "absent"; the software check treats it as "unknown" and fails open.
   */
  names: ReadonlySet<string> | null;
  /** Why it could not be read. Null on success. */
  error: string | null;
  /**
   * Per-encoder trial-encode outcomes, populated lazily on first check of a
   * listed hardware encoder and cached for the life of the probe (#1089).
   */
  usable: Map<string, boolean>;
}

let probe: Probe | undefined;

function runProbe(): Probe {
  const bin = resolveFfmpeg();
  if (!bin) {
    return {
      bin: null,
      names: null,
      error: "no ffmpeg binary found (set FFMPEG_PATH)",
      usable: new Map(),
    };
  }

  const res = spawnSync(bin, ["-hide_banner", "-encoders"], {
    encoding: "utf8",
    timeout: PROBE_TIMEOUT_MS,
    maxBuffer: PROBE_MAX_BUFFER,
  });
  // Distinguish the failure modes: a missing path, a non-executable binary, a
  // timeout and a crash all need different fixes from the admin, and a bare
  // "could not read" sends them looking in the wrong place.
  if (res.error) {
    return { bin, names: null, error: `${bin}: ${res.error.message}`, usable: new Map() };
  }
  if (res.status !== 0) {
    const detail = (res.stderr ?? "").trim().slice(-200);
    const how = res.status === null ? `signal ${res.signal ?? "unknown"}` : `code ${res.status}`;
    return {
      bin,
      names: null,
      error: `${bin} -encoders exited ${how}${detail ? `: ${detail}` : ""}`,
      usable: new Map(),
    };
  }
  const names = parseEncoderNames(res.stdout ?? "");
  return names.size > 0
    ? { bin, names, error: null, usable: new Map() }
    : {
        bin,
        names: null,
        error: `${bin} -encoders printed no recognisable encoder rows`,
        usable: new Map(),
      };
}

/**
 * Encode one blank 256x256 frame to the null muxer (#1089).
 *
 * Listing an encoder in `ffmpeg -encoders` only proves the binary was compiled
 * with its wrapper: NVENC dlopens `libnvidia-encode.so.1` at encode time and
 * VAAPI needs a render node plus `hwupload` filter plumbing, so both appear in
 * general-purpose builds on hosts that cannot run them.
 *
 * 256x256 rather than 64x64: Turing and newer NVIDIA GPUs enforce a 145px
 * minimum width on h264_nvenc (129px on hevc_nvenc) and reject a 64x64 trial
 * frame with `Frame Dimension less than the minimum supported value`.
 */
function runTrialEncode(bin: string, encoder: string): boolean {
  const vaapi = isVaapiEncoder(encoder);
  const res = spawnSync(
    bin,
    [
      "-hide_banner",
      ...(vaapi ? ["-vaapi_device", VAAPI_DEVICE] : []),
      "-f",
      "lavfi",
      "-i",
      "nullsrc=s=256x256",
      ...(vaapi ? ["-vf", VAAPI_FILTER] : []),
      "-frames:v",
      "1",
      "-c:v",
      encoder,
      "-f",
      "null",
      "-",
    ],
    {
      encoding: "utf8",
      timeout: PROBE_TIMEOUT_MS,
      maxBuffer: PROBE_MAX_BUFFER,
    },
  );
  return !res.error && res.status === 0;
}

function canRun(p: Probe, encoder: string): boolean {
  if (!p.names?.has(encoder)) return false;
  const cached = p.usable.get(encoder);
  if (cached !== undefined) return cached;
  const ok = p.bin ? runTrialEncode(p.bin, encoder) : false;
  p.usable.set(encoder, ok);
  return ok;
}

/**
 * Cached for the process. A failed probe is cached too: retrying a 10s
 * blocking spawn on every call would turn a slow boot into a slow every-job.
 * The cost is that a transient failure pins the process to software, and
 * switches off the software-encoder check, until it restarts. The startup log
 * reports it either way.
 */
function encoderProbe(): Probe {
  if (probe === undefined) probe = runProbe();
  return probe;
}

/**
 * Pin the inventory instead of probing. `undefined` restores real probing.
 * `usable` defaults to `names` so unit tests that pin an inventory do not
 * spawn a trial encode; pass a subset to simulate listed encoders whose trial
 * encode fails (#1089).
 */
export function setEncoderInventoryForTests(
  names: ReadonlySet<string> | null | undefined,
  usable: ReadonlySet<string> = names ?? new Set(),
): void {
  if (names === undefined) {
    probe = undefined;
    return;
  }
  const usableMap = new Map<string, boolean>();
  if (names) {
    for (const name of names) {
      usableMap.set(name, usable.has(name));
    }
  }
  probe = {
    bin: null,
    names,
    error: names ? null : "pinned by test",
    usable: usableMap,
  };
}

/**
 * Hardware-acceleration seam (spec 4.5): SNAPOTTER_HW_ACCEL selects an encoder
 * family. Unknown values, and families this ffmpeg build cannot actually run,
 * fall back to software.
 *
 * The availability check has two halves: `ffmpeg -encoders` rejects encoders
 * the binary was not compiled with (#1054), and a cached 1-frame trial encode
 * rejects encoders that are compiled in (as NVENC and VAAPI are on most
 * general-purpose Linux builds) when the driver, device or filter plumbing is
 * missing (#1089).
 *
 * Throws when the software encoder it would fall back to is not listed by
 * this build either (#1092); see requireSoftware.
 */
export function resolveEncoder(target: EncoderTarget): string {
  const hardware = requestedFamily().map?.[target];
  const p = encoderProbe();
  if (hardware && canRun(p, hardware)) return hardware;
  return requireSoftware(target, p.names);
}

/**
 * The software encoder for `target`, checked against the build but never
 * swapped for hardware. For command lines whose options only the software
 * encoder accepts, such as libx264's `-preset ultrafast`, which NVENC rejects.
 */
export function softwareEncoder(target: EncoderTarget): string {
  return requireSoftware(target, encoderProbe().names);
}

/**
 * The software encoder for `target`, checked against the build (#1092). A
 * custom FFMPEG_PATH built without, say, libx264 otherwise dies at encode
 * time with ffmpeg's `Unknown encoder`, which friendlyError collapses into
 * "the file may be corrupted" and so blames the user's file.
 *
 * Fails open when the inventory could not be read: an unreadable probe says
 * nothing about the build, and failing closed would turn it into every media
 * job failing. The message stays short, single-line and path-free so
 * friendlyError passes it to the client verbatim. Operational, because the
 * cause is the host's ffmpeg, not a SnapOtter bug: error reporting then
 * treats it as an environment fault rather than paging on every job.
 */
function requireSoftware(target: EncoderTarget, names: ReadonlySet<string> | null): string {
  const software = SOFTWARE[target];
  if (!names || names.has(software)) return software;
  // `encoder` rides along as data so a client can show a translated reason
  // rather than this English message (#1290). Built at throw time, not as a
  // SafeError subclass, so loading this module doesn't need SafeError yet.
  throw Object.assign(
    new SafeError(
      `This server's ffmpeg build has no ${software} encoder, which ${target} output needs. ` +
        "An administrator needs to install a full ffmpeg build or change FFMPEG_PATH.",
      { kind: "operational", code: "ENCODER_MISSING" },
    ),
    { encoder: software },
  );
}

/**
 * The targets whose encoders share the H.264 quantiser scale (0..51), so one
 * quality number can drive libx264/libx265, NVENC and VAAPI alike. AV1 and
 * VP9 are not here: libsvtav1 and av1_nvenc run 0..63 and libsvtav1's preset
 * is numeric, libvpx-vp9 wants `-b:v 0` and no preset. Each needs its own row
 * in rateControlArgs before a caller appears.
 */
export type RateControlledTarget = "h264" | "hevc";

const RATE_CONTROLLED: RateControlledTarget[] = ["h264", "hevc"];

/**
 * Rate control and speed preset for a resolved h264 or hevc encoder, given
 * the quality as an x264-style CRF (an integer, lower is better, 0..51).
 *
 * `-crf` is a libx264 option. Passing it to h264_nvenc makes ffmpeg log
 * "Codec AVOption crf has not been used for any stream" and encode at NVENC's
 * default VBR, so the quality the user picked did nothing and compress-video's
 * three levels produced the same file (#1090). (`-preset medium` is accepted
 * by NVENC as a legacy alias; the quality flag was the silent part.) Each
 * family gets its own dialect here, so a call site never pairs an encoder
 * with another encoder's flags.
 *
 * The number maps 1:1 across families: CRF, NVENC's cq and VAAPI's qp all sit
 * on the same quantiser scale, so the same value asks each encoder for roughly
 * the same quantisation. How much picture that buys differs per encoder, and
 * this is the one place to bias it if a host with the hardware shows a
 * systematic gap. NVENC needs `-b:v 0` because libavcodec's default bitrate
 * (200k) would otherwise cap the cq target. Both hardware options read 0 as
 * "unset" (`-cq 0` is automatic, `-qp 0` falls back to the driver default),
 * the very behaviour this replaces, so 0 becomes 1 there; libx264's 0 is
 * lossless and passes through. The p-presets need ffmpeg 4.3 or newer, which
 * every NVENC-capable build in circulation is.
 *
 * Throws on an encoder without a row, or a CRF outside the scale: every
 * caller passes a code constant, so either is a programming error and must
 * not reach ffmpeg as a dropped or malformed flag.
 */
export function rateControlArgs(encoder: string, crf: number): string[] {
  if (!Number.isInteger(crf) || crf < 0 || crf > 51) {
    throw new Error(`rateControlArgs: crf must be an integer in 0..51, got ${crf}`);
  }
  const family = rateControlFamily(encoder);
  const hardwareQuality = String(Math.max(1, crf));
  switch (family) {
    case "software":
      return ["-crf", String(crf), "-preset", "medium"];
    case "nvenc":
      return ["-rc", "vbr", "-cq", hardwareQuality, "-b:v", "0", "-preset", "p5"];
    case "vaapi":
      return ["-rc_mode", "CQP", "-qp", hardwareQuality];
    default:
      throw new Error(`No rate-control table for encoder ${encoder}`);
  }
}

/** Which of the encoder maps above `encoder` came from, for a rate-controlled target. */
function rateControlFamily(encoder: string): "software" | "nvenc" | "vaapi" | null {
  for (const target of RATE_CONTROLLED) {
    if (encoder === SOFTWARE[target]) return "software";
    if (encoder === NVENC[target]) return "nvenc";
    if (encoder === VAAPI[target]) return "vaapi";
  }
  return null;
}

/** Whether `encoder` is a VAAPI hardware encoder (`h264_vaapi`, `hevc_vaapi`). */
export function isVaapiEncoder(encoder: string): boolean {
  return rateControlFamily(encoder) === "vaapi";
}

/**
 * Threads VAAPI device initialization and surface upload into an ffmpeg
 * argument list when its video encoder (`-c:v`) is a VAAPI encoder (#3977).
 *
 * VAAPI encoders only accept `vaapi` hardware surfaces: ffmpeg needs
 * `-vaapi_device /dev/dri/renderD128` before `-i`, `format=nv12,hwupload`
 * at the tail of the video filter chain (appended to an existing `-vf` or
 * `-filter_complex` `[v]` output pad rather than passed as a second `-vf`
 * that would overwrite the route's filter), and no `-pix_fmt yuv420p` on
 * the output stream. Returns `args` unchanged for software and NVENC.
 */
export function withVaapiEncodeArgs(args: string[]): string[] {
  const cvIdx = args.indexOf("-c:v");
  const encoder = cvIdx !== -1 ? args[cvIdx + 1] : undefined;
  if (!encoder || !isVaapiEncoder(encoder)) return args;

  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-pix_fmt" && i + 1 < args.length) {
      i++;
      continue;
    }
    out.push(args[i]);
  }

  const vfIdx = out.indexOf("-vf");
  const fcIdx = out.indexOf("-filter_complex");
  if (vfIdx !== -1 && vfIdx + 1 < out.length) {
    const current = out[vfIdx + 1];
    if (current !== VAAPI_FILTER && !current.endsWith(`,${VAAPI_FILTER}`)) {
      out[vfIdx + 1] = current ? `${current},${VAAPI_FILTER}` : VAAPI_FILTER;
    }
  } else if (fcIdx !== -1 && fcIdx + 1 < out.length) {
    const current = out[fcIdx + 1];
    const suffix = `;[v]${VAAPI_FILTER}[v]`;
    if (!current.endsWith(suffix)) {
      if (!current.includes("[v]")) {
        throw new Error("withVaapiEncodeArgs: -filter_complex must label its video output pad [v]");
      }
      out[fcIdx + 1] = `${current}${suffix}`;
    }
  } else {
    const outCvIdx = out.indexOf("-c:v");
    out.splice(outCvIdx, 0, "-vf", VAAPI_FILTER);
  }

  if (!out.includes("-vaapi_device")) {
    out.unshift("-vaapi_device", VAAPI_DEVICE);
  }

  return out;
}

/**
 * `-c:v <encoder>` plus the matching rate control. Replaces the hand-written
 * `"-c:v", resolveEncoder("h264"), "-crf", "20", "-preset", "medium"` that
 * used to be copied into every video route, and is the only sanctioned way to
 * put an h264 or hevc encoder on a command line.
 */
export function videoCodecArgs(target: RateControlledTarget, crf: number): string[] {
  const encoder = resolveEncoder(target);
  return ["-c:v", encoder, ...rateControlArgs(encoder, crf)];
}

/**
 * Ceiling for {@link videoBitrateArgs}. ffmpeg stores `-bufsize` in a 32-bit
 * int, so a doubled rate above ~1.07 Gbit/s overflowed it and failed the
 * encode (#6008). 200 Mbit/s is above any real H.264 delivery rate, so a byte
 * budget that asks for more lands under target instead.
 */
const MAX_VIDEO_BITRATE_BPS = 200_000_000;

/**
 * `-c:v <encoder>` plus average-bitrate rate control, for tools that must land
 * under a byte budget (#1060). CRF targets a quality and cannot promise a
 * size, so a target-size tool has to spend its budget as a bitrate instead.
 *
 * `-maxrate` sits above the average so a fast-motion scene can borrow from
 * the buffer instead of being flattened, and `-bufsize` at two seconds keeps
 * that borrowing short enough that a clip cannot finish wildly over budget.
 * All three families read these as generic AVOptions, so no family table is
 * needed beyond the encoder row itself.
 */
export function videoBitrateArgs(target: RateControlledTarget, bitsPerSecond: number): string[] {
  if (!Number.isFinite(bitsPerSecond) || bitsPerSecond <= 0) {
    throw new Error(`videoBitrateArgs: bitrate must be positive, got ${bitsPerSecond}`);
  }
  const encoder = resolveEncoder(target);
  const family = rateControlFamily(encoder);
  if (!family) {
    throw new Error(`No bitrate table for encoder ${encoder}`);
  }
  // Round to whole kbps: sub-kilobit precision buys nothing and makes the
  // command line harder to read in a log.
  const rate = Math.min(bitsPerSecond, MAX_VIDEO_BITRATE_BPS);
  const kbps = (factor: number) => String(Math.round((rate * factor) / 1000) * 1000);
  const args = ["-b:v", kbps(1), "-maxrate", kbps(1.25), "-bufsize", kbps(2)];
  if (family === "software") args.push("-preset", "medium");
  return ["-c:v", encoder, ...args];
}

export interface SoftwareEncoderStatus {
  /** Software encoders this build does not list, in target order. */
  missing: string[];
  /** Why the encoder list could not be read. Null when it read fine. */
  probeError: string | null;
}

/**
 * Which software encoders the build lacks, for the startup log, so an admin
 * running a lean custom ffmpeg learns it at boot rather than from the first
 * failed job. Empty when the probe failed: `probeError` says why instead.
 */
export function softwareEncoderStatus(): SoftwareEncoderStatus {
  const { names, error } = encoderProbe();
  if (!names) return { missing: [], probeError: error };
  const missing = ALL_TARGETS.map((t) => SOFTWARE[t]).filter((name) => !names.has(name));
  return { missing, probeError: null };
}

export interface HwAccelStatus {
  /** The configured family, lowercased. Null when unset or empty. */
  requested: string | null;
  /** Whether `requested` names a family this seam knows about. */
  recognized: boolean;
  /** Hardware encoders this build lists and a trial encode ran, so they will be used. */
  active: string[];
  /** Hardware encoders this family maps to that the build does not list. */
  missing: string[];
  /** Hardware encoders the build lists that failed a trial encode (#1089). */
  unusable: string[];
  /** Targets the family has no hardware encoder for; they stay on software. */
  unmapped: EncoderTarget[];
  /**
   * Why the encoder list could not be read, when a probe was attempted. Null
   * when it read fine, and when no probe was needed.
   */
  probeError: string | null;
}

/**
 * What the current SNAPOTTER_HW_ACCEL setting will actually do. Callers log
 * this at startup so an admin who sets a family this build cannot run learns
 * it from the boot log rather than from unchanged encode times.
 *
 * Each listed hardware encoder is trial-encoded once (#1089), so `active` only
 * includes encoders that opened and encoded a frame on this host; listed
 * encoders that failed the trial land in `unusable`.
 */
export function hwAccelStatus(): HwAccelStatus {
  const { name, map } = requestedFamily();
  if (!map) {
    return {
      requested: name,
      recognized: false,
      active: [],
      missing: [],
      unusable: [],
      unmapped: [],
      probeError: null,
    };
  }

  const p = encoderProbe();
  const active: string[] = [];
  const missing: string[] = [];
  const unusable: string[] = [];
  for (const target of ALL_TARGETS) {
    const hardware = map[target];
    if (!hardware) continue;
    if (!p.names?.has(hardware)) missing.push(hardware);
    else if (canRun(p, hardware)) active.push(hardware);
    else unusable.push(hardware);
  }
  return {
    requested: name,
    recognized: true,
    active,
    missing,
    unusable,
    unmapped: ALL_TARGETS.filter((t) => !map[t]),
    probeError: p.error,
  };
}
