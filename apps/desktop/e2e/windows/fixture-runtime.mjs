#!/usr/bin/env node
// Serves synthetic desktop runtimes for the Windows failure-path tests
// (run-firstrun-failures.sh). The URL's first path segment picks the
// behavior, so one server covers every case:
//   /good/<rv>/...            honest server, with Range support
//   /drop-once/<rv>/...       first full artifact GET is cut after --drop-after
//   /corrupt-once/<rv>/...    first full artifact GET has one bad byte
//   /truncated-once/<rv>/...  first full artifact GET names one byte too few
//   /html/<rv>/...            a captive portal: every path is a login page
// The manifest and signature are served like any other file unless the mode
// is html. Requests are logged as one JSON line each when --log is given.
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    root: { type: "string" },
    port: { type: "string", default: "18401" },
    bind: { type: "string", default: "127.0.0.1" },
    log: { type: "string" },
    "drop-after": { type: "string", default: "1048576" },
    "throttle-bytes-per-sec": { type: "string", default: "0" },
  },
});
if (!values.root) {
  console.error("usage: fixture-runtime.mjs --root <dir> [--port N] [--log FILE]");
  process.exit(2);
}
const root = path.resolve(values.root);
const dropAfter = Number(values["drop-after"]);
const throttle = Number(values["throttle-bytes-per-sec"]);
const logFile = values.log;
const used = new Set();

const log = (entry) => {
  if (logFile) writeFileSync(logFile, `${JSON.stringify(entry)}\n`, { flag: "a" });
};

const RANGE = /^bytes=(\d+)-(\d*)$/;
const PORTAL = `<!doctype html>
<html><head><title>Wi-Fi login</title></head>
<body><h1>Sign in to the network</h1><form method="post"><input name="user"></form></body></html>
`;

function rangeOf(header, size) {
  if (!header) return null;
  const match = RANGE.exec(header.trim());
  if (!match) return "invalid";
  const start = Number(match[1]);
  if (start >= size) return "invalid";
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (end < start) return "invalid";
  return { start, end };
}

function once(key) {
  if (used.has(key)) return false;
  used.add(key);
  return true;
}

function serve(res, req, urlPath) {
  const parts = urlPath.split("/").filter(Boolean);
  if (parts.some((p) => p === "." || p === "..")) return notFound(res);
  const mode = parts.shift();
  if (!mode) return notFound(res);
  if (mode === "html") {
    log({ method: req.method, path: urlPath, mode, status: 200, html: true });
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Length": String(Buffer.byteLength(PORTAL)),
    });
    if (req.method !== "HEAD") res.end(PORTAL);
    else res.end();
    return;
  }
  const file = path.join(root, mode, ...parts);
  if (!file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
    return notFound(res);
  }
  const size = statSync(file).size;
  const isArtifact = !file.endsWith(".json") && !file.endsWith(".sig");
  const range = rangeOf(req.headers.range, size);
  const base = { method: req.method, path: urlPath, mode, range: req.headers.range ?? null };
  if (range === "invalid") {
    log({ ...base, status: 416 });
    res.writeHead(416, { "Content-Range": `bytes */${size}`, "Content-Length": "0" });
    res.end();
    return;
  }
  // A 306? No: an honest 200 or 206 unless a mode's one-shot behavior fires.
  if (isArtifact && !range && req.method === "GET") {
    if (mode === "corrupt-once" && once(`${mode}:${file}`)) {
      const body = readFileSync(file);
      body[0] ^= 0xff;
      log({ ...base, status: 200, behavior: "corrupt" });
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Accept-Ranges": "bytes",
        "Content-Length": String(size),
      });
      res.end(body);
      return;
    }
    if (mode === "truncated-once" && once(`${mode}:${file}`)) {
      const short = size - 1;
      log({ ...base, status: 200, behavior: "truncated" });
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Accept-Ranges": "bytes",
        "Content-Length": String(short),
      });
      if (req.method !== "HEAD") {
        createReadStream(file, { end: short - 1 }).pipe(res);
      } else res.end();
      return;
    }
    if (mode === "drop-once" && once(`${mode}:${file}`)) {
      log({ ...base, status: 200, behavior: "drop" });
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Accept-Ranges": "bytes",
        "Content-Length": String(size),
      });
      const limited = Math.min(size, dropAfter);
      const stream = createReadStream(file, { end: limited - 1 });
      stream.on("data", (chunk) => res.write(chunk));
      stream.on("end", () => {
        // Let the client drain what was sent, then cut the connection.
        setTimeout(() => {
          res.socket?.destroy();
        }, 250);
      });
      return;
    }
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  const status = range ? 206 : 200;
  const headers = {
    "Content-Type": "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Content-Length": String(end - start + 1),
  };
  if (range) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  log({ ...base, status });
  res.writeHead(status, headers);
  if (req.method === "HEAD") {
    res.end();
  } else if (throttle > 0 && mode === "good") {
    // Slow artifact reads so the setup progress page stays up long enough to
    // inspect and a closed-download test can catch the .part mid-flight.
    const chunk = 64 * 1024;
    const body = readFileSync(file);
    let pos = start;
    let cancelled = false;
    res.on("close", () => {
      cancelled = true;
    });
    const send = () => {
      if (cancelled) return;
      if (pos > end) {
        res.end();
        return;
      }
      const next = Math.min(pos + chunk - 1, end);
      res.write(body.subarray(pos, next + 1));
      pos = next + 1;
      setTimeout(send, Math.max(1, ((next + 1 - pos + chunk) / throttle) * 1000));
    };
    send();
  } else {
    createReadStream(file, { start, end }).pipe(res);
  }
}

function notFound(res) {
  res.writeHead(404, { "Content-Type": "text/plain", "Content-Length": "9" });
  res.end("not found");
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  try {
    serve(res, req, urlPath);
  } catch (error) {
    log({ method: req.method, path: urlPath, status: 500, error: String(error) });
    res.writeHead(500);
    res.end();
  }
});

server.listen(Number(values.port), values.bind, () => {
  const addr = server.address();
  console.log(`fixture-runtime listening on ${values.bind}:${addr.port}`);
});
