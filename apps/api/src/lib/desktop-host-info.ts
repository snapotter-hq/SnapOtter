import type { InstanceStartedProperties } from "@snapotter/shared";
import { isDesktopMode } from "./desktop-mode.js";

type DesktopHostProperties = Pick<
  InstanceStartedProperties,
  | "host_os"
  | "host_arch"
  | "install_format"
  | "runtime_backend"
  | "host_ram_gb"
  | "host_cpus"
  | "host_free_disk_gb"
>;

const HOST_OS = ["win32", "darwin", "linux"] as const;
const HOST_ARCH = ["arm64", "amd64"] as const;
const INSTALL_FORMATS = ["exe-nsis", "dmg", "appimage", "deb"] as const;
const RUNTIME_BACKENDS = ["wsl2", "vz-vfkit", "bwrap"] as const;

/** Host facts only the server launch environment may supply. */
export const DESKTOP_HOST_FACT_KEYS = [
  "host_os",
  "host_arch",
  "install_format",
  "runtime_backend",
  "host_ram_gb",
  "host_cpus",
  "host_free_disk_gb",
] as const;

// Ceilings far past any desktop machine. With the rounding below they keep the
// numbers as coarse as every other event property, whatever the shell sends.
const MAX_RAM_GB = 4096;
const MAX_CPUS = 1024;
const MAX_FREE_DISK_GB = 100_000;

// Free disk moves on every launch, so an exact figure would work as a weak
// fingerprint across launches. Report the lower edge of a coarse bucket. The
// shell sends decimal GB (bytes / 1e9) on every platform.
const FREE_DISK_BUCKETS_GB = [0, 10, 25, 50, 100, 250, 500, 1000, 2000] as const;

function oneOf<T extends string>(allowed: readonly T[], value: string | undefined): T | undefined {
  return allowed.find((candidate) => candidate === value);
}

/**
 * A plain decimal such as "16" or "212.5", rounded and capped at max. Number()
 * alone would also take "0x10", "1e3" and " 16 ", so anything but digits with
 * an optional fraction is dropped.
 */
function wholeNumber(value: string | undefined, max: number): number | undefined {
  if (value === undefined || !/^\d+(\.\d+)?$/.test(value)) return undefined;
  return Math.min(Math.round(Number(value)), max);
}

function freeDiskBucket(gb: number): number {
  let bucket = 0;
  for (const edge of FREE_DISK_BUCKETS_GB) if (gb >= edge) bucket = edge;
  return bucket;
}

/**
 * What the desktop shell told the runtime about the machine it runs on. Only
 * the fixed vocabularies and capped whole numbers pass; anything else is
 * dropped, so a buggy shell can't put free text into an analytics event or a
 * Sentry tag. It must never throw: index.ts builds instance_started from it
 * outside trackEvent's try, so a throw here would stop the boot.
 */
export function desktopHostProperties(env: NodeJS.ProcessEnv = process.env): DesktopHostProperties {
  if (!isDesktopMode(env)) return {};
  const props: DesktopHostProperties = {};
  const hostOs = oneOf(HOST_OS, env.SNAPOTTER_HOST_OS);
  if (hostOs) props.host_os = hostOs;
  const hostArch = oneOf(HOST_ARCH, env.SNAPOTTER_HOST_ARCH);
  if (hostArch) props.host_arch = hostArch;
  const installFormat = oneOf(INSTALL_FORMATS, env.SNAPOTTER_INSTALL_FORMAT);
  if (installFormat) props.install_format = installFormat;
  const backend = oneOf(RUNTIME_BACKENDS, env.SNAPOTTER_RUNTIME_BACKEND);
  if (backend) props.runtime_backend = backend;
  const ram = wholeNumber(env.SNAPOTTER_HOST_RAM_GB, MAX_RAM_GB);
  if (ram !== undefined) props.host_ram_gb = ram;
  const cpus = wholeNumber(env.SNAPOTTER_HOST_CPUS, MAX_CPUS);
  if (cpus !== undefined) props.host_cpus = cpus;
  const disk = wholeNumber(env.SNAPOTTER_HOST_FREE_DISK_GB, MAX_FREE_DISK_GB);
  if (disk !== undefined) props.host_free_disk_gb = freeDiskBucket(disk);
  return props;
}

/** The subset Sentry tags errors with: three low-cardinality strings. */
export function desktopSentryTags(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const props = desktopHostProperties(env);
  const tags: Record<string, string> = {};
  if (props.host_os) tags.host_os = props.host_os;
  if (props.install_format) tags.install_format = props.install_format;
  if (props.runtime_backend) tags.runtime_backend = props.runtime_backend;
  return tags;
}
