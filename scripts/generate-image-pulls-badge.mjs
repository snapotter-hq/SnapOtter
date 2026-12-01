// Writes the shields.io endpoint JSON behind the README "Image pulls" badge.
//
// The badge must match the landing page, which sums Docker Hub and GHCR pulls
// and formats them with formatPulls. Importing those helpers from
// apps/landing/src/lib/stats.ts keeps one definition of the number. Unlike the
// landing build, this script never falls back to a constant: a failed fetch
// exits non-zero so the workflow leaves the last good badge in place.
//
// Usage: node scripts/generate-image-pulls-badge.mjs [out-file]
// Needs Node 22.18+ (type stripping on by default) or --experimental-strip-types.
import { writeFileSync } from "node:fs";
import { formatPulls, parseGhcrDownloads } from "../apps/landing/src/lib/stats.ts";

const DOCKERHUB_URL = "https://hub.docker.com/v2/repositories/snapotter/snapotter/";
const GHCR_URL = "https://github.com/users/snapotter-hq/packages/container/package/snapotter";
const out = process.argv[2] ?? "image-pulls.json";

async function get(url) {
  const res = await fetch(url, { headers: { "User-Agent": "SnapOtter-Badge" } });
  if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`);
  return res;
}

const dockerPulls = (await (await get(DOCKERHUB_URL)).json()).pull_count;
if (!Number.isFinite(dockerPulls) || dockerPulls <= 0) {
  throw new Error("Docker Hub response has no usable pull_count");
}

const ghcrPulls = parseGhcrDownloads(await (await get(GHCR_URL)).text());
if (ghcrPulls === undefined) {
  throw new Error("GHCR package page has no Total downloads figure");
}

const total = dockerPulls + ghcrPulls;
writeFileSync(
  out,
  `${JSON.stringify({
    schemaVersion: 1,
    label: "Image pulls",
    message: formatPulls(total),
    color: "blue",
    namedLogo: "docker",
  })}\n`,
);
console.log(`docker=${dockerPulls} ghcr=${ghcrPulls} total=${total} -> ${formatPulls(total)}`);
