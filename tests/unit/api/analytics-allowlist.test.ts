import { AI_BUNDLE_ACTIONS, AI_INSTALL_ERROR_KINDS } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { sanitizeEventProperties } from "../../../apps/api/src/lib/analytics-allowlist.js";

describe("sanitizeEventProperties", () => {
  it("keeps the enriched allow-listed keys for tool_used and drops free-text/PII", () => {
    const out = sanitizeEventProperties("tool_used", {
      tool_id: "resize",
      status: "failed",
      duration_ms: 12,
      category: "image",
      is_ai_tool: false,
      is_batch: true,
      input_format: "heic",
      output_format: "png",
      bytes_in: 4096,
      bytes_out: 2048,
      execution_hint: "fast",
      error_kind: "input",
      error_code: "corrupt-header",
      error_message: "stack with /uploads/secret.docx",
      params: { watermark_text: "CONFIDENTIAL" },
    });
    expect(out).toEqual({
      tool_id: "resize",
      status: "failed",
      duration_ms: 12,
      category: "image",
      is_ai_tool: false,
      is_batch: true,
      input_format: "heic",
      output_format: "png",
      bytes_in: 4096,
      bytes_out: 2048,
      execution_hint: "fast",
      error_kind: "input",
      error_code: "corrupt-header",
    });
    expect(out).not.toHaveProperty("error_message");
    expect(out).not.toHaveProperty("params");
  });

  it("drops non-primitive values", () => {
    const out = sanitizeEventProperties("ai_bundle_action", {
      bundle_id: "ocr",
      action: "installed",
      duration_ms: { nested: 1 } as unknown as number,
    });
    expect(out).toEqual({ bundle_id: "ocr", action: "installed" });
  });

  it("returns no properties for an unknown event", () => {
    const out = sanitizeEventProperties("totally_new_event", { anything: "x" });
    expect(out).toEqual({});
  });

  it("keeps only allow-listed keys for instance_started", () => {
    const out = sanitizeEventProperties("instance_started", {
      arch: "arm64",
      os_platform: "linux",
      deploy_mode: "embedded",
      gpu_present: false,
      app_version: "2.2.0",
      hostname: "leaked-hostname",
    });
    expect(out).toEqual({
      arch: "arm64",
      os_platform: "linux",
      deploy_mode: "embedded",
      gpu_present: false,
      app_version: "2.2.0",
    });
    expect(out).not.toHaveProperty("hostname");
  });

  it("keeps the desktop host facts on instance_started and nothing else new", () => {
    const desktop = {
      arch: "amd64",
      os_platform: "linux",
      deploy_mode: "desktop",
      gpu_present: true,
      app_version: "2.4.0",
      host_os: "win32",
      host_arch: "amd64",
      install_format: "exe-nsis",
      runtime_backend: "wsl2",
      host_ram_gb: 16,
      host_cpus: 8,
      host_free_disk_gb: 212,
    };
    expect(
      sanitizeEventProperties("instance_started", { ...desktop, hostname: "alice-laptop" }),
    ).toEqual(desktop);
  });
});

describe("app_version (#4215)", () => {
  it.each([
    "tool_used",
    "pipeline_executed",
    "ai_bundle_action",
    "instance_started",
    "auth_login",
    "auth_login_failed",
  ])("survives the allowlist on %s", (event) => {
    expect(sanitizeEventProperties(event, { app_version: "2.3.0" })).toEqual({
      app_version: "2.3.0",
    });
  });
});

