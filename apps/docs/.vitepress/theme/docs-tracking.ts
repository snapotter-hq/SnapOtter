// Named events for docs CTAs and command copies. Autocapture can't see the
// home copy button because its Vue handler stops propagation (@click.stop),
// and VitePress code-block copies all share one button label. Tagged elements
// carry a stable data-docs-cta and data-docs-location, and one delegated
// capture-phase listener turns a click into a single named event. Forks and PR
// previews ship no PostHog key, so window.posthog is absent and this is a
// no-op there.

export const DOCS_CTA_EVENT = "docs_cta_clicked";
export const DOCS_COPY_EVENT = "docs_copy_command";

export interface DocsTrackedTarget {
  dataset: Record<string, string | undefined>;
  getAttribute?(name: string): string | null;
  closest?(selector: string): DocsTrackedTarget | null;
  className?: string;
}

interface PostHogLike {
  capture?: (event: string, properties: Record<string, string>) => void;
}

interface ClickTarget {
  closest?: (selector: string) => DocsTrackedTarget | null;
}

export function ctaEventProperties(el: DocsTrackedTarget, locale: string): Record<string, string> {
  const props: Record<string, string> = { cta: el.dataset.docsCta ?? "" };
  if (el.dataset.docsLocation) props.location = el.dataset.docsLocation;
  if (el.dataset.docsDetail) props.detail = el.dataset.docsDetail;
  const href = el.getAttribute?.("href");
  if (href) props.href = href;
  props.locale = locale;
  return props;
}

export function codeCopyEventProperties(
  button: DocsTrackedTarget,
  locale: string,
  pathname: string,
): Record<string, string> {
  const block = button.closest?.("div[class*='language-']");
  const language = block?.className?.match(/\blanguage-([A-Za-z0-9_-]+)/)?.[1];
  const props: Record<string, string> = {
    source: "code_block",
    locale,
    path: pathname,
  };
  if (language) props.language = language;
  return props;
}

export function captureDocsEvent(
  event: string,
  properties: Record<string, string>,
  posthog?: PostHogLike,
): void {
  const target =
    posthog ??
    (typeof window === "undefined"
      ? undefined
      : (window as unknown as { posthog?: PostHogLike }).posthog);
  if (typeof target?.capture !== "function") return;
  target.capture(event, properties);
}

export function trackDocsClick(
  target: ClickTarget | null | undefined,
  posthog: PostHogLike | undefined,
  locale: string,
  pathname: string,
): void {
  if (typeof posthog?.capture !== "function") return;
  const cta = target?.closest?.("[data-docs-cta]");
  if (cta) {
    posthog.capture(DOCS_CTA_EVENT, ctaEventProperties(cta, locale));
    return;
  }
  const copyButton = target?.closest?.(".vp-doc button.copy");
  if (copyButton) {
    posthog.capture(DOCS_COPY_EVENT, codeCopyEventProperties(copyButton, locale, pathname));
  }
}

export function installDocsTracking(): void {
  if (typeof document === "undefined") return;
  const posthog = (): PostHogLike | undefined =>
    typeof window === "undefined"
      ? undefined
      : (window as unknown as { posthog?: PostHogLike }).posthog;
  const track = (event: Event) => {
    trackDocsClick(
      event.target as ClickTarget | null,
      posthog(),
      document.documentElement.lang || "en",
      window.location.pathname,
    );
  };
  // Capture phase, so the event is queued before a same-tab link navigates;
  // posthog-js flushes its queue with sendBeacon on unload.
  document.addEventListener("click", track, { capture: true });
  // A middle-click opens a link in a new tab without firing "click".
  document.addEventListener(
    "auxclick",
    (event) => {
      if ((event as MouseEvent).button === 1) track(event);
    },
    { capture: true },
  );
}
