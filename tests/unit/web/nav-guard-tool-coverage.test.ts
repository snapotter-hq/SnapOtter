// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONVERSION_PRESETS, TOOLS } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { OWN_STORE_TOOL_IDS, WARN_ONLY_TOOL_IDS } from "@/hooks/use-work-in-flight";

/**
 * Drift guard for the navigation guard's blind spot.
 *
 * useWorkInFlight reads the file store, so every tool that runs through
 * useToolProcessor is covered for free. A tool that bypasses it has to be
 * accounted for by hand: either useWorkInFlight reads its store
 * (OWN_STORE_TOOL_IDS) or warns without offering a download
 * (WARN_ONLY_TOOL_IDS), or it is exempt here with a reason. Anything else is a
 * tool that can throw a result away without warning, which is the failure this
 * whole guard exists to prevent.
 *
 * Tools are mapped to their settings component through tool-registry.tsx, which
 * is the real mapping the app uses. The "<toolId>-settings.tsx" filename
 * convention would be cheaper to follow but it is only a convention: crop,
 * adjust-colors and erase-object are already registered through wrappers, and
 * the conversion presets all share one component.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB_SRC = path.resolve(HERE, "../../../apps/web/src");
const REGISTRY = path.join(WEB_SRC, "lib/tool-registry.tsx");
const registrySource = readFileSync(REGISTRY, "utf8");
const TOOL_PAGE = path.join(WEB_SRC, "pages/tool-page.tsx");
const WORK_IN_FLIGHT = path.join(WEB_SRC, "hooks/use-work-in-flight.ts");
const CLAIM_CONTROLS_TEST = path.join(HERE, "tool-result-claim-controls.test.tsx");

/**
 * Tools that bypass useToolProcessor and still have nothing for the guard to
 * see. Every entry carries the reason, because "it is on the list" is not one.
 */
const EXEMPT: Record<string, string> = {
  "qr-generate":
    "holds typed config, not a result; the image regenerates client-side the moment the page is open",
  "barcode-generate":
    "holds typed config, not a result; the image regenerates client-side the moment the page is open",
  "aspect-ratio-calculator":
    "produces no file: the answer is two numbers that come back from the typed dimensions in one click",
  "watermark-image":
    "hand-rolls its fetch but puts the result in the file store (setProcessedUrl), which the guard already reads",
  compose:
    "hand-rolls its fetch but puts the result in the file store (setProcessedUrl), which the guard already reads",
  stitch:
    "hand-rolls its fetch but puts the result in the file store (setProcessedUrl), which the guard already reads",
  "erase-object":
    "writes its result back onto the file-store entry (updateEntry), which the guard already reads",
  "edit-pdf":
    "produces no file here: it links to the full-screen editor, which keeps its own unsaved-work guard",
  "sign-pdf":
    "writes its result back onto the file-store entry (updateEntry), which the guard already reads",
  "barcode-read":
    "writes the annotated image onto the file-store entry (updateEntryById), which the guard already reads, and claims the entries when the decoded barcodes are copied or exported (#1111)",
  "bulk-rename":
    "downloads its zip the moment the run finishes, so nothing is left on the page to lose",
  info: "produces no file: it reads metadata out of the input, and re-reads it on demand",
  "color-palette":
    "produces no file: it reads colors out of the input, and re-reads them on demand",
  "convert-case":
    "produces no file: it turns pasted text into text that is shown and copied in place",
  "proportion-calculator":
    "produces no file: it turns three typed numbers into one that is shown and copied in place",
  base64: "produces no file: it turns pasted text into text that is shown and copied in place",
  ocr: "writes the extracted text onto the file-store entry (updateEntryById), which the guard already reads, and claims it when copied, downloaded, or auto-saved (#1111)",
  favicon:
    "writes the generated zip onto the file-store entry (updateEntryById), which the guard already reads (#1111)",
  "image-to-pdf":
    "writes the generated PDF or zip onto the file-store entry (updateEntryById), which the guard already reads (#1111)",
};

