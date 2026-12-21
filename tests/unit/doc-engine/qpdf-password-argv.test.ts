import { EventEmitter } from "node:events";
import { existsSync, readFileSync, statSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Passwords handed to qpdf must never reach argv, where any local user can
 * read them from the process list. They go through a 0600 job-JSON file that
 * is gone once qpdf exits.
 */

const spawned = vi.hoisted(
  () => [] as Array<{ args: string[]; job: string | null; mode: number | null }>,
);

vi.mock("node:child_process", () => ({
  spawn: (_bin: string, args: string[]) => {
    const jobArg = args.find((a) => a.startsWith("--job-json-file="));
    const jobPath = jobArg?.slice("--job-json-file=".length) ?? null;
    spawned.push({
      args,
      job: jobPath ? readFileSync(jobPath, "utf8") : null,
      mode: jobPath ? statSync(jobPath).mode & 0o777 : null,
    });
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: () => true,
    });
    setImmediate(() => child.emit("close", 0, null));
    return child;
  },
}));

vi.mock("../../../packages/doc-engine/src/binaries.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../packages/doc-engine/src/binaries.js")>()),
  resolveQpdf: () => "/usr/bin/qpdf",
}));

import {
  qpdfDecryptPrivate,
  qpdfEncryptWithPermissions,
} from "../../../packages/doc-engine/src/pdf-ops.js";

const SECRETS = ["open-sesame-1", "owner-secret-2"];

function jobPathOf(args: string[]): string {
  return (args.find((a) => a.startsWith("--job-json-file=")) ?? "").slice(
    "--job-json-file=".length,
  );
}

beforeEach(() => {
  spawned.length = 0;
});

describe("qpdf password handling", () => {
  it("encrypts with the passwords in a private job file, not argv", async () => {
    await qpdfEncryptWithPermissions("/in.pdf", "/out.pdf", {
      userPassword: SECRETS[0],
      ownerPassword: SECRETS[1],
      permissions: { print: true, copy: false, modify: false, annotate: true, fillForms: true },
      linearize: true,
    });
    expect(spawned).toHaveLength(1);
    const { args, job, mode } = spawned[0];
    for (const secret of SECRETS) expect(args.join(" ")).not.toContain(secret);
    expect(mode).toBe(0o600);
    expect(JSON.parse(job ?? "{}")).toMatchObject({
      linearize: "",
      encrypt: {
        userPassword: SECRETS[0],
        ownerPassword: SECRETS[1],
        "256bit": { print: "full", extract: "n", annotate: "y", form: "y", modifyOther: "n" },
      },
    });
    expect(existsSync(jobPathOf(args))).toBe(false);
  });

  it("decrypts with the password in a private job file, not argv", async () => {
    await qpdfDecryptPrivate("/in.pdf", "/out.pdf", SECRETS[0]);
    const { args, job, mode } = spawned[0];
    expect(args.join(" ")).not.toContain(SECRETS[0]);
    expect(mode).toBe(0o600);
    expect(JSON.parse(job ?? "{}")).toEqual({
      inputFile: "/in.pdf",
      outputFile: "/out.pdf",
      password: SECRETS[0],
      decrypt: "",
    });
    expect(existsSync(jobPathOf(args))).toBe(false);
  });

  it("decrypts an owner-password-only file without any password", async () => {
    await qpdfDecryptPrivate("/in.pdf", "/out.pdf", null);
    expect(JSON.parse(spawned[0].job ?? "{}")).not.toHaveProperty("password");
  });
});
