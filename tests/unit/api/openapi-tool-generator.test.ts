import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CompressPreset, ConversionPreset, Tool } from "@snapotter/shared";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { CLIENT_JOB_ID_PATTERN } from "../../../apps/api/src/jobs/types.js";
import type { AnyToolRouteConfig } from "../../../apps/api/src/routes/tool-factory.js";
import {
  buildToolOperation,
  describeZodSettingsSchema,
  syncOpenApiToolRoutes,
  type ToolGeneratorContext,
} from "../../../scripts/openapi/generate-tool-routes.js";

const ROOT = join(import.meta.dirname, "../../..");
const COMMITTED_SPEC_RAW = readFileSync(join(ROOT, "apps/api/src/openapi.yaml"), "utf8");
const COMMITTED_SPEC = load(COMMITTED_SPEC_RAW) as Record<string, unknown>;

function stubRouteConfig(
  toolId: string,
  settingsSchema: z.ZodTypeAny,
  extra: Partial<AnyToolRouteConfig> = {},
): AnyToolRouteConfig {
  return {
    toolId,
    settingsSchema,
    process: async () => ({
      buffer: Buffer.alloc(0),
      filename: "out.bin",
      contentType: "application/octet-stream",
    }),
    ...extra,
  };
}

function makeContext(overrides: Partial<ToolGeneratorContext> = {}): ToolGeneratorContext {
  return {
    rootSpec: COMMITTED_SPEC,
    tools: [],
    getToolConfig: () => undefined,
    overrides: {},
    settingsExamples: {},
    bundleMap: {},
    conversionPresets: {},
    compressPresets: {},
    ...overrides,
  };
}

