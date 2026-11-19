import { httpStatusTag, SafeError } from "@snapotter/shared";
import { describe, expect, it, vi } from "vitest";
import { buildWebBeforeSend, DENY_URLS, IGNORE_ERRORS, isIgnoredError } from "@/lib/sentry-scrub";

interface ScrubbedEvent {
  request?: unknown;
  user?: unknown;
  contexts: { react: { componentStack: string }; device?: unknown };
  exception: {
    values: { value: string; stacktrace?: { frames: { filename: string }[] } }[];
  };
  tags: Record<string, string | undefined>;
  breadcrumbs?: unknown;
}

// buildWebBeforeSend is typed over loose Record events; the assertions below
// read concrete Sentry fields, so narrow the result once here.
function asScrubbed(event: Record<string, unknown> | null): ScrubbedEvent {
  if (!event) throw new Error("beforeSend dropped the event");
  return event as unknown as ScrubbedEvent;
}

describe("static filter lists", () => {
  it("deny extension frames and ignore noisy network errors", () => {
    expect(DENY_URLS.some((re) => re.test("chrome-extension://abcdef/content.js"))).toBe(true);
    expect(DENY_URLS.some((re) => re.test("moz-extension://abcdef/content.js"))).toBe(true);
    expect(IGNORE_ERRORS).toContain("Failed to fetch");
    expect(IGNORE_ERRORS).toContain("Load failed");
  });

  // Callers that wrap a request failure in their own SafeError check this
  // first, or the wrapper carries an ignored error past the filter (#1815).
  it("matches an error the way Sentry's ignore list does", () => {
    expect(isIgnoredError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isIgnoredError(new TypeError("Load failed"))).toBe(true);
    expect(isIgnoredError(new DOMException("The user aborted a request.", "AbortError"))).toBe(
      true,
    );
    expect(isIgnoredError(new Error("headers broke"))).toBe(false);
    expect(isIgnoredError("Failed to fetch")).toBe(false);
    expect(isIgnoredError(null)).toBe(false);
  });
});

describe("noise filters for non-app code", () => {
  const matchesIgnore = (message: string) =>
    IGNORE_ERRORS.some((p) => (typeof p === "string" ? message.includes(p) : p.test(message)));

  // Sentry WEB-J: crypto-wallet extensions poke window.ethereum into every page.
  it("ignores wallet-extension injections", () => {
    expect(
      matchesIgnore("undefined is not an object (evaluating 'window.ethereum.selectedAddress')"),
    ).toBe(true);
  });

  // Sentry WEB-M: injected code referencing globals that do not exist here.
  it("ignores the EmptyRanges injected-global error", () => {
    expect(matchesIgnore("Can't find variable: EmptyRanges")).toBe(true);
  });

  // Sentry WEB-V/W/Y/Z: a fork running `vite dev` with our baked DSN reports
  // stacks through /node_modules/.vite/deps/, which no production build of
  // ours ever produces. Their errors are not ours to triage.
  it("drops events whose frames come from a vite dev server", () => {
    const send = buildWebBeforeSend(() => true);
    const event = {
      exception: {
        values: [
          {
            type: "TypeError",
            value: "useMaterialStore.getState(...).setToken is not a function",
            stacktrace: {
              frames: [
                { filename: "http://localhost:5173/node_modules/.vite/deps/react-dom_client.js" },
                { filename: "/src/pages/home-page.tsx" },
              ],
            },
          },
        ],
      },
    };
    expect(send(event, { originalException: new TypeError("x") })).toBeNull();
  });

  it("keeps events whose frames come from our built bundle", () => {
    const send = buildWebBeforeSend(() => true);
    const event = {
      exception: {
        values: [
          {
            type: "TypeError",
            value: "real bug",
            stacktrace: { frames: [{ filename: "http://192.168.0.4:1349/assets/app.js" }] },
          },
        ],
      },
    };
    expect(send(event, { originalException: new TypeError("x") })).not.toBeNull();
  });
});

