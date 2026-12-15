import { readFileSync } from "node:fs";
import { availableSidecarMemoryBytes } from "@snapotter/ai";

// Measured on an amd64 CPU host (#670): SD1.5 inpainting is OOM-killed at the
// stock 6g compose limit and completes at 8g (503s). GPU hosts run it in VRAM,
// so only CPU inference needs this floor.
const HQ_CPU_MIN_MEMORY_BYTES = 7.5 * 1024 ** 3;

/** Effective cgroup memory limit, or null when unlimited or unknown (bare metal). */
export function containerMemoryLimitBytes(): number | null {
  for (const path of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) {
    let raw: string;
    try {
      raw = readFileSync(path, "utf8").trim();
    } catch {
      continue;
    }
    if (raw === "max") return null;
    const value = Number(raw);
    if (!Number.isFinite(value)) return null;
    // cgroup v1 reports "unlimited" as a page-rounded near-2^63 sentinel.
    if (value >= 2 ** 60) return null;
    return value;
  }
  return null;
}

/** Refusal message when HQ inpainting cannot fit this container, else null. */
export function hqCpuMemoryRefusal(
  gpuAvailable: boolean,
  limitBytes: number | null,
): string | null {
  if (gpuAvailable || limitBytes === null || limitBytes >= HQ_CPU_MIN_MEMORY_BYTES) {
    return null;
  }
  const gib = (limitBytes / 1024 ** 3).toFixed(1);
  return (
    `HQ inpainting needs at least 8g of container memory on CPU hosts ` +
    `(this container is limited to ${gib}g). Raise mem_limit or use the fast quality mode.`
  );
}

/**
 * Peak memory of the birefnet-hr-matting path on CPU (#4510, #4744, #4808). The
 * sidecar feeds that model a fixed 2048x2048 input whatever the source size, so
 * the peak does not scale with the image. Measured CPU peaks in the codebase
 * are 16.1 GB (50x50, #4510), 20.9 GB (572x1024, #4510), and 21.5 GB (#4744).
 * 22 GiB sits just above the highest measured CPU peak, replacing the earlier
 * 25 GiB ceiling.
 */
const HR_MATTING_CPU_ESTIMATE_GIB = 22;
export const HR_MATTING_CPU_ESTIMATE_BYTES = HR_MATTING_CPU_ESTIMATE_GIB * 1024 ** 3;

export const HR_MATTING_MEMORY_MESSAGE =
  "This image is too large for the memory available on this host. " +
  `High-resolution matting needs about ${HR_MATTING_CPU_ESTIMATE_GIB} GB of free memory on a CPU host, so use a larger host.`;

/**
 * Memory currently available to a new Python sidecar workload: the tighter of
 * host MemAvailable and the container's remaining cgroup budget (with
 * reclaimable file cache discounted), or null when unknown.
 */
export function availableMemoryBytes(): number | null {
  return availableSidecarMemoryBytes();
}

/** Refusal for high-resolution matting that would not fit in available memory, else null. */
export function hrMattingMemoryRefusal(
  gpuAvailable: boolean,
  availableBytes: number | null,
): string | null {
  if (gpuAvailable || availableBytes === null || availableBytes >= HR_MATTING_CPU_ESTIMATE_BYTES) {
    return null;
  }
  return HR_MATTING_MEMORY_MESSAGE;
}
