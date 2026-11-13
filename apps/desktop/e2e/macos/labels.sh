#!/usr/bin/env bash
# Writes the English labels the macOS acceptance run presses, read from en.ts,
# as shell assignments run-acceptance.sh sources. Run it where the repo has
# Node 22+ (this Mac) and copy the file to a Mac without Node (mac_air).
#   labels.sh <repo> <out file>
set -euo pipefail
# shellcheck disable=SC2016 # the script is JavaScript, for node
node --experimental-strip-types --input-type=module -e '
const { en } = await import(process.argv[1]);
const keys = {
  LABEL_ANALYTICS: ["desktop", "setup", "analytics"],
  LABEL_START: ["desktop", "setup", "start"],
  LABEL_SEARCH: ["homePage", "searchPlaceholder"],
  LABEL_UPLOAD: ["common", "upload"],
  LABEL_DOWNLOAD: ["common", "download"],
  LABEL_TOOL: ["tools", "strip-metadata", "name"],
  LABEL_SUBMIT: ["toolSettings", "strip-metadata", "submit"],
  LABEL_ZIP: ["toolPage", "downloadAllZip"],
  LABEL_CLEAR: ["toolPage", "clearAll"],
};
for (const [name, path] of Object.entries(keys)) {
  const value = path.reduce((o, k) => o?.[k], en);
  if (typeof value !== "string" || !value) throw new Error(`no string at ${path.join(".")}`);
  // Single quotes keep the shell from expanding anything in the label.
  console.log(`${name}=\x27${value.replaceAll("\x27", "\x27\\\x27\x27")}\x27`);
}
' "$1/packages/shared/src/i18n/en.ts" >"$2"
cat "$2"