describe("buildWebBeforeSend", () => {
  const baseEvent = (over: Record<string, any> = {}): Record<string, any> => ({
    request: { url: "http://192.168.0.4:1349/image/resize" },
    breadcrumbs: [{}],
    user: { id: "x" },
    contexts: { react: { componentStack: "at ToolPage" }, device: { name: "leak" } },
    exception: {
      values: [
        {
          type: "TypeError",
          value: "secret /Users/a/b",
          stacktrace: { frames: [{ filename: "http://192.168.0.4:1349/assets/app.js" }] },
        },
      ],
    },
    tags: { tool_id: "resize", drop_me: "x" },
    ...over,
  });

  it("gates, strips, keeps react componentStack, redacts values", () => {
    const send = buildWebBeforeSend(() => true);
    const out = asScrubbed(
      send(baseEvent(), { originalException: new TypeError("boom /Users/a/b") }),
    );
    expect(out.request).toBeUndefined();
    expect(out.user).toBeUndefined();
    expect(out.contexts.react.componentStack).toBe("at ToolPage");
    expect(out.contexts.device).toBeUndefined();
    expect(out.exception.values[0].value).toBe("boom <path>");
    expect(out.exception.values[0].stacktrace?.frames[0].filename).toBe("/assets/app.js");
    expect(out.tags.tool_id).toBe("resize");
    expect(out.tags.drop_me).toBeUndefined();
    expect(buildWebBeforeSend(() => false)(baseEvent(), {})).toBeNull();
  });

  it("keeps the breadcrumb trail, redacting urls but keeping safe fetch status/method", () => {
    const send = buildWebBeforeSend(() => true);
    const out = asScrubbed(
      send(
        baseEvent({
          breadcrumbs: [
            {
              message: "fetch https://host/user.png",
              category: "fetch",
              data: { url: "https://host/user.png", status_code: 500, method: "POST" },
            },
            { message: "open /Users/a/secret.pdf", category: "console", level: "warning" },
          ],
        }),
        {},
      ),
    );
    expect(out.breadcrumbs).toEqual([
      { message: "fetch <url>", category: "fetch", data: { status_code: 500, method: "POST" } },
      { message: "open <path>", category: "console", level: "warning" },
    ]);
  });

  it("keeps a redacted message for a non-native error", () => {
    const send = buildWebBeforeSend(() => true);
    const custom = Object.assign(new Error("user secret"), { name: "WeirdLibError" });
    const out = asScrubbed(send(baseEvent(), { originalException: custom }));
    expect(out.exception.values[0].value).toBe("user secret");
  });

  it("keeps a redacted message for a non-native app error", () => {
    const send = buildWebBeforeSend(() => true);
    const out = asScrubbed(
      send(baseEvent(), {
        originalException: new Error("upload failed for report.pdf"),
      }),
    );
    expect(out.exception.values[0].value).toBe("upload failed for <file>");
  });

  it("enforces the 500-per-hour ceiling", () => {
    const send = buildWebBeforeSend(() => true);
    for (let i = 0; i < 500; i++) expect(send(baseEvent(), {})).not.toBeNull();
    expect(send(baseEvent(), {})).toBeNull();
  });

  it("never throws on malformed events", () => {
    const send = buildWebBeforeSend(() => true);
    expect(() => send({} as Record<string, any>, {})).not.toThrow();
    expect(() => send({ exception: { values: null } } as any, {})).not.toThrow();
  });
});

