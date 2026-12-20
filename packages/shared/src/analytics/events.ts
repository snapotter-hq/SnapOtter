import type { Modality } from "../modality.js";
import type { ToolCategory } from "../types.js";
import type {
  FeedbackDismissKind,
  FeedbackPromptVariant,
  FeedbackSource,
  FeedbackSurveyId,
} from "./feedback.js";
import type { DeployMode } from "./types.js";

export const ANALYTICS_EVENTS = {
  TOOL_USED: "tool_used",
  TOOL_OPENED: "tool_opened",
  FILE_ADDED: "file_added",
  TOOL_STARTED: "tool_started",
  TOOL_CLIENT_ERROR: "tool_client_error",
  RESULT_DOWNLOADED: "result_downloaded",
  RESULT_SAVED: "result_saved",
  SEARCH: "search",
  PIPELINE_EXECUTED: "pipeline_executed",
  AI_BUNDLE_ACTION: "ai_bundle_action",
  AI_BUNDLE_PROMPTED: "ai_bundle_prompted",
  // A user without settings:write opened a tool whose bundle is not installed.
  // Separate from AI_BUNDLE_PROMPTED so demand from people who cannot install
  // is measurable without the admin funnel's counts (#5446).
  AI_BUNDLE_REQUESTED: "ai_bundle_requested",
  BATCH_PROCESSED: "batch_processed",
  FEEDBACK_SUBMITTED: "feedback_submitted",
  // The onboarding usage survey (source: "onboarding") is a profiling survey,
  // not feedback. It rides the same /v1/feedback endpoint but is emitted under
  // its own event name so feedback_submitted stays genuine feedback only.
  ONBOARDING_SURVEY_SUBMITTED: "onboarding_survey_submitted",
  SPONSOR_CLICKED: "sponsor_clicked",
  INSTANCE_STARTED: "instance_started",
  EDITOR_OPENED: "editor_opened",
  EDITOR_TOOL_USED: "editor_tool_used",
  EDITOR_EXPORTED: "editor_exported",
  PIPELINE_OPENED: "pipeline_opened",
  PIPELINE_STEP_ADDED: "pipeline_step_added",
  PIPELINE_SAVED: "pipeline_saved",
  PIPELINE_TEMPLATE_SELECTED: "pipeline_template_selected",
  // A tool link in the home page's first-run starter block was clicked (#4909).
  STARTER_JOB_CLICKED: "starter_job_clicked",
  // A next-tool chip on a finished result was clicked (#5433).
  TOOL_SUGGESTION_CLICKED: "tool_suggestion_clicked",
  // Files were dropped or selected on the home page start-from-a-file dropzone (#5432).
  HOME_FILE_DROPPED: "home_file_dropped",
  // A suggested tool from the home page file dropzone was chosen (#5432).
  HOME_TOOL_SUGGESTION_CLICKED: "home_tool_suggestion_clicked",
  // The review panel offered to keep a chained sequence, and the person
  // accepted that offer (#5665).
  AUTOMATION_PROMPT_SHOWN: "automation_prompt_shown",
  AUTOMATION_PROMPT_ACCEPTED: "automation_prompt_accepted",
  AUTH_LOGIN: "auth_login",
  AUTH_LOGIN_FAILED: "auth_login_failed",
  // Feedback prompt lifecycle (client-side). Fired when any feedback surface is
  // shown to a user and when it is dismissed without submitting, so completion
  // and skip rates become measurable instead of counting only submissions.
  FEEDBACK_PROMPT_SHOWN: "feedback_prompt_shown",
  FEEDBACK_PROMPT_DISMISSED: "feedback_prompt_dismissed",
  // A sync tool run lost its HTTP response after the upload fully left the
  // browser and fell back to the async SSE path instead of erroring (#750).
  // The fallback deliberately masks proxy problems from the user, so this
  // event is the only way an operator learns their reverse proxy is killing
  // every sync wait.
  TOOL_RUN_DEGRADED: "tool_run_degraded",
  // Desktop shell lifecycle, reported over the local desktop API so it stays
  // behind the same analytics gate and property allowlist as every other
  // server event (spec §6.2).
  DESKTOP_SETUP_STARTED: "desktop_setup_started",
  DESKTOP_SETUP_COMPLETED: "desktop_setup_completed",
  DESKTOP_SETUP_FAILED: "desktop_setup_failed",
  DESKTOP_PREREQ_ACTION: "desktop_prereq_action",
  DESKTOP_UPDATE_CHECKED: "desktop_update_checked",
  DESKTOP_UPDATE_ACTION: "desktop_update_action",
} as const;

