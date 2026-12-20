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
import {
  FEEDBACK_BASE_PROPERTIES,
  FEEDBACK_STRING_PROPERTIES,
} from "../../../apps/api/src/lib/analytics.js";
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

  it("documents every closed-set enum value in the event row that uses it", () => {
    const groups: Array<[string, readonly string[], string[]]> = [
      ["AI_BUNDLE_ACTIONS", AI_BUNDLE_ACTIONS, ["ai_bundle_action"]],
      ["AI_INSTALL_ERROR_KINDS", AI_INSTALL_ERROR_KINDS, ["ai_bundle_action"]],
      ["AUTH_LOGIN_FAILURE_REASONS", AUTH_LOGIN_FAILURE_REASONS, ["auth_login_failed"]],
      ["TOOL_USED_STEPS", TOOL_USED_STEPS, ["tool_used"]],
      ["DESKTOP_SETUP_TRIGGERS", DESKTOP_SETUP_TRIGGERS, ["desktop_setup_started"]],
      ["DESKTOP_SETUP_STAGES", DESKTOP_SETUP_STAGES, ["desktop_setup_failed"]],
      ["DESKTOP_WSL_STATUSES", DESKTOP_WSL_STATUSES, ["desktop_setup_started"]],
      ["DESKTOP_PREREQ_KINDS", DESKTOP_PREREQ_KINDS, ["desktop_prereq_action"]],
      ["DESKTOP_PREREQ_OUTCOMES", DESKTOP_PREREQ_OUTCOMES, ["desktop_prereq_action"]],
      ["DESKTOP_UPDATE_TRIGGERS", DESKTOP_UPDATE_TRIGGERS, ["desktop_update_checked"]],
      ["DESKTOP_UPDATE_CHECK_RESULTS", DESKTOP_UPDATE_CHECK_RESULTS, ["desktop_update_checked"]],
      ["DESKTOP_UPDATE_ACTIONS", DESKTOP_UPDATE_ACTIONS, ["desktop_update_action"]],
    ];
    const missing: string[] = [];
    for (const [name, values, events] of groups) {
      for (const event of events) {
        const row = documentedKeysFor(event);
        for (const value of values) {
          if (!row.includes(`\`${value}\``)) missing.push(`${name}.${value} @ ${event}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("documents every feedback property in each feedback event row", () => {
    const feedbackKeys = [
      ...FEEDBACK_BASE_PROPERTIES.filter((key) => !ENVELOPE_KEYS.has(key)),
      ...FEEDBACK_STRING_PROPERTIES,
    ].filter((key, index, all) => all.indexOf(key) === index);
    const missing: string[] = [];
    for (const event of ["feedback_submitted", "onboarding_survey_submitted"]) {
      const row = documentedKeysFor(event);
      for (const key of missingKeySpans(row, feedbackKeys)) {
        missing.push(`${event}.${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("documents the public-site CTA event and its properties", () => {
    expect(doc).toContain("`landing_cta_clicked`");
    const row = documentedKeysFor("landing_cta_clicked");
    expect(missingKeySpans(row, ["cta", "location", "detail", "href", "locale"])).toEqual([]);
  });

  it("documents the SDK extension-event filter on client events", () => {
    expect(doc).toContain("`$conversations_loaded`");
    expect(doc).toContain("$pageview");
    expect(doc).toContain("$pageleave");
    expect(doc).toContain("$web_vitals");
  });
});
