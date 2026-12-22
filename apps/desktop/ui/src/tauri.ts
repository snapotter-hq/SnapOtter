// Mirrors src-tauri/src/state.rs (ShellState, FailedStage), backend/mod.rs
// (Prereq) and commands.rs (the commands and NativeStrings).
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type Prereq =
  | { kind: "apparmor_policy" }
  | { kind: "wsl_install" }
  | { kind: "wsl_update" }
  | { kind: "wsl_reboot" }
  | { kind: "wsl_memory"; current_bytes: number; wanted_bytes: number }
  | { kind: "blocked"; code: string };

export type FailedStage =
  | "prereq"
  | "download"
  | "verify_sig"
  | "extract"
  | "vm_boot"
  | "health_timeout"
  | "disk_low";

export type ShellState =
  | { phase: "checking" }
  | {
      phase: "needs_setup";
      download_bytes: number;
      disk_bytes: number;
      ram_short: boolean;
      is_upgrade: boolean;
      notes: string[];
      /** The choice a first Start saved; the supervisor keeps it. */
      analytics_saved: boolean | null;
    }
  | { phase: "needs_prereq"; prereq: Prereq; declined: boolean }
  | { phase: "prereq_running"; prereq: Prereq }
  | { phase: "reboot_required" }
  | { phase: "downloading"; done: number; total: number; bytes_per_sec: number }
  | { phase: "verifying" }
  | { phase: "unpacking"; done: number; total: number }
  | { phase: "starting"; cold: boolean }
  /** Switching to a new engine, or back to the one before it. */
  | { phase: "updating" }
  | { phase: "port_busy"; port: number }
  | { phase: "disk_low"; free_bytes: number; needed_bytes: number; stopped: boolean }
  | { phase: "ready" }
  | { phase: "stopping" }
  | { phase: "paused" }
  | { phase: "failed"; stage: FailedStage; code: string; log_tail: string[]; relaunch: boolean };

export interface NativeStrings {
  quit: string;
  diagnostics: string;
  removeData: string;
  /** The rest of the menu labels show on macOS only (menu.rs). */
  about: string;
  hide: string;
  hideOthers: string;
  showAll: string;
  editMenu: string;
  undo: string;
  redo: string;
  cut: string;
  copy: string;
  paste: string;
  selectAll: string;
  windowMenu: string;
  close: string;
  minimize: string;
  zoom: string;
  diskWarnTitle: string;
  /** Holds `{free}`. */
  diskWarnBody: string;
  /** The locale's megabyte and gigabyte templates, holding `{n}`. */
  diskUnitMb: string;
  diskUnitGb: string;
  /** The locale's decimal separator. */
  decimalSeparator: string;
  /** The strings' language and its direction. */
  lang: string;
  dir: string;
  checkUpdates: string;
  autoUpdates: string;
  /** Shown when files opened from the OS could not be handed to the app. */
  openFailedTitle: string;
  openFailedBody: string;
  /** The Remove SnapOtter Data confirmation and failure dialog. */
  reset: DesktopResetStrings;
  downloadFailedTitle: string;
  downloadFailedBody: string;
  /** The updater's card and dialogs (updater.rs), which fills the placeholders. */
  update: DesktopUpdateStrings;
}

export interface DesktopResetStrings {
  title: string;
  body: string;
  confirm: string;
  cancel: string;
  failedTitle: string;
  failedBody: string;
}

export interface DesktopUpdateStrings {
  downloading: string;
  availableTitle: string;
  updateTo: string;
  downloadSize: string;
  downloadSizeRuntime: string;
  progress: string;
  readyTitle: string;
  restartToUpdate: string;
  installing: string;
  retry: string;
  later: string;
  debBody: string;
  openDownloads: string;
  currentTitle: string;
  currentBody: string;
  unavailableTitle: string;
  unavailableBody: string;
  checkFailedTitle: string;
  checkFailedBody: string;
  failedTitle: string;
  downloadFailedBody: string;
  installFailedBody: string;
  busyTitle: string;
  busyBody: string;
  restartAnyway: string;
  engineReadyTitle: string;
  engineReadyBody: string;
  engineNoSpaceTitle: string;
  engineNoSpaceBody: string;
  engineFailedTitle: string;
  engineFailedBody: string;
}

export const shell = {
  getState: () => invoke<ShellState>("get_state"),
  startSetup: (analytics: boolean) => invoke<void>("start_setup", { analytics }),
  retry: () => invoke<void>("retry"),
  repair: () => invoke<void>("repair_runtime"),
  runPrereq: () => invoke<void>("run_prereq"),
  switchPort: () => invoke<void>("use_new_port"),
  openApp: () => invoke<void>("open_app"),
  /** The full report to copy, or with `drawer` the runtime lines the drawer shows. */
  diagnostics: (drawer = false) => invoke<string>("copy_diagnostics", { drawer }),
  setNativeStrings: (strings: NativeStrings) => invoke<void>("set_native_strings", { strings }),
  quit: () => invoke<void>("quit_app"),
  /** Windows only (Plan 5 W11): keep WSL's memory and run without OCR and AI. */
  wslMemoryDecline: () => invoke<void>("wsl_memory_decline"),
  onState: (cb: (s: ShellState) => void): Promise<UnlistenFn> =>
    listen<ShellState>("shell://state", (event) => cb(event.payload)),
};