// #1351: a SafeError's message stays constant, so the HTTP status rides along
// as a tag. Only a plain three-digit status may pass; the tag must never
// become a channel for free-form text.
describe("status_code tag (#1351)", () => {
  it("accepts an integer HTTP status from 100 to 599, as a string", () => {
    expect(httpStatusTag(100)).toBe("100");
    expect(httpStatusTag(404)).toBe("404");
    expect(httpStatusTag(599)).toBe("599");
    expect(httpStatusTag("502")).toBe("502");
  });

  it.each([
    99,
    600,
    0,
    -404,
    404.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    "40",
    "600",
    "099",
    " 404",
    "404 ",
    "4.0e2",
    "0x194",
    "404 /Users/alice/secret.pdf",
    "https://host/x?status=404",
    "abc",
    "",
    null,
    undefined,
    true,
    { status: 404 },
    [404],
  ])("rejects %j", (value) => {
    expect(httpStatusTag(value)).toBeUndefined();
  });

  function eventWithTags(tags: Record<string, unknown>): Record<string, any> {
    return {
      exception: { values: [{ type: "SafeError", value: "x" }] },
      tags,
    };
  }

  it.each(["embedded", "external", "native", "desktop"])(
    "keeps the %s deploy_mode tag (#4742)",
    (mode) => {
      const send = buildWebBeforeSend(() => true);
      const out = asScrubbed(send(eventWithTags({ deploy_mode: mode, drop_me: "x" }), {}));
      expect(out.tags).toEqual({ deploy_mode: mode });
    },
  );

  it.each(["my-host.example.com", "/srv/snapotter", "", 7])(
    "drops a deploy_mode value outside the install-type enum (%s)",
    (value) => {
      const send = buildWebBeforeSend(() => true);
      const out = asScrubbed(send(eventWithTags({ deploy_mode: value, tool_id: "resize" }), {}));
      expect(out.tags).toEqual({ tool_id: "resize" });
    },
  );

  it("keeps a valid status_code tag next to the other allowlisted tags", () => {
    const send = buildWebBeforeSend(() => true);
    const out = asScrubbed(
      send(eventWithTags({ status_code: "404", tool_id: "resize", drop_me: "x" }), {}),
    );
    expect(out.tags).toEqual({ status_code: "404", tool_id: "resize" });
  });

  it("normalizes a numeric status_code tag to its string form", () => {
    const send = buildWebBeforeSend(() => true);
    const out = asScrubbed(send(eventWithTags({ status_code: 502 }), {}));
    expect(out.tags).toEqual({ status_code: "502" });
  });

  it.each([
    "404 /Users/alice/secret.pdf",
    "https://host/api/v1/download/job/a.png",
    "alice@example.com",
    "600",
    "99",
    404.5,
    null,
  ])("drops a status_code tag of %j", (value) => {
    const send = buildWebBeforeSend(() => true);
    const out = asScrubbed(send(eventWithTags({ status_code: value, tool_id: "resize" }), {}));
    expect(out.tags).toEqual({ tool_id: "resize" });
  });

  it("sends the constant SafeError message, with the status only in the tag", () => {
    const send = buildWebBeforeSend(() => true);
    const err = new SafeError("Save to Files upload failed", {
      code: "save-upload-500",
      statusCode: 500,
    });
    const out = asScrubbed(
      send(eventWithTags({ status_code: "500", error_class: "operational" }), {
        originalException: err,
      }),
    );
    expect(out.exception.values[0].value).toBe("Save to Files upload failed");
    expect(out.tags).toEqual({ status_code: "500", error_class: "operational" });
  });

  it("still sends nothing at all when telemetry is off", () => {
    const send = buildWebBeforeSend(() => false);
    expect(send(eventWithTags({ status_code: "500" }), {})).toBeNull();
  });
});

