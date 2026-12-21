// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ANALYTICS_EVENTS } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { CLIENT_ANALYTICS_ALLOWLIST } from "../../../apps/web/src/lib/analytics.js";

// Hand-written mirror of the client egress allowlist. It stays a copy so a
// mutant that deletes a literal from the source is caught here too. The tie to
// the shared property interfaces lives in analytics.ts, where each list is typed
// against its event interface, so a key added to an interface (or a stale key
// left on the allowlist) fails typecheck in either direction (#2352).
const MIRROR: Record<string, string[]> = {
  tool_opened: ["tool_id", "category", "modality"],
  file_added: ["tool_id", "file_count"],
  tool_started: ["tool_id", "is_batch", "file_count"],
  tool_client_error: ["error_name", "tool_id", "phase"],
  result_downloaded: ["tool_id"],
  result_saved: ["tool_id"],
  search: ["results_count", "clicked_tool_id"],
  ai_bundle_prompted: ["bundle_id", "tool_id"],
  ai_bundle_requested: ["bundle_id", "tool_id"],
  batch_processed: ["tool_id", "file_count", "status", "reason", "total_bytes", "failed_count"],
  editor_opened: [],
  editor_tool_used: ["editor_tool"],
  editor_exported: ["output_format", "status", "reason"],
  pipeline_opened: [],
  pipeline_step_added: ["tool_id"],
  pipeline_saved: ["step_count"],
  pipeline_template_selected: ["template_id"],
  starter_job_clicked: ["tool_id"],
  sponsor_clicked: [],
  tool_suggestion_clicked: ["source_tool_id", "target_tool_id"],
  home_file_dropped: ["file_count", "input_format", "suggestion_count"],
  home_tool_suggestion_clicked: ["tool_id", "intent", "file_count"],
  automation_prompt_shown: ["step_count"],
  automation_prompt_accepted: ["step_count"],
  feedback_prompt_shown: ["source", "survey_id", "prompt_variant"],
  feedback_prompt_dismissed: ["source", "survey_id", "prompt_variant", "dismiss_kind"],
  tool_run_degraded: ["tool_id", "is_batch", "trigger", "had_evidence"],
};

describe("client analytics allowlist", () => {
  it("mirrors the source exactly, in both directions", () => {
    expect(Object.keys(CLIENT_ANALYTICS_ALLOWLIST).sort()).toEqual(Object.keys(MIRROR).sort());
    for (const [event, keys] of Object.entries(MIRROR)) {
      expect([...(CLIENT_ANALYTICS_ALLOWLIST[event] ?? [])].sort()).toEqual([...keys].sort());
    }
  });

  it("only names real analytics events", () => {
    const known = new Set<string>(Object.values(ANALYTICS_EVENTS));
    const unknown = Object.keys(CLIENT_ANALYTICS_ALLOWLIST).filter((event) => !known.has(event));
    expect(unknown).toEqual([]);
  });

  it("documents every client allow-listed event property in its TELEMETRY.md row", () => {
    const doc = readFileSync(
      fileURLToPath(new URL("../../../TELEMETRY.md", import.meta.url)),
      "utf8",
    );
    const envelopeKeys = new Set(["app_version", "instance_id", "deploy_mode"]);
    const missing: string[] = [];
    for (const [event, keys] of Object.entries(CLIENT_ANALYTICS_ALLOWLIST)) {
      const row = doc.split("\n").find((line) => line.startsWith(`| \`${event}\` |`));
      expect(row, `TELEMETRY.md has a row for ${event}`).toBeDefined();
      for (const key of keys) {
        if (!envelopeKeys.has(key) && !(row ?? "").includes(`\`${key}\``)) {
          missing.push(`${event}.${key}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