describe("desktop shell lifecycle events", () => {
  it("keeps the closed-set setup fields and drops free text", () => {
    expect(
      sanitizeEventProperties("desktop_setup_failed", {
        failed_stage: "download",
        error_code: "sha256_mismatch",
        trigger: "setup",
        duration_ms: 1200,
        host_os: "darwin",
        install_format: "dmg",
        runtime_backend: "vz-vfkit",
        log_tail: ["/Users/alice/secret.txt"],
        detail: "connection refused to https://example.invalid",
      }),
    ).toEqual({
      failed_stage: "download",
      error_code: "sha256_mismatch",
      trigger: "setup",
      duration_ms: 1200,
      host_os: "darwin",
      install_format: "dmg",
      runtime_backend: "vz-vfkit",
    });
  });

  it("drops a code or stage outside its closed set or safe shape", () => {
    expect(
      sanitizeEventProperties("desktop_setup_failed", {
        failed_stage: "download",
        error_code: "/Users/alice/Library/Application Support/SnapOtter",
        trigger: "setup",
      }),
    ).toEqual({ failed_stage: "download", trigger: "setup" });
    expect(
      sanitizeEventProperties("desktop_setup_failed", {
        failed_stage: "disk exploded",
        error_code: "network",
      }),
    ).toEqual({ error_code: "network" });
  });

  it("keeps update version strings only when they look like a release version", () => {
    expect(
      sanitizeEventProperties("desktop_update_checked", {
        trigger: "auto",
        result: "available",
        target_version: "2.5.0",
      }),
    ).toEqual({ trigger: "auto", result: "available", target_version: "2.5.0" });
    expect(
      sanitizeEventProperties("desktop_update_checked", {
        trigger: "auto",
        result: "available",
        target_version: "https://evil.example/2.5.0",
      }),
    ).toEqual({ trigger: "auto", result: "available" });
  });

  it("drops prereq outcomes outside the closed list", () => {
    expect(
      sanitizeEventProperties("desktop_prereq_action", {
        prereq: "wsl_install",
        outcome: "completed",
        error_code: "wsl_error",
      }),
    ).toEqual({ prereq: "wsl_install", outcome: "completed", error_code: "wsl_error" });
    expect(
      sanitizeEventProperties("desktop_prereq_action", { prereq: "wsl_install", outcome: "ok" }),
    ).toEqual({ prereq: "wsl_install" });
  });
});

describe("auth_login_failed reason (#4216)", () => {
  it("keeps a closed-set reason and drops free text keys", () => {
    expect(
      sanitizeEventProperties("auth_login_failed", {
        method: "password",
        reason: "bad_credentials",
        username: "alice",
        detail: "bad_password",
      }),
    ).toEqual({ method: "password", reason: "bad_credentials" });
  });

  it("drops a reason outside the closed set", () => {
    expect(
      sanitizeEventProperties("auth_login_failed", { method: "password", reason: "alice" }),
    ).toEqual({ method: "password" });
  });
});

describe("tool_used step (#4886)", () => {
  it("keeps a step from the closed set", () => {
    expect(
      sanitizeEventProperties("tool_used", { tool_id: "passport-photo", step: "analyze" }),
    ).toEqual({ tool_id: "passport-photo", step: "analyze" });
  });

  it("drops a step outside the closed set", () => {
    expect(
      sanitizeEventProperties("tool_used", { tool_id: "passport-photo", step: "Jane Doe.heic" }),
    ).toEqual({ tool_id: "passport-photo" });
  });
});

describe("ai_bundle_action install failure (#4821)", () => {
  it.each(AI_INSTALL_ERROR_KINDS)("keeps the closed-set error_kind %s", (kind) => {
    expect(
      sanitizeEventProperties("ai_bundle_action", {
        bundle_id: "ocr",
        action: "install_failed",
        duration_ms: 12,
        error_kind: kind,
        error_message: "/data/ai/venv: Permission denied",
      }),
    ).toEqual({ bundle_id: "ocr", action: "install_failed", duration_ms: 12, error_kind: kind });
  });

  it("drops an error_kind outside the closed set", () => {
    expect(
      sanitizeEventProperties("ai_bundle_action", {
        bundle_id: "ocr",
        error_kind: "Permission denied: /data/ai/cache",
      }),
    ).toEqual({ bundle_id: "ocr" });
  });
});

describe("ai_bundle_action action (#4994)", () => {
  it("lists every action the API emits", () => {
    expect([...AI_BUNDLE_ACTIONS].sort()).toEqual([
      "imported",
      "install_failed",
      "install_started",
      "installed",
      "reset_environment",
      "uninstalled",
    ]);
  });

  it.each(AI_BUNDLE_ACTIONS)("keeps the closed-set action %s", (action) => {
    expect(
      sanitizeEventProperties("ai_bundle_action", { bundle_id: "ocr", action, duration_ms: 0 }),
    ).toEqual({ bundle_id: "ocr", action, duration_ms: 0 });
  });

  it("drops an action outside the closed set", () => {
    expect(
      sanitizeEventProperties("ai_bundle_action", { bundle_id: "ocr", action: "/data/ai/venv" }),
    ).toEqual({ bundle_id: "ocr" });
  });
});
