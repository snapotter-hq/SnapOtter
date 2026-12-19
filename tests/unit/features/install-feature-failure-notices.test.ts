/**
 * The installer's stderr is captured into lastStderrLines and pushed to the
 * admin UI as the install error, so its rollback and fixup notices are
 * user-facing. The CI runners have python3 but no pytest, so the Python test
 * next to the script cannot gate them; this pin is the CI gate (#1137).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(__dirname, "../../../packages/ai/python/install_feature.py"),
  "utf8",
);

describe("installer failure notices (#1137)", () => {
  it("never promises an automatic venv reseed, which only the official image can do", () => {
    expect(source).not.toMatch(/will be reseeded on next restart/);
  });

  it("tells the operator the environment may need repairing instead", () => {
    expect(source).toContain("may need repairing on next restart");
  });
});
