import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../../../packages/cli/src/cli.js";
import type { Io } from "../../../packages/cli/src/reporter.js";
import { type MockServer, startMockServer } from "./mock-server.js";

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
  dir = await mkdtemp(join(tmpdir(), "snapotter-cli-files-"));
  await writeFile(join(dir, "a.png"), Buffer.from("A-PIXELS"));
  await writeFile(join(dir, "b.png"), Buffer.from("B-PIXELS"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function connectionArgs(server: MockServer): string[] {
  return ["--url", server.url, "--api-key", "si_test", "--config", join(dir, "config.json")];
}

function libraryFile(id: string, name: string, size = 8) {
  return {
    id,
    originalName: name,
    mimeType: "image/png",
    size,
    width: 10,
    height: 10,
    version: 1,
    parentId: null,
    toolChain: [],
    createdAt: "2026-12-14T00:00:00.000Z",
  };
}

describe("snapotter files list", () => {
  it("passes search, limit, and offset and prints a line per file", async () => {
    const server = await startMockServer(() => ({
      status: 200,
      body: JSON.stringify({
        files: [libraryFile("file-1", "cat.png"), libraryFile("file-2", "dog.png", 2048)],
        total: 7,
        limit: 2,
        offset: 4,
      }),
    }));
    try {
      const h = harness(dir);
      const code = await runCli(
        [
          "files",
          "list",
          "--search",
          "cat",
          "--limit",
          "2",
          "--offset",
          "4",
          ...connectionArgs(server),
        ],
        h.io,
      );
      expect(code).toBe(0);
      expect(server.requests[0].method).toBe("GET");
      expect(server.requests[0].url).toBe("/api/v1/files?search=cat&limit=2&offset=4");
      const lines = h.stdout().trim().split("\n");
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain("file-1");
      expect(lines[0]).toContain("cat.png");
      expect(lines[1]).toContain("dog.png");
      expect(h.stderr()).toContain("2 of 7");
    } finally {
      await server.close();
    }
  });

  it("returns the server payload as JSON", async () => {
    const server = await startMockServer(() => ({
      status: 200,
      body: JSON.stringify({
        files: [libraryFile("file-1", "cat.png")],
        total: 1,
        limit: 50,
        offset: 0,
      }),
    }));
    try {
      const h = harness(dir);
      const code = await runCli(["files", "list", "--json", ...connectionArgs(server)], h.io);
      expect(code).toBe(0);
      expect(server.requests[0].url).toBe("/api/v1/files");
      const parsed = JSON.parse(h.stdout()) as { total: number; files: Array<{ id: string }> };
      expect(parsed.total).toBe(1);
      expect(parsed.files[0].id).toBe("file-1");
    } finally {
      await server.close();
    }
  });

  it("rejects a bad limit before touching the network", async () => {
    expect(await runCli(["files", "list", "--limit", "0"], harness(dir).io)).toBe(2);
  });
});

describe("snapotter files upload", () => {
  it("uploads every file part and prints the new ids", async () => {
    const server = await startMockServer(() => ({
      status: 201,
      body: JSON.stringify({
        files: [libraryFile("new-1", "a.png"), libraryFile("new-2", "b.png")],
      }),
    }));
    try {
      const h = harness(dir);
      const code = await runCli(
        ["files", "upload", "a.png", "b.png", ...connectionArgs(server)],
        h.io,
      );
      expect(code).toBe(0);
      expect(server.requests[0].url).toBe("/api/v1/files/upload");
      const body = server.requests[0].body.toString("utf8");
      expect(body.match(/name="file"/g)).toHaveLength(2);
      expect(h.stdout().trim().split("\n")).toEqual(["new-1", "new-2"]);
    } finally {
      await server.close();
    }
  });

  it("returns the created files as JSON", async () => {
    const server = await startMockServer(() => ({
      status: 201,
      body: JSON.stringify({ files: [libraryFile("new-1", "a.png")] }),
    }));
    try {
      const h = harness(dir);
      const code = await runCli(
        ["files", "upload", "a.png", "--json", ...connectionArgs(server)],
        h.io,
      );
      expect(code).toBe(0);
      const parsed = JSON.parse(h.stdout()) as { files: Array<{ id: string }> };
      expect(parsed.files[0].id).toBe("new-1");
      expect(h.stderr()).toBe("");
    } finally {
      await server.close();
    }
  });

  it("requires at least one file", async () => {
    const h = harness(dir);
    expect(await runCli(["files", "upload"], h.io)).toBe(2);
    expect(h.stderr()).toContain("No files given");
  });
});

describe("snapotter files download", () => {
  it("fetches the metadata for the name, then writes the bytes under it", async () => {
    const server = await startMockServer((request) => {
      if (request.url === "/api/v1/files/file-1") {
        return {
          status: 200,
          body: JSON.stringify({ file: libraryFile("file-1", "cat.png"), versions: [] }),
        };
      }
      if (request.url === "/api/v1/files/file-1/download") {
        return { status: 200, body: Buffer.from("CAT-BYTES") };
      }
      return { status: 404, body: JSON.stringify({ error: "File not found" }) };
    });
    try {
      const h = harness(dir);
      const code = await runCli(["files", "download", "file-1", ...connectionArgs(server)], h.io);
      expect(code).toBe(0);
      expect(h.stdout().trim()).toBe(join(dir, "cat.png"));
      expect(await readFile(join(dir, "cat.png"), "utf8")).toBe("CAT-BYTES");
      expect(server.requests[0].headers.authorization).toBe("Bearer si_test");
    } finally {
      await server.close();
    }
  });

  it("writes into a directory given with -o", async () => {
    const server = await startMockServer((request) => {
      if (request.url === "/api/v1/files/file-2") {
        return {
          status: 200,
          body: JSON.stringify({ file: libraryFile("file-2", "dog.png"), versions: [] }),
        };
      }
      return { status: 200, body: Buffer.from("DOG-BYTES") };
    });
    try {
      await mkdir(join(dir, "out"));
      const h = harness(dir);
      const code = await runCli(
        ["files", "download", "file-2", "-o", "out", ...connectionArgs(server)],
        h.io,
      );
      expect(code).toBe(0);
      expect(await readFile(join(dir, "out", "dog.png"), "utf8")).toBe("DOG-BYTES");
    } finally {
      await server.close();
    }
  });

  it("refuses a single file path with -o for several ids", async () => {
    await writeFile(join(dir, "only-one.png"), "OLD");
    const h = harness(dir);
    const code = await runCli(["files", "download", "a", "b", "-o", "only-one.png"], h.io);
    expect(code).toBe(2);
    expect(h.stderr()).toContain("directory");
  });

  it("requires at least one id", async () => {
    const h = harness(dir);
    expect(await runCli(["files", "download"], h.io)).toBe(2);
    expect(h.stderr()).toContain("No file id given");
  });
});

describe("snapotter files delete", () => {
  it("sends the ids in the body and prints the count", async () => {
    const server = await startMockServer(() => ({
      status: 200,
      body: JSON.stringify({ deleted: 2 }),
    }));
    try {
      const h = harness(dir);
      const code = await runCli(
        ["files", "delete", "id-1", "id-2", ...connectionArgs(server)],
        h.io,
      );
      expect(code).toBe(0);
      const request = server.requests[0];
      expect(request.method).toBe("DELETE");
      expect(request.url).toBe("/api/v1/files");
      expect(request.headers["content-type"]).toContain("application/json");
      expect(JSON.parse(request.body.toString("utf8"))).toEqual({ ids: ["id-1", "id-2"] });
      expect(h.stdout().trim()).toBe("deleted 2");
    } finally {
      await server.close();
    }
  });

  it("returns the count and requested ids as JSON", async () => {
    const server = await startMockServer(() => ({
      status: 200,
      body: JSON.stringify({ deleted: 1 }),
    }));
    try {
      const h = harness(dir);
      const code = await runCli(
        ["files", "delete", "id-1", "--json", ...connectionArgs(server)],
        h.io,
      );
      expect(code).toBe(0);
      expect(JSON.parse(h.stdout())).toEqual({ deleted: 1, ids: ["id-1"] });
    } finally {
      await server.close();
    }
  });

  it("requires at least one id", async () => {
    const h = harness(dir);
    expect(await runCli(["files", "delete"], h.io)).toBe(2);
    expect(h.stderr()).toContain("No file id given");
  });
});

describe("snapotter files", () => {
  it("rejects an unknown subcommand", async () => {
    const h = harness(dir);
    expect(await runCli(["files", "frobnicate"], h.io)).toBe(2);
    expect(h.stderr()).toContain("Unknown files command");
  });
});
