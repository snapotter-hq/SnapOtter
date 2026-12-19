#!/usr/bin/env node
/**
 * Reject PEP 508 environment markers in the fully pinned, hashed locks that
 * pip-audit reads with `--no-deps --disable-pip`.
 *
 * pip-audit 2.10.0 drops a requirement whose marker is false on the auditing
 * interpreter (`_collect_preresolved_deps`: `if req.marker is not None and not
 * req.marker.evaluate(): continue`). `--strict` does not catch it, because the
 * entry never becomes a skipped dependency; it is simply not there (#1985). The
 * OCR and HuggingFace release locks are audited on x86_64 Linux and, for the
 * OCR locks, a Python that differs from the runtime's (the amd64 runtime is
 * py312 but the audit interpreter is py311). A marker such as
 * `; python_version >= "3.12"` or `; platform_machine == "aarch64"` would
 * therefore never be audited and the job would stay green.
 *
 * Refusing every marker is deliberate, not a shortcut. The audit environment is
 * not the runtime environment, so even a marker that evaluates true on the
 * audit interpreter is not proof that the constraint was checked against the
 * environment that installs the lock. If one of these locks ever needs a marker
 * for real, the audit has to run once per target environment; do not relax this
 * guard to get a green run.
 *
 * Usage:
 *   node scripts/check-audited-lock-markers.mjs <lock>...
 */

import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Strip a trailing `#` comment, which may contain a semicolon of its own. */
function stripComment(line) {
  return line.replace(/#.*$/, "").trim();
}

/**
 * Find environment markers on requirement lines.
 *
 * A marker is the `;` section between the requirement specifier and pip's
 * `--hash` options. Blank lines, comments, `--hash` continuation lines and pip
 * options (`-r`, `--index-url`, ...) are not requirement lines.
 *
 * @param {string} contents
 * @returns {{ line: number, text: string, marker: string }[]}
 */
export function findEnvironmentMarkers(contents) {
  const findings = [];
  contents.split(/\r?\n/).forEach((raw, index) => {
    const line = stripComment(raw);
    if (!line || line.startsWith("-")) return;
    const markerIndex = line.indexOf(";");
    if (markerIndex === -1) return;
    // The marker ends at the first pip option, which is whitespace followed by
    // `--`. Keeping it out of the message keeps the error readable.
    const marker = line
      .slice(markerIndex + 1)
      .split(/\s+--/)[0]
      .trim();
    findings.push({ line: index + 1, text: raw.trim(), marker });
  });
  return findings;
}

function main(files) {
  if (files.length === 0) {
    console.error("Usage: node scripts/check-audited-lock-markers.mjs <lock>...");
    process.exit(2);
  }

  let failed = false;
  for (const file of files) {
    const findings = findEnvironmentMarkers(readFileSync(file, "utf8"));
    if (findings.length === 0) {
      console.log(`${file}: no environment markers`);
      continue;
    }
    failed = true;
    for (const finding of findings) {
      console.error(
        `::error file=${file},line=${finding.line}::${file}:${finding.line}: environment marker "${finding.marker}" in a lock audited with --no-deps --disable-pip. pip-audit drops a requirement whose marker is false on the audit interpreter and --strict does not catch it (#1985).`,
      );
    }
  }

  if (failed) {
    console.error(
      "Remove the marker, or audit the lock once per target environment (#1985). The audit environment is not the runtime environment, so even a marker that evaluates true here is not proof the runtime constraint was checked.",
    );
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
)
  main(process.argv.slice(2));
