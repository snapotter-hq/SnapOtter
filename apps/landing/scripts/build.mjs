// Builds the landing site, then turns a broken stat source into a failed build.
//
// stats.ts falls back to a maintained constant whenever an upstream is down, so
// Astro always exits 0 and the page keeps a number. That is right for a
// transient outage, and wrong when GitHub restyles the GHCR package page: the
// parse returns undefined, the constant freezes, and the figure drifts from the
// live one with nothing but a buried log line (#1113). stats.ts records each
// fallback and why, this wrapper reads the report, and an "answered but the
// figure was gone" problem fails the build.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const reportPath = fileURLToPath(new URL("../.astro/stats-report.json", import.meta.url));

// A report left by an earlier build must not decide this one's verdict.
rmSync(reportPath, { force: true });

execFileSync("astro", ["build"], {
  stdio: "inherit",
  env: { ...process.env, STATS_REPORT_PATH: reportPath },
});

let problems = [];
try {
  problems = JSON.parse(readFileSync(reportPath, "utf8")).problems ?? [];
} catch (err) {
  // No report means no stat had to fall back during this build. Any other
  // failure means the report is corrupt, and passing it would hide a broken
  // contract, so let it fail the build.
  if (err.code !== "ENOENT") throw err;
}

for (const problem of problems) {
  const detail = `${problem.source}: ${problem.reason}; shipped the hardcoded ${problem.fallback.toLocaleString()}.`;
  if (problem.severity === "error") {
    console.error(
      `::error::${detail} The upstream answered, so this is a broken parser or contract, not an outage. Fix it in apps/landing/src/lib/stats.ts before publishing.`,
    );
  } else {
    console.warn(
      `::warning::${detail} The upstream was unreachable; the next scheduled rebuild picks the live figure up again.`,
    );
  }
}

if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = problems.map(
    (problem) =>
      `| ${problem.source} | ${problem.severity === "error" ? "broken contract" : "transient outage"} | ${problem.reason} |`,
  );
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [
      "## Landing stats",
      "",
      problems.length === 0
        ? "All three stat sources answered with live figures."
        : ["| Source | Why it fell back | Detail |", "| --- | --- | --- |", ...rows].join("\n"),
      "",
    ].join("\n"),
  );
}

const broken = problems.filter((problem) => problem.severity === "error");
if (broken.length > 0) {
  console.error(
    `Landing build failed: ${broken.length} stat source answered without its figure, so the page would ship a stale constant.`,
  );
  process.exitCode = 1;
}
