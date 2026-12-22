// Appended to acceptance.mjs up to its phase table; see run.sh.
import { appendFileSync, mkdirSync } from "node:fs";

const OUTDIR = join(EVIDENCE, "outputs");
const FAST = 60_000;

function memory(label) {
  const pids = [...appPids(), ...descendants(appPids()).map((p) => p.split(" ")[0])];
  let pss = 0;
  const top = [];
  for (const p of new Set(pids)) {
    const m = readOrNone(`/proc/${p}/smaps_rollup`).match(/^Pss:\s+(\d+)/mu);
    if (!m) continue;
    pss += Number(m[1]);
    top.push([Number(m[1]), readOrNone(`/proc/${p}/comm`).trim()]);
  }
  top.sort((a, b) => b[0] - a[0]);
  note(
    `memory ${label}: ${Math.round(pss / 1024)} MB PSS over ${new Set(pids).size} processes; ` +
      top
        .slice(0, 6)
        .map(([k, c]) => `${c} ${Math.round(k / 1024)}`)
        .join(", "),
  );
}
function readOrNone(f) {
  try {
    return readFileSync(f, "utf8");
  } catch {
    return "";
  }
}

/** POST a tool job with real fixture bytes from the app's own page. */
async function job(s, section, tool, files, settings) {
  const payload = files.map((f) => ({
    name: f.split("/").pop(),
    b64: readFileSync(join(FX, f)).toString("base64"),
  }));
  return s.execAsync(
    `const [files, url, settings] = arguments;
     (async () => {
       const t0 = Date.now();
       const fd = new FormData();
       for (const f of files) {
         const b = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
         fd.append('file', new File([b], f.name));
       }
       fd.append('settings', JSON.stringify(settings));
       const r = await fetch(url, { method: 'POST', body: fd });
       let body = await r.json();
       if (!r.ok) return { fail: r.status + ' ' + JSON.stringify(body) };
       const id = body.jobId;
       while (!body.downloadUrl) {
         if (Date.now() - t0 > 150000) return { fail: 'timeout ' + JSON.stringify(body) };
         await new Promise((x) => setTimeout(x, 500));
         const j = await (await fetch('/api/v1/jobs/' + id)).json();
         if (j.status === 'failed') return { fail: JSON.stringify(j) };
         if (j.result) body = j.result;
         if (j.status === 'completed' && !body.downloadUrl) return { fail: JSON.stringify(j) };
       }
       const d = await fetch(body.downloadUrl);
       const buf = new Uint8Array(await d.arrayBuffer());
       let bin = '';
       for (let i = 0; i < buf.length; i += 8192) bin += String.fromCharCode(...buf.subarray(i, i + 8192));
       return { status: r.status, ms: Date.now() - t0, url: body.downloadUrl, b64: btoa(bin) };
     })().then(done, (e) => done({ fail: String(e) }));`,
    [payload, `/api/v1/tools/${section}/${tool}`, settings],
  );
}

const JOBS = [
  ["image", "resize", ["image/valid/test-200x150.png"], { width: 100 }, "resized.png"],
  ["image", "convert", ["image/valid/test-200x150.png"], { format: "webp" }, "converted.webp"],
  [
    "pdf",
    "merge-pdf",
    ["document/valid/test-3page.pdf", "document/valid/alt-2page.pdf"],
    {},
    "merged.pdf",
  ],
  ["pdf", "compress-pdf", ["document/edge/pdf-with-images.pdf"], { quality: 40 }, "compressed.pdf"],
  ["video", "convert-video", ["video/formats/tiny.mp4"], { format: "webm" }, "video.webm"],
  ["audio", "convert-audio", ["audio/valid/speech-10s.wav"], { format: "mp3" }, "audio.mp3"],
  ["files", "word-to-pdf", ["document/formats/tiny.docx"], {}, "word.pdf"],
];

