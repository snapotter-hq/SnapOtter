// A minimal W3C WebDriver client for tauri-driver, so the fleet harness needs
// no npm packages. Only the commands acceptance.mjs uses.
const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";

/** WebDriver screenshot request timeout; a stalled driver must not hang a phase. */
export const SCREENSHOT_TIMEOUT_MS = 5_000;
/** Default timeout for every other WebDriver request, so a wedged driver still ends the phase. */
export const COMMAND_TIMEOUT_MS = 30_000;
/** Session cleanup gets a shorter bound than ordinary commands. */
export const DELETE_TIMEOUT_MS = 5_000;

export class WebDriverTimeoutError extends Error {
  name = "WebDriverTimeoutError";
}

async function requestText(url, init, method, path, timeoutMs) {
  const signal = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
  try {
    const res = await fetch(url, { ...init, signal });
    return await res.text();
  } catch (e) {
    if (timeoutMs > 0 && (e.name === "TimeoutError" || signal?.aborted)) {
      throw new WebDriverTimeoutError(`${method} ${path}: timed out after ${timeoutMs} ms`);
    }
    throw e;
  }
}

function parseValue(method, path, text) {
  let json = {};
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = {};
    }
  }
  if (json.value?.error) {
    throw new Error(`${method} ${path}: ${json.value.error}: ${json.value.message}`);
  }
  return json.value;
}

export class Session {
  constructor(base, id, commandTimeoutMs = COMMAND_TIMEOUT_MS) {
    this.base = base;
    this.id = id;
    this.commandTimeoutMs = commandTimeoutMs;
  }

  static async create(base, application, timeoutMs = COMMAND_TIMEOUT_MS) {
    const text = await requestText(
      `${base}/session`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          capabilities: { alwaysMatch: { "tauri:options": { application } } },
        }),
      },
      "POST",
      "/session",
      timeoutMs,
    );
    let json = {};
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = {};
      }
    }
    if (!json.value?.sessionId) throw new Error(`no session: ${JSON.stringify(json)}`);
    const s = new Session(base, json.value.sessionId);
    try {
      await s.cmd(
        "POST",
        "/timeouts",
        { script: 180_000, pageLoad: 120_000, implicit: 0 },
        timeoutMs,
      );
    } catch (e) {
      try {
        await s.delete();
      } catch {
        // The create timeout must survive a driver that also stalls cleanup.
      }
      throw e;
    }
    return s;
  }

  async cmd(method, path, body, timeoutMs = this.commandTimeoutMs) {
    const text = await requestText(
      `${this.base}/session/${this.id}${path}`,
      {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      method,
      path,
      timeoutMs,
    );
    return parseValue(method, path, text);
  }

  url() {
    return this.cmd("GET", "/url");
  }
  go(url) {
    return this.cmd("POST", "/url", { url });
  }
  async find(css) {
    const v = await this.cmd("POST", "/element", { using: "css selector", value: css });
    return v[ELEMENT];
  }
  async findOrNull(css) {
    try {
      return await this.find(css);
    } catch (e) {
      if (e instanceof WebDriverTimeoutError) throw e;
      return null;
    }
  }
  click(el) {
    return this.cmd("POST", `/element/${el}/click`, {});
  }
  sendKeys(el, text) {
    return this.cmd("POST", `/element/${el}/value`, { text });
  }
  exec(script, args = []) {
    return this.cmd("POST", "/execute/sync", { script, args });
  }
  /** `script` calls `done(value)`; it's wrapped so `done` is the callback. */
  execAsync(script, args = []) {
    return this.cmd("POST", "/execute/async", {
      script: `const done = arguments[arguments.length - 1]; ${script}`,
      args,
    });
  }
  async screenshot(timeoutMs = SCREENSHOT_TIMEOUT_MS) {
    return Buffer.from(await this.cmd("GET", "/screenshot", undefined, timeoutMs), "base64");
  }
  async delete() {
    try {
      await this.cmd("DELETE", "", undefined, Math.min(this.commandTimeoutMs, DELETE_TIMEOUT_MS));
    } catch (e) {
      // The app may already be gone (it quit, which ends the session), but a
      // stalled driver is a real failure and must not be swallowed.
      if (e instanceof WebDriverTimeoutError) throw e;
    }
  }
}

/** Polls `fn` until it returns something truthy, every `everyMs`, up to `timeoutMs`. */
export async function waitFor(what, fn, timeoutMs, everyMs = 250) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      if (e instanceof Fatal || e instanceof WebDriverTimeoutError) throw e;
      last = e;
    }
    await new Promise((r) => setTimeout(r, everyMs));
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${last.message}` : ""}`);
}

/** Thrown from a `waitFor` callback to stop waiting at once (a failure card showed). */
export class Fatal extends Error {}
