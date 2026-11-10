import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SERVER = path.join(process.cwd(), "docker/desktop/serve-runtime.py");
const hasPython = spawnSync("python3", ["--version"]).status === 0;
const running: ChildProcess[] = [];
const made: string[] = [];

async function serve(dir: string, extra: string[] = []): Promise<string> {
  const child = spawn("python3", [
    "-I",
    SERVER,
    dir,
    "--port",
    "0",
    "--bind",
    "127.0.0.1",
    ...extra,
  ]);
  running.push(child);
  return new Promise((resolve, reject) => {
    let out = "";
    child.stdout?.on("data", (chunk) => {
      out += chunk;
      const match = /http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
      if (match) resolve(`http://127.0.0.1:${match[1]}`);
    });
    child.on("exit", (code) => reject(new Error(`server exited ${code}`)));
  });
}

function fixture() {
  const base = mkdtempSync(path.join(tmpdir(), "so-desktop-serve-"));
  made.push(base);
  const root = path.join(base, "root");
  mkdirSync(path.join(root, "0.0.0-r1"), { recursive: true });
  const data = randomBytes(300_000);
  writeFileSync(path.join(root, "0.0.0-r1", "artifact.zst"), data);
  writeFileSync(path.join(base, "secret.txt"), "outside the root");
  return { root, data };
}

afterEach(() => {
  for (const child of running.splice(0)) child.kill("SIGKILL");
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!hasPython)("desktop runtime test server", () => {
  it("serves a whole file and says it takes ranges", async () => {
    const { root, data } = fixture();
    const res = await fetch(`${await serve(root)}/0.0.0-r1/artifact.zst`);
    expect(res.status).toBe(200);
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(Buffer.from(await res.arrayBuffer()).equals(data)).toBe(true);
  });

  it("serves a byte range with 206 and Content-Range", async () => {
    const { root, data } = fixture();
    const base = await serve(root);
    const res = await fetch(`${base}/0.0.0-r1/artifact.zst`, { headers: { Range: "bytes=10-19" } });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 10-19/${data.length}`);
    expect(Buffer.from(await res.arrayBuffer()).equals(data.subarray(10, 20))).toBe(true);
    const open = await fetch(`${base}/0.0.0-r1/artifact.zst`, {
      headers: { Range: "bytes=299990-" },
    });
    expect(open.status).toBe(206);
    expect((await open.arrayBuffer()).byteLength).toBe(10);
  });

  it("answers 416 for a range past the end", async () => {
    const { root, data } = fixture();
    const res = await fetch(`${await serve(root)}/0.0.0-r1/artifact.zst`, {
      headers: { Range: `bytes=${data.length}-` },
    });
    expect(res.status).toBe(416);
    expect(res.headers.get("content-range")).toBe(`bytes */${data.length}`);
  });

  it("refuses paths outside the root and directories", async () => {
    const { root } = fixture();
    const base = await serve(root);
    expect((await fetch(`${base}/%2e%2e/secret.txt`)).status).toBe(404);
    expect((await fetch(`${base}/0.0.0-r1`)).status).toBe(404);
    expect((await fetch(`${base}/0.0.0-r1/missing.zst`)).status).toBe(404);
  });

  it("answers 404 for a path with a NUL byte", async () => {
    const { root } = fixture();
    const base = await serve(root);
    expect((await fetch(`${base}/0.0.0-r1/artifact.zst%00`)).status).toBe(404);
  });

  it("answers HEAD with the length and no body", async () => {
    const { root, data } = fixture();
    const res = await fetch(`${await serve(root)}/0.0.0-r1/artifact.zst`, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe(String(data.length));
    expect((await res.arrayBuffer()).byteLength).toBe(0);
  });

  it("cuts the first full download short when asked, then serves it whole", async () => {
    const { root, data } = fixture();
    const base = await serve(root, ["--drop-once-after", "100000"]);
    const url = `${base}/0.0.0-r1/artifact.zst`;
    await expect(fetch(url).then((res) => res.arrayBuffer())).rejects.toThrow();
    const second = await fetch(url);
    expect(Buffer.from(await second.arrayBuffer()).equals(data)).toBe(true);
  });
});
