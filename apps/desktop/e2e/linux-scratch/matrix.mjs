// Matrix phases; run.sh puts this ahead of phases.mjs. The app runs as its own
// user, so iptables' owner match cuts only its network.
import { spawn } from "node:child_process";

const root = (...args) => sh("sudo", ["-n", ...args]);
const rootOk = (...args) => shOk("sudo", ["-n", ...args]);
function cutNetwork(target) {
  for (const t of ["iptables", "ip6tables"])
    root(t, "-A", "OUTPUT", "!", "-o", "lo", "-m", "owner", "--uid-owner", UID, "-j", target);
}
function restoreNetwork() {
  for (const t of ["iptables", "ip6tables"])
    for (const target of ["DROP", "REJECT"])
      while (
        rootOk("sh", "-c", `${t} -D OUTPUT ! -o lo -m owner --uid-owner ${UID} -j ${target} 2>/dev/null && echo y`)
      );
}
const online = () => curlCode(["https://dl.snapotter.com/runtime/2.4.0-r1/runtime-manifest.json"]);
const card = (s) =>
  s.exec("const e = document.querySelector('.card'); return e ? e.innerText.replace(/\\s+/g, ' ').slice(0, 400) : ''");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function start(s) {
  await setupCard(s);
  if (process.env.ANALYTICS !== "on")
    await s.exec("const c = document.querySelector('[data-testid=setup-analytics-checkbox]'); if (c.checked) c.click()");
  await s.exec("document.querySelector('[data-testid=setup-start]').focus()");
  pressKey("Return");
}
/** Bytes in the downloads folder. */
const partial = () => {
  const d = join(DATA_ROOT, "downloads");
  return existsSync(d) ? readdirSync(d).reduce((n, f) => n + statSync(join(d, f)).size, 0) : 0;
};
const DL = 2_749_839_361;

async function mOffline(s) {
  try {
    await offlineSteps(s);
  } finally {
    restoreNetwork();
  }
}
/** The setup card, or the failure card that stands in its place with no network. */
const startOrError = (s) =>
  waitFor("the setup or failure card", async () =>
    (await s.findOrNull("[data-testid=setup-start]")) ? "setup" : (await s.findOrNull("[data-testid=setup-error]")) ? "error" : null, 180_000);
async function offlineSteps(s) {
  cutNetwork("REJECT");
  check("control: the network is cut for this user", online() !== "200");
  const first = await startOrError(s);
  note(`offline at first launch: the ${first} card`);
  if (first === "setup") await start(s);
  await waitFor("a failure card", () => s.findOrNull("[data-testid=setup-error]"), 180_000);
  note(`offline card: ${await card(s)}`);
  await shot(s, "offline");
  check("offline: the card offers Retry", !!(await s.findOrNull("[data-testid=retry]")));
  restoreNetwork();
  await s.click(await s.find("[data-testid=retry]"));
  await waitFor("Retry to do something", async () => partial() > 0 || (await s.findOrNull("[data-testid=setup-start]")), 120_000);
  if (partial() === 0) {
    note("Retry led to the setup card");
    await start(s);
  }
  await waitFor("the download to begin", () => partial() > 50_000_000, 120_000);
  check("Retry starts the download once the network is back", true);
  // Unplugged mid-download: packets vanish, nobody says so.
  await waitFor("300 MB", () => partial() > 300_000_000, 180_000, 100);
  cutNetwork("DROP");
  const at = partial();
  const t0 = Date.now();
  let seen = "";
  while (Date.now() - t0 < 150_000) {
    const c = await card(s);
    if (c !== seen) note(`cut after ${Math.round((Date.now() - t0) / 1000)} s: ${c}`);
    seen = c;
    if (await s.findOrNull("[data-testid=setup-error]")) break;
    await sleep(1000);
  }
  await shot(s, "cut");
  note(`cut at ${at} bytes, now ${partial()}; the card ${(await s.findOrNull("[data-testid=setup-error]")) ? "is a failure card" : "still shows progress"}`);
  restoreNetwork();
  const before = partial();
  const retry = await s.findOrNull("[data-testid=retry]");
  if (retry) await s.click(retry);
  await waitFor("the download to go on", () => partial() > before + 50_000_000, 180_000, 100);
  check("the download goes on from the partial file after a network drop", partial() > at, `${at} to ${partial()}`);
  // Power loss, or the user killing it.
  const tree = descendants(appPids());
  const kept = partial();
  for (const p of appPids()) shOk("kill", ["-KILL", p]);
  const left = await survivors(tree);
  check("killed mid-download: nothing left running", left.length === 0, left.join(", "));
  writeFileSync(join(RUN, "partial"), String(kept));
}
async function mResume(s) {
  const kept = Number(readFileSync(join(RUN, "partial"), "utf8"));
  const early = partial();
  check("the partial download is kept", early >= kept * 0.95 && early < DL, `${kept} then ${early}`);
  const t = Date.now();
  if (await s.findOrNull("[data-testid=setup-start]").catch(() => null)) await start(s);
  let low = Infinity;
  let started = false;
  const origin = await waitFor(
    "the app page",
    async () => {
      const n = partial();
      if (n) low = Math.min(low, n);
      const u = await s.url();
      if (u.startsWith("http://127.0.0.1:")) return u;
      if (!started && (await s.findOrNull("[data-testid=setup-start]"))) {
        started = true;
        note("the setup card showed again after the kill");
        await start(s);
      }
      await failFast(s);
      return null;
    },
    20 * 60_000,
    200,
  );
  check("the relaunch resumed the download instead of starting over", low >= kept * 0.95, `lowest ${low}`);
  note(`resume to app page ${Math.round((Date.now() - t) / 1000)} s at ${origin}`);
  await openApp(s);
  await quitWith("ctrl+q");
}