async function ltFirst(s) {
  await setupCard(s);
  await shot(s, "setup");
  checkWindowClass();
  await s.exec("document.querySelector('[data-testid=setup-analytics-checkbox]').click()");
  const start = Date.now();
  await s.exec("document.querySelector('[data-testid=setup-start]').focus()");
  pressKey("Return");
  const steps = {};
  const origin = await waitFor(
    "the app page",
    async () => {
      const u = await s.url();
      if (u.startsWith("http://127.0.0.1:")) return new URL(u).origin;
      const step = await s.exec(
        "return document.querySelector('[data-testid^=setup-step-][data-state=current]')?.dataset.testid ?? null",
      );
      if (step && !steps[step]) steps[step] = Math.round((Date.now() - start) / 1000);
      await failFast(s);
      return null;
    },
    40 * 60_000,
    500,
  );
  note(
    `first run: Start to app page ${Math.round((Date.now() - start) / 1000)} s; steps began at ${JSON.stringify(steps)}`,
  );
  await openApp(s);
  await shot(s, "app");
  memory("after first start");
  const set = await s.execAsync(
    "fetch('/api/v1/settings').then(async r => done({ status: r.status, body: await r.json() }), e => done({ status: String(e) }))",
  );
  check("the window session opens the API", set.status === 200, String(set.status));
  mkdirSync(OUTDIR, { recursive: true });
  const kept = [];
  for (const [section, tool, files, settings, out] of JOBS) {
    const r = await job(s, section, tool, files, settings);
    if (r.fail) {
      check(`tool ${tool}`, false, r.fail.slice(0, 400));
      continue;
    }
    const file = join(OUTDIR, out);
    writeFileSync(file, Buffer.from(r.b64, "base64"));
    check(
      `tool ${tool}`,
      statSync(file).size > 0,
      `${r.status}, ${r.ms} ms, ${statSync(file).size} bytes`,
    );
    kept.push({ url: r.url, sha: sha(file), tool });
  }
  writeFileSync(STATE, JSON.stringify({ kept, instance: set.body.settings?.instance_id, origin }));
  memory("after tools");
  // The desktop entry, the way a file manager starts it (%F), app running.
  if (process.env.DESKTOP_FILE) {
    execFileSync(
      "gio",
      ["launch", process.env.DESKTOP_FILE, join(FX, "image/formats/sample.png")],
      { timeout: 30_000 },
    );
    try {
      await waitFor(
        "the file",
        () => s.exec("return document.body.innerText.includes('sample.png')"),
        FAST,
      );
      check("a file opened through the .desktop entry reaches the running app", true);
    } catch (e) {
      check("a file opened through the .desktop entry reaches the running app", false, e.message);
    }
    await shot(s, "opened");
    check("still one app process", appPids().length === 1, String(appPids().length));
  }
  await quitWith("ctrl+q");
}

async function ltRelaunch(s) {
  const t = Date.now();
  await openApp(s);
  note(
    `relaunch: app page after ${Date.now() - t} ms; ${(shellLog().match(/runtime ready in \d+ ms/gu) ?? []).at(-1)}`,
  );
  const st = JSON.parse(readFileSync(STATE, "utf8"));
  for (const k of st.kept) {
    const got = await s.execAsync(
      `fetch(arguments[0]).then(r => r.ok ? r.arrayBuffer() : Promise.reject(r.status))
         .then(b => crypto.subtle.digest('SHA-256', b))
         .then(h => done([...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('')), e => done(String(e)))`,
      [k.url],
    );
    check(`kept result of ${k.tool}`, got === k.sha, got === k.sha ? "" : got);
  }
  const id = await s.execAsync(
    "fetch('/api/v1/settings').then(r => r.json()).then(b => done(b.settings.instance_id), e => done(String(e)))",
  );
  check("the same instance", id === st.instance, id);
  if (process.env.COLD_FILE) {
    const name = process.env.COLD_FILE.split("/").pop();
    try {
      await waitFor(
        "the file",
        () => s.exec("return document.body.innerText.includes(arguments[0])", [name]),
        FAST,
      );
      check("a file given at a cold launch reaches the app", true);
    } catch (e) {
      check("a file given at a cold launch reaches the app", false, e.message);
    }
    await shot(s, "cold-open");
  }
  memory("after relaunch");
  await quitWith(process.env.QUIT ?? "SIGTERM");
}