// Sentry WEB-2V/2T/2N/1G: Google Translate wraps text in <font> and Yandex in
// <ya-tr-span>; React then inserts next to a text node the translator already
// replaced and insertBefore throws. Only drop the signature when a translator
// left its mark, since a real portal bug throws the same error (#845, #4669).
describe("page-translation reconciliation crashes", () => {
  const notFound = () =>
    new DOMException(
      "Failed to execute 'insertBefore' on 'Node': The node before which the new node is to be inserted is not a child of this node.",
      "NotFoundError",
    );
  const eventWith = (breadcrumbs: { category: string; message?: string }[]) => ({
    breadcrumbs,
    exception: {
      values: [
        {
          type: "NotFoundError",
          value: "Failed to execute 'insertBefore' on 'Node'",
          stacktrace: { frames: [{ filename: "http://192.168.0.4:1349/assets/app.js" }] },
        },
      ],
    },
  });

  it("drops the crash when breadcrumbs show Google Translate's <font> wrappers", () => {
    const send = buildWebBeforeSend(() => true);
    const event = eventWith([
      { category: "ui.click", message: "button.px-4" },
      { category: "ui.click", message: "font > font" },
    ]);
    expect(send(event, { originalException: notFound() })).toBeNull();
  });

  it("drops the crash when breadcrumbs show Yandex Translate's spans", () => {
    const send = buildWebBeforeSend(() => true);
    const event = eventWith([
      { category: "ui.click", message: "p.text-xs.text-muted-foreground > ya-tr-span" },
    ]);
    expect(send(event, { originalException: notFound() })).toBeNull();
  });

  it("drops a removeChild crash on a page Google Translate marked as translated", () => {
    const send = buildWebBeforeSend(() => true);
    vi.stubGlobal("document", {
      documentElement: { classList: { contains: (c: string) => c === "translated-ltr" } },
    });
    try {
      const err = new DOMException(
        "Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node.",
        "NotFoundError",
      );
      expect(send(eventWith([]), { originalException: err })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("drops Safari's wording of the same crash on a translated page", () => {
    const send = buildWebBeforeSend(() => true);
    const err = new DOMException("The object can not be found here.", "NotFoundError");
    expect(
      send(eventWith([{ category: "ui.click", message: "font" }]), { originalException: err }),
    ).toBeNull();
  });

  it("keeps the crash when nothing points at a translator", () => {
    const send = buildWebBeforeSend(() => true);
    const event = eventWith([
      { category: "ui.click", message: "button.font-medium" },
      { category: "ui.click", message: "span.font-mono" },
    ]);
    expect(send(event, { originalException: notFound() })).not.toBeNull();
  });

  it("keeps other errors even on a translated page", () => {
    const send = buildWebBeforeSend(() => true);
    const event = eventWith([{ category: "ui.click", message: "font" }]);
    expect(send(event, { originalException: new TypeError("real bug") })).not.toBeNull();
  });
});

// WEB-1A (#4743): a worker script that throws reaches window.onerror as a bare
// ErrorEvent, so Sentry has no Error object and the scrubber used to replace
// the message with the type, leaving every event titled "Error: Error".
describe("errors that arrive without an Error object", () => {
  const send = buildWebBeforeSend(() => true);
  const workerEvent = (value: string, filename: string, lineno = 29) => ({
    exception: {
      values: [
        {
          type: "Error",
          value,
          mechanism: { type: "auto.browser.global_handlers.onerror", handled: false },
          stacktrace: { frames: [{ filename, lineno, colno: 925688 }] },
        },
      ],
    },
    tags: { tool_id: "merge-pdf" },
  });

  it("keeps the redacted message, script basename and line in the title", () => {
    const out = asScrubbed(
      send(
        workerEvent(
          "Jbig2Error at /Users/alice/Documents/scan.pdf",
          "https://snap.example.com/assets/pdf.worker.min-DEtVeC4l.mjs?token=abc#frag",
        ),
        {},
      ),
    );
    const { value, stacktrace } = out.exception.values[0];
    expect(value).toBe("Jbig2Error at <path> (pdf.worker.min-DEtVeC4l.mjs:29)");
    expect(value).not.toMatch(/alice|token|snap\.example/);
    expect(stacktrace?.frames[0].filename).toBe("/assets/pdf.worker.min-DEtVeC4l.mjs");
  });

  it("names the script and line when the browser gave no message", () => {
    const out = asScrubbed(send(workerEvent("", "/assets/pdf.worker.min-x.mjs"), {}));
    expect(out.exception.values[0].value).toBe("Script error (pdf.worker.min-x.mjs:29)");
  });

  it("never lets a query string, fragment or blob id into the title", () => {
    const query = asScrubbed(send(workerEvent("boom", "file:///Users/a/x.js?token=1#f"), {}));
    expect(query.exception.values[0].value).toBe("boom (x.js:29)");
    const blob = asScrubbed(send(workerEvent("boom", "blob:https://h.example/0f8fad5b-d9cb"), {}));
    expect(blob.exception.values[0].value).toBe("boom");
  });

  it("only gives the original (last) exception the message", () => {
    const event = workerEvent("boom", "/assets/w.js");
    event.exception.values.unshift({
      ...event.exception.values[0],
      value: "outer /Users/a/b",
    });
    const values = asScrubbed(send(event, undefined as never)).exception.values;
    expect(values.map((v) => v.value)).toEqual(["Error", "boom (w.js:29)"]);
  });

  it("falls back to the type when there is no message and no frame", () => {
    const event = workerEvent("", "x");
    event.exception.values[0].stacktrace = { frames: [] };
    expect(asScrubbed(send(event, {})).exception.values[0].value).toBe("Error");
  });

  it("does not echo the value of other errors that have no original exception", () => {
    const event = workerEvent("secret /Users/a/b", "/assets/app.js");
    event.exception.values[0].mechanism = { type: "generic", handled: true };
    expect(asScrubbed(send(event, {})).exception.values[0].value).toBe("Error");
  });
});
