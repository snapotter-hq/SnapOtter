import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { OVERRIDES } from "../../../apps/docs/.vitepress/i18n/overrides.mjs";
import { EN } from "../../../apps/docs/.vitepress/i18n/ui.mjs";
import {
  captureDocsEvent,
  codeCopyEventProperties,
  ctaEventProperties,
  DOCS_COPY_EVENT,
  DOCS_CTA_EVENT,
  type DocsTrackedTarget,
  trackDocsClick,
} from "../../../apps/docs/.vitepress/theme/docs-tracking.js";

const root = path.resolve(import.meta.dirname, "../../..");
const read = (rel: string) => readFileSync(path.resolve(root, rel), "utf8");

function target(attrs: Record<string, string>): DocsTrackedTarget {
  const dataset: Record<string, string> = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (key.startsWith("data-")) {
      const camel = key.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
      dataset[camel] = value;
    }
  }
  return { dataset, getAttribute: (name) => attrs[name] ?? null };
}

/** A click target whose closest("[data-docs-cta]") is `match`. */
function clickOn(match: DocsTrackedTarget | null) {
  return { closest: (selector: string) => (selector === "[data-docs-cta]" ? match : null) };
}

/** A VitePress code copy button whose closest(".vp-doc button.copy") is itself. */
function codeCopyClick(blockClass = "language-bash vp-adaptive-theme") {
  const block = { className: blockClass, dataset: {} };
  const button: DocsTrackedTarget = {
    dataset: {},
    closest: (selector) => (selector === "div[class*='language-']" ? block : null),
  };
  return {
    closest: (selector: string) =>
      selector === "[data-docs-cta]" ? null : selector === ".vp-doc button.copy" ? button : null,
  };
}

describe("ctaEventProperties", () => {
  it("reads the CTA, its location, detail and href", () => {
    const el = target({
      "data-docs-cta": "self_link",
      "data-docs-location": "self_card",
      "data-docs-detail": "configuration",
      href: "/guide/configuration",
    });
    expect(ctaEventProperties(el, "en")).toEqual({
      cta: "self_link",
      location: "self_card",
      detail: "configuration",
      href: "/guide/configuration",
      locale: "en",
    });
  });

  it("leaves out what the element doesn't carry", () => {
    const el = target({ "data-docs-cta": "live_demo", "data-docs-location": "hero_meta" });
    expect(ctaEventProperties(el, "fr")).toEqual({
      cta: "live_demo",
      location: "hero_meta",
      locale: "fr",
    });
  });
});

describe("codeCopyEventProperties", () => {
  it("reads the language from the enclosing code block", () => {
    const button: DocsTrackedTarget = {
      dataset: {},
      closest: (selector) =>
        selector === "div[class*='language-']"
          ? { dataset: {}, className: "language-bash vp-adaptive-theme" }
          : null,
    };
    expect(codeCopyEventProperties(button, "en", "/guide/getting-started")).toEqual({
      source: "code_block",
      locale: "en",
      path: "/guide/getting-started",
      language: "bash",
    });
  });

  it("omits the language when the block has no language class", () => {
    const button: DocsTrackedTarget = { dataset: {}, closest: () => null };
    expect(codeCopyEventProperties(button, "de", "/de/guide/getting-started")).toEqual({
      source: "code_block",
      locale: "de",
      path: "/de/guide/getting-started",
    });
  });
});

