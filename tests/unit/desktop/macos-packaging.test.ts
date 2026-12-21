import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const cargo = readFileSync(path.join(root, "apps/desktop/src-tauri/Cargo.toml"), "utf8");
const build = readFileSync(path.join(root, "apps/desktop/scripts/build-macos.sh"), "utf8");
const workflow = readFileSync(path.join(root, ".github/workflows/desktop-build.yml"), "utf8");

describe("macOS app bundle contents", () => {
  it("keeps vmctl on its own feature so a --fleet Tauri build does not see it", () => {
    const block = cargo.match(/\[\[bin\]\]\nname = "vmctl"[\s\S]*?(?=\n\[)/u)?.[0] ?? "";
    expect(block).toMatch(/required-features = \["fleet-test", "vmctl-cli"\]/u);
    expect(cargo).toMatch(/^vmctl-cli = \["fleet-test"\]$/mu);
  });

  it("checks the bundle holds only snapotter-desktop, vfkit and gvproxy", () => {
    expect(build).toContain("unexpected binary in the app bundle");
    expect(build).toMatch(/snapotter-desktop \| vfkit \| gvproxy\)/u);
    expect(build).toContain("the fleet-test vmctl CLI must not be bundled");
    expect(build).toMatch(/rm -f "\$TARGET_DIR\/aarch64-apple-darwin\/release\/vmctl"/u);
  });

  it("compiles the vmctl CLI in CI with its own feature", () => {
    const checks =
      workflow.match(/cargo clippy --features vmctl-cli --bin vmctl -- -D warnings/gu) ?? [];
    expect(checks.length, "both the Windows and macOS lint steps check vmctl-cli").toBe(2);
  });
});