export type AnalyticsEvent = (typeof ANALYTICS_EVENTS)[keyof typeof ANALYTICS_EVENTS];

export interface ToolOpenedProperties {
  tool_id: string;
  category: ToolCategory;
  modality: Modality;
}

export interface FileAddedProperties {
  /** Present only when files arrive on a tool page. */
  tool_id?: string;
  file_count: number;
}

export interface ToolStartedProperties {
  tool_id: string;
  is_batch: boolean;
  file_count: number;
}

export interface ResultDownloadedProperties {
  tool_id: string;
}

export interface ResultSavedProperties {
  tool_id: string;
}

/**
 * Steps of a multi-request tool that report their own outcome without being a
 * run. Passport Photo's analyze is its AI step; generate is the run (#4886).
 */
export const TOOL_USED_STEPS = ["analyze"] as const;
export type ToolUsedStep = (typeof TOOL_USED_STEPS)[number];

export interface ToolUsedProperties {
  tool_id: string;
  status: "completed" | "failed";
  duration_ms: number;
  category: string;
  is_ai_tool: boolean;
  is_batch: boolean;
  /** Safe input extension (never the filename), e.g. "heic"; "unknown" if none. */
  input_format: string;
  execution_hint: "fast" | "long";
  output_format?: string;
  bytes_in?: number;
  bytes_out?: number;
  error_code?: string;
  /** Coarse failure reason so "why do tools fail" is answerable without messages. */
  error_kind?: "input" | "operational" | "bug" | "timeout" | "cancelled";
  /** Set only on a step event, so run counts filter on step not being set. */
  step?: ToolUsedStep;
}

export interface SearchProperties {
  results_count: number;
  clicked_tool_id?: string;
}

export interface PipelineExecutedProperties {
  step_count: number;
  tool_ids: string[];
  is_batch: boolean;
  file_count?: number;
  duration_ms: number;
  status: "completed" | "failed" | "canceled";
  /** Machine code of the failing step, when it has one (never the message). */
  error_code?: string;
}

/** Closed set so an install failure says why without the raw message, which can
 * carry paths and hostnames (#4821). `disk` covers the data volume as a whole:
 * full, read-only, or not writable. */
export const AI_INSTALL_ERROR_KINDS = [
  "oom",
  "network",
  "disk",
  "checksum",
  "cpu_unsupported",
  "timeout",
  "other",
] as const;

export type AiInstallErrorKind = (typeof AI_INSTALL_ERROR_KINDS)[number];

/** Every `ai_bundle_action` action. The allowlist drops any other value, and the
 * telemetry docs test checks each one is documented. */
export const AI_BUNDLE_ACTIONS = [
  "install_started",
  "installed",
  "install_failed",
  "uninstalled",
  "reset_environment",
  "imported",
] as const;

export type AiBundleAction = (typeof AI_BUNDLE_ACTIONS)[number];

export interface AiBundleActionProperties {
  bundle_id: string;
  action: AiBundleAction;
  /** Time since the install started on `installed` and `install_failed`; 0 otherwise. */
  duration_ms: number;
  /** Only on `install_failed`. */
  error_kind?: AiInstallErrorKind;
}

export interface AiBundlePromptedProperties {
  bundle_id: string;
  /** Present when the prompt was shown on a tool page. */
  tool_id?: string;
}

export interface AiBundleRequestedProperties {
  bundle_id: string;
  /** Present when the request came from a tool page. */
  tool_id?: string;
}

