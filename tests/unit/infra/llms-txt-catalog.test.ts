// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { CONVERSION_PRESET_BY_ID, SECTIONS, TOOLS, toolSection } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  buildLandingLlmsTxt,
  LANDING_LLMS_PATH,
} from "../../../apps/landing/scripts/generate-llms-txt.js";
import { ALTERNATIVES } from "../../../apps/landing/src/data/alternatives.js";
import { USE_CASES } from "../../../apps/landing/src/data/use-cases.js";

/**
 * Three llms.txt surfaces, all of which drifted:
 *
 * - apps/api/src/routes/docs.ts generates the served /llms.txt and had "241
 *   catalog tool routes" as a string literal, two behind the catalog.
 * - the repo-root llms.txt repeated the same 241 and listed image tool names
 *   from before the PR #520 renames, missing two tools outright.
 * - apps/landing/public/llms.txt is served from snapotter.com, so the "200+
 *   tools" invariant applies there and an exact count must never come back.
 */

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const CATALOG_NAMES = new Set(TOOLS.map((t) => t.name));

function sectionNames(sectionId: string) {
  const tools = TOOLS.filter((t) => toolSection(t) === sectionId);
  return {
    base: tools.filter((t) => !CONVERSION_PRESET_BY_ID[t.id]).map((t) => t.name),
    presets: tools.filter((t) => CONVERSION_PRESET_BY_ID[t.id]).map((t) => t.name),
  };
}

describe("served /llms.txt generator", () => {
  it("counts the catalog instead of quoting a number", () => {
    const src = read("apps/api/src/routes/docs.ts");
    const line = src.split("\n").find((l) => l.includes("catalog tool routes"));
    expect(line).toBeDefined();
    // Assembled rather than written inline so the linter does not read it as a
    // stray template placeholder in this file.
    const interpolation = ["$", "{", "TOOLS.length", "}"].join("");
    expect(line).toContain(interpolation);
    expect(line).not.toMatch(/\b\d{2,} catalog tool routes/);
  });
});

describe("repo-root llms.txt", () => {
  const text = read("llms.txt");

  it("quotes the live catalog size in both places", () => {
    const counts = [...text.matchAll(/(\d+)\s+(?:catalog tool routes|tool routes)/g)].map((m) =>
      Number(m[1]),
    );
    expect(counts.length).toBeGreaterThanOrEqual(2);
    expect([...new Set(counts)]).toEqual([TOOLS.length]);
  });

  it.each(SECTIONS.map((s) => s.id))("lists every %s tool by its catalog name", (sectionId) => {
    const section = SECTIONS.find((s) => s.id === sectionId);
    const heading = `### ${section?.name}\n\n`;
    const start = text.indexOf(heading);
    expect(start).toBeGreaterThan(-1);
    const body = text.slice(start + heading.length).split("\n")[0];
    const [basePart, presetPart = ""] = body.split(". Plus format converters:");
    const listed = (part: string) =>
      part
        .replace(/\.$/, "")
        .split(", ")
        .map((s) => s.trim())
        .filter(Boolean);

    const { base, presets } = sectionNames(sectionId);
    expect(listed(basePart)).toEqual(base);
    expect(listed(presetPart)).toEqual(presets);
  });

  it("names the Vite major the web app actually pins", () => {
    const major = JSON.parse(read("apps/web/package.json")).devDependencies.vite.match(/(\d+)/)[1];
    expect(text).toContain(`Vite ${major}`);
  });

  it("uses the same volume names as the canonical compose file", () => {
    // Docker volume names are case sensitive, so a lowercase copy silently
    // strands the reader's data in a second volume.
    const compose = read("docker/docker-compose.yml");
    for (const volume of ["SnapOtter-data", "SnapOtter-pgdata", "SnapOtter-redisdata"]) {
      expect(compose).toContain(volume);
      expect(text).toContain(volume);
      expect(text).not.toContain(volume.toLowerCase());
    }
  });
});

describe("landing llms.txt", () => {
  const text = read("apps/landing/public/llms.txt");

  it("matches the catalog builder output", () => {
    expect(text).toBe(buildLandingLlmsTxt());
    expect(readFileSync(LANDING_LLMS_PATH, "utf8")).toBe(text);
  });

  it("links every tool page once with its absolute URL", () => {
    for (const tool of TOOLS) {
      const url = `https://snapotter.com/tools/${toolSection(tool)}/${tool.id}/`;
      expect(text, tool.id).toContain(`[${tool.name}](${url})`);
    }
    expect(
      new Set(
        [...text.matchAll(/\]\((https:\/\/snapotter\.com\/tools\/[^)]+)\)/g)].map((m) => m[1]),
      ).size,
    ).toBe(TOOLS.length);
  });

  it("links every alternative and self-hosted guide", () => {
    for (const alternative of ALTERNATIVES) {
      expect(text, alternative.slug).toContain(
        `[${alternative.h1}](https://snapotter.com/alternatives/${alternative.slug}/)`,
      );
    }
    for (const useCase of USE_CASES) {
      expect(text, useCase.slug).toContain(
        `[${useCase.h1}](https://snapotter.com/self-hosted/${useCase.slug}/)`,
      );
    }
  });

  it("names only catalog tools in tool links", () => {
    const names = [...text.matchAll(/^- \[([^\]]+)\]\(https:\/\/snapotter\.com\/tools\//gm)].map(
      (m) => m[1],
    );
    expect(names.length).toBe(TOOLS.length);
    for (const name of names) expect(CATALOG_NAMES.has(name), name).toBe(true);
  });

  it("keeps the 200+ phrasing and carries no exact tool count", () => {
    expect(text).toContain("200+ tools");
    // "200+" is the sanctioned phrasing; anything else counting tools or models
    // is a number that will be wrong by the next release.
    expect(text.replaceAll("200+ tools", "")).not.toMatch(/\b\d+\+? tools\b/);
    expect(text).not.toMatch(/\b\d+ (?:local )?AI models\b/);
  });
});
