/**
 * Job, batch, pipeline and lifecycle sweep against a production container.
 *
 * Covers the contracts the per-tool lanes cannot see: the sync 200 versus
 * async 202 fork, SSE monotonicity and reconnect, terminal-event idempotency,
 * cancellation before start and in flight, duplicate and concurrent submits,
 * pool isolation, batch archive membership and ordering, cross-modality
 * pipelines, and worker restart recovery.
 *
 * The restart case is the point of PA-006: it kills the container mid-job and
 * asserts the job reaches a terminal state afterwards instead of sitting in
 * "processing" forever. Nothing else in the suite proves stalled-job recovery.
 *
 * Usage:
 *   QA_BASE_URL=... QA_PASSWORD=... \
 *     ./apps/api/node_modules/.bin/tsx tests/qa/lifecycle-sweep.mts [case ...]
 *
 * The sweep logs in through /api/auth/login, so the stack must run with auth
 * enabled. The stock tests/qa/docker-compose.qa.yml sets AUTH_ENABLED=false and
 * answers that route with 403; add an override that sets AUTH_ENABLED=true,
 * DEFAULT_PASSWORD, and SKIP_MUST_CHANGE_PASSWORD=true (the seeded admin is
 * otherwise blocked with MUST_CHANGE_PASSWORD on every API route). Set
 * QA_COMPOSE_PROJECT to the compose project name the stack was started under
 * (QA_PROJECT_NAME in the compose file). The app container is resolved from its
 * compose service label, so its container_name does not matter; Postgres is
 * still found as `${QA_COMPOSE_PROJECT}-postgres`.
 */

import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { login, QaClient } from "./lib/container.js";
import { resolveFixture } from "./lib/fixture-index.js";
import { inspectOutput } from "./lib/oracles.js";

const run = promisify(execFile);

/* biome-ignore-start lint/suspicious/noUndeclaredEnvVars: QA harness runs outside Turbo. */
const BASE = process.env.QA_BASE_URL ?? "http://localhost:13492";
const USERNAME = process.env.QA_USERNAME ?? "admin";
const PASSWORD = process.env.QA_PASSWORD ?? "";
const PROJECT = process.env.QA_COMPOSE_PROJECT ?? "snapotter-qa-f4c2bde9";
// A desktop app has no container to docker exec into; on Linux its embedded
// Postgres listens on the host's loopback, so desktop-run.sh passes its URL.
const PG_URL = process.env.QA_PG_URL;
const OUT_DIR_OVERRIDE = process.env.QA_OUT_DIR;
/* biome-ignore-end lint/suspicious/noUndeclaredEnvVars: QA harness runs outside Turbo. */

const REPO = join(import.meta.dirname, "..", "..");
const PG = `${PROJECT}-postgres`;
const OUT_DIR =
  OUT_DIR_OVERRIDE ??
  join(REPO, "docs", "qa", "master-20260724", "evidence", "processing-ai", "final");

const PNG = resolveFixture(".png", "image") as string;
const JPG = resolveFixture(".jpg", "image") as string;
const MP4 = resolveFixture(".mp4", "video") as string;

/**
 * cancel-in-flight has to read the row while the job is still running. The
 * generic mp4 lookup returns the 13 KB tiny.mp4, whose two stabilization
 * passes finish in about 100 ms on a fast host, before the pre-cancel poll
 * gets a chance to see "processing". This 30 s clip keeps the job in flight
 * for seconds. Pinned by path so the choice does not depend on index order.
 *
 * The restart case uses the same clip for the same reason: a short job can
 * finish between the processing poll and the kill, so recovery is never
 * exercised.
 */
const LONG_MP4 = join(REPO, "tests", "fixtures", "video", "valid", "media-30s.mp4");

interface Check {
  id: string;
  verdict: "pass" | "fail" | "blocked";
  detail: string;
  evidence?: unknown;
}

const checks: Check[] = [];

