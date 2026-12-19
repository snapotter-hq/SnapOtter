// Adds request and success examples to every operational spec in
// apps/api/src: openapi.yaml and its 20 localized copies.
//
// Examples are derived from each schema, not written by hand. Value order:
// `example`, `default`, first `enum` value, then type placeholders: string ->
// "example" (or a format-specific or name-specific placeholder), integer and
// number -> 1, boolean -> true, binary -> "photo.png" in requests and
// "(binary data)" in responses. A tool's `settings` field is a JSON string, so
// it comes from the tool's own Zod schema through tool-settings.mjs: `{}` where
// the schema accepts it, a minimal valid object where it does not. A settings
// example is data, so every locale carries the same value.
//
// The file is edited as text so the rest of it keeps its formatting. Operations
// and media types that already have `example` or `examples` keep them, except
// that an existing `settings` example is refreshed to the value the schema
// expects, so the script is safe to run again. Pass --check to report without
// writing.
//
// Usage: node scripts/api-examples/generate.mjs [--check]

import { readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { checkValue } from "./schema-check.mjs";
import { TOOL_SETTINGS_EXAMPLES } from "./tool-settings.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SPEC_DIR = join(here, "../../apps/api/src");
export const SPEC_PATH = join(SPEC_DIR, "openapi.yaml");
const TOOL_PATH_PREFIX = "/api/v1/tools/";
const METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];
const UUID = "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f";
const MAX_DEPTH = 12;

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Every documented spec, English first. The localized copies hold translated
 * prose and the same generated examples, so they get the same pass.
 * @returns {string[]}
 */
export function specFiles() {
  const names = readdirSync(SPEC_DIR).filter((name) => /^openapi(\.[\w-]+)?\.yaml$/.test(name));
  const localized = names.filter((name) => name !== "openapi.yaml").sort();
  return ["openapi.yaml", ...localized].map((name) => join(SPEC_DIR, name));
}

/**
 * The tool a documented path belongs to, or undefined for a path that is not a
 * tool and for the `{section}/{toolId}` templates. Sub-routes such as `/batch`
 * and `/preview` share their tool's settings.
 * @param {string} path
 * @returns {string | undefined}
 */
export function toolIdForPath(path) {
  if (!path.startsWith(TOOL_PATH_PREFIX)) return undefined;
  const segments = path.slice(TOOL_PATH_PREFIX.length).split("/").filter(Boolean);
  if (segments.at(-1) === "batch" || segments.at(-1) === "preview") segments.pop();
  const id = segments.at(-1);
  return id && !id.startsWith("{") ? id : undefined;
}

function resolveRef(root, ref) {
  return ref
    .slice(2)
    .split("/")
    .map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"))
    .reduce((node, key) => node?.[key], root);
}

/** Follow `$ref` chains on any node, not just a schema, so response components resolve. */
function resolveNode(root, node) {
  let current = node;
  const seen = new Set();
  while (current && typeof current === "object" && current.$ref) {
    if (seen.has(current.$ref)) return undefined;
    seen.add(current.$ref);
    current = resolveRef(root, current.$ref);
  }
  return current;
}

function stringFor(name, schema, role) {
  if (schema.format === "binary") return role === "response" ? "(binary data)" : "photo.png";
  if (schema.format === "date-time") return "2026-11-04T09:00:00.000Z";
  if (schema.format === "uuid") return UUID;
  if (schema.format === "email") return "user@example.com";
  if (schema.format === "uri") return "https://example.com/";
  // The tool settings field is a JSON string, so a bare word is not a request
  // the API can parse. addExamples replaces this with the tool's own example
  // where the schema needs more than an empty object.
  if (name === "settings") return "{}";
  if (typeof schema.description === "string" && schema.description.startsWith("JSON string"))
    return "{}";
  if (name && /(^id|Id|_id)$/.test(name)) return UUID;
  if (name && /filename$/i.test(name)) return "photo.png";
  const value = "example";
  return schema.minLength && schema.minLength > value.length
    ? value.padEnd(schema.minLength, "x")
    : value;
}