/** Wayland: no X keys, so launch, one job, SIGTERM. */
async function ltPlain(s) {
  await openApp(s);
  await job(s, ...JOBS[0].slice(0, 4)).then((r) =>
    check("a tool job", !r.fail, r.fail ?? `${r.ms} ms`),
  );
  await shot(s, "plain");
  await quitWith("SIGTERM");
}
/** Setup only, then quit. */
async function ltSetup(s) {
  await setupCard(s);
  await s.exec("document.querySelector('[data-testid=setup-analytics-checkbox]').click()");
  await s.exec("document.querySelector('[data-testid=setup-start]').focus()");
  pressKey("Return");
  await openApp(s);
  check("setup reaches the app", true);
  await quitWith("ctrl+q");
}

/** Watches the page for 25 s: how many files it lists, and whether the shell's error box showed. */
async function watchOpen(s, label, names, route) {
  const deadline = Date.now() + 25_000;
  let max = 0;
  let last = null;
  let error = "";
  while (Date.now() < deadline) {
    last = await s
      .exec(
        `const t = document.body.innerText;
         return { path: location.pathname, count: Number((t.match(/Files \\((\\d+)\\)/) || [])[1] || 0),
           names: arguments[0].map((n) => t.includes(n)),
           error: document.getElementById('snapotter-open-error')?.textContent || '' };`,
        [names],
      )
      .catch(() => last);
    if (last?.path === route) max = Math.max(max, last.count);
    if (last?.error) error = last.error;
    await new Promise((r) => setTimeout(r, 250));
  }
  await shot(s, label);
  check(`${label}: opens ${route}`, last?.path === route, last?.path);
  check(`${label}: ${names.length} file(s) listed once each`, max === names.length && last.count === max && last.names.every(Boolean), `most ${max}, final ${last?.count}`);
  check(`${label}: no error shown`, error === "", error);
}

const PNG1 = ["image/formats/sample.png"];
const PDF2 = ["document/valid/test-3page.pdf", "document/valid/alt-2page.pdf"];
/** The app was started by a wrapper that passed COLD (one|two) files. */
async function ltOpen(s) {
  await openApp(s);
  const one = process.env.COLD === "one";
  const base = (list) => list.map((f) => f.split("/").pop());
  await watchOpen(s, one ? "closed-one" : "closed-two", base(one ? PNG1 : PDF2), one ? "/image/convert" : "/pdf/compress-pdf");
  const send = (list) => {
    const paths = list.map((f) => join(FX, f));
    if (process.env.DESKTOP_FILE) execFileSync("gio", ["launch", process.env.DESKTOP_FILE, ...paths], { timeout: 30_000 });
    else execFileSync(process.env.OPEN_BIN, paths, { timeout: 60_000 });
  };
  // The other kind now, so the page under test starts without files.
  const next = one ? PDF2 : PNG1;
  send(next);
  await watchOpen(s, one ? "running-two" : "running-one", base(next), one ? "/pdf/compress-pdf" : "/image/convert");
  check("still one app process", appPids().length === 1, String(appPids().length));
  await quitWith("ctrl+q");
}
const phases = {
  ...MATRIX,
  "lt-setup": ltSetup,
  "lt-open": ltOpen,
  smoke,
  "prereq-card": prereqCard,
  "lt-first": ltFirst,
  "lt-relaunch": ltRelaunch,
  "lt-plain": ltPlain,
};
