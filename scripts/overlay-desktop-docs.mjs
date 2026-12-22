#!/usr/bin/env node
// Adds the desktop guide pages from a main commit to a checked-out release tag.
//
//   node scripts/overlay-desktop-docs.mjs --source <commit> [--root <checkout>]
//
// The docs site deploys from the latest release tag so that container settings
// never go live before the image that supports them (#1034). The desktop apps
// ship on their own schedule, so their pages can be due before any tag has them
// (#6715). This copies those pages and their sidebar entries, then fails if the
// checkout differs from the tag in any other way.
//
// DESKTOP_RELEASED on the source commit is the switch. While it is false, or the
// file does not exist, the checkout is left untouched.

import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SWITCH_FILE = "apps/landing/src/lib/desktop-release.ts";
const THEME = "apps/docs/.vitepress";
const CONFIG = `${THEME}/config.mts`;
const UI = `${THEME}/i18n/ui.mjs`;
const OVERRIDES = `${THEME}/i18n/overrides.mjs`;

const PAGE = /^apps\/docs\/(?:([a-z]{2}(?:-[A-Z]{2})?)\/)?guide\/(desktop-[a-z0-9-]+)\.md$/;

// The only lines the overlay may add to each file, in the form Biome prints
// them. Values are plain string literals, so a match can't carry code.
const SIDEBAR_LINK = /^ {10}\{ text: "([^"\\]+)", link: "\/guide\/(desktop-[a-z0-9-]+)" \},$/;
const SIDEBAR_KEY = /^ {2}"([^"\\]+)": "(sidebar\.guide\.desktop[A-Za-z0-9]+)",$/;
const UI_LABEL = /^ {2}"(sidebar\.guide\.desktop[A-Za-z0-9]+)": "[^"\\]+",$/;
const OVERRIDE_LABEL = /^ {4}"(sidebar\.guide\.desktop[A-Za-z0-9]+)": "[^"\\]+",$/;
const ALLOWED_LINES = {
  [CONFIG]: [SIDEBAR_LINK, SIDEBAR_KEY],
  [UI]: [UI_LABEL],
  [OVERRIDES]: [OVERRIDE_LABEL],
};
const MENTIONS_DESKTOP = /\/guide\/desktop-|sidebar\.guide\.desktop/;