/**
 * Build an example value from a schema. Returns undefined when the schema is too
 * deep or cyclic to produce one.
 */
export function buildValue(schema, root, name, role, depth = 0) {
  if (depth > MAX_DEPTH || schema === null || typeof schema !== "object") return undefined;
  if (schema.example !== undefined) return schema.example;
  if (schema.$ref) return buildValue(resolveRef(root, schema.$ref), root, name, role, depth + 1);
  if (schema.default !== undefined) return schema.default;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  if (schema.const !== undefined) return schema.const;
  if (schema.allOf) {
    let merged = {};
    let scalar;
    for (const sub of schema.allOf) {
      const v = buildValue(sub, root, name, role, depth + 1);
      if (isPlainObject(v)) merged = { ...merged, ...v };
      else if (v !== undefined && scalar === undefined) scalar = v;
    }
    return scalar ?? merged;
  }
  let type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
  if (!type && !schema.properties && !schema.items) {
    const branch = schema.oneOf?.[0] ?? schema.anyOf?.[0];
    if (branch) return buildValue(branch, root, name, role, depth + 1);
  }
  if (!type) type = schema.properties ? "object" : schema.items ? "array" : "string";
  switch (type) {
    case "object": {
      const out = {};
      const branches = [...(schema.oneOf ?? []), ...(schema.anyOf ?? [])];
      const inFirstBranch = new Set(branches[0]?.required ?? []);
      const inAnyBranch = new Set(branches.flatMap((b) => b.required ?? []));
      for (const [key, sub] of Object.entries(schema.properties ?? {})) {
        // Keys that only one alternative requires stay out, or every branch would match.
        if (inAnyBranch.has(key) && !inFirstBranch.has(key)) continue;
        const v = buildValue(sub, root, key, role, depth + 1);
        if (v !== undefined) out[key] = v;
      }
      return out;
    }
    case "array": {
      const item = buildValue(schema.items, root, name, role, depth + 1);
      return item === undefined ? [] : [item];
    }
    case "integer":
    case "number": {
      let v = 1;
      if (schema.minimum !== undefined && v < schema.minimum) v = schema.minimum;
      if (schema.maximum !== undefined && v > schema.maximum) v = schema.maximum;
      return v;
    }
    case "boolean":
      return true;
    case "string":
      return stringFor(name, schema, role);
    default:
      return undefined;
  }
}

const indentOf = (line) => line.length - line.trimStart().length;
const isBlank = (line) => line.trim() === "" || line.trimStart().startsWith("#");

