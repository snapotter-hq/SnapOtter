import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { FfprobeTimeoutError, type MediaInfo, probeMedia } from "@snapotter/media-engine";
import { SUBTITLE_INPUTS } from "@snapotter/shared";
import { isEngineCrash } from "@snapotter/shared/server";
import { env } from "../config.js";
import { isBinarySpawnFailure } from "../lib/binary-overrides.js";
import { type InputHandler, InputValidationError, type PreparedInput } from "./contract.js";

const NO_AUDIO_TRACK = "NO_AUDIO_TRACK";
export const NO_AUDIO_TRACK_MESSAGE =
  "This file has no audio track (no audio stream). Choose a file with audio and try again.";

/** Shared with tools that take a video but need its audio (extract-audio). */
export function noAudioTrackError(): InputValidationError {
  return new InputValidationError(NO_AUDIO_TRACK_MESSAGE, 400, undefined, NO_AUDIO_TRACK);
}

export type MediaInputKind = "video" | "audio" | "image" | "subtitle";

const SUBTITLE_EXT_SET = new Set<string>(SUBTITLE_INPUTS);

/** instanceof plus name/message checks so a dual copy of media-engine cannot revert timeouts to "Unrecognized". */
function isFfprobeTimeout(err: unknown): boolean {
  return (
    err instanceof FfprobeTimeoutError ||
    (err instanceof Error &&
      (err.name === "FfprobeTimeoutError" || /^ffprobe timed out after \d+s$/.test(err.message)))
  );
}

/**
 * True when the probe failed because the engine is missing or misconfigured,
 * rather than because the file is bad. Two ways to get here: nothing on PATH
 * and no override, which media-engine reports before spawning; or a spawn
 * failure (ENOENT for a missing FFPROBE_PATH, EACCES for a directory or missing
 * execute bit, ENOEXEC for a wrong-architecture binary, ENOMEM/EAGAIN).
 * Both are the operator's container. A real parse failure carries ffprobe's own
 * stderr and must keep being treated as a client error.
 */
function isEngineUnavailable(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (/\bffprobe binary not found\b/.test(err.message)) return true;
  return isBinarySpawnFailure(err);
}

/** Codecs WebM permits. Matroska holds anything, so only these keep the WebM name. */
const WEBM_VIDEO_CODECS = new Set(["vp8", "vp9", "av1"]);
const WEBM_AUDIO_CODECS = new Set(["vorbis", "opus"]);

const ISO_BMFF_CONTAINERS = new Set(["mov", "mp4", "m4a", "3gp", "3g2", "mj2"]);

/**
 * The source extensions a probed file could carry. ffprobe names containers,
 * not extensions: m4a, mp4 and mov share one ISO BMFF name, Opus arrives in an
 * Ogg container, and WebM is a Matroska subset. Map the probe to every
 * extension the content is a valid member of; the caller's sourceInputs decide
 * which of them a preset accepts. Cover art is an attached picture, not video.
 */
export function detectedMediaExtensions(info: MediaInfo): Set<string> {
  const found = new Set<string>();
  const families = new Set(
    info.container
      .toLowerCase()
      .split(",")
      .map((token) => token.trim()),
  );
  const videoStreams = info.streams.filter((s) => s.type === "video" && !s.attachedPic);
  const audioStreams = info.streams.filter((s) => s.type === "audio");
  const videoCodecs = videoStreams.map((s) => s.codec.toLowerCase());
  const audioCodecs = audioStreams.map((s) => s.codec.toLowerCase());

  if (families.has("mp3")) found.add(".mp3");
  if (families.has("wav") || families.has("w64")) found.add(".wav");
  if (families.has("flac")) found.add(".flac");
  if (families.has("aac")) found.add(".aac");
  if (families.has("aiff")) {
    found.add(".aiff");
    found.add(".aif");
  }
  if (families.has("amr")) found.add(".amr");
  if (families.has("ac3")) found.add(".ac3");
  if (families.has("avi")) found.add(".avi");
  if (families.has("flv")) found.add(".flv");
  if (families.has("gif")) found.add(".gif");
  if (families.has("asf")) {
    found.add(".wma");
    if (videoStreams.length) found.add(".wmv");
  }
  if (families.has("mpegts")) {
    found.add(".ts");
    found.add(".mts");
    found.add(".m2ts");
  }
  if (families.has("mpeg") || families.has("mpegvideo")) {
    found.add(".mpg");
    found.add(".mpeg");
  }
  if (families.has("ogg")) {
    found.add(".ogg");
    if (videoStreams.length) found.add(".ogv");
    if (audioCodecs.includes("opus")) found.add(".opus");
  }
  if ([...families].some((family) => ISO_BMFF_CONTAINERS.has(family))) {
    // The family is one container: an audio-only member is an m4a, one with a
    // real video stream is an mp4/mov/m4v/3gp.
    if (videoStreams.length) {
      found.add(".mp4");
      found.add(".mov");
      found.add(".m4v");
      found.add(".3gp");
    } else if (audioStreams.length) {
      found.add(".m4a");
    }
  }
  if (families.has("matroska") || families.has("webm")) {
    found.add(".mkv");
    const webmVideo = videoCodecs.every((codec) => WEBM_VIDEO_CODECS.has(codec));
    const webmAudio = audioCodecs.every((codec) => WEBM_AUDIO_CODECS.has(codec));
    if (webmVideo && webmAudio && (videoStreams.length || audioStreams.length)) found.add(".webm");
  }
  return found;
}