/** RUN's data dir is a small filesystem with a balloon file filling it. */
async function mDisk(s) {
  await start(s);
  await waitFor("the disk card", () => s.findOrNull("[data-testid=setup-error]"), 60_000);
  const text = await card(s);
  note(`low disk card: ${text}`);
  await shot(s, "low-disk");
  check("low disk: the card talks about space and nothing was downloaded", /space|disk/iu.test(text) && partial() === 0, `${partial()} bytes`);
  root("rm", "-f", process.env.BALLOON);
  await s.click(await s.find("[data-testid=retry]"));
  await waitFor("the download", () => partial() > 20_000_000, 60_000);
  check("Retry works after freeing space", true);
  pressKey("ctrl+q");
  await waitFor("the app to exit", () => appPids().length === 0, 40_000);
}

/** A stranger already listens on the saved port. */
async function mPort(s) {
  const t = Date.now();
  await waitFor("the port card", () => s.findOrNull("[data-testid=port-use-new]"), 120_000);
  const old = shellCfg().port;
  note(`port card after ${Date.now() - t} ms: ${await card(s)}`);
  await shot(s, "port");
  await s.click(await s.find("[data-testid=port-use-new]"));
  await openApp(s);
  check("a new port opens the app", shellCfg().port !== old, `${old} to ${shellCfg().port}`);
  await keptJobs(s);
  await quitWith("ctrl+q");
}
async function keptJobs(s) {
  if (!existsSync(STATE)) return note("no state.json; kept results not checked");
  const st = JSON.parse(readFileSync(STATE, "utf8"));
  let ok = 0;
  for (const k of st.kept) {
    const got = await s.execAsync(
      `fetch(arguments[0]).then(r => r.ok ? r.arrayBuffer() : Promise.reject(r.status)).then(b => crypto.subtle.digest('SHA-256', b))
         .then(h => done([...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('')), e => done(String(e)))`,
      [k.url],
    );
    if (got === k.sha) ok += 1;
  }
  check("earlier results are still there and unchanged", ok === st.kept.length, `${ok} of ${st.kept.length}`);
}

const run = (cmd, ...args) => shOk(cmd, args);
const probe = (f, what) => run("ffprobe", "-v", "error", "-show_entries", what, "-of", "csv=p=0", f);
const pages = (f) => Number(run("pdfinfo", f).match(/Pages:\s+(\d+)/u)?.[1]);
/** [section, tool, files, settings, output, how the opened output is judged] */
const WIDE = [
  ["image", "resize", ["image/valid/sample-photo.jpg"], { width: 320 }, "w-resize.jpg", (f) => run("identify", "-format", "%w", f) === "320"],
  ["image", "convert", ["image/formats/sample.heic"], { format: "jpg" }, "w-heic.jpg", (f) => run("identify", "-format", "%m", f) === "JPEG"],
  ["image", "compress", ["image/valid/sample-photo.jpg"], { mode: "quality", quality: 40 }, "w-compress.jpg", (f) => statSync(f).size < statSync(join(FX, "image/valid/sample-photo.jpg")).size],
  ["pdf", "merge-pdf", ["document/valid/test-3page.pdf", "document/valid/alt-2page.pdf"], {}, "w-merge.pdf", (f) => pages(f) === 5],
  ["pdf", "split-pdf", ["document/valid/multipage-6.pdf"], { mode: "range", range: "1-2" }, "w-split.pdf", (f) => pages(f) === 2],
  ["pdf", "compress-pdf", ["document/edge/pdf-with-images.pdf"], { quality: 40 }, "w-compress.pdf", (f) => pages(f) > 0],
  ["files", "word-to-pdf", ["document/formats/tiny.docx"], {}, "w-word.pdf", (f) => pages(f) > 0 && run("pdftotext", f, "-").trim().length > 0],
  ["pdf", "ocr-pdf", ["document/valid/ocr-scanned.pdf"], { quality: "fast", language: "en", outputFormat: "text" }, "w-ocr.txt", (f) => /[a-z]{4,}/iu.test(readFileSync(f, "utf8"))],
  ["video", "convert-video", ["video/valid/media-30s.mp4"], { format: "webm" }, "w-video.webm", (f) => Math.abs(Number(probe(f, "format=duration")) - 30) < 1.5],
  ["video", "trim-video", ["video/valid/media-30s.mp4"], { startS: 5, endS: 10 }, "w-trim.mp4", (f) => Math.abs(Number(probe(f, "format=duration")) - 5) < 1],
  ["video", "extract-audio", ["video/valid/speech-10s.mp4"], { format: "mp3" }, "w-extract.mp3", (f) => probe(f, "stream=codec_name").includes("mp3")],
  ["audio", "convert-audio", ["audio/valid/speech-10s.wav"], { format: "flac" }, "w-audio.flac", (f) => probe(f, "stream=codec_name") === "flac"],
  ["audio", "trim-audio", ["audio/valid/speech-10s.wav"], { startS: 2, endS: 6 }, "w-trim.wav", (f) => Math.abs(Number(probe(f, "format=duration")) - 4) < 0.3],
  ["files", "create-zip", ["document/valid/test-3page.pdf", "image/valid/test-200x150.png"], {}, "w.zip", (f) => /test-3page\.pdf[\s\S]*test-200x150\.png|test-200x150\.png[\s\S]*test-3page\.pdf/u.test(run("unzip", "-l", f)) && run("unzip", "-tq", f) !== ""],
];