const FILE_STORE_REPORTING_TOOLS = [
  "watermark-image",
  "compose",
  "stitch",
  "erase-object",
  "sign-pdf",
  "barcode-read",
  "ocr",
  "favicon",
  "image-to-pdf",
] as const;

/** const X = lazy(() => import("@/components/tools/x-settings")... */
function lazyImportSpecs(): Map<string, string> {
  const specs = new Map<string, string>();
  for (const m of registrySource.matchAll(
    /const\s+(\w+)\s*=\s*lazy\(\(\)\s*=>\s*import\("([^"]+)"\)/g,
  )) {
    specs.set(m[1], m[2]);
  }
  return specs;
}

/** ["tool-id", { ..., Settings: SomeSettings }] */
function registryEntries(): Map<string, string> {
  const entries = new Map<string, string>();
  for (const m of registrySource.matchAll(/\[\s*"([a-z0-9-]+)",\s*\{[\s\S]*?Settings:\s*(\w+)/g)) {
    entries.set(m[1], m[2]);
  }

  // The conversion presets are generated from shared metadata, all sharing one
  // component. Read that component off the generator rather than assuming it.
  const preset = registrySource.match(/CONVERSION_PRESETS\.map\([\s\S]*?Settings:\s*(\w+)/);
  if (preset) {
    for (const p of CONVERSION_PRESETS) entries.set(p.id, preset[1]);
  }
  return entries;
}

const IMPORT_SPECS = lazyImportSpecs();
const ENTRIES = registryEntries();

function fileFor(importSpec: string): string | null {
  if (!importSpec.startsWith("@/")) return null;
  return path.join(WEB_SRC, `${importSpec.slice(2)}.tsx`);
}

/**
 * The settings component's source file, or null when the registry names
 * something this parse cannot follow.
 *
 * A component registered directly is one lookup. A wrapper or factory defined
 * inside the registry (CropSettingsWrapper, makeColorSettingsComponent) is
 * followed to the component it renders.
 */
function settingsFileFor(toolId: string): string | null {
  const componentName = ENTRIES.get(toolId);
  if (!componentName) return null;

  const direct = IMPORT_SPECS.get(componentName);
  if (direct) return fileFor(direct);

  const body = registrySource.match(new RegExp(`function\\s+${componentName}\\b[\\s\\S]*?\\n}`));
  const rendered = body?.[0].match(/<([A-Z]\w*)\b/)?.[1];
  const wrapped = rendered ? IMPORT_SPECS.get(rendered) : undefined;
  return wrapped ? fileFor(wrapped) : null;
}

/**
 * Whether the tool's run really goes through useToolProcessor, which is what
 * puts it in the file store where the guard can see it.
 *
 * Evidence of a run, not of an import. passport-photo held the hook for its
 * `error` string alone, hand-rolled both of its fetches, and kept the result in
 * a store of its own: a bare name check called that covered while the guard was
 * silent on a generated passport photo (#1122). processFiles and processBatch
 * are the only two ways anything reaches the store.
 */
function usesToolProcessor(file: string): boolean {
  const source = readFileSync(file, "utf8");
  return /\buseToolProcessor\b/.test(source) && /\bprocess(Files|Batch)\b/.test(source);
}

const COVERED = new Set<string>([...OWN_STORE_TOOL_IDS, ...WARN_ONLY_TOOL_IDS]);
const TOOL_IDS = new Set(TOOLS.map((t) => t.id));

/** Every .ts/.tsx file the web app ships. */
function webSources(dir: string = WEB_SRC): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...webSources(full));
    else if (/\.tsx?$/.test(entry.name)) files.push(full);
  }
  return files;
}

