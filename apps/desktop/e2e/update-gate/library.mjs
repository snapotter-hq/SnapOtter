// Real work through the app's own API, so an update is checked against data
// the engine wrote and not only against the shell's files. Linux only: the
// hosted Windows and macOS runners can't run the engine.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { must, until } from "./app.mjs";

const TOKEN_NAME = "SNAPOTTER_DESKTOP_TOKEN";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * This launch's session token, from the environment of the engine process the
 * app started (runtime.pid). A release build writes it nowhere else. The
 * kernel keeps a sandboxed process's environment from its own user, hence
 * sudo. Never logged.
 */
function sessionToken(app) {
  const pid = /\d+/u.exec(app.readFile("runtime.pid"))?.[0];
  if (!pid) throw new Error("the app recorded no engine process");
  const line = must("sudo", ["cat", `/proc/${pid}/environ`])
    .split("\0")
    .find((entry) => entry.startsWith(`${TOKEN_NAME}=`));
  if (!line) throw new Error("the engine process has no session token");
  return line.slice(TOKEN_NAME.length + 1);
}

/** Waits for the engine this launch started and returns a way to call it. */
export async function connect(app, timeout) {
  await app.waitForLog(/runtime ready in \d+ ms/u, timeout);
  const cookie = `snapotter-desktop=${sessionToken(app)}`;
  const { port } = app.readConfig();
  return async (route, init = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}${route}`, {
      ...init,
      headers: { ...init.headers, cookie },
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`${route} answered ${res.status}: ${await res.text()}`);
    return res;
  };
}

const png = (bytes, name) => [new Blob([bytes], { type: "image/png" }), name];

/** Resizes a picture and keeps the result in the library. */
export async function makeSomething(call, repo) {
  const source = readFileSync(path.join(repo, "tests/fixtures/image/formats/sample.png"));
  const form = new FormData();
  form.set("file", ...png(source, "sample.png"));
  form.set("settings", JSON.stringify({ width: 64 }));
  const job = await (
    await call("/api/v1/tools/image/resize", { method: "POST", body: form })
  ).json();
  const downloadUrl = job.downloadUrl ?? (await finished(call, job.jobId));
  const result = Buffer.from(await (await call(downloadUrl)).arrayBuffer());

  const upload = new FormData();
  upload.set("file", ...png(result, "before-the-update.png"));
  const saved = await (await call("/api/v1/files/upload", { method: "POST", body: upload })).json();
  return { id: saved.files[0].id, sha256: sha256(result) };
}

/** A 202 answer: the job's progress stream ends with the result. */
async function finished(call, jobId) {
  return until(`job ${jobId}`, async () => {
    const text = await (await call(`/api/v1/jobs/${jobId}/progress`)).text();
    const frames = text
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice(6)));
    return frames.findLast((frame) => frame.phase === "complete")?.result?.downloadUrl;
  });
}

export async function assertStillThere(call, made) {
  const saved = await call(`/api/v1/files/${made.id}/download`);
  if (sha256(Buffer.from(await saved.arrayBuffer())) !== made.sha256) {
    throw new Error("the saved file changed across the update");
  }
}
