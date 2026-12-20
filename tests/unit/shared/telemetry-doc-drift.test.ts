// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  AI_BUNDLE_ACTIONS,
  AI_INSTALL_ERROR_KINDS,
  ANALYTICS_EVENTS,
  AUTH_LOGIN_FAILURE_REASONS,
  DESKTOP_PREREQ_KINDS,
  DESKTOP_PREREQ_OUTCOMES,
  DESKTOP_SETUP_STAGES,
  DESKTOP_SETUP_TRIGGERS,
  DESKTOP_UPDATE_ACTIONS,
  DESKTOP_UPDATE_CHECK_RESULTS,
  DESKTOP_UPDATE_TRIGGERS,
  DESKTOP_WSL_STATUSES,
  TOOL_USED_STEPS,
} from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { ANALYTICS_ALLOWLIST } from "../../../apps/api/src/lib/analytics-allowlist.js";

const doc = readFileSync(fileURLToPath(new URL("../../../TELEMETRY.md", import.meta.url)), "utf8");

// Keys every server/client event carries as envelope metadata rather than from
// the event row's own schema.
const ENVELOPE_KEYS = new Set(["app_version", "instance_id", "deploy_mode"]);

function documentedKeysFor(event: string): string {
  const prefix = `| \`${event}\` |`;
  const line = doc.split("\n").find((row) => row.startsWith(prefix));
  expect(line, `TELEMETRY.md has a table row for ${event}`).toBeDefined();
  return line ?? "";
}

function missingKeySpans(text: string, keys: Iterable<string>): string[] {
  return [...keys].filter((key) => !text.includes(`\`${key}\``));
}

// Keep the contributor-facing event dictionary honest: every analytics event,
// allow-listed property, and closed-set enum value in code must be documented
// in TELEMETRY.md. Adding an event or a property without documenting it fails.
describe("TELEMETRY.md event dictionary", () => {
  it("documents every ANALYTICS_EVENTS value", () => {
    const undocumented = Object.values(ANALYTICS_EVENTS).filter(
      (event) => !doc.includes(`\`${event}\``),
    );
    expect(undocumented).toEqual([]);
  });

  it("documents every server allow-listed event property in its row", () => {
    const missing: string[] = [];
    for (const [event, keys] of Object.entries(ANALYTICS_ALLOWLIST)) {
      const row = documentedKeysFor(event);
      for (const key of missingKeySpans(
        row,
        [...keys].filter((key) => !ENVELOPE_KEYS.has(key)),
      )) {
        missing.push(`${event}.${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("documents every closed-set enum used by an analytics event", () => {
    const groups: Record<string, readonly string[]> = {
      AI_BUNDLE_ACTIONS,
      AI_INSTALL_ERROR_KINDS,
      AUTH_LOGIN_FAILURE_REASONS,
      TOOL_USED_STEPS,
      DESKTOP_SETUP_TRIGGERS,
      DESKTOP_SETUP_STAGES,
      DESKTOP_WSL_STATUSES,
      DESKTOP_PREREQ_KINDS,
      DESKTOP_PREREQ_OUTCOMES,
      DESKTOP_UPDATE_TRIGGERS,
      DESKTOP_UPDATE_CHECK_RESULTS,
      DESKTOP_UPDATE_ACTIONS,
    };
    const missing: string[] = [];
    for (const [name, values] of Object.entries(groups)) {
      for (const value of values) {
        if (!doc.includes(`\`${value}\``)) missing.push(`${name}.${value}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("documents every feedback property and the public-site CTA event", () => {
    const feedbackKeys = [
      "feedback_version",
      "source",
      "contact_ok",
      "survey_id",
      "prompt_variant",
      "sentiment",
      "feedback_type",
      "message",
      "contact_email",
      "contact_name",
      "company",
      "tool_id",
      "search_query",
      "job_status",
      "install_method",
      "usage_type",
      "important_areas",
      "friction_area",
      "prior_tool",
      "selfhost_motivation",
      "discovery_source",
      "error_category",
    ];
    expect(missingKeySpans(doc, feedbackKeys)).toEqual([]);
    expect(doc).toContain("`landing_cta_clicked`");
    expect(missingKeySpans(doc, ["cta", "location", "href", "locale"])).toEqual([]);
  });

  it("documents the SDK extension-event filter on client events", () => {
    expect(doc).toContain("`$conversations_loaded`");
    expect(doc).toContain("$pageview");
    expect(doc).toContain("$pageleave");
    expect(doc).toContain("$web_vitals");
  });
});
