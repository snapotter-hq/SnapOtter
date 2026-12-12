import { TOOLS, toolSection } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { CATALOG } from "../../../packages/cli/src/catalog.generated.js";

describe("CLI tool catalog", () => {
  it("covers every tool in the shared catalog", () => {
    expect(CATALOG.map((tool) => tool.id)).toEqual(TOOLS.map((tool) => tool.id));
  });

  it("agrees with shared on each tool's API section", () => {
    for (const tool of TOOLS) {
      const entry = CATALOG.find((candidate) => candidate.id === tool.id);
      expect(entry, tool.id).toBeDefined();
      expect(entry?.section, tool.id).toBe(toolSection(tool));
      expect(entry?.modality, tool.id).toBe(tool.modality);
      expect(entry?.executionHint, tool.id).toBe(tool.executionHint);
    }
  });

  it("has no duplicate ids", () => {
    expect(new Set(CATALOG.map((tool) => tool.id)).size).toBe(CATALOG.length);
  });
});