function report(id: string, verdict: Check["verdict"], detail: string, evidence?: unknown): void {
  checks.push({ id, verdict, detail, evidence });
  console.log(`  [${verdict.toUpperCase().padEnd(7)}] ${id}: ${detail}`);
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface PgClient {
  query(text: string): Promise<{ rows: Record<string, unknown>[] }>;
}
let pgClient: Promise<PgClient> | undefined;

/** Same output as psql -tAc: one row per line, columns joined by "|". */
async function sqlOverUrl(url: string, query: string): Promise<string> {
  pgClient ??= (async () => {
    const pg = await import(join(REPO, "apps", "api", "node_modules", "pg", "lib", "index.js"));
    const client = new pg.default.Client({ connectionString: url });
    await client.connect();
    return client as PgClient;
  })();
  const { rows } = await (await pgClient).query(query);
  return rows
    .map((row) =>
      Object.values(row)
        .map((value) => String(value ?? ""))
        .join("|"),
    )
    .join("\n");
}

/** Reads job rows straight out of the container's Postgres. */
async function sql(query: string): Promise<string> {
  if (PG_URL) return sqlOverUrl(PG_URL, query);
  const { stdout } = await run("docker", [
    "exec",
    PG,
    "psql",
    "-U",
    "snapotter",
    "-d",
    "snapotter",
    "-tAc",
    query,
  ]);
  return stdout.trim();
}

let client: QaClient;
let token: string;

// ── Individual checks ─────────────────────────────────────────────

/** Fast tools must answer 200 inside the sync window with a complete envelope. */
async function checkSyncContract(): Promise<void> {
  const outcome = await client.submit({
    path: "/api/v1/tools/image/resize",
    files: [{ field: "file", path: PNG }],
    settings: { width: 80 },
    timeoutMs: 90_000,
  });
  const json = outcome.json ?? {};
  const missing = ["jobId", "downloadUrl", "originalSize", "processedSize"].filter(
    (key) => !(key in json),
  );
  if (outcome.httpStatus !== 200 || missing.length > 0) {
    report(
      "sync-200-envelope",
      "fail",
      `expected 200 with the full envelope, got ${outcome.httpStatus} missing [${missing.join(",")}]`,
    );
    return;
  }
  const facts = outcome.bytes ? await inspectOutput(outcome.bytes, "o.png", "image/png") : null;
  if (facts?.image?.width !== 80) {
    report(
      "sync-200-envelope",
      "fail",
      `sync output width was ${facts?.image?.width}, expected 80`,
    );
    return;
  }
  const state = await sql(`select status from jobs where id = '${json.jobId}'`);
  report(
    "sync-200-envelope",
    state === "completed" ? "pass" : "fail",
    `200 with full envelope, output 80px wide, jobs row status=${state || "(absent)"}`,
  );
}

/** Long tools must answer 202 and drive the job through SSE to a real artifact. */
async function checkAsyncContract(): Promise<void> {
  const outcome = await client.submit({
    path: "/api/v1/tools/video/compress-video",
    files: [{ field: "file", path: MP4 }],
    settings: {},
    timeoutMs: 300_000,
  });
  if (outcome.httpStatus !== 202 || !outcome.jobId) {
    report("async-202-contract", "fail", `expected 202 with a jobId, got ${outcome.httpStatus}`);
    return;
  }
  if (outcome.asyncOutcome !== "complete" || !outcome.bytes) {
    report(
      "async-202-contract",
      "fail",
      `job ${outcome.jobId} ended ${outcome.asyncOutcome}: ${outcome.asyncError ?? "no bytes"}`,
    );
    return;
  }
  const facts = await inspectOutput(outcome.bytes, outcome.outputFilename ?? "o.mp4", "video/mp4");
  const percents = outcome.sseFrames
    .map((frame) => frame.data.percent)
    .filter((value): value is number => typeof value === "number");
  const monotonic =
    percents.length > 0 &&
    percents.every((value, index) => index === 0 || value >= percents[index - 1]);
  const mediaOk =
    Boolean(facts.media?.formatName) &&
    typeof facts.media?.durationS === "number" &&
    facts.media.durationS > 0;
  const state = await sql(`select status from jobs where id = '${outcome.jobId}'`);
  report(
    "async-202-contract",
    facts.decodeError || !mediaOk || !monotonic || state !== "completed" ? "fail" : "pass",
    `202 -> SSE ${outcome.sseFrames.length} frames, percents [${percents.join(",")}] monotonic=${monotonic}, output ${facts.media?.formatName} ${facts.media?.durationS}s, jobs row status=${state}`,
    { percents, decodeError: facts.decodeError },
  );
}

/**
 * A client that drops the SSE connection mid-job must be able to reconnect and
 * still observe the terminal frame, and reconnecting after completion must
 * replay a terminal frame every time rather than hanging.
 */
async function checkSseReconnectAndIdempotency(): Promise<void> {
  const submit = await client.submit({
    path: "/api/v1/tools/video/compress-video",
    files: [{ field: "file", path: MP4 }],
    settings: {},
    timeoutMs: 5_000,
    followAsync: false,
  });
  const jobId = submit.jobId;
  if (submit.httpStatus !== 202 || !jobId) {
    report("sse-reconnect", "blocked", `could not start an async job (${submit.httpStatus})`);
    report(
      "sse-terminal-idempotency",
      "blocked",
      `could not start an async job (${submit.httpStatus})`,
    );
    return;
  }

  // First connection: read a little, then abandon it.
  const controller = new AbortController();
  let firstStatus = 0;
  let firstChunkOk = false;
  try {
    const first = await fetch(`${BASE}/api/v1/jobs/${jobId}/progress`, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
      headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
    });
    firstStatus = first.status;
    const reader = first.body?.getReader();
    const firstChunk = first.ok && reader ? await reader.read() : undefined;
    firstChunkOk = Boolean(
      first.ok && firstChunk && !firstChunk.done && firstChunk.value?.byteLength,
    );
  } catch {
    firstChunkOk = false;
  } finally {
    controller.abort();
  }

  // Second connection: must still reach the terminal frame.
  const reconnect = await client.followProgress(jobId, 300_000);
  report(
    "sse-reconnect",
    firstChunkOk && reconnect.outcome === "complete" ? "pass" : "fail",
    `first SSE HTTP ${firstStatus} chunk=${firstChunkOk}; after dropping the first SSE connection, reconnect observed ${reconnect.frames.length} frames and terminal=${reconnect.outcome}`,
  );

  // Third and fourth connections after completion: terminal frame each time.
  const replays: string[] = [];
  for (let i = 0; i < 2; i++) {
    const replay = await client.followProgress(jobId, 20_000);
    replays.push(replay.outcome);
  }
  report(
    "sse-terminal-idempotency",
    replays.every((outcome) => outcome === "complete") ? "pass" : "fail",
    `two post-completion reconnects returned [${replays.join(",")}] (expected complete,complete)`,
  );
}