export interface InstanceStartedProperties {
  arch: "arm64" | "amd64";
  os_platform: string;
  deploy_mode: DeployMode;
  gpu_present: boolean;
  /** APP_VERSION at boot. trackEvent stamps the same property on every allow-listed server event (#4215). */
  app_version: string;
  // Desktop app only (deploy_mode "desktop"): facts about the computer, from
  // the shell. Inside the runtime, os_platform is always "linux", and under WSL
  // and the VM, memory and disk are the guest's. `arch` is the running process's
  // architecture (also the host's in every normal build); `host_arch` is what
  // the shell reports for the computer itself, so an emulated runtime (Rosetta
  // or ARM64 Windows running an x64 WSL distro) stays visible.
  host_os?: "win32" | "darwin" | "linux";
  host_arch?: "arm64" | "amd64";
  install_format?: "exe-nsis" | "dmg" | "appimage" | "deb";
  runtime_backend?: "wsl2" | "vz-vfkit" | "bwrap";
  host_ram_gb?: number;
  host_cpus?: number;
  host_free_disk_gb?: number;
}

export interface EditorToolUsedProperties {
  /** The editor tool selected (move, brush, crop, ...); a fixed low-cardinality set. */
  editor_tool: string;
}

export interface EditorExportedProperties {
  output_format?: string;
  /** Sent once per attempt, when the outcome is known; a click alone is not an export (#2174). */
  status: "completed" | "failed";
  /** Why a failed attempt made no file, absent on completed ones: a canvas the browser
   * could not back or read back (`no-context`, `tainted`), no stage to capture, a
   * server conversion that was refused, failed, or unreachable (`server-convert`) or
   * timed out / was closed before a queued conversion finished (`server-pending`,
   * #2171), the download of the encoded file, or an unexpected error (`bug`). */
  reason?:
    | "no-context"
    | "tainted"
    | "no-stage"
    | "server-convert"
    | "server-pending"
    | "download"
    | "bug";
}

export interface PipelineStepAddedProperties {
  tool_id: string;
}

export interface PipelineSavedProperties {
  step_count: number;
}

export interface PipelineTemplateSelectedProperties {
  template_id: string;
}

export interface StarterJobClickedProperties {
  tool_id: string;
}

export interface ToolSuggestionClickedProperties {
  /** The tool whose result was on screen. */
  source_tool_id: string;
  /** The next tool the person chose. */
  target_tool_id: string;
}

export interface HomeFileDroppedProperties {
  file_count: number;
  /** Safe extension without dot (never the filename), "mixed", or "unknown". */
  input_format: string;
  suggestion_count: number;
}

export interface HomeToolSuggestionClickedProperties {
  tool_id: string;
  intent: "shrink" | "convert" | "edit" | "extract";
  file_count: number;
}

export interface AutomationPromptProperties {
  /** How many tools the session chained before the prompt appeared. */
  step_count: number;
}

export interface FeedbackPromptShownProperties {
  source: FeedbackSource;
  survey_id: FeedbackSurveyId;
  prompt_variant: FeedbackPromptVariant;
}

export interface FeedbackPromptDismissedProperties extends FeedbackPromptShownProperties {
  dismiss_kind: FeedbackDismissKind;
}

export interface ToolRunDegradedProperties {
  tool_id: string;
  is_batch: boolean;
  /** What killed the sync response: a socket error, a client-side timeout, or
   * an intermediary's 5xx with an unparseable body (`http-<status>`: nginx's
   * 502/504, Cloudflare's 52x). */
  trigger: "socket" | "timeout" | `http-${number}`;
  /** Whether an SSE frame had already proven the job reached the server when
   * the degrade happened. */
  had_evidence: boolean;
}

/** Closed set so a login failure can be explained without naming an account.
 * Unknown user and wrong password share `bad_credentials` on purpose: splitting
 * them would turn the event into an account-enumeration oracle (#4216). */
export const AUTH_LOGIN_FAILURE_REASONS = [
  "bad_credentials",
  "sso_enforced",
  "disabled",
  "rate_limited",
  "mfa",
  "policy_unavailable",
  "other",
] as const;

export type AuthLoginFailureReason = (typeof AUTH_LOGIN_FAILURE_REASONS)[number];

export interface AuthLoginFailedProperties {
  method: "password" | "oidc";
  /** Sent on password failures; OIDC failures carry only the method. */
  reason?: AuthLoginFailureReason;
}

