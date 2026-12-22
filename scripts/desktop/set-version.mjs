#!/usr/bin/env node
// Sets the desktop app's version: apps/desktop/package.json, tauri.conf.json
// (which names the installers), and Cargo.toml plus its lockfile entry.
//
//   set-version.mjs <version>             a desktop-only release: the fix after
//                                         a pulled one needs a higher number
//   set-version.mjs <version> --at-least  what sync-version.sh runs: keeps a
//                                         desktop version that is already higher,
//                                         because the updater never goes down
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function isHigher(a, b) {
  const [x, y] = [a, b].map((v) => v.split(/[-+]/u)[0].split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

export function setDesktopVersion(root, wanted, { atLeast = false } = {}) {
  const at = (file) => path.join(root, "apps/desktop", file);
  const read = (file) => readFileSync(at(file), "utf8");
  const current = JSON.parse(read("src-tauri/tauri.conf.json")).version;
  const version = atLeast && isHigher(current, wanted) ? current : wanted;
  for (const file of ["package.json", "src-tauri/tauri.conf.json"]) {
    writeFileSync(
      at(file),
      read(file).replace(/^ {2}"version": "[^"]*"/mu, `  "version": "${version}"`),
    );
  }
  // Only the app's own version line, never a dependency's.
  for (const [file, header] of [
    ["src-tauri/Cargo.toml", "[package]"],
    ["src-tauri/Cargo.lock", 'name = "snapotter-desktop"'],
  ]) {
    const lines = read(file).split("\n");
    const start = lines.indexOf(header);
    const line = lines.findIndex((l, i) => i > start && l.startsWith("version = "));
    if (start < 0 || line < 0) throw new Error(`${file} has no version under ${header}`);
    lines[line] = `version = "${version}"`;
    writeFileSync(at(file), lines.join("\n"));
  }
  return version;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [version, flag] = process.argv.slice(2);
  if (!/^\d+\.\d+\.\d+/u.test(version ?? "") || (flag && flag !== "--at-least")) {
    console.error("usage: set-version.mjs <MAJOR.MINOR.PATCH> [--at-least]");
    process.exit(1);
  }
  const set = setDesktopVersion(repo, version, { atLeast: flag === "--at-least" });
  console.log(
    `  Updated apps/desktop (package.json, tauri.conf.json, Cargo.toml, Cargo.lock) -> ${set}`,
  );
}