/** Cancelling a queued job and an in-flight job must both reach a terminal state. */
async function checkCancellation(): Promise<void> {
  for (const id of ["cancel-before-start", "cancel-in-flight"] as const) {
    // Only the in-flight case needs a job that outlives the pre-cancel poll.
    const fixture = id === "cancel-in-flight" ? LONG_MP4 : MP4;
    const submit = await client.submit({
      path: "/api/v1/tools/video/stabilize-video",
      files: [{ field: "file", path: fixture }],
      settings: {},
      timeoutMs: 10_000,
      followAsync: false,
    });
    const jobId = submit.jobId;
    if (!jobId) {
      report(id, "blocked", `no jobId to cancel (HTTP ${submit.httpStatus})`);
      continue;
    }
    if (id === "cancel-in-flight") {
      let preState = "";
      // 50 ms reads catch a short job; 300 attempts keep the original 15 s
      // ceiling for a job that sits queued behind a busy worker.
      for (let attempt = 0; attempt < 300; attempt++) {
        preState = await sql(`select status from jobs where id = '${jobId}'`);
        if (["processing", "active"].includes(preState)) break;
        if (["completed", "failed", "cancelled", "canceled"].includes(preState)) break;
        await sleep(50);
      }
      if (!["processing", "active"].includes(preState)) {
        // A job that settled before the cancel could land says nothing about
        // cancellation, so it is not applicable rather than a failure. A job
        // that simply never leaves the queue is a different problem and still
        // fails below.
        if (["completed", "failed", "cancelled", "canceled"].includes(preState)) {
          report(
            id,
            "blocked",
            `job ${jobId} settled before the cancel could land (pre-cancel status="${preState}")`,
          );
          continue;
        }
        report(
          id,
          "fail",
          `job ${jobId} did not enter processing before cancel (pre-cancel status="${preState}")`,
        );
        continue;
      }
    }
    const response = await client.raw(`/api/v1/jobs/${jobId}/cancel`, { method: "POST" }, 20_000);
    const rawBody = await response.text().catch(() => "");
    let body: { canceled?: boolean } = {};
    try {
      body = JSON.parse(rawBody) as { canceled?: boolean };
    } catch {
      // Non-JSON response leaves body.canceled undefined so the verdict fails below.
    }

    // Poll the row until it settles or a bounded deadline passes.
    let state = "";
    for (let attempt = 0; attempt < 90; attempt++) {
      state = await sql(`select status from jobs where id = '${jobId}'`);
      if (state && !["queued", "processing", "pending", "active"].includes(state)) break;
      await sleep(2_000);
    }
    const canceledState = ["cancelled", "canceled"].includes(state);
    const terminal = body.canceled === true && canceledState;
    const canceledDetail =
      typeof body.canceled === "boolean"
        ? String(body.canceled)
        : `invalid(${rawBody.slice(0, 80)})`;
    report(
      id,
      response.status === 200 && terminal ? "pass" : "fail",
      `cancel returned ${response.status} canceled=${canceledDetail}; job settled to "${state}"`,
    );
  }
}

