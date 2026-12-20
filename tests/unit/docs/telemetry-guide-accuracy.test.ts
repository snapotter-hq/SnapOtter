// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { loadTranslations, SUPPORTED_LOCALES } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

/**
 * The published telemetry guide and the in-app privacy policy make promises to
 * users. Keep the guide honest about the desktop first-run checkbox, the
 * events added after the original page was written, and the network requests
 * that sit outside the analytics switch. Keep the privacy policy honest about
 * where data actually goes.
 */

const ROOT = path.resolve(__dirname, "../../..");
const DOCS = path.join(ROOT, "apps/docs");

const LOCALES = SUPPORTED_LOCALES.map(({ code }) => code);

const REQUIRED_EVENTS = [
  "instance_started",
  "auth_login",
  "auth_login_failed",
  "feedback_submitted",
  "onboarding_survey_submitted",
  "feedback_prompt_shown",
  "feedback_prompt_dismissed",
  "editor_opened",
  "editor_tool_used",
  "editor_exported",
  "pipeline_opened",
  "pipeline_step_added",
  "pipeline_saved",
  "pipeline_template_selected",
  "search",
  "home_file_dropped",
  "home_tool_suggestion_clicked",
  "starter_job_clicked",
  "tool_run_degraded",
  "landing_cta_clicked",
];

const REQUIRED_DESKTOP_MARKERS = [
  "host_os",
  "install_format",
  "runtime_backend",
  "host_ram_gb",
  "host_cpus",
  "host_free_disk_gb",
];

function guidePath(locale: string): string {
  const dir = locale === "en" ? DOCS : path.join(DOCS, locale);
  return path.join(dir, "guide/telemetry.md");
}

function missing(text: string, values: readonly string[]): string[] {
  return values.filter((value) => !text.includes(value));
}

describe("telemetry guide accuracy", () => {
  it("covers every locale", () => {
    expect(LOCALES).toHaveLength(21);
    expect(LOCALES.filter((locale) => !existsSync(guidePath(locale)))).toEqual([]);
  });

  it.each(LOCALES)("%s names the desktop setup checkbox and key events", async (locale) => {
    const guide = readFileSync(guidePath(locale), "utf8");
    const translations = await loadTranslations(locale);
    const gaps = [
      ...missing(guide, [translations.desktop.setup.analytics]),
      ...missing(guide, ["SNAPOTTER_ANALYTICS_DEFAULT=off"]),
      ...missing(guide, REQUIRED_EVENTS),
      ...missing(guide, REQUIRED_DESKTOP_MARKERS),
    ];
    expect(gaps, `${locale}/guide/telemetry.md is missing accuracy anchors`).toEqual([]);
  });

  it.each(LOCALES)("%s mentions the non-analytics network requests", async (locale) => {
    const guide = readFileSync(guidePath(locale), "utf8");
    const gaps = missing(guide, ["dl.snapotter.com", "Hugging Face", "PostHog", "Sentry"]);
    expect(gaps, `${locale}/guide/telemetry.md omits a network destination`).toEqual([]);
  });
});

describe("in-app privacy policy accuracy", () => {
  it.each(LOCALES)("%s describes real external services and data locality", async (locale) => {
    const { desktop, privacyPolicy } = await loadTranslations(locale);
    const thirdParty = privacyPolicy.thirdParty.body;
    const yourControl = privacyPolicy.yourControl.body;
    const analyticsBody = privacyPolicy.analytics.body;

    expect(missing(thirdParty, ["PostHog", "Sentry", "dl.snapotter.com", "Hugging Face"])).toEqual(
      [],
    );
    expect(missing(yourControl, ["PostHog", "Sentry", "dl.snapotter.com", "Hugging Face"])).toEqual(
      [],
    );
    expect(analyticsBody).toContain("{privacy}");
    expect(analyticsBody).toContain("{code}");
    expect(analyticsBody).toContain(desktop.setup.analytics);
  });
});