/**
 * Source with its comments removed.
 *
 * A commented-out `// claimToolResult("smart-crop", null)` is not a claim, and
 * counting one turns this whole file green while the tool stays unguarded.
 * Block comments go entirely; line comments only where the line is one, so a
 * url inside a string keeps its `//`.
 *
 * Known miss, accepted: a trailing `foo(); // claimToolResult("split", ...)`
 * survives, because finding it needs a tokenizer that tracks string and regex
 * literals. Every own-store tool also needs a rendered-control case below, and
 * that clicks the control itself, so a call site hidden in a trailing comment
 * cannot pass for a tool that has one.
 */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*(?:\/\/|\*).*$/gm, "");
}

/** The tool ids claimed in these files, read off the call sites themselves. */
function claimedIdsIn(files: string[]): Set<string> {
  const ids = new Set<string>();
  for (const file of files) {
    const source = withoutComments(readFileSync(file, "utf8"));
    for (const m of source.matchAll(/claimToolResult\(\s*"([a-z0-9-]+)"/g)) {
      ids.add(m[1]);
    }
  }
  return ids;
}

/** One registry entry's object literal, bounded by the next entry's opening. */
function entryBodies(): Map<string, string> {
  const bodies = new Map<string, string>();
  const starts = [...registrySource.matchAll(/\[\s*"([a-z0-9-]+)",\s*\{/g)];
  for (let i = 0; i < starts.length; i++) {
    const from = starts[i].index ?? 0;
    const to = i + 1 < starts.length ? (starts[i + 1].index ?? undefined) : undefined;
    bodies.set(starts[i][1], registrySource.slice(from, to));
  }
  return bodies;
}

const ENTRY_BODIES = entryBodies();

/** The results panel the registry pairs with this tool, if it has one. */
function resultsFileFor(toolId: string): string | null {
  const componentName = ENTRY_BODIES.get(toolId)?.match(/ResultsPanel:\s*(\w+)/)?.[1];
  const spec = componentName ? IMPORT_SPECS.get(componentName) : undefined;
  return spec ? fileFor(spec) : null;
}

/**
 * The components this tool actually renders: its settings panel and its results
 * panel. Scoped the way usesToolProcessor is, so a claim written in some
 * unrelated component cannot answer for this tool. That is the realistic
 * copy-paste failure, and an unscoped scan reads it as coverage.
 */
function claimFilesFor(toolId: string): string[] {
  return [settingsFileFor(toolId), resultsFileFor(toolId)].filter((f): f is string => f !== null);
}

/**
 * The per-tool result stores useWorkInFlight reads.
 *
 * Everything it imports from a *-store module except the shared file store and
 * the editor store is one of the stores behind OWN_STORE_TOOL_IDS: the guard
 * reads each to know whether its tool has work to lose. Derived from that
 * import list rather than listed here, so keeping a new own-store tool out of
 * the reset check means editing the hook itself, where the omission is visible.
 */
function ownStoreHooks(): Set<string> {
  const source = withoutComments(readFileSync(WORK_IN_FLIGHT, "utf8"));
  const shared = new Set(["useFileStore", "useEditorStore"]);
  const hooks = new Set<string>();
  for (const m of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@\/stores\/[a-z0-9-]+-store"/g)) {
    for (const name of m[1].split(",")) {
      const hook = name.trim();
      if (/^use[A-Z]\w*Store$/.test(hook) && !shared.has(hook)) hooks.add(hook);
    }
  }
  return hooks;
}

/**
 * The own stores a tool's own panels import. Settings or results panel is
 * enough; a tool that imports the store in both is deduped. An empty list means
 * the tool keeps its result somewhere this test cannot follow, which is itself
 * a failure to report rather than silently count as covered.
 */
function ownStoresFor(toolId: string, hooks: Set<string>): string[] {
  const found = new Set<string>();
  for (const file of claimFilesFor(toolId)) {
    const source = withoutComments(readFileSync(file, "utf8"));
    for (const m of source.matchAll(/\b(use[A-Z]\w*Store)\b/g)) {
      if (hooks.has(m[1])) found.add(m[1]);
    }
  }
  return [...found];
}

const TOOL_PAGE_SOURCE = withoutComments(readFileSync(TOOL_PAGE, "utf8"));

/** The store hooks TOOL_STORE_RESETS calls reset() (or clear()) on. */
function resetStoreHooks(): Set<string> {
  const body =
    TOOL_PAGE_SOURCE.match(/const TOOL_STORE_RESETS[\s\S]*?=\s*\[([\s\S]*?)\];/)?.[1] ?? "";
  const hooks = new Set<string>();
  for (const m of body.matchAll(/\b(use[A-Z]\w*Store)\.getState\(\)\.(?:reset|clear)\(\)/g)) {
    hooks.add(m[1]);
  }
  return hooks;
}

/**
 * One top-level function's source, running to the next top-level function.
 * Bounding on a column-0 closing brace does not work here because the
 * destructured parameter list closes that way too.
 */
function functionSource(name: string): string {
  const start = TOOL_PAGE_SOURCE.search(new RegExp(`function\\s+${name}\\b`));
  if (start === -1) return "";
  const rest = TOOL_PAGE_SOURCE.slice(start + 1);
  const next = rest.search(/\n(?:export\s+)?function\s/);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("navigation guard tool coverage", () => {
  it("maps every tool to a settings component through the registry", () => {
    const unmapped = TOOLS.map((t) => t.id).filter((id) => settingsFileFor(id) === null);

    expect(
      unmapped,
      `These tools have no settings component this test can follow in ${path.relative(process.cwd(), REGISTRY)}. ` +
        "Either the tool is missing a registry entry, or it is registered through a shape the parser does not know.",
    ).toEqual([]);
  });

  it("accounts for every tool that bypasses useToolProcessor", () => {
    const unaccounted: string[] = [];
    for (const tool of TOOLS) {
      const file = settingsFileFor(tool.id);
      if (!file || usesToolProcessor(file)) continue;
      if (COVERED.has(tool.id) || tool.id in EXEMPT) continue;
      unaccounted.push(tool.id);
    }

    expect(
      unaccounted,
      "These tools keep their results outside the file store, so the navigation guard cannot see them. " +
        "Either teach useWorkInFlight to read the tool's store and add it to OWN_STORE_TOOL_IDS, " +
        "or add it to WARN_ONLY_TOOL_IDS if all it can do is warn, " +
        "or add it to EXEMPT here with the reason it has nothing to lose.",
    ).toEqual([]);
  });

  it("guards only real tools", () => {
    const unknown = [...COVERED, ...Object.keys(EXEMPT)].filter((id) => !TOOL_IDS.has(id));

    expect(unknown, "Not tool ids in the shared catalog. Renamed, or removed?").toEqual([]);
  });

  it("gives every exempt tool a reason", () => {
    const empty = Object.entries(EXEMPT)
      .filter(([, reason]) => reason.trim() === "")
      .map(([id]) => id);

    expect(empty, "An exemption without a reason is an undocumented blind spot.").toEqual([]);
  });

  it("keeps the exempt list clear of tools the guard already covers", () => {
    const both = Object.keys(EXEMPT).filter((id) => COVERED.has(id));

    expect(both, "Covered by useWorkInFlight and exempt here. Drop the exemption.").toEqual([]);
  });

  /**
   * The sibling of the coverage check above. Seeing a tool's result is half the
   * job; knowing when the user has taken it is the other half. Without a claim
   * path the guard warns about a file the user already downloaded (#1123), and
   * a dialog that cries wolf is one people learn to dismiss.
   *
   * WARN_ONLY_TOOL_IDS is exempt, which is right for its one member and a gap
   * for any future one. compare claims through the file store (claimSelected),
   * so it has a take-path this scan cannot see. A tool parked there with no
   * file-store claim either would reproduce #1123 with nothing here noticing:
   * check that by hand before adding one.
   */
  it("gives every own-store tool a way to say the result was taken", () => {
    const unclaimable = [...OWN_STORE_TOOL_IDS].filter(
      (id) => !claimedIdsIn(claimFilesFor(id)).has(id),
    );

    expect(
      unclaimable,
      "useWorkInFlight warns about these tools' results and nothing in their own panels ever " +
        'tells it one was taken. Call claimToolResult("<tool-id>", <tool>ResultKey(...)) from a ' +
        "control that hands over the whole result: a download click, a copy that succeeded, the " +
        "zip of everything a run produced. A per-item control calls claimToolResultItem " +
        "instead, which answers for that item alone.",
    ).toEqual([]);
  });

  /**
   * The check above scans source for a claim call. A call in a branch nothing
   * runs, or on a handler no control is wired to, reads exactly the same, so
   * the string can be there while the user has no way to say the result was
   * taken (#1126).
   *
   * The rendered-control suite is the one that proves the wiring: it mounts the
   * panel, clicks the control, and asks the guard what it would say next. Every
   * own-store tool has to have a case there, or the scan above is the only
   * thing standing between a dead claim and a green run.
   */
  it("proves every own-store tool's claim through a rendered control", () => {
    const controls = readFileSync(CLAIM_CONTROLS_TEST, "utf8");
    const unproven = [...OWN_STORE_TOOL_IDS].filter(
      (id) => !controls.includes(`routeFor("${id}")`),
    );

    expect(
      unproven,
      `tool-result-claim-controls.test.tsx has no case for these own-store tools. Add one that ` +
        "renders the panel, clicks the control that hands the result over, and asserts the guard " +
        "goes quiet on the key it reads. The scan above only proves a call site exists; a claim " +
        "nothing can reach still reads as coverage there (#1126).",
    ).toEqual([]);
  });

  /**
   * The other half of owning a store. The guard reads a result out of that
   * store, so ToolPage has to clear it when the page changes tools or unmounts;
   * a store left behind is the next tool's page inheriting the last one's
   * result. #2635 added meme and passport-photo to OWN_STORE_TOOL_IDS with no
   * reset path, and nothing here noticed.
   *
   * Every own-store tool is followed to the store its own panel imports, then
   * the store has to appear in TOOL_STORE_RESETS.
   */
  it("resets every own-store tool's store when ToolPage changes tools or unmounts", () => {
    const hooks = ownStoreHooks();
    const resets = resetStoreHooks();
    const unidentified: string[] = [];
    const unreset: string[] = [];

    for (const id of OWN_STORE_TOOL_IDS) {
      const stores = ownStoresFor(id, hooks);
      if (stores.length === 0) unidentified.push(id);
      for (const store of stores) {
        if (!resets.has(store)) unreset.push(`${id} -> ${store}`);
      }
    }

    expect(
      unidentified,
      "Could not find the store these own-store tools keep their result in. The test follows " +
        "the use*Store their settings or results panel imports, and only counts stores " +
        "useWorkInFlight reads. If the panel moved its state, update useWorkInFlight and the " +
        "panel together.",
    ).toEqual([]);

    expect(
      unreset,
      "These stores hold a result the navigation guard reads, but TOOL_STORE_RESETS in " +
        "apps/web/src/pages/tool-page.tsx never clears them. Add " +
        "<store>.getState().reset() (or clear()) to TOOL_STORE_RESETS. A store added to " +
        "OWN_STORE_TOOL_IDS without its reset path is how #2635 left results behind.",
    ).toEqual([]);
  });

  /**
   * Resetting on only one of the two effects is half a fix. The navigation
   * reset wipes the outgoing tool on the way into the next one; the unmount
   * reset wipes it on the way out of ToolPage entirely.
   */
  it("applies TOOL_STORE_RESETS on both tool navigation and unmount", () => {
    const missing = ["ToolPageStoreReset", "ToolPageUnmountReset"].filter(
      (name) => !functionSource(name).includes("...TOOL_STORE_RESETS"),
    );

    expect(
      missing,
      "These effects no longer spread TOOL_STORE_RESETS, so their half of the reset is gone. " +
        "ToolPageStoreReset covers tool-to-tool navigation; ToolPageUnmountReset covers leaving " +
        "ToolPage. Both have to clear the per-tool stores.",
    ).toEqual([]);
  });

  it("keeps each tool's panels claiming under its own id", () => {
    const crossed = [...OWN_STORE_TOOL_IDS].flatMap((id) =>
      [...claimedIdsIn(claimFilesFor(id))]
        .filter((claimed) => claimed !== id)
        .map((claimed) => `${id} panel claims ${claimed}`),
    );

    expect(
      crossed,
      "A panel claims a result under another tool's id. Copied call site, or a rename that " +
        "missed one: the claim answers for a tool whose page this is not.",
    ).toEqual([]);
  });

  it("claims only for tools the guard reads a store for", () => {
    const ownStore = new Set<string>(OWN_STORE_TOOL_IDS);
    const stray = [...claimedIdsIn(webSources())].filter((id) => !ownStore.has(id));

    expect(
      stray,
      "These claim a result under an id useWorkInFlight has no own-store entry for, so the claim " +
        "answers nothing. A typo, a rename, or a tool that belongs in OWN_STORE_TOOL_IDS.",
    ).toEqual([]);
  });

  it("drops exemptions for tools that have moved onto useToolProcessor", () => {
    const stale = Object.keys(EXEMPT).filter((id) => {
      const file = settingsFileFor(id);
      return file !== null && usesToolProcessor(file);
    });

    expect(
      stale,
      "These run through useToolProcessor now, so the file store covers them and the exemption is noise.",
    ).toEqual([]);
  });

  it("verifies that file-store-reporting tools actually write processedUrl and claim it (#1111)", () => {
    const reportingInExempt = Object.entries(EXEMPT)
      .filter(([, reason]) => /\b(updateEntry(?:ById)?|setProcessedUrl)\b/.test(reason))
      .map(([id]) => id)
      .sort();
    expect(reportingInExempt).toEqual([...FILE_STORE_REPORTING_TOOLS].sort());

    const missingWriteOrClaim: string[] = [];
    for (const id of FILE_STORE_REPORTING_TOOLS) {
      const files = claimFilesFor(id);
      const combined = files.map((f) => withoutComments(readFileSync(f, "utf8"))).join("\n");
      const writesProcessedUrl =
        /\b(updateEntry(?:ById)?|setProcessedUrl)\b/.test(combined) &&
        (/\bprocessedUrl\s*:\s*(?!null\b)/.test(combined) ||
          /\bsetProcessedUrl\(\s*(?!null\b)/.test(combined));
      const claimsEntry = /\b(ResultDownloadLink|markClaimed(?:ById)?|claimSelected)\b/.test(
        combined,
      );
      if (!writesProcessedUrl || !claimsEntry) {
        missingWriteOrClaim.push(id);
      }
    }

    expect(
      missingWriteOrClaim,
      "These tools bypass useToolProcessor and say they report to the file store, " +
        "so their panels must both write processedUrl to the entry and claim it when taken.",
    ).toEqual([]);
  });

  it("gives every imperative download in a tool panel a claim path (#1111)", () => {
    const toolsDir = path.join(WEB_SRC, "components/tools");
    const bulkRenameFile = settingsFileFor("bulk-rename");
    const unclaimedImperative: string[] = [];

    for (const file of webSources(toolsDir)) {
      if (file === bulkRenameFile) continue;
      const source = withoutComments(readFileSync(file, "utf8"));
      if (!/createElement\(\s*"a"\s*\)/.test(source)) continue;
      const claims = /\b(claimToolResult(?:Item)?|markClaimed(?:ById)?|claimSelected)\b/.test(
        source,
      );
      if (!claims) {
        unclaimedImperative.push(path.relative(WEB_SRC, file));
      }
    }

    expect(
      unclaimedImperative,
      "These tool panels trigger a download via document.createElement('a') without claiming " +
        "the result in useFileStore or useToolResultClaims, so the guard keeps warning after download.",
    ).toEqual([]);
  });
});