/** The same file submitted many times at once must produce independent jobs. */
async function checkDuplicateConcurrent(): Promise<void> {
  const submits = await Promise.all(
    Array.from({ length: 5 }, () =>
      client.submit({
        path: "/api/v1/tools/image/resize",
        files: [{ field: "file", path: PNG }],
        settings: { width: 96 },
        timeoutMs: 120_000,
      }),
    ),
  );
  const ids = new Set(submits.map((outcome) => outcome.jobId).filter(Boolean));
  const hashes = new Set<string>();
  for (const outcome of submits) {
    if (!outcome.bytes) continue;
    hashes.add((await inspectOutput(outcome.bytes, "o.png", "image/png")).sha256);
  }
  const allOk = submits.every((outcome) => outcome.httpStatus === 200 && outcome.bytes);
  report(
    "duplicate-concurrent",
    allOk && ids.size === 5 && hashes.size === 1 ? "pass" : "fail",
    `5 concurrent identical submits -> ${ids.size} distinct jobIds, ${hashes.size} distinct output digests, statuses [${submits.map((o) => o.httpStatus).join(",")}]`,
  );
}

/**
 * A saturated media pool must not block the image pool. Video work goes to
 * media, image work to image; the image job has to finish while video is busy.
 */
async function checkPoolIsolation(): Promise<void> {
  const videoSubmits = await Promise.all(
    Array.from({ length: 3 }, () =>
      client.submit({
        path: "/api/v1/tools/video/compress-video",
        files: [{ field: "file", path: MP4 }],
        settings: {},
        timeoutMs: 300_000,
        followAsync: false,
      }),
    ),
  );
  const videosEnqueued = videoSubmits.every(
    (submit) => submit.httpStatus === 202 && Boolean(submit.jobId),
  );
  const started = Date.now();
  const image = await client.submit({
    path: "/api/v1/tools/image/resize",
    files: [{ field: "file", path: PNG }],
    settings: { width: 32 },
    timeoutMs: 90_000,
  });
  const elapsed = Date.now() - started;
  report(
    "pool-isolation",
    videosEnqueued && image.httpStatus === 200 && image.bytes ? "pass" : "fail",
    `with 3 media-pool jobs in flight (statuses [${videoSubmits.map((s) => s.httpStatus).join(",")}]), an image-pool job returned ${image.httpStatus} in ${elapsed}ms`,
  );
}

/** Batch must return an archive with one member per input, in input order. */
async function checkBatch(): Promise<void> {
  const inputs = [PNG, JPG, PNG];
  const outcome = await client.submit({
    path: "/api/v1/tools/image/resize/batch",
    files: inputs.map((path, index) => ({
      field: "file",
      path,
      filename: `batch-${index}-${path.split("/").pop()}`,
    })),
    settings: { width: 48 },
    timeoutMs: 180_000,
  });

  let bytes = outcome.bytes;
  if (!bytes && outcome.jobId) {
    const progress = await client.followProgress(outcome.jobId, 180_000);
    const url = progress.result?.downloadUrl;
    if (typeof url === "string") bytes = (await client.download(url)).bytes;
  }
  if (!bytes) {
    report("batch-zip", "fail", `no batch archive retrieved (HTTP ${outcome.httpStatus})`);
    return;
  }
  const facts = await inspectOutput(bytes, "batch.zip", "application/zip");
  const members = facts.zip?.members ?? [];
  const order = members.map((member) => member.name);
  const correctCount = members.length === inputs.length;
  const ordered =
    members.length > 0 && order.every((name, index) => name.includes(`batch-${index}`));
  const allNonEmpty = members.length > 0 && members.every((member) => member.size > 0);
  report(
    "batch-zip",
    !facts.decodeError && correctCount && allNonEmpty && ordered ? "pass" : "fail",
    `${members.length}/${inputs.length} members, all non-empty=${allNonEmpty}, input order preserved=${ordered}, names [${order.join(", ")}]${facts.decodeError ? `, decodeError=${facts.decodeError}` : ""}`,
    { members, decodeError: facts.decodeError },
  );
}

