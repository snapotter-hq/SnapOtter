#!/usr/bin/env node
// Dev helper for the PDF editor build: copies `pdfEditor` leaf keys that exist
// in en.ts but are missing from another locale, using the English value, so
// TranslationKeys keeps typechecking while a batch of keys is still untranslated.
// Existing translations are never touched. Run `pnpm lint:fix` afterwards.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(process.cwd(), "packages/shared/src/i18n");
const BLOCK_OPEN = /^ {2}pdfEditor: \{\n/m;

function blockBounds(source) {
  const open = BLOCK_OPEN.exec(source);
  if (!open) return null;
  const start = open.index;
  const end = source.indexOf("\n  },\n", start);
  if (end < 0) throw new Error("unterminated pdfEditor block");
  return { start, bodyStart: start + open[0].length, end: end + "\n  },\n".length };
}

// Tokens inside the block: strings (either quote, with escapes), identifiers or quoted keys, braces.
const TOKEN = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[A-Za-z_$][\w$]*|[{}:,]/g;

function parseBlock(body) {
  const tokens = body.match(TOKEN) ?? [];
  let i = 0;
  const parseObject = () => {
    const out = new Map();
    while (i < tokens.length && tokens[i] !== "}") {
      const key = tokens[i++];
      if (tokens[i++] !== ":") throw new Error(`expected ':' after ${key}`);
      if (tokens[i] === "{") {
        i++;
        out.set(key, parseObject());
        i++;
      } else {
        out.set(key, tokens[i++]);
      }
      if (tokens[i] === ",") i++;
    }
    return out;
  };
  return parseObject();
}

function merge(target, reference) {
  let added = 0;
  for (const [key, value] of reference) {
    if (!target.has(key)) {
      target.set(key, value);
      added += value instanceof Map ? countLeaves(value) : 1;
    } else if (value instanceof Map && target.get(key) instanceof Map) {
      added += merge(target.get(key), value);
    }
  }
  return added;
}

function countLeaves(map) {
  let n = 0;
  for (const v of map.values()) n += v instanceof Map ? countLeaves(v) : 1;
  return n;
}

function serialize(map, depth) {
  const pad = "  ".repeat(depth);
  let out = "";
  for (const [key, value] of map) {
    if (value instanceof Map) {
      out += `${pad}${key}: {\n${serialize(value, depth + 1)}${pad}},\n`;
    } else {
      out += `${pad}${key}: ${value},\n`;
    }
  }
  return out;
}

function replaceBlock(source, tree) {
  const bounds = blockBounds(source);
  const block = `  pdfEditor: {\n${serialize(tree, 2)}  },\n`;
  if (bounds) return source.slice(0, bounds.start) + block + source.slice(bounds.end);
  const close = source.lastIndexOf("\n} as const;");
  if (close < 0) throw new Error("no closing `} as const;`");
  return `${source.slice(0, close + 1)}${block}${source.slice(close + 1)}`;
}

const en = readFileSync(join(DIR, "en.ts"), "utf8");
const enBounds = blockBounds(en);
if (!enBounds) throw new Error("en.ts has no pdfEditor block");
const enTree = parseBlock(en.slice(enBounds.bodyStart, enBounds.end - "\n  },\n".length));

let total = 0;
for (const file of readdirSync(DIR)) {
  if (!file.endsWith(".ts") || file === "en.ts" || file === "index.ts") continue;
  const path = join(DIR, file);
  const source = readFileSync(path, "utf8");
  const bounds = blockBounds(source);
  const tree = bounds
    ? parseBlock(source.slice(bounds.bodyStart, bounds.end - "\n  },\n".length))
    : new Map();
  const added = merge(tree, enTree);
  if (added === 0) continue;
  writeFileSync(path, replaceBlock(source, tree));
  total += added;
  console.log(`${file}: +${added}`);
}
console.log(total === 0 ? "all locales have every pdfEditor key" : `added ${total} keys`);
