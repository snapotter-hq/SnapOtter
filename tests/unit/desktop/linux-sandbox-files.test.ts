import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const LINUX = resolve(import.meta.dirname, "../../../apps/desktop/src-tauri/linux");
const debProfile = readFileSync(resolve(LINUX, "snapotter-bwrap.apparmor"), "utf8");
const helper = readFileSync(resolve(LINUX, "install-sandbox.sh"), "utf8");
const helperProfile = helper.split("<<'PROFILE_EOF'\n")[1].split("PROFILE_EOF\n")[0];

describe("the Linux sandbox's AppArmor profiles", () => {
  it("differ only in name and path", () => {
    const normalize = (p: string) =>
      p
        .replaceAll("snapotter-bwrap-local", "NAME")
        .replaceAll("snapotter-bwrap", "NAME")
        .replaceAll("/usr/local/lib/snapotter/bwrap", "PATH")
        .replaceAll("/usr/lib/snapotter/bwrap", "PATH");
    expect(normalize(helperProfile)).toBe(normalize(debProfile));
  });

  it("grant userns to one exact path each", () => {
    expect(debProfile).toContain(
      "profile snapotter-bwrap /usr/lib/snapotter/bwrap flags=(unconfined) {",
    );
    expect(helperProfile).toContain(
      "profile snapotter-bwrap-local /usr/local/lib/snapotter/bwrap flags=(unconfined) {",
    );
    for (const p of [debProfile, helperProfile]) expect(p).toMatch(/^\s+userns,$/mu);
  });

  it("ship a helper that is executable, POSIX sh, and checks the checksum first", () => {
    expect(statSync(resolve(LINUX, "install-sandbox.sh")).mode & 0o111).not.toBe(0);
    expect(spawnSync("/bin/sh", ["-n", resolve(LINUX, "install-sandbox.sh")]).status).toBe(0);
    expect(helper.indexOf("checksum mismatch")).toBeLessThan(helper.indexOf("install -d -o root"));
  });
});
