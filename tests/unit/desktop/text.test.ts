import { describe, expect, it } from "vitest";
import {
  decimalSeparator,
  diskUnitFields,
  estimate,
  failureCopy,
  fill,
  formatEta,
  formatSize,
  isWslSetupFailure,
  pickLocale,
  setupAnalytics,
} from "../../../apps/desktop/ui/src/text.js";
import { en } from "../../../packages/shared/src/i18n/index.js";

const units = { mb: "{n} MB", gb: "{n} GB" };
const time = { seconds: "{n} s", minutes: "{n} min" };
const codes = ["en", "zh-CN", "zh-TW", "pt-BR", "de", "ar"];

describe("setup page text helpers", () => {
  it("ticks analytics by default and shows a saved choice locked", () => {
    expect(setupAnalytics(null)).toEqual({ checked: true, locked: false });
    expect(setupAnalytics(false)).toEqual({ checked: false, locked: true });
    expect(setupAnalytics(true)).toEqual({ checked: true, locked: true });
  });

  it("rounds a needed size the way the setup card does, so the disk card agrees", () => {
    // 11.2 GB needed: both cards say 11.5 GB, never 11.2 on one and 11.5 on the other.
    expect(estimate(11_234_567_890, units, "en")).toBe("11.5 GB");
  });

  it("fills placeholders and leaves unknown ones alone", () => {
    expect(fill("{done} of {total} {x}", { done: 1, total: "2" })).toBe("1 of 2 {x}");
  });

  it("rounds manifest sizes up to the next 0.5 GB, as A5 did", () => {
    expect(estimate(2_072_341_264, units, "en")).toBe("2.5 GB");
    expect(estimate(14_118_284_560, units, "en")).toBe("14.5 GB");
    expect(estimate(2_000_000_000, units, "en")).toBe("2.0 GB");
  });

  it("shows live sizes in MB below 1 GB and GB with one decimal above", () => {
    expect(formatSize(512_400_000, units, "en")).toBe("512 MB");
    expect(formatSize(1_960_000_000, units, "en")).toBe("1.9 GB");
    expect(formatSize(1_960_000_000, units, "de")).toBe("1,9 GB");
  });

  it("says seconds under 90 s and whole minutes after", () => {
    expect(formatEta(41.2, time)).toBe("42 s");
    expect(formatEta(600, time)).toBe("10 min");
    expect(formatEta(Number.POSITIVE_INFINITY, time)).toBe("");
    expect(formatEta(0, time)).toBe("");
  });

  it("picks the closest supported locale, English last", () => {
    expect(pickLocale(["de-AT", "en"], codes)).toBe("de");
    expect(pickLocale(["zh-HK"], codes)).toBe("zh-TW");
    expect(pickLocale(["zh"], codes)).toBe("zh-CN");
    expect(pickLocale(["pt-PT"], codes)).toBe("pt-BR");
    expect(pickLocale(["xx-YY"], codes)).toBe("en");
  });

  it("titles a failure by its stage and keeps the generic body", () => {
    expect(failureCopy("verify_sig", "sha256_mismatch")).toEqual({
      title: "verifyTitle",
      body: "body",
    });
    expect(failureCopy("vm_boot", "unsupported_os")).toEqual({ title: "title", body: "body" });
    // A refused or looping redirect is a download that didn't finish.
    for (const code of ["too_many_redirects", "insecure_url", "http_404"]) {
      expect(failureCopy("download", code).title).toBe("downloadTitle");
    }
  });

  it("asks for a newer app when the shell is too old for the runtime", () => {
    const copy = failureCopy("download", "shell_too_old");
    expect(en.desktop.failure[copy.title]).toBe(en.desktop.failure.shellTooOldTitle);
    expect(en.desktop.failure[copy.body]).toBe(en.desktop.failure.shellTooOldBody);
  });

  it("asks for a newer app when this one can't open the data at all", () => {
    for (const code of ["engine_older_than_data", "pg_major_unsupported"]) {
      expect(failureCopy("download", code)).toEqual({
        title: "shellTooOldTitle",
        body: "shellTooOldBody",
      });
    }
  });

  it("says the data copy is safe when going back to the last engine failed", () => {
    const copy = failureCopy("vm_boot", "rollback_failed");
    expect(copy).toEqual({ title: "title", body: "rollbackBody" });
    expect(en.desktop.failure[copy.body]).toContain("safe on this computer");
  });

  it("uses generic stop copy for non-reset runtime stop failures", () => {
    const stop = failureCopy("vm_boot", "runtime_stop_failed");
    expect(stop).toEqual({ title: "stopTitle", body: "stopBody" });
    expect(en.desktop.failure[stop.title]).toBe("SnapOtter couldn't stop");
    expect(en.desktop.failure[stop.body]).toContain("still running");
  });

  it("says a runtime that died after it was ready stopped, not that it couldn't start", () => {
    const crashed = failureCopy("vm_boot", "runtime_crashed");
    expect(crashed).toEqual({ title: "crashedTitle", body: "body" });
    expect(en.desktop.failure[crashed.title]).toBe("SnapOtter stopped unexpectedly");
    // An exit during boot still couldn't start.
    expect(failureCopy("vm_boot", "runtime_exited").title).toBe("title");
  });

  it("shows a network or captive portal hint when the download server answers with a page", () => {
    const copy = failureCopy("download", "network_portal");
    expect(copy).toEqual({ title: "portalTitle", body: "portalBody" });
    expect(en.desktop.failure.portalTitle).toBe("Your network blocked the download");
    expect(en.desktop.failure.portalBody).toContain("proxy");
    expect(en.desktop.failure.portalBody).toContain("Wi-Fi");
    expect(en.desktop.failure.portalBody).toContain("try again");
  });

  it("asks to quit and reopen when the shell failed before the supervisor started", () => {
    for (const stage of ["prereq", "download", "vm_boot"]) {
      const copy = failureCopy(stage, "unsupported_os", true);
      expect(copy).toEqual({ title: "relaunchTitle", body: "relaunchBody" });
      expect(en.desktop.failure[copy.title]).toBeTruthy();
      expect(en.desktop.failure[copy.body]).toBeTruthy();
    }
    expect(failureCopy("vm_boot", "unsupported_os", false).title).toBe("title");
  });

  it("only names failure strings that exist", () => {
    for (const stage of [
      "prereq",
      "download",
      "verify_sig",
      "extract",
      "vm_boot",
      "health_timeout",
      "disk_low",
    ]) {
      for (const code of ["network", "shell_too_old"]) {
        const copy = failureCopy(stage, code);
        expect(en.desktop.failure[copy.title], `${stage} ${code}`).toBeTruthy();
        expect(en.desktop.failure[copy.body], `${stage} ${code}`).toBeTruthy();
      }
    }
  });
});

