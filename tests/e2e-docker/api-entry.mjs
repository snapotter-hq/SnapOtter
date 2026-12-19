import { readFileSync } from "node:fs";

const SAFE_ENTRY = /^[A-Za-z0-9_./-]+$/;

function checkedEntry(entry) {
  if (!entry || !SAFE_ENTRY.test(entry)) {
    throw new Error(`unexpected API entry in the snapotter s6 run script: ${entry ?? ""}`);
  }
  return entry;
}

function execLine(runScript) {
  const line = runScript.split("\n").find((candidate) => /^\s*exec\s/.test(candidate));
  if (!line) throw new Error("no exec line in the snapotter s6 run script");
  // Drop a trailing shell comment, then reject chained or redirected commands
  // instead of mistaking their last token for the entry file.
  const command = line
    .trim()
    .replace(/(^|\s)#.*$/, "")
    .replace(/\s+$/, "");
  if (/[;&|`<>]|\$\(/.test(command)) {
    throw new Error("unsupported shell syntax in the snapotter s6 run script exec line");
  }
  return command;
}

// The production API starts from the s6 run script's exec line, and the embedded
// lifecycle test finds the process by the same entry file. Parsing the script
// keeps the test from matching a stale tsx path when the start command changes
// (#6554).
export function parseApiEntry(runScript) {
  // Preload flags come before the entry, so the entry is the last argument.
  return checkedEntry(execLine(runScript).split(/\s+/).at(-1));
}

export function readApiEntry(runScriptPath) {
  return parseApiEntry(readFileSync(runScriptPath, "utf8"));
}

export function apiProcessLookupCommand(entry) {
  return `ps -eo pid=,comm=,args= | awk '$2 == "node" && index($0, "${checkedEntry(entry)}") {print $1; exit}'`;
}