// The entries go right after Deployment's, which is where main has them.
const ANCHOR_LINK = /^ {10}\{ text: "[^"]+", link: "\/guide\/deployment" \},$/;
const ANCHOR_KEY = /^ {2}Deployment: "sidebar\.guide\.deployment",$/;
const ANCHOR_LABEL = /^ {2,4}"sidebar\.guide\.deployment": /;
const LOCALE_OPEN = /^ {2}"?([a-z]{2}(?:-[A-Z]{2})?)"?: \{$/;

function git(root, ...args) {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
}

function listFiles(root, commit, ...paths) {
  return git(root, "ls-tree", "-r", "-z", "--name-only", commit, "--", ...paths)
    .split("\0")
    .filter(Boolean);
}

function desktopPages(root, commit) {
  return listFiles(root, commit, "apps/docs").filter((file) => PAGE.test(file));
}

export function isDesktopReleased(root, commit) {
  if (listFiles(root, commit, SWITCH_FILE).length === 0) return false;
  const text = git(root, "show", `${commit}:${SWITCH_FILE}`);
  const values = [
    ...text.matchAll(/^export const DESKTOP_RELEASED(?:: boolean)? = (true|false);$/gm),
  ];
  if (values.length !== 1) {
    throw new Error(`Can't read DESKTOP_RELEASED from ${SWITCH_FILE} at ${commit}`);
  }
  return values[0][1] === "true";
}

// Refuses a desktop entry it can't recognise, so a reformatted main fails the
// job instead of publishing pages with entries missing.
function pickLines(text, file) {
  return text.split("\n").filter((line) => {
    if (!MENTIONS_DESKTOP.test(line)) return false;
    if (!ALLOWED_LINES[file].some((pattern) => pattern.test(line))) {
      throw new Error(`Unrecognised desktop entry in ${file}: ${line.trim()}`);
    }
    return true;
  });
}

function insertAfter(text, anchor, added, file) {
  const lines = text.split("\n");
  const hits = lines.flatMap((line, index) => (anchor.test(line) ? [index] : []));
  if (hits.length !== 1) {
    throw new Error(`Expected one line matching ${anchor} in ${file}, found ${hits.length}`);
  }
  lines.splice(hits[0] + 1, 0, ...added);
  return lines.join("\n");
}

// Splits overrides.mjs into its top-level locale blocks. Text before the first
// locale is keyed "".
function localeBlocks(text) {
  const blocks = new Map([["", []]]);
  let current = "";
  for (const line of text.split("\n")) {
    const open = LOCALE_OPEN.exec(line);
    if (open) {
      current = open[1];
      blocks.set(current, []);
    }
    blocks.get(current).push(line);
  }
  return new Map([...blocks].map(([code, lines]) => [code, lines.join("\n")]));
}

function assertSame(actual, expected, what) {
  const a = [...new Set(actual)].sort().join(", ");
  const b = [...new Set(expected)].sort().join(", ");
  if (a !== b || actual.length !== expected.length) {
    throw new Error(`${what}: expected [${b}], found [${a}]`);
  }
}

/**
 * Throws unless every difference between the checkout and its commit is a new
 * desktop page or a desktop sidebar entry.
 */
export function assertOnlyDesktopChanges(root) {
  const status = git(root, "status", "--porcelain", "-z", "--no-renames", "--untracked-files=all")
    .split("\0")
    .filter(Boolean)
    .map((entry) => ({ state: entry.slice(0, 2), file: entry.slice(3) }));

  for (const { state, file } of status) {
    const allowed = PAGE.test(file)
      ? state === "??"
      : Object.hasOwn(ALLOWED_LINES, file) && state === " M";
    if (!allowed) throw new Error(`The overlay may not touch ${file} (${state.trim()})`);
  }

  for (const [file, patterns] of Object.entries(ALLOWED_LINES)) {
    const diff = git(root, "diff", "--no-ext-diff", "--no-color", "-U0", "HEAD", "--", file);
    const lines = diff.split("\n");
    const firstHunk = lines.findIndex((line) => line.startsWith("@@"));
    for (const line of firstHunk === -1 ? [] : lines.slice(firstHunk)) {
      if (line === "" || line.startsWith("@@")) continue;
      if (!line.startsWith("+") || !patterns.some((pattern) => pattern.test(line.slice(1)))) {
        throw new Error(`The overlay may not make this change in ${file}: ${line}`);
      }
    }
  }
}

/** Returns "off", "in-tag" or "applied". */
export function overlayDesktopDocs({ root, source }) {
  if (!isDesktopReleased(root, source)) return "off";

  // Such a tag already has its own matching sidebar and pages. Mixing main's
  // version in would only make the docs disagree with the release again.
  if (desktopPages(root, "HEAD").length > 0) return "in-tag";

  if (git(root, "status", "--porcelain").trim() !== "") {
    throw new Error("The checkout has uncommitted changes, so the overlay can't be verified");
  }

  // A locale added to main after the tag has no site to put its pages in.
  const tagFiles = new Set(listFiles(root, "HEAD", "apps/docs"));
  const guideOf = (locale) => `apps/docs/${locale ? `${locale}/` : ""}guide/deployment.md`;
  const sourcePages = desktopPages(root, source);
  const slugs = [
    ...new Set(sourcePages.filter((f) => !PAGE.exec(f)[1]).map((f) => PAGE.exec(f)[2])),
  ];
  if (slugs.length === 0) {
    throw new Error(`DESKTOP_RELEASED is true but ${source} has no desktop guide pages`);
  }
  const locales = [...tagFiles]
    .map((file) => /^apps\/docs\/(?:([a-z]{2}(?:-[A-Z]{2})?)\/)?guide\/deployment\.md$/.exec(file))
    .filter(Boolean)
    .map((match) => match[1] ?? "");
  const pages = sourcePages.filter((file) => tagFiles.has(guideOf(PAGE.exec(file)[1])));
  // Every locale gets the same sidebar, so a missing translation is a dead link.
  assertSame(
    pages,
    locales.flatMap((l) => slugs.map((s) => `apps/docs/${l ? `${l}/` : ""}guide/${s}.md`)),
    "Desktop guide pages",
  );

  const read = (file) => readFileSync(join(root, file), "utf8");
  const fromSource = (file) => git(root, "show", `${source}:${file}`);

  const configLines = pickLines(fromSource(CONFIG), CONFIG);
  const links = configLines.filter((line) => SIDEBAR_LINK.test(line));
  const keys = configLines.filter((line) => SIDEBAR_KEY.test(line));
  const labels = pickLines(fromSource(UI), UI);
  assertSame(
    links.map((line) => SIDEBAR_LINK.exec(line)[2]),
    slugs,
    "Sidebar links",
  );
  assertSame(
    keys.map((line) => SIDEBAR_KEY.exec(line)[1]),
    links.map((line) => SIDEBAR_LINK.exec(line)[1]),
    "Translated sidebar titles",
  );
  const keyNames = keys.map((line) => SIDEBAR_KEY.exec(line)[2]);
  assertSame(
    labels.map((line) => UI_LABEL.exec(line)[1]),
    keyNames,
    "English sidebar labels",
  );

  const sourceBlocks = localeBlocks(fromSource(OVERRIDES));
  const overrides = [...localeBlocks(read(OVERRIDES))].map(([code, block]) => {
    if (code === "") return block;
    const added = pickLines(sourceBlocks.get(code) ?? "", OVERRIDES);
    assertSame(
      added.map((line) => OVERRIDE_LABEL.exec(line)[1]),
      keyNames,
      `Sidebar labels for ${code}`,
    );
    return insertAfter(block, ANCHOR_LABEL, added, `${OVERRIDES} (${code})`);
  });

  const withLinks = insertAfter(read(CONFIG), ANCHOR_LINK, links, CONFIG);
  const outputs = new Map([
    [CONFIG, insertAfter(withLinks, ANCHOR_KEY, keys, CONFIG)],
    [UI, insertAfter(read(UI), ANCHOR_LABEL, labels, UI)],
    [OVERRIDES, overrides.join("\n")],
    ...pages.map((file) => [file, fromSource(file)]),
  ]);
  for (const [file, text] of outputs) writeFileSync(join(root, file), text);

  assertOnlyDesktopChanges(root);
  return "applied";
}

const MESSAGES = {
  off: "Desktop docs overlay skipped: DESKTOP_RELEASED is not true on the source commit",
  "in-tag": "Desktop docs overlay skipped: this release tag already has the desktop guides",
  applied: "Desktop docs overlay applied: the desktop guides and their sidebar entries only",
};

function main(argv) {
  const option = (name) => {
    const index = argv.indexOf(name);
    return index === -1 ? undefined : argv[index + 1];
  };
  const source = option("--source");
  if (!/^[a-f0-9]{40}$/.test(source ?? "")) throw new Error("--source must be a full commit SHA");
  const root = resolve(option("--root") ?? ".");
  console.log(MESSAGES[overlayDesktopDocs({ root, source })]);
}

// realpath, because a symlinked path here would skip main() and exit 0.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
