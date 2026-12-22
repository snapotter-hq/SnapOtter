import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const macos = path.join(root, "apps/desktop/e2e/macos");
const { verifyFiles } = await import(path.join(root, "scripts/desktop/desktop-release.mjs"));
const { buildMacUpdateFixture } = await import(path.join(macos, "update-fixture.mjs"));

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("macOS updater fixture", () => {
  it("builds one accepted update and four that must be refused", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "so-mac-updater-test-"));
    made.push(tmp);
    const bundle = path.join(tmp, "app.tar.gz");
    writeFileSync(bundle, "fleet-test app bundle bytes\n");
    const dir = path.join(tmp, "fixture");
    const info = buildMacUpdateFixture({
      repo: root,
      dir,
      bundle,
      version: "2.4.1",
      installedVersion: "2.4.0",
      port: 18498,
    });

    const latest = (name: string) => {
      const data = JSON.parse(readFileSync(path.join(dir, name, "latest.json"), "utf8"));
      const { url, signature } = data.platforms["darwin-aarch64-app"];
      expect(data.platforms["darwin-aarch64"]).toEqual({ url, signature });
      const file = path.join(dir, name, path.basename(url));
      expect(url).toBe(`http://127.0.0.1:18498/${name}/${path.basename(file)}`);
      return { version: data.version, signature, file };
    };
    const verify = (name: string) => {
      const { file, signature, version } = latest(name);
      writeFileSync(`${file}.sig`, signature);
      return () => verifyFiles([file], [info.publicKey], version);
    };

    expect(latest("good").version).toBe("2.4.1");
    expect(verify("good")).not.toThrow();
    expect(verify("tamper")).toThrow(/does not match/u);
    expect(latest("foreign").version).toBe("2.4.1");
    expect(verify("foreign")).toThrow();
    expect(latest("relabel").version).toBe("2.4.2");
    expect(verify("relabel")).toThrow(/signed for version 2\.4\.1/u);
    expect(latest("downgrade").version).toBe("2.3.9");
    expect(verify("downgrade")).not.toThrow();
  });
});

describe("macOS updater acceptance wiring", () => {
  const read = (file: string) => readFileSync(path.join(root, file), "utf8");

  it("registers the updater and click-free setup phases", () => {
    const acceptance = read("apps/desktop/e2e/macos/acceptance.py");
    expect(acceptance).toContain('"updater": updater,');
    expect(acceptance).toContain('"setup": setup,');
    for (const folder of ["tamper", "foreign", "relabel", "downgrade"]) {
      expect(acceptance).toContain(`("${folder}", "updates: `);
    }
    expect(read("apps/desktop/e2e/macos/run-acceptance.sh")).toContain("UPDATE_FIXTURE=");
  });

  it("presses the update card through the hook that only fleet-test builds have", () => {
    expect(read("apps/desktop/e2e/macos/acceptance.py")).toContain("SNAPOTTER_TEST_UPDATE_ACCEPT");
    const updater = read("apps/desktop/src-tauri/src/updater.rs");
    expect(updater).toMatch(
      /#\[cfg\(feature = "fleet-test"\)\]\nfn accepts_by_itself\(\) -> bool \{\n\s*std::env::var\("SNAPOTTER_TEST_UPDATE_ACCEPT"\)/u,
    );
  });
});
