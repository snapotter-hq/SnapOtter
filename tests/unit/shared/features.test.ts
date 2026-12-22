import {
  FEATURE_BUNDLES,
  FEATURE_VERSION_MAX_CHARS,
  getBundleForTool,
  getOptionalBundleForTool,
  getRequiredBundlesForTool,
  getToolsForBundle,
  PYTHON_SIDECAR_TOOLS,
  sanitizeFeatureVersion,
  TOOL_BUNDLE_MAP,
  TOOL_EXTRA_BUNDLES,
  TOOL_OPTIONAL_BUNDLE_MAP,
} from "@snapotter/shared";
import { describe, expect, it } from "vitest";

describe("Feature bundles", () => {
  it("every PYTHON_SIDECAR_TOOL maps to one mandatory or optional bundle", () => {
    for (const toolId of PYTHON_SIDECAR_TOOLS) {
      const bundle = getBundleForTool(toolId) ?? getOptionalBundleForTool(toolId);
      expect(bundle, `${toolId} has no bundle`).toBeDefined();
    }
  });

  it("getBundleForTool returns null for non-AI tools", () => {
    expect(getBundleForTool("resize")).toBeNull();
    expect(getBundleForTool("crop")).toBeNull();
  });

  it("getToolsForBundle returns correct tools", () => {
    const tools = getToolsForBundle("background-removal");
    expect(tools).toContain("remove-background");
    expect(tools).toContain("passport-photo");
    expect(tools).not.toContain("upscale");
  });

  it("all 10 bundles are defined", () => {
    expect(Object.keys(FEATURE_BUNDLES)).toHaveLength(10);
    expect(FEATURE_BUNDLES["background-removal"]).toBeDefined();
    expect(FEATURE_BUNDLES["face-detection"]).toBeDefined();
    expect(FEATURE_BUNDLES["object-eraser-colorize"]).toBeDefined();
    expect(FEATURE_BUNDLES["inpaint-hq"]).toBeDefined();
    expect(FEATURE_BUNDLES["upscale-enhance"]).toBeDefined();
    expect(FEATURE_BUNDLES["blip-image-captioning"]).toBeDefined();
    expect(FEATURE_BUNDLES["photo-restoration"]).toBeDefined();
    expect(FEATURE_BUNDLES.ocr).toBeDefined();
    expect(FEATURE_BUNDLES.transcription).toBeDefined();
    expect(FEATURE_BUNDLES["stem-separation"]).toBeDefined();
  });

  it("every sidecar tool is reachable; only built-in-fast tools skip the required map", () => {
    const mappedTools = Object.keys(TOOL_BUNDLE_MAP);
    for (const toolId of PYTHON_SIDECAR_TOOLS) {
      // Reachable via a required primary and/or an optional upgrade pack.
      expect(
        getBundleForTool(toolId) !== null || getOptionalBundleForTool(toolId) !== null,
        `${toolId} has no bundle at all`,
      ).toBe(true);
      // A tool ABSENT from TOOL_BUNDLE_MAP must be a built-in-fast tool whose only
      // bundle is an optional pack (e.g. OCR's Fast tier + accurate pack). A tool
      // with a required base stays mapped even if it also has an optional upgrade
      // pack (e.g. erase-object's LaMa base + inpaint-hq diffusion pack).
      if (!mappedTools.includes(toolId)) {
        expect(
          getOptionalBundleForTool(toolId),
          `${toolId} is neither required-mapped nor a built-in-fast optional-pack tool`,
        ).not.toBeNull();
      }
    }
  });
});

describe("sanitizeFeatureVersion", () => {
  it("keeps an ordinary version label unchanged", () => {
    expect(sanitizeFeatureVersion("2.4.0-beta.1")).toBe("2.4.0-beta.1");
  });

  it("trims surrounding whitespace", () => {
    expect(sanitizeFeatureVersion("  2.4.0  ")).toBe("2.4.0");
  });

  it("flattens control, format, and whitespace runs into a single space", () => {
    expect(sanitizeFeatureVersion("1.2.3\u202e\n\t 4.5.6")).toBe("1.2.3 4.5.6");
  });

  it("caps labels at the shared maximum length", () => {
    const cleaned = sanitizeFeatureVersion(`1.2.3 ${"x".repeat(500)}`);
    expect(cleaned).toHaveLength(FEATURE_VERSION_MAX_CHARS);
    expect(cleaned).toBe(`1.2.3 ${"x".repeat(FEATURE_VERSION_MAX_CHARS - 6)}`);
  });

  it("caps by code point without splitting a surrogate pair", () => {
    const cleaned = sanitizeFeatureVersion(`${"a".repeat(FEATURE_VERSION_MAX_CHARS - 1)}😀`);
    expect(cleaned).toBe(`${"a".repeat(FEATURE_VERSION_MAX_CHARS - 1)}😀`);
    expect(cleaned).toHaveLength(FEATURE_VERSION_MAX_CHARS + 1);
    expect(cleaned?.endsWith("😀")).toBe(true);
  });

  it("strips lone surrogates", () => {
    expect(sanitizeFeatureVersion("1.2.3\uD800")).toBe("1.2.3");
  });

  it("returns undefined when nothing displayable remains", () => {
    expect(sanitizeFeatureVersion(undefined)).toBeUndefined();
    expect(sanitizeFeatureVersion(42)).toBeUndefined();
    expect(sanitizeFeatureVersion("")).toBeUndefined();
    expect(sanitizeFeatureVersion("\u202e\u200b\n")).toBeUndefined();
  });
});

