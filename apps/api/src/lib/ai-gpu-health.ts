import { getDispatcherStatus, isGpuAvailable } from "@snapotter/ai";

export const AI_GPU_FALLBACK_WARNING =
  "AI GPU fallback: CUDA was expected but the AI sidecar is running on CPU. Check the NVIDIA driver and CUDA libraries.";

export interface AiGpuHealth {
  gpu: boolean;
  device: "cuda" | "cpu" | null;
  gpuExpected: boolean;
  gpuFallback: boolean;
}

export function aiGpuHealth(): AiGpuHealth {
  const status = getDispatcherStatus();
  return {
    gpu: isGpuAvailable(),
    device: status.device,
    gpuExpected: status.gpuExpected,
    gpuFallback: status.gpuFallback,
  };
}

export function publicHealthWarning(): string | undefined {
  return getDispatcherStatus().gpuFallback ? AI_GPU_FALLBACK_WARNING : undefined;
}