/** A 3-step image pipeline must run every step and emit one artifact. */
async function checkPipeline(): Promise<void> {
  const steps = [
    { toolId: "resize", settings: { width: 120 } },
    { toolId: "adjust-colors", settings: { effect: "grayscale" } },
    { toolId: "convert", settings: { format: "jpg" } },
  ];
  const outcome = await client.submit({
    path: "/api/v1/pipeline/execute",
    files: [{ field: "file", path: PNG }],
    fields: { pipeline: JSON.stringify({ steps }) },
    timeoutMs: 180_000,
  });
  let bytes = outcome.bytes;
  if (!bytes && outcome.jobId) {
    const progress = await client.followProgress(outcome.jobId, 180_000);
    const url = progress.result?.downloadUrl;
    if (typeof url === "string") bytes = (await client.download(url)).bytes;
  }
  if (!bytes) {
    report(
      "pipeline-multistep",
      "fail",
      `pipeline returned no artifact (HTTP ${outcome.httpStatus}: ${(outcome.bodyText ?? "").slice(0, 200)})`,
    );
    return;
  }
  const facts = await inspectOutput(bytes, "pipeline.jpg", "image/jpeg");
  const sharpMod = await import(
    join(REPO, "apps", "api", "node_modules", "sharp", "dist", "index.mjs")
  );
  const raw = await sharpMod.default(bytes).raw().toBuffer();
  const widthOk = facts.image?.width === 120;
  const formatOk = facts.image?.format === "jpeg";
  const grayOk = raw.length >= 3 && raw[0] === raw[1] && raw[1] === raw[2];
  report(
    "pipeline-multistep",
    widthOk && formatOk && grayOk ? "pass" : "fail",
    `3-step pipeline produced ${facts.image?.format} ${facts.image?.width}x${facts.image?.height} ch${facts.image?.channels} (want jpeg, width 120)`,
  );
}

/** Cross-modality pipeline: image in, PDF out. */
async function checkPipelineCrossModality(): Promise<void> {
  const steps = [
    { toolId: "resize", settings: { width: 200 } },
    { toolId: "pdf-to-text", settings: {} },
  ];
  // Deliberately incoherent: step 2 cannot consume an image. The contract is a
  // clean typed failure, not a 500 or a silent pass-through.
  const outcome = await client.submit({
    path: "/api/v1/pipeline/execute",
    files: [{ field: "file", path: PNG }],
    fields: { pipeline: JSON.stringify({ steps }) },
    timeoutMs: 120_000,
  });
  let terminal = outcome.asyncOutcome;
  const jsonError =
    typeof outcome.json?.error === "string"
      ? [outcome.json.error, typeof outcome.json.details === "string" ? outcome.json.details : ""]
          .filter(Boolean)
          .join("\n")
      : undefined;
  let error = outcome.asyncError ?? jsonError ?? outcome.bodyText ?? "";
  if (outcome.jobId && !terminal) {
    const progress = await client.followProgress(outcome.jobId, 120_000);
    terminal = progress.outcome;
    error = progress.error ?? error;
  }
  const status = outcome.httpStatus ?? 0;
  const hasMessage = error.trim().length > 0;
  const noStackTrace =
    !/(?:\r?\n|\\n)\s+at\s/.test(error) && !/^SSE (?:returned \d+|stream closed)/u.test(error);
  const cleanlyRefused =
    hasMessage && noStackTrace && ((status >= 400 && status < 500) || terminal === "failed");
  report(
    "pipeline-incoherent-steps",
    status >= 500 ? "fail" : cleanlyRefused ? "pass" : "fail",
    `image -> pdf-to-text pipeline: HTTP ${status}, terminal=${terminal ?? "n/a"}, error="${error.slice(0, 160)}"`,
  );
}

const TERMINAL_STATUSES = ["completed", "failed", "cancelled", "canceled"];