describe("OpenAPI tool-route generator (#4387)", () => {
  it("derives a fast single-file factory tool operation from TOOLS and Zod settingsSchema", () => {
    const tool: Tool = {
      id: "posterize-photo",
      name: "Posterize Photo",
      description: "Reduce an image to flat tonal bands.",
      category: "adjustments",
      icon: "Layers",
      route: "/image/posterize-photo",
      modality: "image",
      acceptedInputs: [".png", ".jpg"],
      executionHint: "fast",
    };
    const schema = z.object({
      levels: z.number().int().min(2).max(32).default(6).describe("Number of tonal bands"),
      dither: z.enum(["none", "floyd-steinberg"]).optional(),
      preserveAlpha: z.boolean(),
    });
    const ctx = makeContext({
      tools: [tool],
      getToolConfig: (id) => (id === tool.id ? stubRouteConfig(tool.id, schema) : undefined),
      settingsExamples: { "posterize-photo": { preserveAlpha: true } },
    });

    const op = buildToolOperation(tool, ctx);
    expect(op.operationId).toBe("posterizePhoto");
    expect(op.tags).toEqual(["Image"]);
    expect(op.summary).toBe("Posterize Photo");
    expect(op.description).toBe("Reduce an image to flat tonal bands.");
    expect(op.security).toEqual([{ bearerAuth: [] }]);

    const form = (
      op.requestBody as {
        required: boolean;
        content: {
          "multipart/form-data": {
            schema: {
              required: string[];
              properties: Record<string, Record<string, unknown>>;
            };
            example: Record<string, unknown>;
          };
        };
      }
    ).content["multipart/form-data"];

    expect(form.schema.required).toEqual(["file"]);
    expect(form.schema.properties.file).toEqual({
      type: "string",
      format: "binary",
      description: "Image file to process",
    });
    const settingsDesc = String(form.schema.properties.settings.description);
    expect(settingsDesc).toContain("- `levels` (integer 2-32, default 6) - Number of tonal bands");
    expect(settingsDesc).toContain("- `dither` (string, optional) - One of: none, floyd-steinberg");
    expect(settingsDesc).toContain("- `preserveAlpha` (boolean, required)");
    expect(form.example).toEqual({
      file: "photo.png",
      settings: '{"preserveAlpha":true}',
    });

    const responses = op.responses as Record<string, Record<string, unknown>>;
    expect(Object.keys(responses)).toEqual(["200", "400", "401", "413", "422", "503"]);
    expect(responses["200"].description).toBe("Processed image");
    expect(responses["413"]).toEqual({ $ref: "#/components/responses/PayloadTooLarge" });
    expect(responses["503"]).toEqual({ $ref: "#/components/responses/ServiceUnavailable" });
  });

  it("throws when a new tool schema rejects {} and has no TOOL_SETTINGS_EXAMPLES entry", () => {
    const tool: Tool = {
      id: "strict-tool",
      name: "Strict Tool",
      description: "Requires an explicit mode.",
      category: "essentials",
      icon: "Wrench",
      route: "/image/strict-tool",
      modality: "image",
      acceptedInputs: [".png"],
      executionHint: "fast",
    };
    const schema = z.object({ mode: z.enum(["a", "b"]) });
    const ctx = makeContext({
      tools: [tool],
      getToolConfig: (id) => (id === tool.id ? stubRouteConfig(tool.id, schema) : undefined),
    });

    expect(() => buildToolOperation(tool, ctx)).toThrow(/TOOL_SETTINGS_EXAMPLES/);
  });

  it("omits settings when the factory settingsSchema is an empty object", () => {
    const tool: Tool = {
      id: "auto-orient",
      name: "Auto Orient",
      description: "Apply EXIF orientation pixels.",
      category: "essentials",
      icon: "RotateCw",
      route: "/image/auto-orient",
      modality: "image",
      acceptedInputs: [".jpg"],
      executionHint: "fast",
    };
    const ctx = makeContext({
      tools: [tool],
      getToolConfig: (id) => (id === tool.id ? stubRouteConfig(tool.id, z.object({})) : undefined),
    });

    const op = buildToolOperation(tool, ctx);
    const form = (
      op.requestBody as {
        content: {
          "multipart/form-data": {
            schema: { properties: Record<string, unknown> };
            example: Record<string, unknown>;
          };
        };
      }
    ).content["multipart/form-data"];

    expect(form.schema.properties).not.toHaveProperty("settings");
    expect(form.example).toEqual({ file: "photo.png" });
  });

  it("derives 202 async responses, clientJobId, and 409 bundle error for long AI tools", () => {
    const tool: Tool = {
      id: "denoise-speech",
      name: "Denoise Speech",
      description: "Neural speech denoising.",
      category: "audio-effects",
      icon: "Waves",
      route: "/audio/denoise-speech",
      modality: "audio",
      acceptedInputs: [".wav", ".mp3"],
      executionHint: "long",
    };
    const ctx = makeContext({
      tools: [tool],
      getToolConfig: (id) =>
        id === tool.id
          ? stubRouteConfig(tool.id, z.object({ strength: z.number().min(0).max(1).default(0.5) }))
          : undefined,
      bundleMap: { "denoise-speech": "speech-denoise" },
    });

    const op = buildToolOperation(tool, ctx);
    expect(op.tags).toEqual(["Audio"]);

    const props = (
      op.requestBody as {
        content: {
          "multipart/form-data": {
            schema: { properties: Record<string, Record<string, unknown>> };
          };
        };
      }
    ).content["multipart/form-data"].schema.properties;
    expect(props.clientJobId).toMatchObject({
      type: "string",
      pattern: CLIENT_JOB_ID_PATTERN.source,
      maxLength: 128,
    });

    const responses = op.responses as Record<string, Record<string, unknown>>;
    expect(responses["200"]).toBeUndefined();
    expect(responses["202"]).toBeDefined();
    expect((responses["202"].headers as Record<string, unknown>)?.Location).toBeDefined();
    expect(responses["409"]).toEqual({
      description: "Feature not installed",
      content: {
        "application/json": {
          schema: { $ref: "#/components/schemas/FeatureNotInstalledError" },
        },
      },
    });
  });

  it("emits an array file schema and multi-file example when maxInputs > 1", () => {
    const tool: Tool = {
      id: "concat-clips",
      name: "Concat Clips",
      description: "Join multiple clips.",
      category: "video-edit",
      icon: "Video",
      route: "/video/concat-clips",
      modality: "video",
      acceptedInputs: [".mp4"],
      executionHint: "long",
    };
    const ctx = makeContext({
      tools: [tool],
      getToolConfig: (id) =>
        id === tool.id
          ? stubRouteConfig(tool.id, z.object({}), { maxInputs: 8, minInputs: 2 })
          : undefined,
    });

    const op = buildToolOperation(tool, ctx);
    const form = (
      op.requestBody as {
        content: {
          "multipart/form-data": {
            schema: { properties: { file: Record<string, unknown> } };
            example: { file: unknown };
          };
        };
      }
    ).content["multipart/form-data"];
    expect(form.schema.properties.file).toEqual({
      type: "array",
      items: { type: "string", format: "binary" },
      description: "Video files to process",
    });
    expect(form.example.file).toEqual(["photo.png", "photo.png"]);
  });

  it("splits document tools into PDF vs Files tags via toolSection()", () => {
    const pdfTool: Tool = {
      id: "stamp-pdf",
      name: "Stamp PDF",
      description: "Add a stamp to PDF pages.",
      category: "pdf-edit",
      icon: "FileType",
      route: "/pdf/stamp-pdf",
      modality: "document",
      acceptedInputs: [".pdf"],
      executionHint: "fast",
    };
    const docTool: Tool = {
      id: "rtf-to-txt",
      name: "RTF to TXT",
      description: "Convert RTF documents to plain text.",
      category: "doc-convert",
      icon: "FileType",
      route: "/files/rtf-to-txt",
      modality: "document",
      acceptedInputs: [".rtf"],
      executionHint: "fast",
    };
    const ctx = makeContext({
      tools: [pdfTool, docTool],
      getToolConfig: (id) => stubRouteConfig(id, z.object({})),
    });

    expect(buildToolOperation(pdfTool, ctx).tags).toEqual(["PDF"]);
    expect(buildToolOperation(docTool, ctx).tags).toEqual(["Files"]);
  });

  it("preserves bespoke overrides such as collage warnings, passport-photo, and html-to-image", () => {
    const regenerated = load(syncOpenApiToolRoutes(COMMITTED_SPEC_RAW)) as {
      paths: Record<string, { post: Record<string, unknown> }>;
    };

    const collage = regenerated.paths["/api/v1/tools/image/collage"].post as {
      operationId: string;
      requestBody: {
        content: {
          "multipart/form-data": {
            example: { file: string[]; settings: string };
          };
        };
      };
      responses: {
        "200": {
          content: {
            "application/json": {
              schema: { allOf: Array<Record<string, unknown>> };
            };
          };
        };
      };
    };
    expect(collage.operationId).toBe("createCollage");
    expect(collage.requestBody.content["multipart/form-data"].example.file).toHaveLength(2);
    expect(collage.responses["200"].content["application/json"].schema.allOf).toHaveLength(2);

    const passport = regenerated.paths["/api/v1/tools/image/passport-photo"].post;
    expect(passport.requestBody).toBeUndefined();
    expect(Object.keys(passport.responses as object)).toEqual(["400", "401", "409"]);

    const htmlToImage = regenerated.paths["/api/v1/tools/image/html-to-image"].post as {
      requestBody: { content: Record<string, unknown> };
    };
    expect(htmlToImage.requestBody.content["application/json"]).toBeDefined();
  });

  it("splices new, updated, and retired catalog tool paths without touching platform routes or sub-routes", () => {
    const fixture = [
      "openapi: 3.1.0",
      "info:",
      "  title: Test API",
      "  version: 2.0.0",
      "components:",
      "  schemas:",
      "    ToolResponse:",
      "      type: object",
      "      properties:",
      "        jobId:",
      "          type: string",
      "    Error:",
      "      type: object",
      "    UnauthorizedError:",
      "      type: object",
      "  responses:",
      "    PayloadTooLarge:",
      "      description: Too large",
      "    ServiceUnavailable:",
      "      description: Unavailable",
      "paths:",
      "  /api/v1/health:",
      "    get:",
      "      operationId: healthCheck",
      "      security: []",
      "      responses:",
      '        "200":',
      "          description: Healthy",
      "",
      "  /api/v1/tools/image/old-retired-tool:",
      "    post:",
      "      operationId: oldRetiredTool",
      "      tags: [Image]",
      "      summary: Old",
      "      description: Should be removed.",
      "      security:",
      "        - bearerAuth: []",
      "      responses:",
      '        "200":',
      "          description: Ok",
      "",
      "  /api/v1/tools/image/keep-tool:",
      "    post:",
      "      operationId: keepTool",
      "      tags: [Image]",
      "      summary: Stale summary",
      "      description: Stale description",
      "      security:",
      "        - bearerAuth: []",
      "      responses:",
      '        "200":',
      "          description: Ok",
      "",
      "  /api/v1/tools/image/keep-tool/preview:",
      "    post:",
      "      operationId: keepToolPreview",
      "      tags: [Image]",
      "      summary: Sub-route stays untouched",
      "      security:",
      "        - bearerAuth: []",
      "      responses:",
      '        "200":',
      "          description: Preview",
      "",
      "  # --- Admin ---",
      "  /api/v1/readyz:",
      "    get:",
      "      operationId: readinessCheck",
      "      security: []",
      "      responses:",
      '        "200":',
      "          description: Ready",
      "",
    ].join("\n");

    const keepTool: Tool = {
      id: "keep-tool",
      name: "Keep Tool",
      description: "Fresh catalog description.",
      category: "essentials",
      icon: "Layers",
      route: "/image/keep-tool",
      modality: "image",
      acceptedInputs: [".png"],
      executionHint: "fast",
    };
    const addedTool: Tool = {
      id: "brand-new-tool",
      name: "Brand New Tool",
      description: "Added to TOOLS without hand-editing openapi.yaml.",
      category: "essentials",
      icon: "Sparkles",
      route: "/image/brand-new-tool",
      modality: "image",
      acceptedInputs: [".png"],
      executionHint: "fast",
    };

    const ctx = makeContext({
      rootSpec: load(fixture) as Record<string, unknown>,
      tools: [keepTool, addedTool],
      getToolConfig: (id) => stubRouteConfig(id, z.object({})),
    });

    const synced = syncOpenApiToolRoutes(fixture, ctx);
    expect(synced).toContain("  # --- Admin ---\n  /api/v1/readyz:");
    expect(synced).toContain("  /api/v1/tools/image/keep-tool/preview:");
    expect(synced).toContain("summary: Sub-route stays untouched");
    expect(synced).not.toContain("/api/v1/tools/image/old-retired-tool:");

    const parsed = load(synced) as {
      paths: Record<string, { post?: { summary?: string; description?: string }; get?: unknown }>;
    };
    expect(Object.keys(parsed.paths)).toEqual([
      "/api/v1/health",
      "/api/v1/tools/image/keep-tool",
      "/api/v1/tools/image/brand-new-tool",
      "/api/v1/tools/image/keep-tool/preview",
      "/api/v1/readyz",
    ]);
    expect(parsed.paths["/api/v1/tools/image/keep-tool"].post?.summary).toBe("Keep Tool");
    expect(parsed.paths["/api/v1/tools/image/keep-tool"].post?.description).toBe(
      "Fresh catalog description.",
    );
    expect(parsed.paths["/api/v1/tools/image/brand-new-tool"].post?.summary).toBe("Brand New Tool");
  });

  it("unwraps ZodEffects and ZodDefault wrappers when describing settings schemas", () => {
    const refined = z
      .object({
        minVal: z.number().min(0).default(0),
        maxVal: z.number().max(100).optional(),
      })
      .refine((v) => (v.maxVal ?? 100) >= v.minVal, "maxVal must be >= minVal");

    const text = describeZodSettingsSchema(refined);
    expect(text).toContain("- `minVal` (number, min 0, default 0)");
    expect(text).toContain("- `maxVal` (number, max 100, optional)");
  });

  it("derives conversion preset operations for registry and multi-file inline presets", () => {
    const rasterPreset: ConversionPreset = {
      id: "bmp-to-webp",
      from: "BMP",
      to: "WebP",
      base: "convert",
      locked: { format: "webp" },
      sourceInputs: [".bmp"],
    };
    const rasterTool: Tool = {
      id: "bmp-to-webp",
      name: "BMP to WebP",
      description: "Convert BMP to WebP",
      category: "format",
      icon: "FileType",
      route: "/image/bmp-to-webp",
      modality: "image",
      acceptedInputs: [".bmp"],
      executionHint: "fast",
    };

    const pdfPreset: ConversionPreset = {
      id: "bmp-to-pdf",
      from: "BMP",
      to: "PDF",
      base: "image-to-pdf",
      locked: {},
      sourceInputs: [".bmp"],
    };
    const pdfTool: Tool = {
      id: "bmp-to-pdf",
      name: "BMP to PDF",
      description: "Convert BMP to PDF",
      category: "format",
      icon: "FileType",
      route: "/image/bmp-to-pdf",
      modality: "image",
      outputModality: "document",
      acceptedInputs: [".bmp"],
      executionHint: "fast",
    };

    const ctx = makeContext({
      tools: [rasterTool, pdfTool],
      conversionPresets: {
        "bmp-to-webp": rasterPreset,
        "bmp-to-pdf": pdfPreset,
      },
    });

    const rasterOp = buildToolOperation(rasterTool, ctx);
    expect(rasterOp.operationId).toBe("bmpToWebpTool");
    const rasterProps = (
      rasterOp.requestBody as {
        content: {
          "multipart/form-data": {
            schema: { properties: Record<string, Record<string, unknown>> };
          };
        };
      }
    ).content["multipart/form-data"].schema.properties;
    expect(rasterProps.file.type).toBe("string");
    expect(rasterProps.clientJobId).toBeDefined();

    const pdfOp = buildToolOperation(pdfTool, ctx);
    expect(pdfOp.operationId).toBe("bmpToPdfTool");
    const pdfProps = (
      pdfOp.requestBody as {
        content: {
          "multipart/form-data": {
            schema: { properties: Record<string, Record<string, unknown>> };
          };
        };
      }
    ).content["multipart/form-data"].schema.properties;
    expect(pdfProps.file.type).toBe("array");
    expect(pdfProps.clientJobId).toBeUndefined();
  });

  it("derives deprecated image compress presets and async PDF compress presets", () => {
    const imgPreset: CompressPreset = {
      id: "compress-image-to-75kb",
      sizeKb: 75,
      targetSizeKb: 75,
      label: "75 KB",
      name: "Compress Image to 75 KB",
      description: "Compress image file size to under 75 KB",
      base: "compress",
      locked: { mode: "targetSize", targetSizeKb: 75 },
      lockedSettings: { mode: "targetSize", targetSizeKb: 75 },
      sourceInputs: [".jpg", ".png"],
    };
    const imgTool: Tool = {
      id: "compress-image-to-75kb",
      name: "Compress Image to 75 KB",
      description: "Compress image file size to under 75 KB",
      category: "essentials",
      icon: "Minimize2",
      route: "/image/compress-image-to-75kb",
      modality: "image",
      acceptedInputs: [".jpg", ".png"],
      executionHint: "fast",
    };

    const pdfPreset: CompressPreset = {
      id: "compress-pdf-to-5mb",
      sizeKb: 5000,
      targetSizeKb: 5000,
      label: "5 MB",
      name: "Compress PDF to 5 MB",
      description: "Compress PDF file size to under 5 MB",
      base: "compress-pdf",
      locked: { mode: "targetSize", targetSizeKb: 5000 },
      lockedSettings: { mode: "targetSize", targetSizeKb: 5000 },
      sourceInputs: [".pdf"],
    };
    const pdfTool: Tool = {
      id: "compress-pdf-to-5mb",
      name: "Compress PDF to 5 MB",
      description: "Compress PDF file size to under 5 MB",
      category: "pdf-optimize",
      icon: "FileArchive",
      route: "/pdf/compress-pdf-to-5mb",
      modality: "document",
      acceptedInputs: [".pdf"],
      executionHint: "long",
    };

    const ctx = makeContext({
      tools: [imgTool, pdfTool],
      compressPresets: {
        "compress-image-to-75kb": imgPreset,
        "compress-pdf-to-5mb": pdfPreset,
      },
    });

    const imgOp = buildToolOperation(imgTool, ctx);
    expect(imgOp.operationId).toBe("compressImageTo75KbTool");
    expect(imgOp.deprecated).toBe(true);
    expect((imgOp.responses as Record<string, unknown>)["200"]).toBeDefined();

    const pdfOp = buildToolOperation(pdfTool, ctx);
    expect(pdfOp.operationId).toBe("compressPdfTo5MbTool");
    expect(pdfOp.deprecated).toBeUndefined();
    expect((pdfOp.responses as Record<string, unknown>)["202"]).toBeDefined();
  });

  it("normalizes CRLF line endings when syncing tool routes", () => {
    const lfFixture =
      "openapi: 3.1.0\ninfo:\n  title: T\n  version: 2.0.0\npaths:\n  /api/v1/health:\n    get:\n      operationId: h\n      security: []\n      responses:\n        '200':\n          description: ok\n";
    const crlfFixture = lfFixture.replace(/\n/g, "\r\n");
    const ctx = makeContext({ rootSpec: load(lfFixture) as Record<string, unknown>, tools: [] });
    expect(syncOpenApiToolRoutes(crlfFixture, ctx)).toBe(lfFixture);
  });
});