/** Direct children of the node at `parentIdx`, found by indentation alone. */
function childrenOf(lines, parentIdx) {
  const parentIndent = indentOf(lines[parentIdx]);
  const block = [];
  for (let j = parentIdx + 1; j < lines.length; j++) {
    if (isBlank(lines[j])) continue;
    if (indentOf(lines[j]) <= parentIndent) break;
    block.push(j);
  }
  if (block.length === 0) return [];
  const childIndent = Math.min(...block.map((j) => indentOf(lines[j])));
  return block
    .filter((j) => indentOf(lines[j]) === childIndent)
    .map((idx) => {
      const text = lines[idx].trimStart();
      const dash = text.startsWith("- ") || text === "-";
      const keyText = dash ? text.slice(1).trimStart() : text;
      const match = keyText.match(/^("[^"]*"|'[^']*'|[^:\s][^:]*?):(?:\s|$)/);
      const key = match ? match[1].replace(/^["']|["']$/g, "") : null;
      return { idx, indent: childIndent, key, dash };
    });
}

/** Last non-blank line inside the block that starts at `idx`. */
function blockEnd(lines, idx) {
  const indent = indentOf(lines[idx]);
  let end = idx;
  for (let j = idx + 1; j < lines.length; j++) {
    if (isBlank(lines[j])) continue;
    if (indentOf(lines[j]) <= indent) break;
    end = j;
  }
  return end;
}

const child = (lines, idx, key) => childrenOf(lines, idx).find((c) => c.key === key);
const hasExample = (lines, idx) =>
  childrenOf(lines, idx).some((c) => c.key === "example" || c.key === "examples");

/** The curated settings object for a target, when its tool needs one. */
function settingsExampleFor(target) {
  if (target.role !== "request") return undefined;
  const toolId = toolIdForPath(target.path);
  return toolId === undefined ? undefined : TOOL_SETTINGS_EXAMPLES[toolId];
}

/** Lines for an `example:` entry at `indent`, rendered as YAML block text. */
export function renderExample(value, indent) {
  const pad = " ".repeat(indent);
  if (isPlainObject(value) || Array.isArray(value)) {
    if (Object.keys(value).length > 0) {
      return yaml
        .dump({ example: value }, { lineWidth: -1, noRefs: true })
        .replace(/\n$/, "")
        .split("\n")
        .map((l) => pad + l);
    }
  }
  return [`${pad}example: ${yaml.dump(value, { lineWidth: -1, noRefs: true }).trim()}`];
}

/** Find every media type or parameter that needs an example, with its spec node. */
function collectTargets(lines, spec) {
  const targets = [];
  const pathsIdx = lines.indexOf("paths:");
  for (const pathEntry of childrenOf(lines, pathsIdx)) {
    const specItem = spec.paths[pathEntry.key];
    for (const methodEntry of childrenOf(lines, pathEntry.idx)) {
      if (!METHODS.includes(methodEntry.key)) continue;
      const op = specItem[methodEntry.key];
      const opId = op.operationId;
      const opIdx = methodEntry.idx;

      const rbEntry = child(lines, opIdx, "requestBody");
      if (rbEntry && op.requestBody.content) {
        const content = child(lines, rbEntry.idx, "content");
        for (const media of childrenOf(lines, content.idx)) {
          targets.push({
            opId,
            path: pathEntry.key,
            mediaIdx: media.idx,
            role: "request",
            node: op.requestBody.content[media.key],
            label: `${opId} request ${media.key}`,
          });
        }
      }

      const respEntry = child(lines, opIdx, "responses");
      for (const code of respEntry ? childrenOf(lines, respEntry.idx) : []) {
        const response = op.responses?.[code.key];
        if (!response) continue;
        if (/^2\d\d$/.test(code.key)) {
          const content = child(lines, code.idx, "content");
          if (!content || !response.content) continue;
          for (const media of childrenOf(lines, content.idx)) {
            targets.push({
              opId,
              path: pathEntry.key,
              mediaIdx: media.idx,
              role: "response",
              node: response.content[media.key],
              label: `${opId} ${code.key} ${media.key}`,
            });
          }
        } else if (/^3\d\d$/.test(code.key)) {
          // A redirect has no body; its success example is the Location target.
          const headers = child(lines, code.idx, "headers");
          const location = headers ? child(lines, headers.idx, "Location") : undefined;
          if (!location || !response.headers?.Location) continue;
          targets.push({
            opId,
            path: pathEntry.key,
            mediaIdx: location.idx,
            role: "response",
            node: response.headers.Location,
            label: `${opId} ${code.key} Location`,
          });
        }
      }

      const paramsEntry = child(lines, opIdx, "parameters");
      const params = paramsEntry ? childrenOf(lines, paramsEntry.idx).filter((c) => c.dash) : [];
      params.forEach((item, i) => {
        const param = op.parameters[i];
        targets.push({
          opId,
          path: pathEntry.key,
          mediaIdx: item.idx,
          role: "parameter",
          node: param,
          label: `${opId} parameter ${param.name}`,
        });
      });
    }
  }
  return targets;
}

/**
 * Operations with a success response that cannot carry an example: a 200, 201,
 * or 202 with no content and no Location header, or a redirect with no Location
 * header. 204 responses have no body by definition and an operation with no
 * 2xx/3xx response has no success response to document, so neither is listed.
 */
export function skippedOperations(spec) {
  const skipped = [];
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    for (const method of METHODS) {
      const op = item[method];
      if (!op) continue;
      let missing = false;
      for (const [code, raw] of Object.entries(op.responses ?? {})) {
        const response = resolveNode(spec, raw) ?? {};
        if (/^20[012]$/.test(code)) {
          const hasContent = Object.keys(response.content ?? {}).length > 0;
          if (!hasContent && !response.headers?.Location) missing = true;
        } else if (/^3\d\d$/.test(code) && !response.headers?.Location) {
          missing = true;
        }
      }
      if (missing) skipped.push(op.operationId ?? `${method.toUpperCase()} ${path}`);
    }
  }
  return skipped;
}

/**
 * Plan the insertions for one spec. Returns { lines, added, updated, unfilled,
 * skipped }. `unfilled` lists targets that have no schema to build from.
 */
export function addExamples(text, spec) {
  const lines = text.split("\n");
  const insertions = [];
  const unfilled = [];
  let added = 0;
  let updated = 0;

  for (const target of collectTargets(lines, spec)) {
    const settings = settingsExampleFor(target);
    const exampleEntry = child(lines, target.mediaIdx, "example");
    if (exampleEntry) {
      // An existing example keeps its hand-written fields; only the settings
      // value follows the schema, because `{}` is a request the tool rejects.
      const settingsEntry = settings ? child(lines, exampleEntry.idx, "settings") : undefined;
      if (!settingsEntry || settingsEntry.dash) continue;
      const current = lines[settingsEntry.idx];
      const next = `${current.slice(0, indentOf(current))}settings: ${yaml.dump(JSON.stringify(settings), { lineWidth: -1 }).trim()}`;
      if (next === current) continue;
      lines[settingsEntry.idx] = next;
      updated++;
      continue;
    }
    if (hasExample(lines, target.mediaIdx)) continue;
    const schemaEntry = child(lines, target.mediaIdx, "schema");
    if (!schemaEntry || !target.node.schema) {
      unfilled.push(target.label);
      continue;
    }
    const name = target.role === "parameter" ? target.node.name : undefined;
    const value = buildValue(target.node.schema, spec, name, target.role);
    if (value === undefined) {
      unfilled.push(target.label);
      continue;
    }
    if (settings && isPlainObject(value) && typeof value.settings === "string")
      value.settings = JSON.stringify(settings);
    const errors = checkValue(value, target.node.schema, spec);
    if (errors.length > 0)
      throw new Error(`${target.label}: generated example is invalid: ${errors.join("; ")}`);
    insertions.push({ at: blockEnd(lines, schemaEntry.idx), indent: schemaEntry.indent, value });
    added++;
  }

  insertions.sort((a, b) => b.at - a.at);
  for (const ins of insertions)
    lines.splice(ins.at + 1, 0, ...renderExample(ins.value, ins.indent));
  return {
    text: lines.join("\n"),
    added,
    updated,
    unfilled,
    skipped: skippedOperations(spec),
  };
}

function main() {
  const check = process.argv.includes("--check");
  const report = {};
  for (const file of specFiles()) {
    const text = readFileSync(file, "utf8");
    const spec = yaml.load(text);
    const next = addExamples(text, spec);
    if (!check && next.text !== text) writeFileSync(file, next.text, "utf8");
    report[file.split("/").pop()] = {
      added: next.added,
      updated: next.updated,
      unfilled: next.unfilled,
      skipped: next.skipped,
    };
  }
  console.log(JSON.stringify(report, null, 2));
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
)
  main();