describe("native disk warning fields", () => {
  it("sends the locale's decimal separator", () => {
    expect(decimalSeparator("en")).toBe(".");
    expect(decimalSeparator("fr")).toBe(",");
    expect(decimalSeparator("de")).toBe(",");
  });

  it("sends the gb template and separator App.tsx hands to the shell", () => {
    expect(diskUnitFields(en.desktop.units, "en")).toEqual({
      diskUnitMb: "{n} MB",
      diskUnitGb: "{n} GB",
      decimalSeparator: ".",
    });
    expect(diskUnitFields({ mb: "{n} Mo", gb: "{n} Go" }, "fr")).toEqual({
      diskUnitMb: "{n} Mo",
      diskUnitGb: "{n} Go",
      decimalSeparator: ",",
    });
  });

  it("gives a failed WSL step of Windows setup its own copy", () => {
    for (const code of ["wsl_error", "wsl_timeout", "wsl_install_exit_1", "wslconfig_write"]) {
      expect(isWslSetupFailure("prereq", code), code).toBe(true);
    }
    // Linux's sandbox permission and other stages keep failure.prereqTitle.
    expect(isWslSetupFailure("prereq", "sandbox_still_unavailable")).toBe(false);
    expect(isWslSetupFailure("vm_boot", "wsl_start_failed")).toBe(false);
    // Before the supervisor starts, only quitting helps.
    expect(isWslSetupFailure("prereq", "wsl_error", true)).toBe(false);
    expect(en.desktop.windows.failedTitle).not.toBe(en.desktop.failure.prereqTitle);
  });
});
