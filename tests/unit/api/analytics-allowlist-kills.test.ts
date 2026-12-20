import {
  AI_BUNDLE_ACTIONS,
  AI_INSTALL_ERROR_KINDS,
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
  ANALYTICS_ALLOWLIST,
  sanitizeEventProperties,
} from "../../../apps/api/src/lib/analytics-allowlist.js";

// Feed every allow-listed key through the sanitizer and assert it survives. Each
// assertion pins one string literal in the ALLOWED sets: a mutant that blanks
// "duration_ms" (etc.) removes it from the set, so the value is dropped and the
// matching case fails. The mirror below is also compared to ANALYTICS_ALLOWLIST
// exactly (#4503), so a key added to or removed from the source fails here even
// when no event emits it.
const ALLOWED: Record<string, string[]> = {
  tool_used: [
    "tool_id",
    "status",
    "duration_ms",
    "category",
    "is_ai_tool",
    "is_batch",
    "input_format",
    "output_format",
    "bytes_in",
    "bytes_out",
    "execution_hint",
    "error_code",
    "error_kind",
    "step",
    "app_version",
  ],
  pipeline_executed: [
    "step_count",
    "tool_ids",
    "is_batch",
    "file_count",
    "duration_ms",
    "status",
    "error_code",
    "app_version",
  ],
  ai_bundle_action: ["bundle_id", "action", "duration_ms", "error_kind", "app_version"],
  instance_started: [
    "arch",
    "os_platform",
    "deploy_mode",
    "gpu_present",
    "app_version",
    "host_os",
    "host_arch",
    "install_format",
    "runtime_backend",
    "host_ram_gb",
    "host_cpus",
    "host_free_disk_gb",
  ],
  auth_login: ["method", "app_version"],
  auth_login_failed: ["method", "reason", "app_version"],
  desktop_setup_started: [
    "trigger",
    "wsl_status",
    "host_os",
    "install_format",
    "runtime_backend",
    "app_version",
  ],
  desktop_setup_completed: [
    "trigger",
    "duration_ms",
    "host_os",
    "install_format",
    "runtime_backend",
    "app_version",
  ],
  desktop_setup_failed: [
    "failed_stage",
    "error_code",
    "trigger",
    "duration_ms",
    "host_os",
    "install_format",
    "runtime_backend",
    "app_version",
  ],
  desktop_prereq_action: [
    "prereq",
    "outcome",
    "error_code",
    "host_os",
    "install_format",
    "runtime_backend",
    "app_version",
  ],
  desktop_update_checked: [
    "trigger",
    "result",
    "target_version",
    "host_os",
    "install_format",
    "runtime_backend",
    "app_version",
  ],
  desktop_update_action: [
    "action",
    "target_version",
    "host_os",
    "install_format",
    "runtime_backend",
    "app_version",
  ],
};

// Closed-set keys need a member of their set to survive sanitization; a made-up
// string is dropped, which would look like a broken allowlist.
function survivingValue(event: string, key: string): unknown {
  if (key === "tool_ids") return ["id-a", "id-b"];
  if (event === "tool_used" && key === "step") return TOOL_USED_STEPS[0];
  if (event === "auth_login_failed" && key === "reason") return AUTH_LOGIN_FAILURE_REASONS[0];
  if (event === "ai_bundle_action" && key === "action") return AI_BUNDLE_ACTIONS[0];
  if (event === "ai_bundle_action" && key === "error_kind") return AI_INSTALL_ERROR_KINDS[0];
  if (event === "desktop_setup_started" && key === "trigger") return DESKTOP_SETUP_TRIGGERS[0];
  if (event === "desktop_setup_started" && key === "wsl_status") return DESKTOP_WSL_STATUSES[0];
  if (event === "desktop_setup_completed" && key === "trigger") return DESKTOP_SETUP_TRIGGERS[0];
  if (event === "desktop_setup_failed" && key === "failed_stage") return DESKTOP_SETUP_STAGES[0];
  if (event === "desktop_setup_failed" && key === "trigger") return DESKTOP_SETUP_TRIGGERS[0];
  if (event === "desktop_prereq_action" && key === "prereq") return DESKTOP_PREREQ_KINDS[0];
  if (event === "desktop_prereq_action" && key === "outcome") return DESKTOP_PREREQ_OUTCOMES[0];
  if (event === "desktop_update_checked" && key === "trigger") return DESKTOP_UPDATE_TRIGGERS[0];
  if (event === "desktop_update_checked" && key === "result")
    return DESKTOP_UPDATE_CHECK_RESULTS[0];
  if (event === "desktop_update_action" && key === "action") return DESKTOP_UPDATE_ACTIONS[0];
  return "value";
}

describe("analytics-allowlist: each allow-listed key is kept", () => {
  it("mirrors the source allowlist exactly, in both directions", () => {
    expect(Object.keys(ALLOWED).sort()).toEqual(Object.keys(ANALYTICS_ALLOWLIST).sort());
    for (const [event, keys] of Object.entries(ALLOWED)) {
      expect([...keys].sort()).toEqual([...(ANALYTICS_ALLOWLIST[event] ?? [])].sort());
    }
  });

  for (const [event, keys] of Object.entries(ALLOWED)) {
    for (const key of keys) {
      it(`${event}.${key} survives sanitization`, () => {
        const value = survivingValue(event, key);
        const out = sanitizeEventProperties(event, { [key]: value });
        expect(out[key]).toEqual(value);
      });
    }
  }

  it("keeps every key of an event at once (nothing silently dropped)", () => {
    const props: Record<string, unknown> = {};
    for (const key of ALLOWED.tool_used) props[key] = survivingValue("tool_used", key);
    const out = sanitizeEventProperties("tool_used", props);
    expect(Object.keys(out).sort()).toEqual([...ALLOWED.tool_used].sort());
  });

  it("drops a key that belongs to a different event's set", () => {
    // tool_id is allowed for tool_used but not for auth_login.
    expect(sanitizeEventProperties("auth_login", { tool_id: "x", method: "oidc" })).toEqual({
      method: "oidc",
    });
  });
});
