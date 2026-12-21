import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  captureWindowPng,
  chooseWindow,
  parseWindow,
  SCREENSHOT_TIMEOUT_MS,
  saveScreenshot,
} from "../../../apps/desktop/e2e/linux/screenshot.mjs";
import { Session, WebDriverTimeoutError, waitFor } from "../../../apps/desktop/e2e/linux/wd.mjs";

const LINUX = resolve(import.meta.dirname, "../../../apps/desktop/e2e/linux");
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("screenshot"),
]);
const read = (name: string) => readFileSync(join(LINUX, name), "utf8");

/** Rejects if `promise` has not settled in time, so a regression fails instead of hanging the suite. */
async function within<T>(promise: Promise<T>, ms = 500): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("did not settle in bounded time")), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Fake PATH and driver/tool layout so --preflight can run without host tools. */
function preflightEnv(dir: string): NodeJS.ProcessEnv {
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  for (const tool of [
    "Xvfb",
    "xdpyinfo",
    "xdotool",
    "xprop",
    "dbus-run-session",
    "node",
    "python3",
    "curl",
    "ss",
    "pgrep",
    "ps",
    "timeout",
  ]) {
    writeFileSync(join(bin, tool), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  }
  const dirname = ["/usr/bin/dirname", "/bin/dirname"].find((path) => existsSync(path));
  if (!dirname) throw new Error("no dirname binary found");
  symlinkSync(dirname, join(bin, "dirname"));
  const driver = join(dir, "driver");
  writeFileSync(driver, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const out = join(dir, "out");
  const rv = "test-rv";
  mkdirSync(join(out, rv), { recursive: true });
  writeFileSync(join(out, rv, "test-public-key.txt"), "key");
  return {
    ...process.env,
    PATH: bin,
    HOME: dir,
    TOOLS: join(dir, "tools"),
    FLEET_OUT: out,
    RV: rv,
    TAURI_DRIVER: driver,
    WEBKIT_DRIVER: driver,
    SNAPOTTER_TEST_RUNTIME_BASE: "http://127.0.0.1:1",
  };
}

describe("Linux acceptance screenshots", () => {
  it("times out a stalled WebDriver screenshot instead of waiting on fetch", async () => {
    const server = createServer((_req, _res) => {
      // Hold the request open: the client timeout must abort it.
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no test server address");
    const session = new Session(`http://127.0.0.1:${address.port}`, "test-session");
    try {
      await expect(session.screenshot(80)).rejects.toThrow(
        "GET /screenshot: timed out after 80 ms",
      );
    } finally {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  it("times out when screenshot headers arrive but the body stalls", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.flushHeaders();
      res.write('{"value":"iVBOR');
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no test server address");
    const session = new Session(`http://127.0.0.1:${address.port}`, "test-session");
    try {
      await expect(session.screenshot(80)).rejects.toThrow(
        "GET /screenshot: timed out after 80 ms",
      );
    } finally {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  it("times out a stalled non-screenshot WebDriver command", async () => {
    const server = createServer((_req, _res) => {
      // Hold the request open: every command must be bounded, not only screenshots.
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no test server address");
    const session = new Session(`http://127.0.0.1:${address.port}`, "test-session", 80);
    try {
      await expect(within(session.url())).rejects.toThrow("GET /url: timed out after 80 ms");
    } finally {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  it("surfaces a WebDriver timeout through findOrNull and waitFor instead of retrying", async () => {
    const server = createServer((_req, _res) => {
      // Hold every command open: a timeout must escape, not look like a missing element.
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no test server address");
    const session = new Session(`http://127.0.0.1:${address.port}`, "test-session", 80);
    try {
      await expect(within(session.findOrNull("#missing"))).rejects.toThrow(
        "POST /element: timed out after 80 ms",
      );
      await expect(
        within(
          waitFor(
            "an element that never appears",
            async () => {
              await session.findOrNull("#missing");
              return true;
            },
            60_000,
            10,
          ),
        ),
      ).rejects.toThrow("POST /element: timed out after 80 ms");
    } finally {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  it("deletes a session created when the follow-up timeouts call fails", async () => {
    let deleted = false;
    const server = createServer((req, res) => {
      if (req.method === "POST" && req.url === "/session") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ value: { sessionId: "test-session" } }));
        return;
      }
      if (req.method === "DELETE") {
        deleted = true;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ value: null }));
        return;
      }
      // Hold POST /timeouts open: Session.create must time out and clean up.
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no test server address");
    try {
      await expect(
        within(Session.create(`http://127.0.0.1:${address.port}`, "/app", 80)),
      ).rejects.toThrow("POST /timeouts: timed out after 80 ms");
      expect(deleted).toBe(true);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  it("stops waitFor at once on a driver timeout", async () => {
    let calls = 0;
    await expect(
      within(
        waitFor(
          "a command that times out",
          () => {
            calls += 1;
            throw new WebDriverTimeoutError("GET /url: timed out after 1 ms");
          },
          60_000,
          10,
        ),
      ),
    ).rejects.toThrow("GET /url: timed out after 1 ms");
    expect(calls).toBe(1);
  });

  it("times out a stalled session delete, but still tolerates an already-gone app", async () => {
    const stalled = createServer((_req, _res) => {
      // Hold the DELETE open: cleanup must not hang the phase forever.
    });
    await new Promise<void>((done) => stalled.listen(0, "127.0.0.1", done));
    const stalledAddress = stalled.address();
    if (!stalledAddress || typeof stalledAddress === "string")
      throw new Error("no test server address");
    const session = new Session(`http://127.0.0.1:${stalledAddress.port}`, "test-session", 80);
    try {
      await expect(within(session.delete())).rejects.toThrow("DELETE : timed out after 80 ms");
    } finally {
      stalled.closeAllConnections();
      await new Promise<void>((done) => stalled.close(() => done()));
    }

    const gone = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ value: { error: "invalid session id", message: "already gone" } }));
    });
    await new Promise<void>((done) => gone.listen(0, "127.0.0.1", done));
    const goneAddress = gone.address();
    if (!goneAddress || typeof goneAddress === "string") throw new Error("no test server address");
    try {
      const closed = new Session(`http://127.0.0.1:${goneAddress.port}`, "test-session");
      await expect(closed.delete()).resolves.toBeUndefined();
    } finally {
      gone.closeAllConnections();
      await new Promise<void>((done) => gone.close(() => done()));
    }
  });

  it("times out a stalled session create", async () => {
    const server = createServer((_req, _res) => {
      // Hold the POST /session open: session startup must be bounded too.
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no test server address");
    try {
      await expect(
        within(Session.create(`http://127.0.0.1:${address.port}`, "/app", 80)),
      ).rejects.toThrow("POST /session: timed out after 80 ms");
    } finally {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  it("captures the AppImage window from X11 because its bundled WebKit never answers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "snapotter-shot-"));
    try {
      const file = join(dir, "smoke-setup.png");
      let call: { cmd: string; args: string[]; timeout?: number } | null = null;
      const run = (cmd: string, args: string[], options: { timeout?: number }) => {
        call = { cmd, args, timeout: options.timeout };
        writeFileSync(file, PNG);
        return Buffer.alloc(0);
      };
      const session = {
        screenshot: async () => {
          throw new Error("the AppImage must not request a WebDriver screenshot");
        },
      };
      const how = await saveScreenshot({
        format: "appimage",
        session,
        file,
        windowId: () => "6291459",
        run,
      });
      expect(how).toBe("x11");
      expect(call).toEqual({
        cmd: "import",
        args: ["-window", "6291459", `png:${file}`],
        timeout: 10_000,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("still uses the WebDriver screenshot for the .deb, with a timeout", async () => {
    const dir = mkdtempSync(join(tmpdir(), "snapotter-shot-"));
    try {
      const file = join(dir, "smoke-setup.png");
      let timeoutMs = 0;
      const session = {
        screenshot: async (ms: number) => {
          timeoutMs = ms;
          return PNG;
        },
      };
      const how = await saveScreenshot({
        format: "deb",
        session,
        file,
        windowId: () => "1",
        run: () => {
          throw new Error("the .deb must not use X11 capture");
        },
      });
      expect(how).toBe("webdriver");
      expect(timeoutMs).toBe(SCREENSHOT_TIMEOUT_MS);
      expect(readFileSync(file)).toEqual(PNG);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects an empty or non-PNG capture", () => {
    const dir = mkdtempSync(join(tmpdir(), "snapotter-shot-"));
    try {
      const empty = join(dir, "empty.png");
      expect(() =>
        captureWindowPng("42", empty, () => {
          writeFileSync(empty, Buffer.alloc(0));
          return Buffer.alloc(0);
        }),
      ).toThrow(/not a PNG/);
      const missing = join(dir, "missing.png");
      expect(() => captureWindowPng("42", missing, () => Buffer.alloc(0))).toThrow(
        /no PNG written/,
      );
      const bad = join(dir, "bad.png");
      expect(() =>
        captureWindowPng("42", bad, () => {
          writeFileSync(bad, Buffer.from("not png"));
          return Buffer.alloc(0);
        }),
      ).toThrow(/not a PNG/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects a stale PNG when the capture writes nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "snapotter-shot-"));
    try {
      const file = join(dir, "smoke-setup.png");
      const session = {
        screenshot: async () => {
          throw new Error("the AppImage must not request a WebDriver screenshot");
        },
      };

      writeFileSync(file, PNG);
      expect(() => captureWindowPng("42", file, () => Buffer.alloc(0))).toThrow(/no PNG written/);

      writeFileSync(file, PNG);
      await expect(
        saveScreenshot({
          format: "appimage",
          session,
          file,
          windowId: () => "42",
          run: () => Buffer.alloc(0),
        }),
      ).rejects.toThrow(/no PNG written/);

      writeFileSync(file, PNG);
      await expect(
        saveScreenshot({
          format: "deb",
          session: { screenshot: async () => Buffer.alloc(0) },
          file,
          windowId: () => "42",
          run: () => {
            throw new Error("the .deb must not use X11 capture");
          },
        }),
      ).rejects.toThrow(/not a PNG/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("picks the app window over child matches and the largest match", () => {
    expect(
      chooseWindow([
        { id: "child", width: 1280, height: 840, appClass: false },
        { id: "app", width: 100, height: 100, appClass: true },
      ]),
    ).toBe("app");
    expect(
      chooseWindow([
        { id: "small", width: 100, height: 100, appClass: true },
        { id: "large", width: 1280, height: 840, appClass: true },
      ]),
    ).toBe("large");
    expect(chooseWindow([])).toBeNull();
  });

  it("parses xdotool geometry and xprop WM_CLASS for chooseWindow", () => {
    expect(
      parseWindow(
        "42",
        "WINDOW=42\nX=0\nY=0\nWIDTH=1280\nHEIGHT=840\nSCREEN=0\n",
        'WM_CLASS(STRING) = "snapotter", "SnapOtter"',
      ),
    ).toEqual({ id: "42", width: 1280, height: 840, appClass: true });
    expect(parseWindow("child", "WIDTH=oops\nHEIGHT=\n", 'WM_CLASS = "other"')).toEqual({
      id: "child",
      width: 0,
      height: 0,
      appClass: false,
    });
    expect(
      chooseWindow([
        parseWindow("child", "WIDTH=1920\nHEIGHT=1080\n", 'WM_CLASS = "other"'),
        parseWindow("app", "WIDTH=1280\nHEIGHT=840\n", 'WM_CLASS = "snapotter"'),
      ]),
    ).toBe("app");
  });

  it("runs preflight and requires import only for the AppImage", () => {
    const dir = mkdtempSync(join(tmpdir(), "snapotter-preflight-"));
    try {
      const env = preflightEnv(dir);
      const run = (...args: string[]) =>
        spawnSync("/bin/bash", [join(LINUX, "run-acceptance.sh"), "--preflight", ...args], {
          env,
          encoding: "utf8",
        });

      const deb = run("deb");
      expect(deb.status).toBe(0);
      expect(deb.stdout).not.toContain("missing: import");
      expect(deb.stdout).toContain("runtime: ");

      const appimage = run("appimage");
      expect(appimage.status).toBe(1);
      expect(appimage.stdout).toContain("missing: import");
      expect(appimage.stdout).toContain("tauri-driver: ");

      const noFormat = run();
      expect(noFormat.status).toBe(0);
      expect(noFormat.stdout).not.toContain("missing: import");

      const bad = run("exe");
      expect(bad.status).toBe(2);
      expect(bad.stderr).toContain("preflight format must be deb or appimage");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("installs ImageMagick and WebKitWebDriver in root-steps", () => {
    const apt = (read("root-steps.sh").match(/apt-get install[^\n]*/u)?.[0] ?? "")
      .replaceAll('"', "")
      .split(/\s+/u);
    expect(apt).toContain("imagemagick");
    expect(apt).toContain("webkit2gtk-driver=$webkit");
  });

  it("records a failed screenshot as a failed check so the phase exits 1", () => {
    const accept = read("acceptance.mjs");
    expect(accept).toMatch(
      /async function shot\(s, name\) \{[\s\S]*?check\(`screenshot \$\{name\} is saved`, false, e\.message\);/u,
    );
    expect(accept).toContain("if (!ok) failed += 1;");
    expect(accept).toContain("process.exit(failed === 0 ? 0 : 1)");
  });

  it("runs session creation inside the phase failure and cleanup path", () => {
    const accept = read("acceptance.mjs");
    expect(accept).toMatch(/let s;\ntry \{\n {2}s = await Session\.create\(WD_URL, APP\);/u);
    expect(accept).toMatch(/if \(s\) await shot\(s, "failure"\);/u);
    expect(accept).toContain('check("the WebDriver session closed", false, e.message)');
  });

  it("bounds each acceptance phase with an outer timeout", () => {
    const accept = read("run-acceptance.sh");
    expect(accept).toContain(
      `timeout -k 10 "\${PHASE_TIMEOUT:-5400}" node "$REPO/apps/desktop/e2e/linux/acceptance.mjs"`,
    );
    expect(accept).toContain('curl -sf --max-time 1 -o /dev/null "$WD_URL/status"');
    expect(accept).toContain('if [ "$ready" = 0 ]; then');
  });

  it("captures through ImageMagick import", () => {
    const dir = mkdtempSync(join(tmpdir(), "snapotter-shot-"));
    try {
      const file = join(dir, "x.png");
      const calls: string[][] = [];
      const run = (_cmd: string, args: string[]) => {
        calls.push(args);
        writeFileSync(file, PNG);
        return Buffer.alloc(0);
      };
      captureWindowPng("42", file, run);
      expect(calls).toEqual([["-window", "42", `png:${file}`]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