describe("trackDocsClick", () => {
  it("sends one named event for a click inside a tagged CTA", () => {
    const calls: unknown[][] = [];
    const posthog = { capture: (...args: unknown[]) => calls.push(args) };
    const el = target({
      "data-docs-cta": "getting_started",
      "data-docs-location": "hero",
      href: "/de/guide/getting-started",
    });

    trackDocsClick(clickOn(el), posthog, "de", "/de/");

    expect(calls).toEqual([
      [
        DOCS_CTA_EVENT,
        {
          cta: "getting_started",
          location: "hero",
          href: "/de/guide/getting-started",
          locale: "de",
        },
      ],
    ]);
  });

  it("sends the copy event for a VitePress code block copy button", () => {
    const calls: unknown[][] = [];
    const posthog = { capture: (...args: unknown[]) => calls.push(args) };

    trackDocsClick(codeCopyClick(), posthog, "en", "/guide/getting-started");

    expect(calls).toEqual([
      [
        DOCS_COPY_EVENT,
        {
          source: "code_block",
          locale: "en",
          path: "/guide/getting-started",
          language: "bash",
        },
      ],
    ]);
  });

  it("ignores clicks outside any tagged element", () => {
    const calls: unknown[][] = [];
    trackDocsClick(clickOn(null), { capture: (...a: unknown[]) => calls.push(a) }, "en", "/");
    expect(calls).toEqual([]);
  });

  it("does nothing when PostHog isn't loaded", () => {
    const el = target({ "data-docs-cta": "getting_started", "data-docs-location": "hero" });
    expect(() => trackDocsClick(clickOn(el), undefined, "en", "/")).not.toThrow();
    expect(() => trackDocsClick(clickOn(el), {}, "en", "/")).not.toThrow();
  });

  it("ignores a click whose target can't be walked", () => {
    const calls: unknown[][] = [];
    const posthog = { capture: (...a: unknown[]) => calls.push(a) };
    trackDocsClick({}, posthog, "en", "/");
    trackDocsClick(null, posthog, "en", "/");
    expect(calls).toEqual([]);
  });
});

describe("captureDocsEvent", () => {
  it("forwards to an explicit PostHog stub and is a no-op without one", () => {
    const calls: unknown[][] = [];
    const posthog = { capture: (...args: unknown[]) => calls.push(args) };
    captureDocsEvent(DOCS_COPY_EVENT, { source: "home_hero" }, posthog);
    expect(calls).toEqual([[DOCS_COPY_EVENT, { source: "home_hero" }]]);
    expect(() => captureDocsEvent(DOCS_COPY_EVENT, { source: "home_hero" })).not.toThrow();
  });
});

describe("docs home tracking markup", () => {
  const home = read("apps/docs/.vitepress/theme/DocsHome.vue");

  it("tags the hero primary CTA, Compose link and demo link", () => {
    expect(home).toContain('data-docs-cta="getting_started"');
    expect(home).toContain('data-docs-location="hero"');
    expect(home).toContain('data-docs-cta="docker_compose"');
    expect(home).toContain('data-docs-cta="live_demo"');
    expect(home).toContain('data-docs-location="hero_meta"');
  });

  it("keeps exactly one primary CTA into getting started", () => {
    expect(home.match(/data-docs-cta="getting_started"/g)).toHaveLength(1);
    expect(home).not.toContain("home.fullInstallGuide");
    expect(home).not.toContain("home.gpuComposeSetup");
    expect(home).not.toContain("home.startSelfHosting");
    expect(home).toContain('tt("home.gettingStartedCta")');
  });

  it("captures the home command copy explicitly because @click.stop hides autocapture", () => {
    expect(home).toContain("captureDocsEvent(DOCS_COPY_EVENT");
    expect(home).toContain('source: "home_hero"');
    expect(home).toContain("window.location.pathname");
    expect(home).toMatch(/await navigator\.clipboard\.writeText\(command\)/);
  });

  it("tags the door links, modality chips and shared cards", () => {
    expect(home).toContain('data-docs-cta="self_link"');
    expect(home).toContain('data-docs-cta="operate_link"');
    expect(home).toContain('data-docs-cta="enterprise_features"');
    expect(home).toContain('data-docs-cta="modality_chip"');
    expect(home).toContain('data-docs-cta="shared_card"');
  });

  it("installs the delegated listener from the theme entry", () => {
    const theme = read("apps/docs/.vitepress/theme/index.ts");
    expect(theme).toContain('import { installDocsTracking } from "./docs-tracking.js"');
    expect(theme).toContain("installDocsTracking()");
  });
});

describe("docs home copy", () => {
  it("drops the stale 2.0 version label from the changelog card", () => {
    expect(EN["home.card.changelogSub"]).toBe("What's new");
    for (const [locale, catalog] of Object.entries(OVERRIDES)) {
      expect(catalog["home.card.changelogSub"], locale).not.toContain("2.0");
    }
  });

  it("renames the enterprise door to operate and secure in every locale", () => {
    expect(EN["home.enterprise"]).toBe("Operate & secure");
    for (const [locale, catalog] of Object.entries(OVERRIDES)) {
      expect(catalog["home.enterprise"], locale).not.toBe("Enterprise");
      expect(catalog["home.dockerComposeSetup"], locale).toBeTruthy();
      expect(catalog["home.gettingStartedCta"], locale).toBeTruthy();
    }
  });
});
