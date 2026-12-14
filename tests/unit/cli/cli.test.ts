import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../../../packages/cli/src/cli.js";
import type { Io } from "../../../packages/cli/src/reporter.js";
import { startMockServer } from "./mock-server.js";

interface Harness {
  io: Io;
  stdout: () => string;
  stderr: () => string;
}

function harness(cwd: string, env: NodeJS.ProcessEnv = {}): Harness {
  let out = "";
  let err = "";
  return {
    io: {
      stdout: (text) => {
        out += text;
      },
      stderr: (text) => {
        err += text;
      },
      env,
      cwd,
    },
    stdout: () => out,
    stderr: () => err,
  };
}

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "snapotter-cli-"));
  await writeFile(join(dir, "photo.png"), Buffer.from("PIXELS"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("snapotter entry points", () => {
  it("prints usage on --help", async () => {
    const h = harness(dir);
    expect(await runCli(["--help"], h.io)).toBe(0);
    expect(h.stdout()).toContain("Usage:");
    expect(h.stdout()).toContain("Exit codes:");
  });

  it("prints the package version", async () => {
    const pkg = JSON.parse(
      await readFile(new URL("../../../packages/cli/package.json", import.meta.url), "utf8"),
    ) as { version: string };
    const h = harness(dir);
    expect(await runCli(["--version"], h.io)).toBe(0);
    expect(h.stdout().trim()).toBe(pkg.version);
  });

  it("treats a tool id as an implicit run command", async () => {
    const server = await startMockServer((request) => {
      if (request.method === "POST") {
        return {
          status: 200,
          body: JSON.stringify({ jobId: "job-1", downloadUrl: "/api/v1/download/job-1/out.png" }),
        };
      }
      return { status: 200, body: Buffer.from("OK") };
    });
    try {
      const h = harness(dir);
      const code = await runCli(
        [
          "resize",
          "photo.png",
          "-o",
          "alias.png",
          "--url",
          server.url,
          "--api-key",
          "si_x",
          "--config",
          join(dir, "c.json"),
        ],
        h.io,
      );
      expect(code).toBe(0);
      expect(server.requests[0].url).toBe("/api/v1/tools/image/resize");
    } finally {
      await server.close();
    }
  });

  it("rejects an unknown command with exit 2", async () => {
    const h = harness(dir);
    expect(await runCli(["frobnicate"], h.io)).toBe(2);
    expect(h.stderr()).toContain("Unknown command");
  });

  it("rejects an unknown flag with exit 2", async () => {
    const h = harness(dir);
    expect(await runCli(["tools", "--nope"], h.io)).toBe(2);
  });

  it("rejects invalid JSON settings before touching the network", async () => {
    const h = harness(dir);
    const code = await runCli(
      [
        "run",
        "resize",
        "photo.png",
        "-s",
        "{oops",
        "--url",
        "http://127.0.0.1:1",
        "--api-key",
        "si_x",
        "--config",
        join(dir, "c.json"),
      ],
      h.io,
    );
    expect(code).toBe(2);
    expect(h.stderr()).toContain("not valid JSON");
  });

  it("rejects a bad timeout", async () => {
    const h = harness(dir);
    expect(await runCli(["run", "resize", "--timeout", "soon", "photo.png"], h.io)).toBe(2);
  });

  it("rejects a bad --save-mode", async () => {
    const h = harness(dir);
    expect(await runCli(["run", "resize", "photo.png", "--save-mode", "maybe"], h.io)).toBe(2);
  });

  it("exits 3 when no server is configured", async () => {
    const h = harness(dir, {});
    const code = await runCli(
      ["run", "resize", "photo.png", "--config", join(dir, "none.json")],
      h.io,
    );
    expect(code).toBe(3);
    expect(h.stderr()).toContain("No server URL configured");
  });

  it("reports a missing input file as a usage error", async () => {
    const server = await startMockServer(() => ({ status: 200, body: "{}" }));
    try {
      const h = harness(dir);
      const code = await runCli(
        [
          "run",
          "resize",
          "missing.png",
          "--url",
          server.url,
          "--api-key",
          "si_x",
          "--config",
          join(dir, "c.json"),
        ],
        h.io,
      );
      expect(code).toBe(2);
      expect(h.stderr()).toContain("No such file");
    } finally {
      await server.close();
    }
  });

  it("emits JSON errors when --json is set", async () => {
    const h = harness(dir, {});
    const code = await runCli(
      ["run", "resize", "photo.png", "--json", "--config", join(dir, "none.json")],
      h.io,
    );
    expect(code).toBe(3);
    const parsed = JSON.parse(h.stdout()) as { error: { message: string; exitCode: number } };
    expect(parsed.error.exitCode).toBe(3);
    expect(parsed.error.message).toContain("server URL");
  });

  it("does not send the API key to a foreign origin", async () => {
    const foreign = await startMockServer(() => ({ status: 200, body: "FOREIGN" }));
    const server = await startMockServer(() => ({
      status: 200,
      body: JSON.stringify({
        jobId: "job-2",
        status: "completed",
        result: { downloadUrl: `${foreign.url}/file.txt` },
      }),
    }));
    try {
      const h = harness(dir);
      // A download URL pointing at another host must be fetched without the key.
      const code = await runCli(
        [
          "job",
          "job-2",
          "-o",
          "foreign.txt",
          "--url",
          server.url,
          "--api-key",
          "si_secret",
          "--config",
          join(dir, "c.json"),
        ],
        h.io,
      );
      expect(code).toBe(0);
      expect(server.requests[0].headers.authorization).toBe("Bearer si_secret");
      expect(foreign.requests).toHaveLength(1);
      expect(foreign.requests[0].headers.authorization).toBeUndefined();
      expect(await readFile(join(dir, "foreign.txt"), "utf8")).toBe("FOREIGN");
    } finally {
      await server.close();
      await foreign.close();
    }
  });
});
