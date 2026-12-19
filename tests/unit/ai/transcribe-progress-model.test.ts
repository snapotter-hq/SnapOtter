// Issue #4618: a long transcribe-audio job tied progress to the segment count
// (min(20 + segments, 90)), so a 532 segment file sat at 90% for most of its
// run, and the model size was fixed to faster-whisper-small.
//
// The fakes and scenarios live in packages/ai/python/tests/transcribe_scenarios.py
// and are shared with the pytest file next to it. This spec is the CI gate:
// the runners have python3 but no pytest, so it spawns each scenario and
// asserts on the frames and model init it returns.

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hasPython, pythonBin } from "../../helpers/python-gate.js";

const SCENARIOS = join(
  process.cwd(),
  "packages",
  "ai",
  "python",
  "tests",
  "transcribe_scenarios.py",
);

type Frame = [number, string];

interface ScenarioResult {
  frames: Frame[];
  result: { success?: boolean; error?: string } | null;
  inits: Array<{
    modelRef: string;
    device: string;
    computeType: string;
    localFilesOnly: boolean;
  }>;
}

function runScenario(name: string): ScenarioResult {
  const res = spawnSync(pythonBin as string, [SCENARIOS, name], {
    encoding: "utf8",
    timeout: 20_000,
  });
  if (res.status !== 0) throw new Error(`python3 failed for ${name}: ${res.stderr}`);
  return JSON.parse(res.stdout.trim()) as ScenarioResult;
}

function percents(frames: Frame[]): number[] {
  return frames.map(([percent]) => percent);
}

describe.skipIf(!hasPython)("transcribe.py progress tracks audio position (#4618)", () => {
  it("maps each segment to its position in the file, not its count", () => {
    const { frames } = runScenario("progress-position");

    // Ends 100, 450, 900, 1620 and 1799 of 1800 seconds, mapped over 20..94.
    expect(percents(frames)).toEqual([5, 20, 24, 38, 57, 86, 93, 95]);
  });

  it("keeps climbing across a 532 segment file instead of sitting at 90", () => {
    const { frames } = runScenario("progress-many-segments");
    const percent = percents(frames);

    expect(percent[0]).toBe(5);
    expect(percent[1]).toBe(20);
    expect(percent.at(-1)).toBe(95);
    // The count ramp emitted 14 frames and then nothing. Position mapping
    // emits one per percent, so most of the 20..94 range appears.
    expect(new Set(percent.slice(1, -1)).size).toBeGreaterThan(40);
    for (let i = 1; i < percent.length; i++) {
      expect(percent[i]).toBeGreaterThanOrEqual(percent[i - 1]);
    }
  });

  it("emits at most one frame per percent", () => {
    const { frames } = runScenario("progress-rate-limit");

    // Ten segments inside one second of a ten minute file are all still 20%.
    expect(frames.filter(([, stage]) => stage === "Transcribing")).toEqual([[20, "Transcribing"]]);
  });

  it("falls back to the segment count when the file has no duration", () => {
    const { frames } = runScenario("progress-no-duration");

    expect(percents(frames)).toEqual([5, 20, 25, 30, 95]);
  });
});

describe.skipIf(!hasPython)("transcribe.py model selection (#4618)", () => {
  it("defaults to the bundled small model", () => {
    const { inits } = runScenario("model-default");

    expect(inits).toHaveLength(1);
    expect(inits[0].modelRef.replaceAll("\\", "/")).toMatch(/faster-whisper-small$/);
    expect(inits[0].localFilesOnly).toBe(true);
  });

  it("loads an explicitly selected model directory", () => {
    const { inits } = runScenario("model-explicit-local");

    expect(inits).toHaveLength(1);
    expect(inits[0].modelRef.replaceAll("\\", "/")).toMatch(/faster-whisper-medium$/);
    expect(inits[0].localFilesOnly).toBe(true);
  });

  it("uses the Hugging Face repo only when runtime downloads are enabled", () => {
    const { inits } = runScenario("model-download");

    expect(inits).toHaveLength(1);
    expect(inits[0].modelRef).toBe("Systran/faster-whisper-base");
    expect(inits[0].localFilesOnly).toBe(false);
  });

  it("names the selected model when it is missing and downloads are disabled", () => {
    const { result } = runScenario("model-offline-missing");

    expect(result?.success).toBe(false);
    expect(result?.error).toContain("faster-whisper-base");
    expect(result?.error).toContain("SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1");
  });

  it("rejects a model size outside the supported set", () => {
    const { result } = runScenario("model-unknown");

    expect(result?.success).toBe(false);
    expect(result?.error).toContain("Unsupported transcription model");
  });
});
