// Real work through the app's own API, so an update is checked against data
// the engine wrote and not only against the shell's files. Linux only: the
// hosted Windows and macOS runners can't run the engine.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { MINUTE, until } from "./app.mjs";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Waits until the engine this launch started answers. */
export const engineReady = (app, timeout) => app.waitForLog(/runtime ready in \d+ ms/u, timeout);

/**
 * A way to call the engine of the older test build, which writes its session
 * to the file it is told to. A release build has no such hook.
 */
export async function connect(app, sessionFile, timeout) {
  await engineReady(app, timeout);
  const { port, token } = JSON.parse(readFileSync(sessionFile, "utf8"));
  rmSync(sessionFile);
  const cookie = `snapotter-desktop=${token}`;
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
  const kept = await call(`/api/v1/files/${saved.files[0].id}/download`);
  if (sha256(Buffer.from(await kept.arrayBuffer())) !== sha256(result)) {
    throw new Error("the library returned another file than the one saved");
  }
  return { sha256: sha256(result) };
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

/**
 * The new version's engine runs on the old data, and the saved file is still
 * in it, byte for byte. Its library can't be asked: a release build gives its
 * session to nobody.
 */
export async function assertStillThere(app, made) {
  await engineReady(app, 10 * MINUTE);
  // Only the library: the tool's own copy of the result is in data/workspace.
  const library = path.join(app.root, "data/files");
  const kept = readdirSync(library, { recursive: true, withFileTypes: true }).some(
    (entry) =>
      entry.isFile() &&
      sha256(readFileSync(path.join(entry.parentPath, entry.name))) === made.sha256,
  );
  if (!kept) throw new Error("the saved file is gone or changed after the update");
}
