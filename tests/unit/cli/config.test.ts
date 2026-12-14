import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  normalizeUrl,
  readConfigFile,
  redactKey,
  resolveClientConfig,
  resolveConfigPath,
  saveConfigFile,
} from "../../../packages/cli/src/config.js";
import { CliError } from "../../../packages/cli/src/errors.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "snapotter-cli-config-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("config resolution", () => {
  it("prefers flags over environment over the file", async () => {
    const path = join(dir, "config.json");
    await saveConfigFile(path, { url: "http://file.example", apiKey: "si_file" });

    expect(
      resolveClientConfig({ url: "http://flag.example", apiKey: "si_flag" }, {}, path),
    ).toEqual({ url: "http://flag.example", apiKey: "si_flag" });

    expect(
      resolveClientConfig(
        {},
        { SNAPOTTER_URL: "http://env.example", SNAPOTTER_API_KEY: "si_env" },
        path,
      ),
    ).toEqual({ url: "http://env.example", apiKey: "si_env" });

    expect(resolveClientConfig({}, {}, path)).toEqual({
      url: "http://file.example",
      apiKey: "si_file",
    });
  });

  it("mixes sources independently", async () => {
    const path = join(dir, "config.json");
    await saveConfigFile(path, { apiKey: "si_file" });
    expect(resolveClientConfig({ url: "http://flag.example" }, {}, path)).toEqual({
      url: "http://flag.example",
      apiKey: "si_file",
    });
  });

  it("explains what to set when the configuration is incomplete", async () => {
    const path = join(dir, "missing.json");
    try {
      resolveClientConfig({}, {}, path);
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      expect((err as CliError).exitCode).toBe(3);
      expect((err as CliError).message).toContain("server URL");
    }
  });

  it("refuses a config file that is not JSON", async () => {
    const path = join(dir, "broken.json");
    await saveConfigFile(path, { url: "http://localhost:1349", apiKey: "si_x" });
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path, "{ not json");
    expect(() => readConfigFile(path)).toThrow(/not valid JSON/);
  });

  it("writes the key owner-readable only", async () => {
    const path = join(dir, "nested", "config.json");
    await saveConfigFile(path, { url: "http://localhost:1349", apiKey: "si_secret" });
    const mode = (await stat(path)).mode & 0o777;
    expect(mode).toBe(0o600);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
      url: "http://localhost:1349",
      apiKey: "si_secret",
    });
  });

  it("merges a partial update into the existing file", async () => {
    const path = join(dir, "config.json");
    await saveConfigFile(path, { url: "http://localhost:1349", apiKey: "si_one" });
    await saveConfigFile(path, { apiKey: "si_two" });
    expect(readConfigFile(path)).toEqual({ url: "http://localhost:1349", apiKey: "si_two" });
  });

  it("resolves the config path from flag, env, XDG, then home", () => {
    expect(resolveConfigPath({ config: "/flag.json" }, { SNAPOTTER_CONFIG: "/env.json" })).toBe(
      "/flag.json",
    );
    expect(resolveConfigPath({}, { SNAPOTTER_CONFIG: "/env.json" })).toBe("/env.json");
    expect(resolveConfigPath({}, { XDG_CONFIG_HOME: "/xdg" }, "/home/u")).toBe(
      "/xdg/snapotter/config.json",
    );
    expect(resolveConfigPath({}, {}, "/home/u")).toBe("/home/u/.config/snapotter/config.json");
  });
});

describe("URLs and keys", () => {
  it("trims trailing slashes and keeps the base path", () => {
    expect(normalizeUrl("http://localhost:1349/")).toBe("http://localhost:1349");
    expect(normalizeUrl("https://example.com/snapotter/")).toBe("https://example.com/snapotter");
  });

  it("rejects schemes a fetch cannot reach the API with", () => {
    expect(() => normalizeUrl("ftp://example.com")).toThrow(/http/);
    expect(() => normalizeUrl("not a url")).toThrow(/valid URL/);
  });

  it("redacts keys without hiding which one it is", () => {
    expect(redactKey("si_0123456789abcdef")).toBe("si_012...cdef");
    expect(redactKey("short")).toBe("***");
  });
});
