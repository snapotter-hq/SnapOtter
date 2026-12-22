// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { en } from "@snapotter/shared";
import { de } from "@snapotter/shared/i18n/de.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { serverDetailMessage, userErrorMessage } from "@/lib/api";
import { setCurrentTranslations } from "@/lib/current-translations";

const WEB_SRC = join(__dirname, "../../../apps/web/src");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function offenders(pattern: RegExp): string[] {
  return sources(WEB_SRC).flatMap((path) =>
    (readFileSync(path, "utf8").match(pattern) ?? []).map(
      (hit) => `${relative(WEB_SRC, path)}: ${hit.replace(/\s+/g, " ").slice(0, 120)}`,
    ),
  );
}

describe("server and browser English stays off a translated screen", () => {
  afterEach(() => {
    setCurrentTranslations(en, "en");
    vi.restoreAllMocks();
  });

  it("shows an English reader the server's reason", () => {
    expect(serverDetailMessage("Page 3 is out of range", "fallback")).toBe(
      "Page 3 is out of range",
    );
    expect(serverDetailMessage(undefined, "fallback")).toBe("fallback");
  });

  it("shows everyone else the translated fallback and logs the reason", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setCurrentTranslations(de, "de");
    expect(serverDetailMessage("Page 3 is out of range", de.errors.batchFailed)).toBe(
      de.errors.batchFailed,
    );
    expect(warn).toHaveBeenCalledWith("Server reason:", "Page 3 is out of range");
  });

  it.each([
    ["Chromium", "Failed to fetch"],
    ["Firefox", "NetworkError when attempting to fetch resource."],
    ["Safari", "Load failed"],
  ])("translates %s's connection failure", (_browser, message) => {
    expect(userErrorMessage(de, new TypeError(message), "fallback")).toBe(de.errors.networkFailed);
  });

  it("keeps a message the app wrote itself", () => {
    expect(userErrorMessage(de, new Error(de.errors.invalidResponse), "fallback")).toBe(
      de.errors.invalidResponse,
    );
  });

  // failedAnswerMessage's fallback is what the user reads whenever the server's
  // code has no translation, so an English literal there reaches every locale.
  it("never passes an English literal as failedAnswerMessage's fallback", () => {
    expect(offenders(/failedAnswerMessage\((?:[^;]*?),\s*["`][A-Z][^;]*?\);?/g)).toEqual([]);
  });

  it("never renders parseApiError's text or a job's stored error directly", () => {
    expect(offenders(/\?\? \(parsed as string\)|\{\s*(?:\w+\.)+error\.message\s*\}/g)).toEqual([]);
  });

  it("never shows err.message without userErrorMessage", () => {
    expect(
      offenders(/set\w*Error\(\s*err instanceof Error[^;]*?\berr\.message/g).concat(
        offenders(/error: \(err as Error\)\.message/g),
      ),
    ).toEqual([]);
  });
});