/** POSTs without following the job, for batch, pipeline and cancel. */
const post = (s, url, files, fields) =>
  s.execAsync(
    `const [files, url, fields] = arguments;
     const fd = new FormData();
     for (const f of files) fd.append('file', new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name));
     for (const [k, v] of Object.entries(fields)) fd.append(k, v);
     fetch(url, { method: 'POST', body: fd }).then(async (r) => {
       const type = r.headers.get('content-type') || '';
       if (type.includes('json')) return done({ status: r.status, body: await r.json() });
       const buf = new Uint8Array(await r.arrayBuffer());
       let bin = ''; for (let i = 0; i < buf.length; i += 8192) bin += String.fromCharCode(...buf.subarray(i, i + 8192));
       done({ status: r.status, b64: btoa(bin) });
     }).catch((e) => done({ status: String(e) }));`,
    [files.map((f) => ({ name: f.split("/").pop(), b64: readFileSync(f.startsWith("/") ? f : join(FX, f)).toString("base64") })), url, fields],
  );
const get = (s, url, method = "GET", body = null) =>
  s.execAsync(
    `fetch(arguments[0], { method: arguments[1], headers: arguments[2] ? { 'content-type': 'application/json' } : {}, body: arguments[2] })
       .then(async (r) => { const t = await r.text(); let b; try { b = JSON.parse(t); } catch { b = t.slice(0, 300); } done({ status: r.status, body: b }); }, (e) => done({ status: String(e) }))`,
    [url, method, body],
  );
async function fetchTo(s, url, file) {
  const b64 = await s.execAsync(
    `fetch(arguments[0]).then(r => r.ok ? r.arrayBuffer() : Promise.reject(r.status)).then(b => { const u = new Uint8Array(b); let x = ''; for (let i = 0; i < u.length; i += 8192) x += String.fromCharCode(...u.subarray(i, i + 8192)); done(btoa(x)); }, () => done(''))`,
    [url],
  );
  writeFileSync(file, Buffer.from(b64, "base64"));
  return file;
}
async function settle(s, id, ms = 180_000) {
  return waitFor(
    `job ${id}`,
    async () => {
      const j = await get(s, `/api/v1/jobs/${id}`);
      return ["completed", "failed", "canceled", "cancelled"].includes(j.body?.status) ? j.body : null;
    },
    ms,
    500,
  );
}

async function wide(s, list, kept) {
  mkdirSync(OUTDIR, { recursive: true });
  for (const [section, tool, files, settings, out, ok] of list) {
    const r = await job(s, section, tool, files, settings);
    if (r.fail) {
      check(`${section}/${tool} ${out}`, false, r.fail.slice(0, 400));
      continue;
    }
    const file = join(OUTDIR, out);
    writeFileSync(file, Buffer.from(r.b64, "base64"));
    let good = false;
    try {
      good = ok(file);
    } catch (e) {
      note(e.message);
    }
    check(`${section}/${tool} ${out}: the opened output is right`, good, `${r.status}, ${r.ms} ms, ${statSync(file).size} bytes, ${shOk("file", ["-b", file]).slice(0, 80)}`);
    kept?.push({ url: r.url, sha: sha(file), tool });
  }
}