/**
 * Resolves the running app container for this compose project.
 *
 * The QA compose file names the app container `${QA_PROJECT_NAME}` with no
 * service suffix, so deriving `${PROJECT}-app` (as this check used to) made
 * every restart run die with `No such container`. Compose knows the container
 * by service whatever its container_name is; the name fallbacks cover a stack
 * started outside `docker compose`. Returning null lets the caller report
 * "blocked" instead of throwing on `docker restart`.
 */
async function resolveAppContainer(): Promise<string | null> {
  // Compose labels identify the service whatever its container_name is, and
  // unlike `docker compose ps` they do not need the compose file's required
  // QA_IMAGE digest to be interpolated in this shell.
  const byLabel = await run("docker", [
    "ps",
    "--filter",
    `label=com.docker.compose.project=${PROJECT}`,
    "--filter",
    "label=com.docker.compose.service=app",
    "-q",
  ]).catch(() => null);
  const id = byLabel?.stdout.split("\n")[0]?.trim();
  if (id) return id;
  for (const name of [PROJECT, `${PROJECT}-app`]) {
    const inspected = await run("docker", ["inspect", "--format", "{{.Id}}", name]).catch(
      () => null,
    );
    const found = inspected?.stdout.trim();
    if (found) return found;
  }
  return null;
}

/**
 * Polls until one of the submitted job rows reads `processing`, then returns
 * its id. An attempt budget rather than wall-clock time bounds the loop so the
 * unit suite's mocked clock cannot spin. Returns null when every job finished
 * before it could be caught, which means the restart was not exercised.
 */
async function waitForProcessing(
  jobIds: string[],
  intervalMs = 250,
  attempts = 120,
): Promise<string | null> {
  const quoted = jobIds.map((id) => `'${id}'`).join(",");
  for (let attempt = 0; attempt < attempts; attempt++) {
    const rows = await sql(
      `select id, status from jobs where id in (${quoted}) and status = 'processing' order by created_at limit 1`,
    );
    const processingId = rows.split("\n")[0]?.split("|")[0]?.trim();
    if (processingId) return processingId;
    await sleep(intervalMs);
  }
  return null;
}

/**
 * PA-006. Kills the container while a job is demonstrably `processing`, then
 * asserts the job does not stay stuck in a running state. Either BullMQ
 * recovers and finishes it, or reconciliation marks it failed. A row still
 * reading "processing" after the restart is the defect.
 *
 * The job is held by polling its row for `processing` and restarting at once,
 * not by sleeping a fixed time. The old 6 s sleep raced a job that finished in
 * under 2 s on a fast host, which read as FAIL even though recovery was never
 * exercised. When no job can be caught in `processing` the checks report
 * "blocked" so the report says recovery was not exercised.
 */
