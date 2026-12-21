#!/usr/bin/env node
// Compares two HKCU\Software\Classes snapshots from ps/registry-classes.ps1.
// Modes:
//   defaults  the per-user default handler and effective HKCR default match
//             the pre-install baseline for every extension key
//   openwith  every configured file association is offered through
//             OpenWithProgids (with its class key) instead of the default,
//             and no Tauri _backup value is left behind
//   baseline  the full extension tree, top-level class names and effective
//             defaults equal the pre-install snapshot, with no installer state
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../../..");
const [mode, beforeFile, afterFile] = process.argv.slice(2);
if (!mode || !beforeFile || !afterFile) {
  console.error("usage: registry-check.mjs defaults|openwith|baseline <before> <after>");
  process.exit(2);
}
const readJson = (file) => JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/u, ""));
const before = readJson(beforeFile);
const after = readJson(afterFile);
const conf = JSON.parse(
  readFileSync(path.join(REPO, "apps/desktop/src-tauri/tauri.conf.json"), "utf8"),
);
const associations = Array.isArray(conf.bundle?.fileAssociations)
  ? conf.bundle.fileAssociations
  : [];
const expected = associations.flatMap((a) => {
  const exts = Array.isArray(a.ext) ? a.ext : [];
  const name = typeof a.name === "string" ? a.name.trim() : "";
  return exts.map((raw) => {
    const ext = String(raw).replace(/^\./u, "").toLowerCase();
    return { ext, progid: name || ext };
  });
});

const failures = [];
const fail = (message) => failures.push(message);
const canon = (value) => {
  if (Array.isArray(value)) return value.map(canon);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canon(value[key]);
    return out;
  }
  return value;
};
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const extDefault = (tree) => {
  if (!tree?.values || !Object.hasOwn(tree.values, "")) return null;
  return tree.values[""];
};

if (mode === "defaults") {
  const names = new Set([...Object.keys(before.exts), ...Object.keys(after.exts)]);
  for (const name of [...names].sort()) {
    const want = extDefault(before.exts[name]);
    const got = extDefault(after.exts[name]);
    if (!same(want, got)) {
      fail(`${name} default changed: ${JSON.stringify(want)} -> ${JSON.stringify(got)}`);
    }
  }
  if (!same(before.merged, after.merged)) {
    for (const ext of new Set([...Object.keys(before.merged), ...Object.keys(after.merged)])) {
      if (before.merged[ext] !== after.merged[ext]) {
        fail(
          `effective default for .${ext} changed: ${JSON.stringify(before.merged[ext])} -> ${JSON.stringify(after.merged[ext])}`,
        );
      }
    }
  }
  if (failures.length === 0) {
    console.log(
      `note registry: ${names.size} extension defaults and ${expected.length} effective handlers unchanged`,
    );
  }
} else if (mode === "openwith") {
  if (expected.length === 0) {
    console.log("note registry: no file associations configured in tauri.conf.json");
  }
  for (const { ext, progid } of expected) {
    const tree = after.exts[`.${ext}`];
    if (!tree) {
      fail(`.${ext} key is missing`);
      continue;
    }
    const owp = tree.subkeys?.OpenWithProgids;
    if (!owp || !Object.hasOwn(owp.values ?? {}, progid)) {
      fail(`.${ext} has no OpenWithProgids value for ${JSON.stringify(progid)}`);
    }
    if (!after.classes.includes(progid)) {
      fail(`class key ${JSON.stringify(progid)} for .${ext} is missing`);
    }
    for (const valueName of Object.keys(tree.values ?? {})) {
      if (valueName.endsWith("_backup")) {
        fail(`.${ext} still has backup value ${JSON.stringify(valueName)}`);
      }
    }
    if (same(extDefault(tree), { kind: "String", value: progid })) {
      fail(`.${ext} still defaults to ${JSON.stringify(progid)}`);
    }
  }
  if (failures.length === 0 && expected.length > 0) {
    console.log(`note registry: ${expected.length} extensions offered through OpenWithProgids`);
  }
} else if (mode === "baseline") {
  if (!same(before.exts, after.exts)) {
    const names = new Set([...Object.keys(before.exts), ...Object.keys(after.exts)]);
    let shown = 0;
    for (const name of [...names].sort()) {
      if (!same(before.exts[name], after.exts[name])) {
        if (shown < 8) {
          fail(
            `${name} differs from baseline: ${JSON.stringify(before.exts[name])} -> ${JSON.stringify(after.exts[name])}`,
          );
        }
        shown += 1;
      }
    }
    if (shown > 8) fail(`... and ${shown - 8} more extension keys differ from baseline`);
  }
  if (!same(before.classes, after.classes)) {
    const beforeSet = new Set(before.classes);
    const afterSet = new Set(after.classes);
    const added = after.classes.filter((name) => !beforeSet.has(name));
    const removed = before.classes.filter((name) => !afterSet.has(name));
    if (added.length > 0) fail(`class keys left behind: ${added.slice(0, 8).join(", ")}`);
    if (removed.length > 0) fail(`class keys missing: ${removed.slice(0, 8).join(", ")}`);
  }
  if (!same(before.merged, after.merged)) {
    fail("effective default handlers differ from baseline");
  }
  if (after.installer_assoc_key) {
    fail("installer file association state key is left behind");
  }
  if (failures.length === 0) {
    console.log(
      `note registry: ${Object.keys(before.exts).length} extension keys and ${before.classes.length} class keys match baseline`,
    );
  }
} else {
  console.error(`unknown mode ${mode}`);
  process.exit(2);
}

for (const message of failures.slice(0, 20)) console.log(`registry-check: ${message}`);
if (failures.length > 20)
  console.log(`registry-check: ... and ${failures.length - 20} more failures`);
process.exit(failures.length === 0 ? 0 : 1);