/**
 * True when a probed file is one of the source formats the tool accepts. An
 * unmapped container falls back to the declared extension: the handler has
 * already probed it as media of the right kind, and a few exotic containers
 * (e.g. a video-kind GIF) have no stable extension mapping.
 */
export function acceptsSourceFormat(
  info: MediaInfo,
  accepted: readonly string[],
  filename: string,
): boolean {
  const detected = detectedMediaExtensions(info);
  if (detected.size === 0) return accepted.includes(extname(filename).toLowerCase());
  return accepted.some((ext) => detected.has(ext.toLowerCase()));
}

function describeDetectedFormat(info: MediaInfo, filename: string): string {
  const detected = [...detectedMediaExtensions(info)].sort();
  if (detected.length > 0) return detected.join(" or ");
  return extname(filename).toLowerCase() || "an unsupported format";
}

/**
 * Video/audio/image/subtitle validation via capped ffprobe (spec 4.7).
 * ffprobe needs a real file (mp4 moov atoms may trail), so the buffer
 * lands in the scratch dir for video/audio/image kinds.  Subtitle kind
 * skips ffprobe entirely (text-based, extension + content checks only).
 */
export class MediaInputHandler implements InputHandler {
  constructor(private kind: MediaInputKind) {}

  async prepare(
    raw: Buffer,
    filename: string,
    opts: {
      scratchDir: string;
      signal?: AbortSignal;
      acceptedSourceInputs?: readonly string[];
    },
  ): Promise<PreparedInput> {
    opts.signal?.throwIfAborted();
    if (this.kind === "subtitle") {
      return this.prepareSubtitle(raw, filename);
    }

    const probeDir = join(opts.scratchDir, `probe-${randomUUID()}`);
    await mkdir(probeDir, { recursive: true });
    const probePath = join(probeDir, "input");
    try {
      opts.signal?.throwIfAborted();
      await writeFile(probePath, raw, { signal: opts.signal });
      let info: Awaited<ReturnType<typeof probeMedia>>;
      try {
        info = await probeMedia(probePath, { signal: opts.signal });
      } catch (err) {
        opts.signal?.throwIfAborted();
        if (err instanceof Error && err.name === "AbortError") {
          throw err;
        }
        // An absent engine is the operator's container, not the caller's file.
        // Reporting it as a corrupt upload sends them to inspect a file that is
        // perfectly fine, and hides the one fact that would fix it.
        if (isEngineUnavailable(err)) {
          const converted = new InputValidationError(
            "Media processing is unavailable on this server because ffmpeg is not installed.",
            503,
            "Install ffmpeg in the container or set FFMPEG_PATH and FFPROBE_PATH.",
            "ENGINE_UNAVAILABLE",
          );
          converted.cause = err;
          throw converted;
        }
        // ffprobe crashing is the engine's fault, not proof the upload is bad,
        // so it stays a reported 500 (#4684).
        if (isEngineCrash(err)) throw err;
        if (isFfprobeTimeout(err)) {
          throw new InputValidationError(
            `Could not inspect this ${this.kind} file within the time limit. It may be malformed; try a different file.`,
          );
        }
        // ffprobe could not parse the upload. Surface a clean message; the raw
        // tool error is intentionally not exposed to the client, and a bad
        // upload is not a server fault worth logging from this low-level handler.
        throw new InputValidationError(
          `Unrecognized ${this.kind} file. It may be corrupt or in an unsupported format.`,
        );
      }
      opts.signal?.throwIfAborted();
      const videoStream =
        info.streams.find((s) => s.type === "video" && !s.attachedPic) ??
        info.streams.find((s) => s.type === "video");
      const hasVideo = videoStream !== undefined;
      const hasAudio = info.streams.some((s) => s.type === "audio");
      const width = videoStream?.width ?? null;
      const height = videoStream?.height ?? null;

      // ffprobe reports still images as single-frame video streams in
      // *_pipe/image2 containers with no duration.
      const IMAGE_CONTAINER_RE =
        /(^|,)(png_pipe|image2|bmp_pipe|gif_pipe|jpeg_pipe|tiff_pipe|webp_pipe|svg_pipe)($|,)/;
      const isStillImage = IMAGE_CONTAINER_RE.test(info.container) && info.durationS === null;

      if (this.kind === "image") {
        // Image kind: accept still images only; reject audio-only and real videos
        if (!hasVideo) {
          throw new InputValidationError("File is not a still image");
        }
        if (!isStillImage) {
          throw new InputValidationError("File is not a still image");
        }
        return { buffer: raw, filename, durationS: info.durationS, width, height };
      }

      if (this.kind === "video" && !hasVideo) {
        throw new InputValidationError(
          "This file has no video track (no video stream). Choose a video file and try again.",
        );
      }
      if (this.kind === "video" && isStillImage) {
        throw new InputValidationError("File is a still image, not a video");
      }
      if (this.kind === "audio" && !hasAudio) {
        throw noAudioTrackError();
      }

      // A conversion preset promises one source format. Generic converters
      // leave acceptedSourceInputs unset and take any decodable input.
      const acceptedSourceInputs = opts.acceptedSourceInputs;
      if (
        (this.kind === "video" || this.kind === "audio") &&
        acceptedSourceInputs?.length &&
        !acceptsSourceFormat(info, acceptedSourceInputs, filename)
      ) {
        throw new InputValidationError(
          `This preset accepts ${acceptedSourceInputs.join(", ")} inputs; this file is detected as ${describeDetectedFormat(info, filename)}.`,
          415,
          undefined,
          "UNSUPPORTED_SOURCE_FORMAT",
        );
      }

      const durationCap =
        this.kind === "video" ? env.MAX_VIDEO_DURATION_S : env.MAX_AUDIO_DURATION_S;
      if (durationCap > 0 && info.durationS !== null && info.durationS > durationCap) {
        throw new InputValidationError(
          `Duration ${Math.round(info.durationS)}s exceeds the maximum of ${durationCap}s`,
        );
      }
      if (
        this.kind === "video" &&
        env.MAX_VIDEO_BITRATE_KBPS > 0 &&
        info.bitrateKbps !== null &&
        info.bitrateKbps > env.MAX_VIDEO_BITRATE_KBPS
      ) {
        throw new InputValidationError(
          `Bitrate ${info.bitrateKbps}kbps exceeds the maximum of ${env.MAX_VIDEO_BITRATE_KBPS}kbps`,
        );
      }
      return { buffer: raw, filename, durationS: info.durationS, width, height };
    } catch (err) {
      opts.signal?.throwIfAborted();
      throw err;
    } finally {
      await rm(probeDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  private prepareSubtitle(raw: Buffer, filename: string): PreparedInput {
    const ext = extname(filename).toLowerCase();
    if (!SUBTITLE_EXT_SET.has(ext)) {
      throw new InputValidationError("Not a valid subtitle file (.srt, .vtt, .ass)");
    }
    const limitMb = env.MAX_SUBTITLE_SIZE_MB;
    if (limitMb > 0 && raw.length > limitMb * 1024 * 1024) {
      const sizeMb = (raw.length / (1024 * 1024)).toFixed(1);
      throw new InputValidationError(
        `Subtitle file is ${sizeMb} MB, over the ${limitMb} MB limit (MAX_SUBTITLE_SIZE_MB)`,
      );
    }
    // A UTF-16 file (Notepad's "Unicode") puts a NUL between ASCII characters,
    // so decoded as UTF-8 it never matches the sniff below (#5051). Every
    // subtitle tool then gets it as UTF-8, which ffmpeg reads without
    // -sub_charenc.
    const utf16 = decodeUtf16WithBom(raw);
    const text = utf16 ?? new TextDecoder("utf-8", { fatal: false }).decode(raw);
    // Detect the SRT/VTT cue timecode arrow (e.g. "00:00:01,000 --> 00:00:04,000")
    // by requiring the surrounding timestamp, not a bare "-->" (which also matches
    // non-subtitle text and tripped CodeQL's HTML-comment heuristic).
    const looksLikeSubtitle =
      /\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}\s*-->/.test(text) || /\[Script Info\]/i.test(text);
    if (!looksLikeSubtitle) {
      throw new InputValidationError("Not a valid subtitle file (.srt, .vtt, .ass)");
    }
    return { buffer: utf16 === null ? raw : Buffer.from(utf16, "utf8"), filename };
  }
}

/**
 * The text of a buffer that starts with a UTF-16 byte order mark, without the
 * mark, or null when it has none. A trailing odd byte is dropped.
 */
export function decodeUtf16WithBom(raw: Buffer): string | null {
  if (raw.length < 2) return null;
  const littleEndian = raw[0] === 0xff && raw[1] === 0xfe;
  const bigEndian = raw[0] === 0xfe && raw[1] === 0xff;
  if (!littleEndian && !bigEndian) return null;
  const body = Buffer.from(raw.subarray(2, raw.length - (raw.length % 2)));
  if (bigEndian) body.swap16();
  return body.toString("utf16le");
}