/** Where a client crash happened, so a null `tool_id` is explained by the phase. */
export type ToolClientErrorPhase = "render" | "chunk-load";

export interface ToolClientErrorProperties {
  error_name: string;
  /** Present only when the crash happened on a tool route. */
  tool_id?: string;
  phase?: ToolClientErrorPhase;
}

/** What started a desktop setup or runtime boot attempt. */
export const DESKTOP_SETUP_TRIGGERS = ["setup", "upgrade", "launch", "retry", "wake"] as const;
export type DesktopSetupTrigger = (typeof DESKTOP_SETUP_TRIGGERS)[number];

/** Same vocabulary as `FailedStage::as_str()` in the desktop shell. */
export const DESKTOP_SETUP_STAGES = [
  "prereq",
  "download",
  "verify_sig",
  "extract",
  "vm_boot",
  "health_timeout",
  "disk_low",
] as const;
export type DesktopSetupStage = (typeof DESKTOP_SETUP_STAGES)[number];

/** Same vocabulary as `HostStatus::wsl_status()` on Windows. */
export const DESKTOP_WSL_STATUSES = [
  "ready",
  "unsupported_arm",
  "missing_virt",
  "missing_wsl",
] as const;
export type DesktopWslStatus = (typeof DESKTOP_WSL_STATUSES)[number];

/** The prerequisite card a desktop user saw or acted on. */
export const DESKTOP_PREREQ_KINDS = [
  "apparmor_policy",
  "wsl_install",
  "wsl_memory",
  "wsl_update",
  "wsl_reboot",
  "blocked",
] as const;
export type DesktopPrereqKind = (typeof DESKTOP_PREREQ_KINDS)[number];

/** Same vocabulary as `PrereqOutcome` in the desktop shell. */
export const DESKTOP_PREREQ_OUTCOMES = [
  "completed",
  "reboot_required",
  "declined",
  "failed",
] as const;
export type DesktopPrereqOutcome = (typeof DESKTOP_PREREQ_OUTCOMES)[number];

export const DESKTOP_UPDATE_TRIGGERS = ["auto", "manual"] as const;
export type DesktopUpdateTrigger = (typeof DESKTOP_UPDATE_TRIGGERS)[number];

export const DESKTOP_UPDATE_CHECK_RESULTS = [
  "up_to_date",
  "available",
  "failed",
  "unavailable",
] as const;
export type DesktopUpdateCheckResult = (typeof DESKTOP_UPDATE_CHECK_RESULTS)[number];

export const DESKTOP_UPDATE_ACTIONS = [
  "declined",
  "download_started",
  "download_completed",
  "download_failed",
  "install_started",
  "install_completed",
  "install_failed",
] as const;
export type DesktopUpdateAction = (typeof DESKTOP_UPDATE_ACTIONS)[number];

export interface DesktopSetupStartedProperties {
  trigger: DesktopSetupTrigger;
  /** Windows WSL readiness at the start of the attempt; absent on other OSes. */
  wsl_status?: DesktopWslStatus;
}

export interface DesktopSetupCompletedProperties {
  trigger?: DesktopSetupTrigger;
  duration_ms: number;
}

export interface DesktopSetupFailedProperties {
  failed_stage: DesktopSetupStage;
  /** Fixed snake_case code from the shell; never a message or path. */
  error_code?: string;
  trigger?: DesktopSetupTrigger;
  duration_ms?: number;
}

export interface DesktopPrereqActionProperties {
  prereq: DesktopPrereqKind;
  outcome: DesktopPrereqOutcome;
  error_code?: string;
}

export interface DesktopUpdateCheckedProperties {
  trigger: DesktopUpdateTrigger;
  result: DesktopUpdateCheckResult;
  /** Signed newer version the check offered or installed, when there is one. */
  target_version?: string;
}

export interface DesktopUpdateActionProperties {
  action: DesktopUpdateAction;
  target_version?: string;
}

export interface BatchProcessedProperties {
  tool_id: string;
  file_count: number;
  status: "completed" | "failed" | "canceled";
  reason?: string;
  total_bytes: number;
  /** Files with no result in a run that finished; absent when none failed. */
  failed_count?: number;
}
