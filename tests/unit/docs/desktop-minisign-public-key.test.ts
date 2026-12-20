import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

const root = path.resolve(import.meta.dirname, "../../..");
const docs = path.join(root, "apps/docs");
const guides = ["desktop-linux", "desktop-macos", "desktop-windows"];

describe("desktop minisign public key instructions", () => {
  it("explains how to get the minisign -P key from the Tauri-wrapped release key", () => {
    const keys = JSON.parse(
      readFileSync(path.join(root, "docker/desktop/release-keys.json"), "utf8"),
    ) as { current: string; next: string };
    // release-keys.json stores Tauri's base64 wrapping of the two-line minisign
    // public key file. minisign -P wants the raw base64 key line (line two).
    const decoded = Buffer.from(keys.current, "base64").toString("utf8").trim().split("\n");
    expect(decoded).toHaveLength(2);
    expect(decoded[0]).toMatch(/^untrusted comment: /u);
    expect(decoded[1]).not.toBe(keys.current);
    const raw = Buffer.from(decoded[1], "base64");
    expect(raw).toHaveLength(42);
    expect(raw.subarray(0, 2).toString("latin1")).toBe("Ed");

    const linux = readFileSync(path.join(docs, "guide/desktop-linux.md"), "utf8");
    expect(linux).toContain(
      "The public key is the second line of the base64-decoded `current` value in",
    );
    expect(linux).not.toContain("The public key is `current` in");
    for (const guide of guides.slice(1)) {
      const text = readFileSync(path.join(docs, "guide", `${guide}.md`), "utf8");
      expect(text).toContain(
        "the public key is the second line of the base64-decoded `current` value in",
      );
      expect(text).not.toContain("the public key is `current` in");
    }
  });

  it("keeps the corrected instruction in every translated guide", () => {
    const locales: string[] = localeCodes().filter((code: string) => code !== "en");
    expect(locales).toHaveLength(20);
    for (const locale of locales) {
      for (const guide of guides) {
        const text = readFileSync(path.join(docs, locale, "guide", `${guide}.md`), "utf8");
        const line = text.split("\n").find((line) => line.includes("release-keys.json"));
        expect(line, `${locale}/${guide}`).toBeDefined();
        expect(line, `${locale}/${guide}`).toMatch(/base64/iu);
      }
    }
  });
});