async function mWork(s) {
  await openApp(s);
  const kept = [];
  await wide(s, WIDE, kept);
  const b = await post(s, "/api/v1/tools/image/resize/batch", ["image/valid/test-200x150.png", "image/valid/test-100x100.jpg", "image/valid/test-50x50.webp"], { settings: JSON.stringify({ width: 40 }) });
  const zip = join(OUTDIR, "batch.zip");
  if (b.b64) writeFileSync(zip, Buffer.from(b.b64, "base64"));
  check("a batch of three returns a ZIP of three", !!b.b64 && /3 files/u.test(run("unzip", "-l", zip)), JSON.stringify(b.body ?? b.status).slice(0, 200));
  const p = await post(s, "/api/v1/pipeline/execute", ["image/valid/sample-photo.jpg"], {
    pipeline: JSON.stringify({ steps: [{ toolId: "resize", settings: { width: 200 } }, { toolId: "convert", settings: { format: "webp" } }] }),
  });
  let url = p.body?.downloadUrl;
  if (!url && p.body?.jobId) url = (await settle(s, p.body.jobId)).result?.downloadUrl;
  const pf = url ? await fetchTo(s, url, join(OUTDIR, "pipeline.webp")) : null;
  check("a two-step pipeline gives a 200 px WebP", !!pf && run("identify", "-format", "%m %w", pf) === "WEBP 200", JSON.stringify(p.body).slice(0, 200));
  // Large file: a 5 minute 1080p clip made here.
  const big = join(RUN, "big.mp4");
  sh("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30:d=300", "-f", "lavfi", "-i", "sine=d=300", "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "12M", "-c:a", "aac", big]);
  note(`large file: ${statSync(big).size} bytes`);
  await s.exec("const i = document.createElement('input'); i.type = 'file'; i.id = 'lt-big'; document.body.appendChild(i);");
  await s.sendKeys(await s.find("#lt-big"), big);
  const send = (tool, settings) =>
    s.execAsync(
      `const fd = new FormData(); fd.append('file', document.getElementById('lt-big').files[0]); fd.append('settings', arguments[1]);
       fetch(arguments[0], { method: 'POST', body: fd }).then(async r => done({ status: r.status, body: await r.json() }), e => done({ status: String(e) }))`,
      [`/api/v1/tools/video/${tool}`, JSON.stringify(settings)],
    );
  const c = await send("convert-video", { format: "webm" });
  check("a large job is accepted at once as a background job", c.status === 202, JSON.stringify(c).slice(0, 200));
  if (c.body?.jobId) {
    await sleep(5000);
    const running = shOk("pgrep", ["-u", UID, "-c", "ffmpeg"]);
    const x = await get(s, `/api/v1/jobs/${c.body.jobId}/cancel`, "POST");
    const end = await settle(s, c.body.jobId, 60_000).catch((e) => ({ status: e.message }));
    await sleep(3000);
    check("cancel stops it", /cancel/u.test(end.status) || /cancel/iu.test(JSON.stringify(end)), `${x.status} ${JSON.stringify(end).slice(0, 200)}`);
    check("no ffmpeg keeps running after cancel", shOk("pgrep", ["-u", UID, "-x", "ffmpeg"]) === "", `${running} before`);
  }
  const e = await send("trim-video", { startS: 10, endS: 200 });
  const done = e.body?.jobId && !e.body.downloadUrl ? await settle(s, e.body.jobId, 170_000) : null;
  const u = e.body?.downloadUrl ?? done?.result?.downloadUrl;
  check("a large file finishes", !!u, JSON.stringify(done ?? e).slice(0, 250));
  writeFileSync(STATE, JSON.stringify({ kept }));
  memory("after the wide set");
  const h = await get(s, "/api/v1/jobs");
  note(`history: ${h.status}, ${JSON.stringify(h.body).length} bytes`);
  await quitWith("ctrl+q");
}

async function mAi(s) {
  await openApp(s);
  for (const id of ["background-removal", "transcription"]) {
    const t = Date.now();
    const r = await get(s, `/api/v1/admin/features/${id}/install`, "POST", "{}");
    note(`install ${id}: ${JSON.stringify(r).slice(0, 200)}`);
    let last;
    try {
      await waitFor(
        `${id} installed`,
        async () => {
          const f = await get(s, "/api/v1/features");
          const list = f.body.bundles ?? f.body.features ?? f.body;
          last = (Array.isArray(list) ? list : Object.values(list)).find((x) => x?.id === id);
          if (last?.status === "error" || last?.status === "failed") throw new Fatal(JSON.stringify(last).slice(0, 400));
          return last?.status === "installed";
        },
        25 * 60_000,
        3000,
      );
      check(`${id} installs`, true, `${Math.round((Date.now() - t) / 1000)} s`);
    } catch (e) {
      check(`${id} installs`, false, `${e.message} ${JSON.stringify(last).slice(0, 300)}`);
    }
  }
  await shot(s, "installed");
  await wide(s, AI);
  await quitWith("ctrl+q");
}
const AI = [
  ["image", "remove-background", ["image/valid/portrait-color.jpg"], {}, "ai-bg.png", (f) => Number(run("convert", f, "-alpha", "extract", "-format", "%[fx:mean]", "info:")) < 0.97],
  ["audio", "transcribe-audio", ["audio/valid/speech-10s.wav"], { outputFormat: "txt" }, "ai-text.txt", (f) => /[a-z]{3,} [a-z]{2,}/iu.test(readFileSync(f, "utf8"))],
];

async function mOfflineUse(s) {
  await openApp(s);
  check("control: the network is cut for this user", online() !== "200");
  await wide(s, [WIDE[0], WIDE[6], WIDE[9], ...(existsSync(join(OUTDIR, "ai-bg.png")) ? AI : [])]);
  await keptJobs(s);
  await quitWith("ctrl+q");
}

const button = (s, re) =>
  s.exec(
    `const b = [...document.querySelectorAll('button')].find((x) => new RegExp(arguments[0], 'i').test(x.textContent.trim()) && x.offsetParent);
     if (!b) return false; b.setAttribute('data-lt', '1'); b.scrollIntoView({ block: 'center' }); return true;`,
    [re],
  );
async function clickText(s, re) {
  await s.exec("document.querySelectorAll('[data-lt]').forEach((e) => e.removeAttribute('data-lt'))");
  if (!(await button(s, re))) throw new Error(`no button ${re}`);
  await s.click(await s.find("[data-lt]"));
}
const windows = () => shOk("xdotool", ["search", "--onlyvisible", "--class", "snapotter"]).split("\n").filter(Boolean);
/** Types a path into the GTK file chooser that just opened. */
async function pick(before, path) {
  const dlg = await waitFor("the file picker", () => windows().find((w) => !before.includes(w)), 20_000);
  await sleep(1000);
  sh("xdotool", ["windowfocus", "--sync", dlg, "key", "ctrl+l"]);
  await sleep(500);
  sh("xdotool", ["type", "--delay", "15", path]);
  await sleep(500);
  sh("import", ["-window", "root", join(EVIDENCE, `${PHASE}-picker.png`)]);
  sh("xdotool", ["key", "Return"]);
}
const filesCount = (s) => s.exec("return Number((document.body.innerText.match(/Files \\((\\d+)\\)/) || [])[1] || 0)");

async function step(name, fn) {
  try {
    await fn();
  } catch (e) {
    check(name, false, e.message.slice(0, 300));
  }
}
async function mUi(s) {
  const origin = await openApp(s);
  const png = "/tmp/lt-a.png";
  sh("cp", [join(FX, "image/valid/test-200x150.png"), png]);
  const zone = () => waitFor("the dropzone", () => s.findOrNull("section.border-dashed"), 30_000);
  await step("save", async () => {
    await runTool(s, origin, "/image/compress", [png], "[data-testid=compress-submit]", 60_000, compressTarget(s));
    const f = await downloadResult(s, "click", "the compressed image");
    check("a result saves to the Downloads folder and opens", run("identify", "-format", "%w", f) === "200", f);
    await shot(s, "saved");
  });
  await step("paste image", async () => {
    await s.go(`${origin}/image/convert`);
    await zone();
    spawn("xclip", ["-selection", "clipboard", "-t", "image/png", "-i", png], { stdio: "ignore", detached: true }).unref();
    await sleep(1000);
    pressKey("ctrl+v");
    await waitFor("the pasted file", () => filesCount(s), 20_000);
    await sleep(2000);
    check("a pasted image is added once", (await filesCount(s)) === 1, String(await filesCount(s)));
    await shot(s, "pasted");
  });
  await step("paste a copied file", async () => {
    await s.go(`${origin}/image/convert`);
    await zone();
    const uri = join(RUN, "uri");
    writeFileSync(uri, `file://${png}\r\n`);
    spawn("xclip", ["-selection", "clipboard", "-t", "text/uri-list", "-i", uri], { stdio: "ignore", detached: true }).unref();
    await sleep(1000);
    pressKey("ctrl+v");
    await sleep(5000);
    note(`pasting a file copied in a file manager (text/uri-list) adds ${await filesCount(s)}`);
    await shot(s, "pasted-uri");
  });
  await step("drop", async () => {
    await s.go(`${origin}/image/convert`);
    await zone();
    await s.exec("const i = document.createElement('input'); i.type = 'file'; i.id = 'lt-drop'; document.body.appendChild(i);");
    await s.sendKeys(await s.find("#lt-drop"), png);
    await s.exec(
      `const dt = new DataTransfer(); dt.items.add(document.getElementById('lt-drop').files[0]);
       for (const t of ['dragenter', 'dragover', 'drop']) document.querySelector('section.border-dashed').dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));`,
    );
    await waitFor("the dropped file", () => filesCount(s), 20_000);
    await sleep(2000);
    check("a dropped file is added once (page-level drop event, not a file manager)", (await filesCount(s)) === 1, String(await filesCount(s)));
  });
  await step("editor", async () => {
    await s.go(`${origin}/editor`);
    await waitFor("the editor", () => s.findOrNull("[data-testid=menu-file]"), 60_000);
    await shot(s, "editor-empty");
    spawn("xclip", ["-selection", "clipboard", "-t", "image/png", "-i", png], { stdio: "ignore", detached: true }).unref();
    await sleep(1000);
    pressKey("ctrl+v");
    await sleep(4000);
    await shot(s, "editor-pasted");
    const dims = await waitFor("the image", () => s.exec("const e = document.querySelector('[data-testid=status-dimensions]'); return e && /\\d/.test(e.textContent) ? e.textContent : null"), 30_000);
    check("the image editor opens a picture", true, dims);
    pressKey("ctrl+shift+s");
    await waitFor("the export dialog", () => s.exec("return /Export Image/.test(document.body.innerText)"), 15_000);
    await shot(s, "editor-export");
    const had = downloadsNow();
    await clickText(s, "^Export$");
    const f = await newDownload(had, "the export");
    check("the editor exports a file that opens", /^\d+ \d+$/u.test(run("identify", "-format", "%w %h", f)), `${f} ${run("identify", "-format", "%w %h", f)}`);
  });
  await step("history", async () => {
    await s.go(`${origin}/jobs`);
    await sleep(3000);
    await shot(s, "jobs");
  });
  for (const [name, theme, locale, w, h] of [["dark", "dark", "en", 1280, 840], ["small-light", "light", "en", 900, 600], ["small-dark", "dark", "en", 900, 600], ["arabic", "light", "ar", 1280, 840], ["arabic-small", "dark", "ar", 900, 600]])
    await step(name, async () => {
      sh("xdotool", ["windowsize", windowId(), String(w), String(h)]);
      await s.exec(
        `localStorage.setItem('snapotter-theme', JSON.stringify({ state: { theme: arguments[0], resolvedTheme: arguments[0] }, version: 0 }));
         localStorage.setItem('snapotter-theme-user-set', '1'); localStorage.setItem('snapotter-locale', arguments[1]);`,
        [theme, locale],
      );
      for (const [page, path] of [["home", "/"], ["tool", "/image/compress"]]) {
        await s.go(`${origin}${path}`);
        await sleep(2500);
        const v = await s.exec("return { dir: document.documentElement.dir, dark: document.documentElement.classList.contains('dark'), over: document.documentElement.scrollWidth - innerWidth, w: innerWidth, h: innerHeight }");
        check(`${name} ${page}: theme, direction and no sideways scroll`, v.dark === (theme === "dark") && (v.dir === "rtl") === (locale === "ar") && v.over <= 0, JSON.stringify(v));
        await shot(s, `${name}-${page}`);
      }
    });
  await s.exec("localStorage.setItem('snapotter-locale', 'en')");
  await quitWith("ctrl+q");
}

/** Who can reach the local server. */
async function mLocal(s) {
  const origin = await openApp(s);
  const { port, pg_port: pg, redis_port: redis } = shellCfg();
  const listen = sh("ss", ["-ltnH"]).split("\n").map((l) => l.trim().split(/\s+/)[3]);
  const mine = listen.filter((a) => [port, pg, redis].some((p) => a.endsWith(`:${p}`)));
  check("app, Postgres and Redis listen on loopback only", mine.length > 0 && mine.every((a) => /^(127\.0\.0\.1|\[::1\]):/u.test(a)), mine.join(" "));
  const ip = sh("hostname", ["-I"]).split(" ")[0];
  check("the machine's own LAN address is refused", curlCode([`http://${ip}:${port}/api/v1/health`]) === "", "curl can't connect");
  check("no token: 401", curlCode([`${origin}/api/v1/settings`]) === "401");
  check("a foreign Host: 403", curlCode(["-H", `Host: evil.example:${port}`, `${origin}/api/v1/health`]) === "403");
  // The token cookie is HttpOnly; read it as the page's owner through WebDriver.
  const cookies = await s.cmd("GET", "/cookie").catch(() => []);
  const c = cookies.find((x) => x.name === "snapotter-desktop");
  note(`session cookie: httpOnly ${c?.httpOnly}, sameSite ${c?.sameSite}`);
  if (c) {
    const cookie = `${c.name}=${c.value}`;
    const evil = curlCode(["-b", cookie, "-H", "Origin: https://evil.example", "-H", "Sec-Fetch-Site: cross-site", "-X", "POST", `${origin}/api/v1/tools/image/resize`]);
    note(`POST with the cookie and a foreign Origin: ${evil}`);
    const acao = shOk("curl", ["-si", "-b", cookie, "-H", "Origin: https://evil.example", `${origin}/api/v1/settings`]).match(/access-control-allow-origin.*/iu)?.[0];
    check("no CORS permission for another website", !acao || !/evil|\*/u.test(acao), acao ?? "none");
  }
  await quitWith("ctrl+q");
}

/** Everything dies at once, as in a power cut, then the next phase looks. */
async function mCrash(s) {
  await openApp(s);
  const tree = descendants(appPids());
  shOk("kill", ["-KILL", ...appPids(), ...tree.map((p) => p.split(" ")[0])]);
  const left = await survivors(tree);
  check("a hard kill of everything leaves nothing", left.length === 0, left.join(", "));
}
async function mKept(s) {
  const t = Date.now();
  await openApp(s);
  note(`app page after ${Date.now() - t} ms`);
  await keptJobs(s);
  await quitWith("ctrl+q");
}
/** Idle traffic: the update check comes 60 s after launch. */
async function mIdle(s) {
  if (await s.findOrNull("[data-testid=setup-start]").catch(() => null)) await start(s);
  const origin = await openApp(s);
  for (const p of ["/", "/image/convert", "/pdf/merge-pdf", "/settings"]) {
    await s.go(`${origin}${p}`);
    await sleep(3000);
  }
  await wide(s, [WIDE[0]]);
  await sleep(80_000);
  check("the app is up", (await get(s, "/api/v1/health")).status === 200);
  await quitWith("ctrl+q");
}

/** Control for the opt-out capture: turns analytics on, with the network cut so nothing is sent. */
async function mAnalyticsOn(s) {
  await openApp(s);
  check("control: the network is cut for this user", online() !== "200");
  const r = await get(s, "/api/v1/settings", "PUT", JSON.stringify({ analyticsEnabled: "true" }));
  check("analytics can be turned on", r.status === 200, JSON.stringify(r).slice(0, 200));
  await quitWith("ctrl+q");
}

/** A new user's shortest way to a finished tool, by mouse, every click counted. Analytics stays on. */
async function mClicks(s) {
  const t0 = Date.now();
  const at = () => `${((Date.now() - t0) / 1000).toFixed(1)} s`;
  const steps = [];
  const click = async (what, sel) => {
    await s.click(await waitFor(what, () => s.findOrNull(sel), 60_000));
    steps.push(`${steps.length + 1}. ${what} at ${at()}`);
  };
  await waitFor("the first card", () => s.findOrNull("[data-testid=prereq-action], [data-testid=setup-start]"), 120_000);
  if (await s.findOrNull("[data-testid=prereq-action]")) {
    note(`permission card: ${await card(s)}`);
    await shot(s, "permission");
    await click("Add the permission (then the system asks for a password)", "[data-testid=prereq-action]");
  }
  await waitFor("Start", () => s.findOrNull("[data-testid=setup-start]"), 60_000);
  note(`analytics checkbox on the setup card: ${(await s.findOrNull("[data-testid=setup-analytics-checkbox]")) ? "yes" : "no"}`);
  await shot(s, "setup");
  await click("Start setup", "[data-testid=setup-start]");
  await waitFor("the app page", async () => {
    await failFast(s);
    return (await s.url()).startsWith("http://127.0.0.1:");
  }, 40 * 60_000, 500);
  steps.push(`(app page at ${at()})`);
  await waitFor("the home page", () => s.findOrNull("a[href$='/image/convert']"), 60_000);
  await shot(s, "home");
  await click("the Convert tool on the home page", "a[href$='/image/convert']");
  await waitFor("the dropzone", () => s.findOrNull("section.border-dashed button"), 60_000);
  await shot(s, "tool");
  // WebDriver swallows the native chooser (picker.sh covers it), so the file is
  // dropped here and Upload, the file and Open are counted, not clicked.
  await dropFiles(s, [join(FX, "image/formats/sample.png")]);
  steps.push("(Upload, a file and Open: 3 more clicks, replaced by a drop here)");
  await waitFor("the file", () => s.exec("const b = document.querySelector('[data-testid=convert-submit]'); return !!b && !b.disabled"), 30_000);
  await click("Convert", "[data-testid=convert-submit]");
  await waitFor("the result", () => s.exec("return !!document.querySelector('[data-download-button]')"), 60_000, 100);
  const n = steps.filter((x) => /^\d/u.test(x)).length + 3;
  check("a new user reaches a finished tool", true, `${n} clicks in the app, ${at()} from launch: ${steps.join("; ")}`);
  await sleep(2000);
  await shot(s, "done");
  await quitWith("ctrl+q");
}
const analytics = async (s) => (await get(s, "/api/v1/settings")).body.settings?.analyticsEnabled;
/** Opens Settings, System Settings with the mouse; returns the analytics switch. */
async function privacySwitch(s) {
  await s.click(await waitFor("the user menu", () => s.findOrNull("[data-testid=user-menu]"), 30_000));
  await s.click(await waitFor("Settings", () => s.findOrNull("[data-testid=open-settings]"), 10_000));
  await waitFor("System Settings", () => button(s, "^System Settings$"), 15_000);
  await clickText(s, "^System Settings$");
  const sel = "[role=switch][aria-label='Anonymous Product Analytics']";
  const sw = await waitFor("the analytics switch", () => s.findOrNull(sel), 15_000);
  await s.exec("document.querySelector(arguments[0]).scrollIntoView({ block: 'center' })", [sel]);
  return { sw, state: () => s.exec("return document.querySelector(arguments[0])?.getAttribute('aria-checked')", [sel]) };
}
async function busyMinute(s) {
  const origin = new URL(await s.url()).origin;
  for (const p of ["/", "/image/convert", "/pdf/merge-pdf"]) {
    await s.go(`${origin}${p}`);
    await sleep(2000);
  }
  await wide(s, [WIDE[0]]);
  await sleep(80_000);
}
async function mTeleOn(s) {
  await openApp(s);
  const v = await analytics(s);
  check("control: analytics is on", v !== "false", String(v));
  await busyMinute(s);
  await quitWith("ctrl+q");
}
async function mTeleOff(s) {
  await openApp(s);
  const p = await privacySwitch(s);
  check("control: the switch starts on", (await p.state()) === "true");
  await shot(s, "privacy-on");
  await s.click(p.sw);
  await clickText(s, "^Save Settings$");
  await waitFor("the setting to be saved", async () => (await analytics(s)) === "false", 15_000);
  // Requests made while the switch was still on may be in flight.
  await sleep(1000);
  writeFileSync(join(EVIDENCE, "..", "opted-out"), String(Date.now() / 1000));
  check("Settings, System Settings, Privacy turns analytics off", (await p.state()) === "false");
  await shot(s, "privacy-off");
  await busyMinute(s);
  await quitWith("ctrl+q");
}
async function mTeleStill(s) {
  await openApp(s);
  check("analytics is still off after a restart", (await analytics(s)) === "false");
  const p = await privacySwitch(s);
  check("the switch still shows off", (await p.state()) === "false");
  await shot(s, "privacy-after-restart");
  await busyMinute(s);
  await quitWith("ctrl+q");
}

/** "Remove SnapOtter Data": needs a window manager for Alt+F4 and X. */
async function mReset(s) {
  await openApp(s);
  const pg = () => existsSync(join(DATA_ROOT, "data")) && readdirSync(join(DATA_ROOT, "data")).length > 0;
  const marker = join(DATA_ROOT, "data", "lt-marker");
  writeFileSync(marker, "x");
  const open = async () => {
    const before = windows();
    sh("xdotool", ["windowfocus", "--sync", windowId(), "key", "F10"]);
    await sleep(700);
    // Check for updates, automatic updates, diagnostics, remove data.
    for (const k of (process.env.MENU_KEYS ?? "Down Down Down Down").split(" ")) {
      sh("xdotool", ["key", k]);
      await sleep(200);
    }
    sh("import", ["-window", "root", join(EVIDENCE, `${PHASE}-menu.png`)]);
    sh("xdotool", ["key", "Return"]);
    await sleep(1500); // the menu's own popup window has to go first
    const w = await waitFor("the dialog", () => windows().find((x) => !before.includes(x)), 10_000);
    await sleep(700);
    return w;
  };
  const ways = {
    esc: (w) => sh("xdotool", ["windowfocus", "--sync", w, "key", "Escape"]),
    "alt-f4": (w) => sh("xdotool", ["windowfocus", "--sync", w, "key", "alt+F4"]),
    x: (w) => sh("wmctrl", ["-i", "-c", w]),
    return: (w) => sh("xdotool", ["windowfocus", "--sync", w, "key", "Return"]),
    cancel: (w) => press(w, 0.25),
  };
  const press = (w, at) => {
    // xdotool's geometry is off by the frame under openbox; ask the server.
    const info = sh("xwininfo", ["-id", w]);
    const n = (re) => Number(info.match(re)[1]);
    const x = n(/Absolute upper-left X:\s+(-?\d+)/u) + Math.round(n(/Width: (\d+)/u) * at);
    const y = n(/Absolute upper-left Y:\s+(-?\d+)/u) + n(/Height: (\d+)/u) - 18;
    sh("xdotool", ["mousemove", "--sync", String(x), String(y)]);
    sh("import", ["-window", "root", join(EVIDENCE, `${PHASE}-press-${at}.png`)]);
    sh("xdotool", ["click", "1"]);
  };
  const confirmed = () => (shellLog().match(/remove data: confirmed/gu) ?? []).length;
  const had = confirmed();
  for (const [name, act] of Object.entries(ways)) {
    const w = await open();
    sh("import", ["-window", "root", join(EVIDENCE, `${PHASE}-${name}.png`)]);
    act(w);
    await sleep(6000);
    check(`reset dialog: ${name} closes the dialog`, !windows().includes(w));
    const ok = existsSync(marker) && pg() && confirmed() === had;
    const alive = await job(s, ...WIDE[0].slice(0, 4)).catch((e) => ({ fail: e.message }));
    check(`reset dialog: after ${name} the app still works`, !alive.fail, alive.fail ?? `${alive.ms} ms`);
    check(`reset dialog: ${name} deletes nothing`, ok, ok ? "" : `marker ${existsSync(marker)}, confirmed ${confirmed() - had}`);
    await shot(s, `after-${name}`);
    if (!ok) return;
  }
  const w = await open();
  sh("import", ["-window", "root", join(EVIDENCE, `${PHASE}-confirm.png`)]);
  press(w, 0.75);
  const gone = await waitFor("the data to go", () => !existsSync(marker), 90_000).then(() => true, () => false);
  check("reset dialog: Remove Data deletes the data", gone);
  const logged = await waitFor("the log line", () => /remove data: confirmed/u.test(shellLog()), 15_000).then(() => true, () => false);
  check("reset dialog: the shell logged the confirmation", logged);
  await sleep(5000);
  sh("import", ["-window", "root", join(EVIDENCE, `${PHASE}-after-confirm.png`)]);
  const back = await waitFor("the setup card", () => s.findOrNull("[data-testid=setup-start]"), 60_000).then(() => true, () => false);
  check("reset dialog: Remove Data returns to setup", back);
  note(`left in the data folder: ${existsSync(DATA_ROOT) ? readdirSync(DATA_ROOT).join(", ") : "nothing"}`);
}
const MATRIX = { "m-clicks": mClicks, "m-tele-on": mTeleOn, "m-tele-off": mTeleOff, "m-tele-still": mTeleStill, "m-offline": mOffline, "m-resume": mResume, "m-disk": mDisk, "m-port": mPort, "m-work": mWork, "m-ai": mAi, "m-offline-use": mOfflineUse, "m-ui": mUi, "m-local": mLocal, "m-crash": mCrash, "m-kept": mKept, "m-idle": mIdle, "m-analytics-on": mAnalyticsOn, "m-reset": mReset };
