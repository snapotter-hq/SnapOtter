import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { adapter as docsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { collectPending } from "../../../scripts/i18n/core.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

// #6125: a canceled batch with a partial result reports different statuses on
// its two surfaces, and the REST guide has to say so. `GET /api/v1/jobs/:jobId`
// answers `canceled`; the SSE stream answers `completed` with the same partial
// `result`. Pinning both phrases keeps the docs aligned with the contract that
// tests/integration/platform/progress-transport.test.ts enforces on the API.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGE = "api/rest.md";
const LOCALES: string[] = localeCodes().filter((c: string) => c !== "en");
const STREAM_STATUS = 'status: "completed"';
const JOBS_STATUS = 'status: "canceled"';

type Unit = { id: string; sourceText: string };

describe("REST guide documents the canceled/completed split (#6125)", () => {
  it("states both statuses and the jobs endpoint in the English page", () => {
    const text = readFileSync(join(ROOT, "apps/docs", PAGE), "utf8");
    expect(text).toContain(STREAM_STATUS);
    expect(text).toContain(JOBS_STATUS);
    expect(text).toContain("GET /api/v1/jobs/:jobId");
  });

  it.each(LOCALES)("keeps the split translated and stamped in %s", async (locale: string) => {
    const units: Unit[] = (await docsAdapter.extract()).filter((u: Unit) => u.id === PAGE);
    expect(units).toHaveLength(1);
    const stored = await docsAdapter.load(locale);
    const entry = stored.get(PAGE);
    expect(["human", "machine"]).toContain(entry?.provenance);
    // A machine page whose body was edited without restamping trips i18n:check,
    // so pin the output hash whenever the page is machine-owned.
    if (entry?.provenance === "machine") {
      expect(hash(entry.text)).toBe(entry.outputHash);
    }
    expect(entry?.text).toContain(STREAM_STATUS);
    expect(entry?.text).toContain(JOBS_STATUS);
    expect(entry?.text).not.toBe(units[0].sourceText);
    const { pending, stats } = collectPending(units, stored);
    expect(pending).toEqual([]);
    expect(stats.stale).toBe(0);
    expect(entry?.sourceHash).toBe(hash(units[0].sourceText));
  });
});
