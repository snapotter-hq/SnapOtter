import { beforeEach, describe, expect, it, vi } from "vitest";

const runDocsScript = vi.fn();
vi.mock("@snapotter/ai", () => ({
  runDocsScript: (...args: unknown[]) => runDocsScript(...args),
  runDocsScriptWithWarnings: vi.fn(),
}));

import { SafeError } from "@snapotter/shared";
import { decryptOfficePy } from "../../../packages/doc-engine/src/python-docs.js";

beforeEach(() => {
  runDocsScript.mockReset();
});

describe("decryptOfficePy", () => {
  it("reports whether the package was encrypted", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true, "decrypted": true}');
    await expect(decryptOfficePy("/in.xlsx", "/out.xlsx", "pw")).resolves.toEqual({
      decrypted: true,
    });
    expect(runDocsScript).toHaveBeenCalledWith("doc_unlock_office", {
      path: "/in.xlsx",
      out: "/out.xlsx",
      password: "pw",
    });

    runDocsScript.mockResolvedValueOnce('{"ok": true, "decrypted": false}');
    await expect(decryptOfficePy("/in.xlsx", "/out.xlsx", "pw")).resolves.toEqual({
      decrypted: false,
    });
  });

  it("maps a wrong password to a coded 400", async () => {
    runDocsScript.mockResolvedValueOnce(
      '{"ok": false, "code": "INVALID_PASSWORD", "error": "invalid key"}',
    );
    await expect(decryptOfficePy("/in.xlsx", "/out.xlsx", "nope")).rejects.toMatchObject({
      name: "ToolInputError",
      code: "INVALID_PASSWORD",
      message: "The password for this Office file isn't correct.",
    });
  });

  it("reports a build without msoffcrypto as an engine problem, not a bad file", async () => {
    runDocsScript.mockRejectedValueOnce(
      new SafeError("msoffcrypto-tool not installed", { kind: "bug", code: "exit-1" }),
    );
    await expect(decryptOfficePy("/in.xlsx", "/out.xlsx", "pw")).rejects.toMatchObject({
      name: "SafeError",
      code: "ENGINE_UNAVAILABLE",
      statusCode: 503,
    });
  });

  it("reports an unsupported encryption scheme as an input error", async () => {
    runDocsScript.mockResolvedValueOnce(
      '{"ok": false, "code": "ENCRYPTION_UNSUPPORTED", "error": "Unsupported encryption method"}',
    );
    await expect(decryptOfficePy("/in.xlsx", "/out.xlsx", "pw")).rejects.toMatchObject({
      name: "ToolInputError",
      code: "ENCRYPTION_UNSUPPORTED",
    });
  });
});
