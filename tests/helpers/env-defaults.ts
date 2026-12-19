import { globSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * The two sources a documented default can come from. The env-var tables in the
 * guide and the published Compose files both have to agree with them, so the
 * parsers live here rather than in either spec.
 */

export interface Declared {
  default?: string;
  /** Set when a `.default(...)` exists but its value could not be read. */
  unresolvedDefault?: string;
  enum?: string[];
}

/**
 * Every `NAME: z...` entry in the env schema, with its default and enum members.
 * A default can be a literal or an imported const (TRUST_PROXY holds its own in
 * lib/trust-proxy.ts), so named constants are resolved rather than skipped.
 */
export function zodSchema(root: string): Map<string, Declared> {
  const src = readFileSync(path.join(root, "apps/api/src/lib/env.ts"), "utf8");
  const libSrc = globSync("apps/api/src/lib/*.ts", { cwd: root })
    .map((f) => readFileSync(path.join(root, f), "utf8"))
    .join("\n");
  const starts = [...src.matchAll(/^ {4}([A-Z][A-Z0-9_]*):\s*z\b/gm)];
  const out = new Map<string, Declared>();
  starts.forEach((match, i) => {
    const from = match.index ?? 0;
    const to = i + 1 < starts.length ? (starts[i + 1].index ?? src.length) : src.length;
    const chunk = src.slice(from, to);
    const def = chunk.match(/\.default\(\s*("([^"]*)"|[\d_]+|[A-Z][A-Z0-9_]*)\s*\)/);
    const members = chunk.match(/\.enum\(\[([^\]]*)\]\)/);
    let value: string | undefined;
    if (def) {
      if (def[2] !== undefined) value = def[2];
      else if (/^[\d_]+$/.test(def[1])) value = def[1].replace(/_/g, "");
      else value = libSrc.match(new RegExp(`export const ${def[1]} = "([^"]*)"`))?.[1];
    }
    out.set(match[1], {
      default: value,
      unresolvedDefault: def !== null && value === undefined ? def[1] : undefined,
      enum: members ? [...members[1].matchAll(/"([^"]*)"/g)].map((m) => m[1]) : undefined,
    });
  });
  return out;
}

/** Values baked into the shipped image, which override the schema defaults. */
export function dockerfileEnv(root: string): Map<string, string> {
  const lines = readFileSync(path.join(root, "docker/Dockerfile"), "utf8").split("\n");
  const out = new Map<string, string>();
  let inEnv = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith("ENV ")) inEnv = true;
    else if (!inEnv) continue;
    // Docker drops comment lines inside a continued instruction, so the ENV
    // block carries on past one. Stopping here hid LOGIN_ATTEMPT_LIMIT=30.
    if (line.startsWith("#")) continue;
    const assign = line.replace(/^ENV\s+/, "").match(/^([A-Z][A-Z0-9_]*)=(.*?)\s*\\?$/);
    if (assign) out.set(assign[1], assign[2].replace(/^["']|["']$/g, ""));
    if (!raw.trimEnd().endsWith("\\")) inEnv = false;
  }
  return out;
}