describe("smart-crop bundle (#4303)", () => {
  it("is not gated as a whole: face-detection is only its optional pack", () => {
    expect(TOOL_BUNDLE_MAP["smart-crop"]).toBeUndefined();
    expect(getRequiredBundlesForTool("smart-crop")).toEqual([]);
    expect(TOOL_OPTIONAL_BUNDLE_MAP["smart-crop"]).toBe("face-detection");
  });

  it("still lists smart-crop under face-detection so the bundle page names it", () => {
    expect(getToolsForBundle("face-detection")).toContain("smart-crop");
  });
});

describe("Feature bundle edge cases", () => {
  it("no tool appears in two non-optional bundles (an optional pack may re-list its tool)", () => {
    const firstBundle = new Map<string, string>();
    for (const bundle of Object.values(FEATURE_BUNDLES)) {
      for (const tool of bundle.enablesTools) {
        const prior = firstBundle.get(tool);
        if (prior === undefined) {
          firstBundle.set(tool, bundle.id);
          continue;
        }
        // The only allowed overlap: a tool's optional upgrade pack re-lists a
        // tool its primary bundle already enables (e.g. inpaint-hq over
        // erase-object). Any other pairing is an accidental duplicate.
        const optional = TOOL_OPTIONAL_BUNDLE_MAP[tool];
        expect(
          optional !== undefined && (prior === optional || bundle.id === optional),
          `Tool ${tool} appears in two non-optional bundles (${prior}, ${bundle.id})`,
        ).toBe(true);
      }
    }
  });

  // Every web render site wraps this value in its own "~" and wording
  // (features.requiresDownload, the Settings card), so it must be a bare
  // size: digits and a unit, nothing to translate, no "~" (#1409).
  it("every bundle's estimated size is a bare, locale-neutral size", () => {
    for (const bundle of Object.values(FEATURE_BUNDLES)) {
      expect(bundle.estimatedSize, bundle.id).toMatch(
        /^\d+(\.\d+)?(-\d+(\.\d+)?)? (MB|GB|MiB|GiB)$/,
      );
    }
  });

  it("getToolsForBundle returns empty array for unknown bundle", () => {
    expect(getToolsForBundle("nonexistent")).toEqual([]);
  });

  it("getBundleForTool returns null for unknown tool", () => {
    expect(getBundleForTool("nonexistent-tool")).toBeNull();
  });

  it("TOOL_BUNDLE_MAP has no undefined values", () => {
    for (const [tool, bundle] of Object.entries(TOOL_BUNDLE_MAP)) {
      expect(bundle, `Tool ${tool} has undefined bundle`).toBeDefined();
      expect(
        FEATURE_BUNDLES[bundle],
        `Bundle ${bundle} for tool ${tool} not in FEATURE_BUNDLES`,
      ).toBeDefined();
    }
  });

  it("every bundle id matches its key in FEATURE_BUNDLES", () => {
    for (const [key, bundle] of Object.entries(FEATURE_BUNDLES)) {
      expect(bundle.id).toBe(key);
    }
  });

  it("every bundle has a non-empty name and description", () => {
    for (const bundle of Object.values(FEATURE_BUNDLES)) {
      expect(bundle.name.length).toBeGreaterThan(0);
      expect(bundle.description.length).toBeGreaterThan(0);
    }
  });

  it("every bundle has at least one tool", () => {
    for (const [id, bundle] of Object.entries(FEATURE_BUNDLES)) {
      expect(bundle.enablesTools.length, `Bundle ${id} has no tools`).toBeGreaterThan(0);
    }
  });

  it("every bundle declares a non-empty smokeImports list of valid Python module names (#1237)", () => {
    for (const [id, bundle] of Object.entries(FEATURE_BUNDLES)) {
      const smokeImports = (bundle as { smokeImports?: unknown }).smokeImports;
      expect(Array.isArray(smokeImports), `Bundle ${id} missing smokeImports`).toBe(true);
      expect(
        (smokeImports as string[]).length,
        `Bundle ${id} has empty smokeImports`,
      ).toBeGreaterThan(0);
      for (const mod of smokeImports as string[]) {
        expect(mod, `Bundle ${id} has invalid smokeImport "${mod}"`).toMatch(
          /^[A-Za-z_][A-Za-z0-9_.]*$/,
        );
      }
    }
  });
});

