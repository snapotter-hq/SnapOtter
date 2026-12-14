import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { configError, usageError } from "./errors.js";

/** What the CLI needs to talk to a SnapOtter instance. */
export interface ClientConfig {
  url: string;
  apiKey: string;
}

/** On-disk shape. Either field may be absent until both are set. */
export interface ConfigFile {
  url?: string;
  apiKey?: string;
}

export interface ConfigFlags {
  url?: string;
  apiKey?: string;
  config?: string;
}

const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * Config file location: --config, then SNAPOTTER_CONFIG, then
 * $XDG_CONFIG_HOME/snapotter/config.json, then ~/.config/snapotter/config.json.
 */
export function resolveConfigPath(
  flags: ConfigFlags,
  env: NodeJS.ProcessEnv,
  home: string = homedir(),
): string {
  if (flags.config) return flags.config;
  const fromEnv = envValue(env, "SNAPOTTER_CONFIG");
  if (fromEnv) return fromEnv;
  const xdg = envValue(env, "XDG_CONFIG_HOME");
  return join(xdg ?? join(home, ".config"), "snapotter", "config.json");
}

export function readConfigFile(path: string): ConfigFile {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw configError(`Could not read ${path}: ${(err as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw configError(
      `${path} is not valid JSON.`,
      "Fix it or delete it and run `snapotter config set`.",
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw configError(`${path} must contain a JSON object.`);
  }
  const file = parsed as Record<string, unknown>;
  if (file.url !== undefined && typeof file.url !== "string") {
    throw configError(`${path}: "url" must be a string.`);
  }
  if (file.apiKey !== undefined && typeof file.apiKey !== "string") {
    throw configError(`${path}: "apiKey" must be a string.`);
  }
  return { url: file.url, apiKey: file.apiKey };
}

export function normalizeUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw usageError(
      `"${raw}" is not a valid URL.`,
      "Pass the base URL, for example http://localhost:1349",
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw usageError(`"${raw}" must be an http or https URL.`);
  }
  if (parsed.search || parsed.hash) {
    throw usageError("The server URL must not carry a query string or fragment.");
  }
  return parsed.toString().replace(/\/+$/, "");
}

/**
 * Precedence: flags, then environment, then the config file. A key from one
 * source and a URL from another is allowed; they are independent settings.
 */
export function resolveClientConfig(
  flags: ConfigFlags,
  env: NodeJS.ProcessEnv,
  configPath: string = resolveConfigPath(flags, env),
): ClientConfig {
  const file = readConfigFile(configPath);
  const url = flags.url ?? envValue(env, "SNAPOTTER_URL") ?? file.url;
  const apiKey = flags.apiKey ?? envValue(env, "SNAPOTTER_API_KEY") ?? file.apiKey;
  if (!url) {
    throw configError(
      "No server URL configured.",
      "Run `snapotter config set --url http://localhost:1349`.",
    );
  }
  if (!apiKey) {
    throw configError("No API key configured.", "Run `snapotter config set --api-key si_...`.");
  }
  return { url: normalizeUrl(url), apiKey };
}

/** Merge a partial update into the file, creating it owner-readable only. */
export function saveConfigFile(path: string, patch: ConfigFile): ConfigFile {
  const next = { ...readConfigFile(path), ...stripEmpty(patch) };
  mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE });
  writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`, { mode: FILE_MODE });
  // writeFileSync only applies mode on create; a file written earlier by hand
  // may be group-readable, and it holds a credential.
  chmodSync(path, FILE_MODE);
  return next;
}

function stripEmpty(patch: ConfigFile): ConfigFile {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  ) as ConfigFile;
}

/** Never print a full key: keep enough to tell two keys apart. */
export function redactKey(key: string): string {
  if (key.length <= 10) return "***";
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
}
