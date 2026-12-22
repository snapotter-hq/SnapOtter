// @vitest-environment jsdom

// The desktop shell and the web UI ship separately: the UI is inside the
// pinned runtime, the open-files bridge inside the shell. These run the real
// bridge against the real drop handlers, once as the current UI and once as a
// runtime from before the UI marked its drops (2.4.0-r1).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ui = vi.hoisted(() => ({ marksDrops: true, limitMb: 0 }));

vi.mock("@/lib/drop-result", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/drop-result")>();
  return {
    ...actual,
    signalDropResult: (...args: Parameters<typeof actual.signalDropResult>) => {
      if (ui.marksDrops) actual.signalDropResult(...args);
    },
  };
});
vi.mock("@/hooks/use-upload-limit", () => ({ useUploadLimitMb: () => ui.limitMb }));

import { Dropzone } from "@/components/common/dropzone";
import { HomeFileDropzone } from "@/components/home/home-file-dropzone";

const read = (file: string) => readFileSync(join(__dirname, "../../..", file), "utf8");
const bridgeJs = read("apps/desktop/src-tauri/src/js/open-files-bridge.js");
const indexHead = new DOMParser().parseFromString(read("apps/web/index.html"), "text/html").head;

class FakeDataTransfer {
  files: File[] = [];
  items = { add: (file: File) => this.files.push(file) };
  get types() {
    return this.files.length ? ["Files"] : [];
  }
}

/** A tool page shows its dropzone only while it has no files. */
function EmptyToolPage({ onFiles, ...props }: ComponentProps<typeof Dropzone>) {
  const [empty, setEmpty] = useState(true);
  return empty ? (
    <Dropzone
      {...props}
      onFiles={(files) => {
        onFiles?.(files);
        setEmpty(false);
      }}
    />
  ) : null;
}

function loadPageAs(generation: "current" | "r1") {
  ui.marksDrops = generation === "current";
  document.head.innerHTML = "";
  if (generation === "current") {
    for (const meta of indexHead.querySelectorAll("meta[name]")) {
      document.head.append(document.importNode(meta, true));
    }
  }
}

async function openFile(name: string, type: string) {
  return openFiles({ [name]: new Response("bytes", { headers: { "content-type": type } }) });
}

async function openFiles(downloads: Record<string, Response>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => downloads[url.split("/").pop() ?? ""]),
  );
  const drops = vi.fn();
  document.addEventListener("drop", drops, true);
  const run = new Function(`return (${bridgeJs.trim().replace(/;$/, "")});`)();
  await act(async () => {
    run(
      Object.keys(downloads).map((name) => ({ jobId: "job-1", name })),
      "Couldn't open the file",
      "open-test",
    );
    await vi.waitFor(() => expect(window.location.hash).not.toBe(""));
  });
  document.removeEventListener("drop", drops, true);
  return {
    drops: drops.mock.calls.length,
    outcome: window.location.hash,
    error: document.getElementById("snapotter-open-error")?.textContent ?? null,
  };
}

const ACCEPTED_ONCE = { drops: 1, outcome: "#open-test-ok", error: null };

beforeEach(() => {
  ui.limitMb = 0;
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("DataTransfer", FakeDataTransfer);
  // Retries run back to back, so a bridge that never settles fails at once.
  const realSetTimeout = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", (fn: () => void, ms = 0, ...rest: unknown[]) =>
    realSetTimeout(fn, ms === 100 ? 0 : ms, ...rest),
  );
});
afterEach(() => {
  cleanup();
  document.getElementById("snapotter-open-error")?.remove();
  document.head.innerHTML = "";
  vi.unstubAllGlobals();
});

describe.each(["current", "r1"] as const)("an opened file in the %s web UI", (generation) => {
  it("is added to a tool page exactly once", async () => {
    loadPageAs(generation);
    const onFiles = vi.fn();
    render(<EmptyToolPage onFiles={onFiles} />);
    expect(await openFile("photo.png", "image/png")).toEqual(ACCEPTED_ONCE);
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0][0].map((f: File) => f.name)).toEqual(["photo.png"]);
  });

  it("is added to the home page exactly once", async () => {
    loadPageAs(generation);
    const { container } = render(
      <MemoryRouter>
        <HomeFileDropzone />
      </MemoryRouter>,
    );
    expect(await openFile("photo.png", "image/png")).toEqual(ACCEPTED_ONCE);
    expect(container.textContent?.match(/photo\.png/g)).toHaveLength(1);
  });

  it("is reported as opened when the home page turns down another file of the set", async () => {
    loadPageAs(generation);
    ui.limitMb = 1;
    const { getAllByTestId, getByRole, queryAllByRole } = render(
      <MemoryRouter>
        <HomeFileDropzone />
      </MemoryRouter>,
    );
    const outcome = await openFiles({
      "photo.png": new Response("bytes"),
      "huge.csv": new Response(new Uint8Array(1024 * 1024 + 1)),
    });
    expect(outcome).toEqual(ACCEPTED_ONCE);
    expect(getAllByTestId("home-dropzone")).toHaveLength(1);
    expect(queryAllByRole("button", { name: /photo\.png/ })).toHaveLength(1);
    expect(queryAllByRole("button", { name: /huge\.csv/ })).toHaveLength(0);
    // The page says itself which file it left out.
    expect(getByRole("alert").textContent).toContain("huge.csv");
  });

  it("is reported as an error when the home page turns down the whole set", async () => {
    loadPageAs(generation);
    ui.limitMb = 1;
    render(
      <MemoryRouter>
        <HomeFileDropzone />
      </MemoryRouter>,
    );
    const outcome = await openFiles({
      "huge.csv": new Response(new Uint8Array(1024 * 1024 + 1)),
    });
    expect(outcome).toMatchObject({ outcome: "#open-test-error", error: "Couldn't open the file" });
    expect(outcome.drops).toBeLessThanOrEqual(5);
  });
});

describe("a file the page turns down", () => {
  it("shows the error in the current web UI and is not dropped again", async () => {
    loadPageAs("current");
    const onFiles = vi.fn();
    render(
      <EmptyToolPage onFiles={onFiles} fileFilter={(file) => file.type.startsWith("image/")} />,
    );
    expect(await openFile("notes.pdf", "application/pdf")).toEqual({
      drops: 1,
      outcome: "#open-test-error",
      error: "Couldn't open the file",
    });
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("is not reported as opened when a handler of the current web UI forgets to mark it", async () => {
    loadPageAs("current");
    ui.marksDrops = false;
    render(
      <EmptyToolPage onFiles={vi.fn()} fileFilter={(file) => file.type.startsWith("image/")} />,
    );
    expect(await openFile("notes.pdf", "application/pdf")).toMatchObject({
      outcome: "#open-test-error",
      error: "Couldn't open the file",
    });
  });
});
