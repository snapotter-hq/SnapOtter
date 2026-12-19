// Issue #1203: a refused remote resource used to leave no trace. WeasyPrint
// attaches a NullHandler to its own logger, so its "Failed to load image"
// ERROR never reaches the API log; the sidecar's {"warning": ...} stderr line
// is the only notice channel, forwarded by packages/ai/src/bridge.ts.
//
// The cases live in a stdlib unittest module because the CI runners have no
// pytest. They stub weasyprint, so this runs on a bare python3.

import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { pythonBin } from "../../helpers/python-gate.js";

describe.skipIf(!pythonBin)("doc_html_pdf refused-resource notice (#1203)", () => {
  it("reports refusals once, on stderr, without touching stdout", { timeout: 60_000 }, () => {
    const res = spawnSync(
      pythonBin as string,
      ["-m", "unittest", "packages.ai.python.tests.test_doc_html_pdf_refusal_notice"],
      { cwd: process.cwd(), encoding: "utf8", timeout: 50_000 },
    );

    // unittest reports on stderr; keep the tail so a failure names its test.
    const report = `${res.stdout}\n${res.stderr}`.trim().split("\n").slice(-40).join("\n");
    expect(res.error, report).toBeUndefined();
    expect(res.status, report).toBe(0);
    const ran = Number(/^Ran (\d+) tests? in /m.exec(res.stderr)?.[1] ?? 0);
    expect(ran, report).toBeGreaterThan(0);
  });
});
