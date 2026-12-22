// Which version the update gate starts from: the published one, rebuilt from
// the commit latest.json records, or, when nothing (or this same version) is
// published, this commit with a lower number.
//   node previous.mjs <candidate version> <candidate commit>
// Prints `commit=` and `version=` for $GITHUB_OUTPUT.
import { pathToFileURL } from "node:url";
import { compareVersions, DL_BASE } from "../../../../scripts/desktop/desktop-release.mjs";
import { downgradeVersion } from "../windows/update-fixture.mjs";

/** `latest` is the published latest.json, or null when there is none. */
export function previous(latest, version, commit) {
  if (!latest || latest.version === version) {
    return { version: downgradeVersion(version), commit };
  }
  if (compareVersions(latest.version, version) > 0) {
    throw new Error(`${latest.version} is published, which is newer than ${version}`);
  }
  if (!/^[0-9a-f]{40}$/u.test(latest.commit ?? "")) {
    throw new Error(`the published latest.json doesn't say which commit ${latest.version} is`);
  }
  return { version: latest.version, commit: latest.commit };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [version, commit] = process.argv.slice(2);
  const url = `${DL_BASE}/latest.json`;
  const res = await fetch(url, { cache: "no-store" });
  // Only "not there" means nothing is published. Any other failure stops the run.
  if (!res.ok && res.status !== 404) throw new Error(`${url} answered ${res.status}`);
  const from = previous(res.ok ? await res.json() : null, version, commit);
  console.log(`commit=${from.commit}\nversion=${from.version}`);
}
