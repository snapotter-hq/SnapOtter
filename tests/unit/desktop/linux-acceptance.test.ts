import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  captureWindowPng,
  SCREENSHOT_TIMEOUT_MS,
  saveScreenshot,
} from "../../../apps/desktop/e2e/linux/screenshot.mjs";
import { Session } from "../../../apps/desktop/e2e/linux/wd.mjs";

const LINUX = resolve(import.meta.dirname, "../../../apps/desktop/e2e/linux");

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

  it("captures the AppImage window from X11 because its bundled WebKit never answers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "snapotter-shot-"));
    try {
      const file = join(dir, "smoke-setup.png");
      let call: { cmd: string; args: string[]; timeout?: number } | null = null;
      const run = (cmd: string, args: string[], options: { timeout?: number }) => {
        call = { cmd, args, timeout: options.timeout };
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
      const png = Buffer.from("png-bytes");
      let timeoutMs = 0;
      const session = {
        screenshot: async (ms: number) => {
          timeoutMs = ms;
          return png;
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
      expect(readFileSync(file)).toEqual(png);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("installs and checks for the X11 capture tool", () => {
    expect(readFileSync(join(LINUX, "run-acceptance.sh"), "utf8")).toContain("xprop import ");
    expect(readFileSync(join(LINUX, "root-steps.sh"), "utf8")).toContain("x11-utils imagemagick");
  });

  it("captures through ImageMagick import", () => {
    const dir = mkdtempSync(join(tmpdir(), "snapotter-shot-"));
    try {
      const calls: string[][] = [];
      const run = (_cmd: string, args: string[]) => {
        calls.push(args);
        return Buffer.alloc(0);
      };
      captureWindowPng("42", join(dir, "x.png"), run);
      expect(calls).toEqual([["-window", "42", `png:${join(dir, "x.png")}`]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