describe("getRequiredBundlesForTool", () => {
  it("returns the primary bundle for a single-bundle tool", () => {
    expect(getRequiredBundlesForTool("remove-background")).toEqual(["background-removal"]);
  });

  it("returns [] for non-AI tools", () => {
    expect(getRequiredBundlesForTool("resize")).toEqual([]);
    expect(getRequiredBundlesForTool("nonexistent-tool")).toEqual([]);
  });

  it("includes the primary bundle plus extras for cross-bundle tools", () => {
    // Passport Photo runs face-landmark detection (face-detection) on top of
    // background removal (its primary bundle).
    expect(getRequiredBundlesForTool("passport-photo")).toEqual([
      "background-removal",
      "face-detection",
    ]);
  });

  it("lists the primary bundle first", () => {
    for (const toolId of PYTHON_SIDECAR_TOOLS) {
      const required = getRequiredBundlesForTool(toolId);
      if (required.length > 0) {
        expect(required[0]).toBe(TOOL_BUNDLE_MAP[toolId]);
      }
    }
  });

  it("never lists a bundle twice", () => {
    for (const toolId of PYTHON_SIDECAR_TOOLS) {
      const required = getRequiredBundlesForTool(toolId);
      expect(new Set(required).size).toBe(required.length);
    }
  });
});

describe("TOOL_EXTRA_BUNDLES", () => {
  it("references only real bundles and never the tool's own primary bundle", () => {
    for (const [toolId, extras] of Object.entries(TOOL_EXTRA_BUNDLES)) {
      const primary = TOOL_BUNDLE_MAP[toolId];
      for (const bundleId of extras) {
        expect(FEATURE_BUNDLES[bundleId], `Unknown extra bundle ${bundleId}`).toBeDefined();
        expect(bundleId, `${toolId} lists its primary bundle as an extra`).not.toBe(primary);
      }
    }
  });
});

describe("object-eraser-colorize optional pack for restore-photo colorize", () => {
  it("keeps photo-restoration as the required primary; object-eraser-colorize stays optional", () => {
    expect(TOOL_BUNDLE_MAP["restore-photo"]).toBe("photo-restoration");
    expect(TOOL_OPTIONAL_BUNDLE_MAP["restore-photo"]).toBe("object-eraser-colorize");
    expect(getBundleForTool("restore-photo")?.id).toBe("photo-restoration");
    expect(getOptionalBundleForTool("restore-photo")?.id).toBe("object-eraser-colorize");
    // restore-photo must NOT require object-eraser-colorize: restoration without
    // Auto-Colorize works with only photo-restoration installed.
    expect(getRequiredBundlesForTool("restore-photo")).toEqual(["photo-restoration"]);
    expect(getRequiredBundlesForTool("restore-photo")).not.toContain("object-eraser-colorize");
    expect(TOOL_EXTRA_BUNDLES["restore-photo"]).toBeUndefined();
  });

  it("lists restore-photo under object-eraser-colorize so the bundle page names it", () => {
    expect(getToolsForBundle("object-eraser-colorize")).toContain("restore-photo");
  });
});

describe("inpaint-hq optional upgrade for erase-object", () => {
  it("keeps object-eraser-colorize as the required primary; inpaint-hq stays optional", () => {
    // The HQ diffusion pack upgrades Object Eraser but must not gate it: the base
    // LaMa bundle remains the tool's required primary, and HQ is a separate,
    // explicit install check (mirrors OCR's Fast tier + optional accurate pack).
    expect(FEATURE_BUNDLES["inpaint-hq"]).toBeDefined();
    expect(TOOL_BUNDLE_MAP["erase-object"]).toBe("object-eraser-colorize");
    expect(TOOL_OPTIONAL_BUNDLE_MAP["erase-object"]).toBe("inpaint-hq");
    expect(getBundleForTool("erase-object")?.id).toBe("object-eraser-colorize");
    expect(getOptionalBundleForTool("erase-object")?.id).toBe("inpaint-hq");
    // erase-object must NOT require inpaint-hq (fast path works without it).
    expect(getRequiredBundlesForTool("erase-object")).toEqual(["object-eraser-colorize"]);
    expect(getRequiredBundlesForTool("erase-object")).not.toContain("inpaint-hq");
  });
});
