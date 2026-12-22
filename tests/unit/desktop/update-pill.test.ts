// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const src = join(__dirname, "../../../apps/desktop/src-tauri/src");
const source = readFileSync(join(src, "js/update-pill.js"), "utf8").trim().replace(/;$/u, "");

const offered = {
  kind: "offered",
  title: "Update available",
  detail: "Download size: 96 MB.",
  progress: null as number | "busy" | null,
  primary: "Update to 2.5.0" as string | null,
  later: "Later" as string | null,
  label: "Update available",
  lang: "en",
  dir: "ltr",
  theme: "page",
};
const downloading = {
  ...offered,
  kind: "downloading",
  title: "Downloading Update…",
  detail: "12 MB of 96 MB",
  progress: 0.125,
  primary: null,
};

let systemDark = false;
let systemListeners: (() => void)[] = [];
const assign = vi.fn();
const frames: (() => void)[] = [];

/** Runs the script the way the shell's eval does, with a fake location. */
function render(card: typeof offered | null) {
  const win = new Proxy(window, {
    get(target, key) {
      if (key === "location") return { assign };
      const value = Reflect.get(target, key);
      // A bound class has no prototype, and the script needs this one's.
      if (key === "BeforeUnloadEvent") return value;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  new Function("window", `return (${source});`)(win)(card);
  for (const f of frames.splice(0)) f();
}

const host = () => document.getElementById("snapotter-update");
const q = (selector: string) => host()?.shadowRoot?.querySelector<HTMLElement>(selector) ?? null;
const must = (selector: string) => {
  const el = q(selector);
  if (!el) throw new Error(`no ${selector}`);
  return el;
};
const button = (action: string) => must(`[data-action="${action}"]`) as HTMLButtonElement;

beforeEach(() => {
  vi.useFakeTimers();
  systemDark = false;
  systemListeners = [];
  assign.mockReset();
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => frames.push(f));
  vi.stubGlobal(
    "CSSStyleSheet",
    class {
      replaceSync() {}
    },
  );
  window.matchMedia = (() => ({
    get matches() {
      return systemDark;
    },
    addEventListener: (_: string, f: () => void) => systemListeners.push(f),
    removeEventListener: (_: string, f: () => void) => {
      systemListeners = systemListeners.filter((l) => l !== f);
    },
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  render(null);
  vi.runAllTimers();
  document.documentElement.className = "";
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the update card", () => {
  it("shows the offer with its two buttons and nothing running", () => {
    render(offered);
    expect(must(".title").textContent).toBe("Update available");
    expect(must(".detail").textContent).toBe("Download size: 96 MB.");
    expect(button("primary").textContent).toBe("Update to 2.5.0");
    expect(button("later").textContent).toBe("Later");
    expect(must(".bar").hidden).toBe(true);
    expect(host()?.dataset.kind).toBe("offered");
  });

  it("sits outside the page's own tree and takes no focus when it appears", () => {
    document.body.innerHTML = "<input id=work>";
    const work = document.getElementById("work") as HTMLInputElement;
    work.focus();
    render(offered);
    expect(host()?.parentElement).toBe(document.documentElement);
    expect(document.activeElement).toBe(work);
  });

  it("signals each button with one fixed address that carries nothing", () => {
    render(offered);
    button("primary").click();
    expect(assign.mock.calls).toEqual([["https://update.snapotter.invalid/primary"]]);
    render(offered);
    button("later").click();
    expect(assign.mock.calls[1]).toEqual(["https://update.snapotter.invalid/later"]);
    const rust = readFileSync(join(src, "update_pill.rs"), "utf8");
    for (const [url] of assign.mock.calls) expect(rust).toContain(`"${url}"`);
  });

  it("takes one press per card until the shell answers", () => {
    render(offered);
    button("primary").click();
    button("primary").click();
    button("later").click();
    expect(assign).toHaveBeenCalledTimes(1);
    render(offered);
    expect(button("primary").disabled).toBe(false);
  });

  it("keeps the page's unsaved-work prompt out of its own signal only", () => {
    class Leaving extends Event {
      #value = "";
      get returnValue() {
        return this.#value as never;
      }
      set returnValue(value: string) {
        this.#value = value;
      }
    }
    vi.stubGlobal("BeforeUnloadEvent", Leaving);
    // Chromium runs the page's guard before any listener added later, even a
    // capturing one. Only a capturing guard gets that order in jsdom.
    const guard = (e: Event) => {
      e.preventDefault();
      (e as BeforeUnloadEvent).returnValue = "unsaved";
    };
    window.addEventListener("beforeunload", guard, true);
    const asks = () => {
      const e = new Leaving("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented || Boolean(e.returnValue);
    };
    expect(asks()).toBe(true);
    render(offered);
    button("primary").click();
    expect(asks()).toBe(false);
    vi.advanceTimersByTime(500);
    expect(asks()).toBe(true);
    window.removeEventListener("beforeunload", guard, true);
  });

  it("reports progress as a progress bar, outside the live region", () => {
    render(offered);
    render(downloading);
    const bar = must(".bar");
    expect(bar.hidden).toBe(false);
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("13");
    expect(bar.getAttribute("aria-label")).toBe("Downloading Update…");
    expect(must(".amount").textContent).toBe("12 MB of 96 MB");
    expect(must('[role="status"]').textContent).toBe("Downloading Update…");
    expect(button("primary").hidden).toBe(true);
    expect(button("later").hidden).toBe(false);
    render({ ...downloading, kind: "installing", later: null });
    expect(must(".actions").hidden).toBe(true);
  });

  it("does not touch the live region while only the amount changes", () => {
    render(offered);
    render(downloading);
    const node = must(".title").firstChild;
    render({ ...downloading, detail: "40 MB of 96 MB", progress: 0.42 });
    expect(must(".title").firstChild).toBe(node);
    expect(must(".amount").textContent).toBe("40 MB of 96 MB");
  });

  it("shows a bar with no figure when the size is unknown", () => {
    render({ ...downloading, progress: "busy" });
    expect(must(".bar").classList.contains("busy")).toBe(true);
    expect(must(".bar").hasAttribute("aria-valuenow")).toBe(false);
    render({ ...downloading, progress: 7 });
    expect(must(".bar").getAttribute("aria-valuenow")).toBe("100");
  });

  it("announces the first card after its live region is in the page", () => {
    new Function("window", `return (${source});`)(window)(offered);
    expect(must('[role="status"]').textContent).toBe("");
    for (const f of frames.splice(0)) f();
    expect(must('[role="status"]').textContent).toContain("Update available");
  });

  it("keeps the reader's place when the pressed button goes away", () => {
    render(offered);
    button("primary").focus();
    button("primary").click();
    // Before the button is disabled: webviews drop the focus of one that is.
    expect(host()?.shadowRoot?.activeElement).toBe(must(".card"));
    render(downloading);
    expect(host()?.shadowRoot?.activeElement).toBe(must(".card"));
  });

  it("follows the web app's own dark switch, live", async () => {
    render(offered);
    expect(must(".card").classList.contains("dark")).toBe(false);
    document.documentElement.classList.add("dark");
    await vi.waitFor(() => expect(must(".card").classList.contains("dark")).toBe(true));
  });

  it("follows the system on the setup page, live, and stops when removed", () => {
    render({ ...offered, theme: "system" });
    expect(must(".card").classList.contains("dark")).toBe(false);
    systemDark = true;
    for (const l of systemListeners) l();
    expect(must(".card").classList.contains("dark")).toBe(true);
    render(null);
    expect(host()).toBeNull();
    expect(systemListeners).toEqual([]);
  });

  it("carries the language and direction of the strings, not of the page", () => {
    render({ ...offered, lang: "ar", dir: "rtl", label: "يتوفر تحديث" });
    const box = must(".card");
    expect([box.lang, box.dir, box.getAttribute("aria-label")]).toEqual([
      "ar",
      "rtl",
      "يتوفر تحديث",
    ]);
    // Physical sides would not mirror.
    expect(source).not.toMatch(
      /\b(?:margin|padding|border)-(?:left|right)\b|text-align: (?:left|right)/u,
    );
  });

  it("treats every string as text", () => {
    render({ ...offered, title: "<img src=x onerror=alert(1)>" });
    expect(must(".title").children.length).toBe(0);
    expect(source).not.toContain("innerHTML");
  });

  it("redraws in place and never stacks", () => {
    render(offered);
    const first = host();
    render(downloading);
    expect(host()).toBe(first);
    expect(document.querySelectorAll("#snapotter-update").length).toBe(1);
  });
});
