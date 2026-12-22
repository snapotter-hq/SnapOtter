// Says what the update test checked on each system, and fails if any expected
// check didn't pass. One that never ran is "not run", whatever the reason: a
// step that was skipped, or a runner that never came.
//
//   DEB=... APPIMAGE=... MACOS=... WINDOWS=... STAGED=true|false node results.mjs
//
// Each value is the list of passed checks run.mjs reports.
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CASES as APT } from "./scenarios/apt.mjs";
import { CASES as UPDATES } from "./scenarios/updates.mjs";

/** "engine": the older version made a file with the real engine. */
const EXPECTED = {
  windows: UPDATES,
  macos: UPDATES,
  appimage: [...UPDATES, "engine"],
  deb: [...APT, "engine"],
};

export function results(reported, staged) {
  return Object.entries(EXPECTED).map(([format, all]) => {
    const passed = (reported[format] ?? "").split(" ");
    const wanted = staged ? all.filter((c) => c === "good" || c === "engine") : all;
    const missing = wanted.filter((c) => !passed.includes(c));
    return { format, good: passed.includes("good"), missing };
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { DEB: deb, APPIMAGE: appimage, MACOS: macos, WINDOWS: windows, STAGED } = process.env;
  const rows = results({ deb, appimage, macos, windows }, STAGED === "true");
  const report = [
    "### What the update test checked",
    "",
    "| | The update itself | Failed or not run |",
    "|---|---|---|",
    ...rows.map(
      ({ format, good, missing }) =>
        `| ${format} | ${good ? "passed" : "**not passed**"} | ${missing.join(", ") || "none"} |`,
    ),
    "",
  ].join("\n");
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  const incomplete = rows.filter((row) => row.missing.length > 0);
  for (const { format, missing } of incomplete) {
    console.log(`::error::update gate, ${format}: failed or not run: ${missing.join(", ")}`);
  }
  process.exit(incomplete.length > 0 ? 1 : 0);
}