async function checkWorkerRestartRecovery(): Promise<void> {
  const appContainer = await resolveAppContainer();
  if (!appContainer) {
    const detail = `could not resolve the app container for compose project "${PROJECT}" (set QA_COMPOSE_PROJECT to the stack's project name)`;
    report("worker-restart-recovery", "blocked", detail);
    report("stale-job-reconciliation", "blocked", detail);
    return;
  }

  // Two concurrent encodes hedge the case where one finishes between the poll
  // and the kill. Software AV1 is CPU-bound, so the row stays processing for
  // longer than the poll interval on any host, and the retry after the kill
  // still settles well inside the window below.
  const submissions = await Promise.all(
    Array.from({ length: 2 }, () =>
      client.submit({
        path: "/api/v1/tools/video/video-to-avif",
        files: [{ field: "file", path: LONG_MP4 }],
        settings: { durationS: 5, width: 640, fps: 12, quality: 100 },
        timeoutMs: 15_000,
        followAsync: false,
      }),
    ),
  );
  const jobIds = submissions
    .map((submit) => submit.jobId)
    .filter((jobId): jobId is string => Boolean(jobId));
  if (jobIds.length === 0) {
    const detail = `could not start a job (${submissions
      .map((submit) => `${submit.httpStatus}: ${(submit.bodyText ?? "").slice(0, 120)}`)
      .join("; ")})`;
    report("worker-restart-recovery", "blocked", detail);
    report("stale-job-reconciliation", "blocked", detail);
    return;
  }

  const jobId = await waitForProcessing(jobIds);
  if (!jobId) {
    const detail = `no job reached "processing" within 30s (watched [${jobIds.join(",")}]), so the restart was not exercised`;
    report("worker-restart-recovery", "blocked", detail);
    report("stale-job-reconciliation", "blocked", detail);
    return;
  }

  // -t 1 sends SIGTERM and then SIGKILL one second later, which lands inside a
  // job that is still processing rather than letting graceful shutdown finish it.
  await run("docker", ["restart", "-t", "1", appContainer], { timeout: 120_000 });

  // Wait for the API to come back.
  let healthy = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    const response = await fetch(`${BASE}/api/v1/health`).catch(() => null);
    if (response?.ok) {
      healthy = true;
      break;
    }
    await sleep(2_000);
  }
  if (!healthy) {
    report("worker-restart-recovery", "fail", "container did not become healthy after restart");
    report("stale-job-reconciliation", "blocked", "container did not become healthy after restart");
    return;
  }

  // Give stalled-job detection, the retry, and reconciliation a bounded window
  // to settle the row. Stalled detection alone can take 30s.
  let after = "";
  for (let attempt = 0; attempt < 90; attempt++) {
    after = await sql(`select status from jobs where id = '${jobId}'`);
    if (TERMINAL_STATUSES.includes(after)) break;
    await sleep(2_000);
  }
  report(
    "worker-restart-recovery",
    TERMINAL_STATUSES.includes(after) ? "pass" : "fail",
    `job ${jobId} was "processing" when the worker was killed and settled to "${after}" afterwards (a row still queued or processing means stalled-job recovery did not run)`,
  );

  // Stale rows left behind by the restart across the whole table.
  const stuck = await sql(
    `select count(*) from jobs where status in ('processing','queued') and created_at < now() - interval '5 minutes'`,
  );
  report(
    "stale-job-reconciliation",
    /^\d+$/u.test(stuck) && Number(stuck) === 0 ? "pass" : "fail",
    `${stuck || "(empty)"} job row(s) older than 5 minutes still in processing or queued after the restart`,
  );
}

/** Terminal SSE for a job id that never existed must not hang forever. */
async function checkUnknownJobProgress(): Promise<void> {
  const started = Date.now();
  const progress = await client.followProgress("00000000-0000-4000-8000-000000000000", 20_000);
  const elapsed = Date.now() - started;
  report(
    "unknown-job-progress",
    progress.outcome === "failed" ? "pass" : "fail",
    `progress for a non-existent job returned ${progress.outcome} after ${elapsed}ms with ${progress.frames.length} frames`,
  );
}

// ── Entrypoint ────────────────────────────────────────────────────

const CASES: Record<string, () => Promise<void>> = {
  sync: checkSyncContract,
  async: checkAsyncContract,
  sse: checkSseReconnectAndIdempotency,
  cancel: checkCancellation,
  duplicate: checkDuplicateConcurrent,
  pools: checkPoolIsolation,
  batch: checkBatch,
  pipeline: checkPipeline,
  "pipeline-cross": checkPipelineCrossModality,
  "unknown-job": checkUnknownJobProgress,
  restart: checkWorkerRestartRecovery,
};

async function main(): Promise<void> {
  if (!PASSWORD) {
    console.error("QA_PASSWORD is required");
    process.exit(2);
  }
  const requested = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));
  const selected = requested.length > 0 ? requested : Object.keys(CASES);

  const auth = await login(BASE, USERNAME, PASSWORD);
  token = auth.token;
  client = new QaClient({ baseUrl: BASE, token });

  console.log(`=== lifecycle sweep: ${selected.join(", ")} ===\n`);
  for (const name of selected) {
    const check = CASES[name];
    if (!check) {
      console.error(`unknown case "${name}"`);
      process.exit(2);
    }
    try {
      await check();
    } catch (error) {
      report(name, "fail", `check threw: ${(error as Error).message.slice(0, 300)}`);
    }
  }

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(
    join(OUT_DIR, "lifecycle.json"),
    `${JSON.stringify({ baseUrl: BASE, checks }, null, 2)}\n`,
  );
  const failed = checks.filter((check) => check.verdict === "fail").length;
  const blocked = checks.filter((check) => check.verdict === "blocked").length;
  console.log(`\nlifecycle: ${checks.length} checks, ${failed} failed, ${blocked} blocked`);
  process.exit(checks.some((check) => check.verdict !== "pass") ? 1 : 0);
}

main().catch((error) => {
  console.error("FATAL:", error);
  process.exit(2);
});
