import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  captureWindowPng,
  chooseWindow,
  SCREENSHOT_TIMEOUT_MS,
  saveScreenshot,
} from "../../../apps/desktop/e2e/linux/screenshot.mjs";
import { Session } from "../../../apps/desktop/e2e/linux/wd.mjs";

const LINUX = resolve(import.meta.dirname, "../../../apps/desktop/e2e/linux");
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("screenshot"),
]);
const read = (name: string) => readFileSync(join(LINUX, name), "utf8");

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

  it("requires import only for AppImage preflight and installs ImageMagick", () => {
    const accept = read("run-acceptance.sh");
    const base =
      accept
        .match(/local tools=\(([^)]*)\)/)?.[1]
        ?.split(/\s+/u)
        .filter(Boolean) ?? [];
    const gated = [...accept.matchAll(/tools\+=\(([^)]*)\)/gu)].flatMap((match) =>
      match[1].split(/\s+/u).filter(Boolean),
    );
    expect(base).not.toContain("import");
    expect(base).toEqual(expect.arrayContaining(["xdotool", "xprop", "timeout"]));
    expect(gated).toEqual(["import"]);
    expect(accept).toMatch(/\[ "\$\{FORMAT:-\}" = appimage \] && tools\+=\(import\)/u);

    const apt = (read("root-steps.sh").match(/apt-get install[^\n]*/u)?.[0] ?? "")
      .replaceAll('"', "")
      .split(/\s+/u);
    expect(apt).toContain("imagemagick");
    expect(apt).toContain("webkit2gtk-driver=$webkit");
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
