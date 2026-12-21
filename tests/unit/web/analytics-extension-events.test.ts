// @vitest-environment jsdom
//
// Real posthog-js: project remote config and an older SDK can still try to
// capture extension events ($conversations_loaded, $exception, $autocapture,
// $dead_click, $rageclick, $opt_in, $identify/$set) even with the init pins
// off. before_send must drop every `$` event except the three the app keeps.
import { beforeAll, expect, it, vi } from "vitest";
import {
  installTransportSpies,
  leavePage,
  ON,
  pastFlush,
  requestsTo,
} from "./posthog-egress-harness";

vi.mock("@sentry/react", () => ({ init: vi.fn(), getClient: () => null }));

beforeAll(() => installTransportSpies());

function capturedEventNames(): string[] {
  const names: string[] = [];
  for (const req of requestsTo("/e")) {
    if (req.body === "[blob]") continue;
    const parsed = JSON.parse(req.body);
    for (const event of parsed.batch ?? [parsed]) names.push(event.event);
  }
  return names;
}

it("drops SDK extension events and keeps only $pageview, $pageleave and $web_vitals", async () => {
  const mod = await import("../../../apps/web/src/lib/analytics");
  await mod.applyInstanceAnalytics(ON);
  const posthogJs = (await import("posthog-js")).default;

  for (const event of [
    "$conversations_loaded",
    "$exception",
    "$autocapture",
    "$dead_click",
    "$rageclick",
    "$opt_in",
    "$identify",
    "$set",
  ]) {
    posthogJs.capture(event, { distinct_id: "x" });
  }
  posthogJs.capture("$pageview", { $current_url: "https://app.test/image/resize" });
  posthogJs.capture("$web_vitals", { $web_vitals_LCP_event: {} });
  mod.track("tool_opened", { tool_id: "resize", category: "image", modality: "image" });
  await pastFlush();
  leavePage();

  const names = capturedEventNames();
  expect(names).toContain("$pageview");
  expect(names).toContain("$web_vitals");
  expect(names).toContain("tool_opened");
  for (const dropped of [
    "$conversations_loaded",
    "$exception",
    "$autocapture",
    "$dead_click",
    "$rageclick",
    "$opt_in",
    "$identify",
    "$set",
  ]) {
    expect(names, dropped).not.toContain(dropped);
  }
}, 20_000);
