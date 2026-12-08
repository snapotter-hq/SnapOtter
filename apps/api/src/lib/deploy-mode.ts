import { existsSync } from "node:fs";
import type { DeployMode } from "@snapotter/shared";

export type { DeployMode };

// All-in-one detection: docker/entrypoint.sh exports EMBEDDED_MODE=1 before
// exec'ing s6-overlay, and the snapotter service run script is with-contenv,
// so the marker reaches this process. URL absence is not a usable signal:
// embedded mode sets loopback DATABASE_URL/REDIS_URL before boot, and native
// dev commonly leaves DATABASE_URL unset (config.ts defaults it).
//
// Desktop detection must come first. The packaged desktop app runs the same
// embedded runtime inside a VM, so its process sees both SNAPOTTER_DESKTOP and
// EMBEDDED_MODE and sits behind /.dockerenv; without this branch triage would
// read those installs as an all-in-one container.
export function deployMode(): DeployMode {
  if (process.env.SNAPOTTER_DESKTOP) return "desktop";
  if (process.env.EMBEDDED_MODE) return "embedded";
  if (existsSync("/.dockerenv")) return "external";
  return "native";
}
