import { spawnSync } from "node:child_process";

let ffmpegPath: string | null | undefined;
let ffprobePath: string | null | undefined;
const filterCache = new Map<string, boolean>();

function which(bin: string): string | null {
  const res = spawnSync(process.platform === "win32" ? "where" : "which", [bin], {
    encoding: "utf8",
  });
  if (res.status === 0 && res.stdout.trim()) return res.stdout.trim().split("\n")[0];
  return null;
}

/** FFMPEG_PATH env override, else $PATH. Null when unavailable. Cached. */
export function resolveFfmpeg(): string | null {
  if (ffmpegPath === undefined) ffmpegPath = process.env.FFMPEG_PATH || which("ffmpeg");
  return ffmpegPath;
}

export function resolveFfprobe(): string | null {
  if (ffprobePath === undefined) ffprobePath = process.env.FFPROBE_PATH || which("ffprobe");
  return ffprobePath;
}

export function ffmpegAvailable(): boolean {
  return resolveFfmpeg() !== null && resolveFfprobe() !== null;
}

/**
 * True when the resolved ffmpeg build ships the named filter. A static build
 * can omit filters (drawtext needs libfreetype), and a missing filter fails
 * at run time with "No such filter", so presence of the binary is not enough
 * for a test that depends on the filter.
 */
export function ffmpegHasFilter(name: string): boolean {
  if (!ffmpegAvailable()) return false;
  const cached = filterCache.get(name);
  if (cached !== undefined) return cached;
  const res = spawnSync(resolveFfmpeg() as string, ["-hide_banner", "-filters"], {
    encoding: "utf8",
  });
  const found =
    res.status === 0 && res.stdout.split("\n").some((line) => line.trim().split(/\s+/)[1] === name);
  filterCache.set(name, found);
  return found;
}
