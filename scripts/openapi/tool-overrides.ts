/**
 * Per-tool OpenAPI overrides for catalog tool operations.
 *
 * `scripts/openapi/generate-tool-routes.ts` derives every catalog tool's path,
 * section tag, bearer security, multipart schema, Zod settings summary, async
 * 202 envelope, bundle 409 gate, and request/response examples from `TOOLS`,
 * `toolSection()`, `CONVERSION_PRESETS`, `COMPRESS_PRESETS`, and the route
 * configs registered through `createToolRoute()`.
 *
 * An entry here records only the fields where a tool intentionally departs from
 * that default derivation: curated prose descriptions, legacy verb-first
 * `operationId`s, custom JSON or multi-field routes (`REGISTRY_EXEMPT`), or
 * bespoke response payloads (such as `collage` warnings or `info` metadata).
 * New standard tools added to `TOOLS` and `createToolRoute()` require no entry.
 */

export interface ToolOpenApiOverride {
  /** Override the default camelCase(tool.id) (or <camelId>Tool for presets) operationId. */
  operationId?: string;
  /** Mark the operation deprecated. */
  deprecated?: boolean;
  /** Override tool.name as the operation summary. */
  summary?: string;
  /** Override tool.description as the operation description. */
  description?: string;
  /** Override the default file field description on standard multipart routes. */
  fileDescription?: string;
  /** Force array vs single binary file schema on custom routes not in toolRegistry. */
  multiFile?: boolean;
  /** Extra schema attributes on the standard multipart `file` field (e.g. OCR maxLength). */
  fileSchemaExtra?: Record<string, unknown>;
  /** Override the Zod-derived settings description on standard multipart routes (`null` omits settings). */
  settingsDescription?: string | null;
  /** Explicit override for whether standard multipart includes clientJobId. */
  includeClientJobId?: boolean;
  /** Override the request example on standard multipart routes (e.g. collage 2-file example). */
  requestExample?: Record<string, unknown>;
  /** Full custom requestBody (`null` omits requestBody altogether, as on passport-photo). */
  requestBody?: Record<string, unknown> | null;
  /** Override the default "200" response description. */
  response200Description?: string;
  /** Override the "200" response object (`null` omits "200"). */
  response200?: Record<string, unknown> | null;
  /** Include (`true`), omit (`null` / `false`), or override the "202" response object. */
  response202?: Record<string, unknown> | boolean | null;
  /** Override the default "400" response description ("Invalid input"). */
  response400Description?: string;
  /** Explicit override for whether "409" FeatureNotInstalledError is documented. */
  include409?: boolean;
  /** Explicit override for whether "422" Processing failed is documented. */
  include422?: boolean;
  /** Override or omit ("413": null, "503": null) shared responses, or add extra status codes (429, 501, 504). */
  extraResponses?: Record<string, Record<string, unknown> | null>;
  /** Explicit response status code order when non-standard. */
  responseOrder?: string[];
}

export const TOOL_OPENAPI_OVERRIDES: Record<string, ToolOpenApiOverride> = {
  resize: {
    operationId: "resizeImage",
    description: "Resize an image to specific dimensions or by percentage.",
    settingsDescription:
      'JSON string with options:\n- `width` (number, optional) - Target width. Pixels when `unit` is `px` (whole number); a physical size in the chosen unit otherwise\n- `height` (number, optional) - Target height. Pixels when `unit` is `px` (whole number); a physical size in the chosen unit otherwise\n- `unit` (string, default "px") - One of: px, cm, mm, in. cm, mm and in convert width and height to pixels at `dpi`; they cannot be combined with `percentage` or `preset`\n- `dpi` (whole number, default 300, max 2400) - Print resolution used to convert physical units and written into the output. Physical mode is refused for animated APNGs, multi-page TIFFs, and formats that cannot store a density (WebP, GIF, AVIF, JXL)\n- `fit` (string, default "contain", or "cover" with a preset) - One of: contain, cover, fill, inside, outside\n- `withoutEnlargement` (boolean, default false) - Prevent upscaling\n- `percentage` (number, optional) - Scale by percentage instead of fixed dimensions\n- `preset` (string, optional) - Platform canvas, one of: instagram-post-square, instagram-story, instagram-portrait-post, instagram-landscape-post, instagram-profile, x-post-image, x-header, x-profile, facebook-post-image, facebook-cover, facebook-profile, facebook-event-cover, youtube-thumbnail, youtube-channel-banner, youtube-profile, linkedin-post-image, linkedin-banner, linkedin-profile, tiktok-video-cover, tiktok-profile, whatsapp-profile, pinterest-pin, threads-post-image. Sets width and height; defaults fit to cover\n- `background` (string, optional) - Six-digit hex padding colour for `fit: "contain"`, like #ffffff\n',
    include422: false,
  },
  crop: {
    operationId: "cropImage",
    description: "Crop an image to a specific region.",
    settingsDescription:
      "JSON string with options:\n- `left` (number, required) - Left offset in pixels (min 0)\n- `top` (number, required) - Top offset in pixels (min 0)\n- `width` (number, required) - Width of crop region in pixels\n- `height` (number, required) - Height of crop region in pixels\n- `unit` (string, optional) - One of: px, percent\n",
    include422: false,
  },
  "document-scanner": {
    operationId: "scanDocument",
    description:
      "Detect the page edge in a phone photo, correct the perspective, and return a flat rectangular scan.",
    settingsDescription:
      "JSON string with options:\n- `corners` (array, optional) - Four points as `{x, y}` percentages of the frame, in top-left, top-right, bottom-right, bottom-left order. Omit to detect the page edge automatically.\n- `mode` (string, optional) - One of: color, grayscale, black-white. Defaults to color.\n- `maxDimension` (integer, optional) - Longest side of the scan in pixels, 400-6000. Defaults to 2400.\n",
    include422: false,
  },
  rotate: {
    operationId: "rotateImage",
    description: "Rotate an image by angle or flip horizontally/vertically.",
    settingsDescription:
      "JSON string with options:\n- `angle` (number, default 0) - Rotation angle in degrees\n- `horizontal` (boolean, default false) - Flip horizontally\n- `vertical` (boolean, default false) - Flip vertically\n- `transparent` (boolean, default false) - Fill the corners a non-right-angle rotation adds with transparency. PNG, WebP, AVIF, TIFF, and JXL outputs carry the alpha channel; JPEG and GIF have none and stay opaque black. An explicit background color still wins.\n",
    include422: false,
  },
  convert: {
    operationId: "convertFormat",
    description: "Convert an image to a different format.",
    settingsDescription:
      "JSON string with options:\n- `format` (string, required) - One of: jpg, png, webp, avif, tiff, gif, heic, heif, jxl, bmp, ico, jp2, qoi, psd\n- `quality` (number 1-100, optional) - Output quality\n",
    include422: false,
  },
  compress: {
    operationId: "compressImage",
    description:
      "Reduce image file size by quality level or target size.\nTarget-size mode is the replacement for the deprecated compress-image-to-{20,50,100,200,500}kb operations.\n",
    settingsDescription:
      'JSON string with options:\n- `mode` (string, default "quality") - One of: quality, targetSize, minSize\n- `quality` (number 1-100, optional) - Compression quality level\n- `targetSizeKb` (number, optional) - Target file size in KB, where 1 KB = 1000 bytes. The response then adds `targetKb`, plus `resizedTo` ({width, height}) when the image had to be scaled down to fit\n- `minSizeKb` (number, required with mode "minSize") - Floor file size in KB, where 1 KB = 1000 bytes. The tool keeps a file that already clears the floor, then raises quality, then upscales within the dimension limits, then pads a JPEG with a comment segment. The response adds `minSizeAlreadyAbove`, `minSizeUpscaledTo`, or `minSizePadded` when they apply\n',
    include422: false,
  },
  "signature-for-forms": {
    description:
      "Crop a signature to its ink, fit it into an exact pixel box, and keep the file under a size cap. A blank or inkless scan is refused with NO_SIGNATURE_INK.\n",
    fileDescription: "Signature photo or scan to process",
    settingsDescription:
      'JSON string with options:\n- `width` (integer, default 140) and `height` (integer, default 60) - Exact output box in pixels\n- `background` (string, default "white") - One of: white, transparent\n- `format` (string, default "png") - One of: png, jpeg. Transparent output is always PNG\n- `maxSizeKb` (number, default 10) - Byte cap in KB, where 1 KB = 1000 bytes\n- `threshold` (integer 1-254, default 180) - Grayscale ink cutoff\nA cap that only fits by shrinking the box fails with TARGET_SIZE_UNREACHABLE.\n',
    requestExample: {
      file: "signature.png",
      settings: "{}",
    },
    response200: {
      description: "Processed signature",
      content: {
        "application/json": {
          schema: {
            $ref: "#/components/schemas/ToolResponse",
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/signature_signature.png",
            originalSize: 1,
            processedSize: 1,
            width: 140,
            height: 60,
            background: "white",
            format: "png",
            maxSizeKb: 10,
            byteSize: 1,
          },
        },
      },
    },
    include422: false,
  },
  "optimize-for-web": {
    summary: "Optimize for web",
    description:
      "Optimize an image for web delivery by converting to modern formats, adjusting quality, and optionally resizing.",
    settingsDescription:
      'JSON string with options:\n- `format` (string, default "webp") - One of: webp, jpeg, avif, png, jxl\n- `quality` (number 1-100, default 80) - Output quality\n- `maxWidth` (number, optional) - Maximum width in pixels\n- `maxHeight` (number, optional) - Maximum height in pixels\n- `progressive` (boolean, default true) - Enable progressive encoding\n- `stripMetadata` (boolean, default true) - Remove metadata\n',
    include422: false,
  },
  "optimize-svg": {
    description:
      "Minify SVG markup with svgo and return SVG, not a raster. The input is\nsanitized before optimization and again after. `.svgz` input is\ninflated first and the result is written as plain `.svg`. viewBox and\n`<title>` are always kept. Input over 2 MB, measured after inflating,\nis refused with 400 `SVG_TOO_LARGE`.\n",
    fileDescription: "SVG or SVGZ file to optimize",
    settingsDescription:
      "JSON string with options:\n- `precision` (integer 0-8, default 3) - Decimal places kept in coordinates and numbers\n- `multipass` (boolean, default true) - Repeat optimization passes until the output stops shrinking\n- `removeMetadata` (boolean, default true) - Remove comments, `<metadata>`, `<desc>`, and editor namespaces\n- `pretty` (boolean, default false) - Indent the output instead of minifying it onto one line\n",
    requestExample: {
      file: "logo.svg",
      settings: "{}",
    },
    response200: {
      description: "Optimized SVG",
      content: {
        "application/json": {
          schema: {
            $ref: "#/components/schemas/ToolResponse",
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/logo.svg",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
          },
        },
      },
    },
    response400Description: "Invalid input, including a file that is not SVG",
    include422: false,
  },
  "strip-metadata": {
    description: "Remove EXIF, GPS, ICC, or XMP metadata from an image.",
    settingsDescription:
      "JSON string with options:\n- `stripExif` (boolean, default false) - Remove EXIF data\n- `stripGps` (boolean, default false) - Remove GPS data\n- `stripIcc` (boolean, default false) - Remove ICC profile\n- `stripXmp` (boolean, default false) - Remove XMP data\n- `stripAll` (boolean, default true) - Remove all metadata\n",
    include422: false,
  },
  "edit-metadata": {
    description: "Edit EXIF, IPTC, GPS, and other metadata fields in an image using ExifTool.",
    settingsDescription:
      'JSON string with options:\n- `title` (string) - Image title\n- `author` (string) - Author name\n- `artist` (string) - Artist or author name\n- `copyright` (string) - Copyright notice\n- `imageDescription` (string) - Image description\n- `software` (string) - Software used\n- `dateTime` (string) - Date/time string\n- `dateTimeOriginal` (string) - Original capture date/time\n- `clearGps` (boolean, default false) - Remove all GPS data\n- `fieldsToRemove` (string[]) - Specific metadata fields to remove\n- `gpsLatitude` (number -90 to 90) - GPS latitude\n- `gpsLongitude` (number -180 to 180) - GPS longitude\n- `gpsAltitude` (number) - GPS altitude in meters\n- `keywords` (string[]) - Keywords or tags\n- `keywordsMode` (string, default "add") - One of: add, set\n- `dateShift` (string) - Shift dates by offset, e.g. "+2:00" or "-1:30"\n- `setAllDates` (string) - Set all date fields to this value\n- `iptcTitle` (string) - IPTC title\n- `iptcHeadline` (string) - IPTC headline\n- `iptcCity` (string) - IPTC city\n- `iptcState` (string) - IPTC state or province\n- `iptcCountry` (string) - IPTC country\n',
    response200Description: "Image with updated metadata",
    include422: false,
  },
  "image-dpi": {
    summary: "Set image DPI",
    description:
      "Write a print resolution (DPI) into a PNG, JPEG, or TIFF and report the DPI the input carried. Tag-only mode keeps the pixel grid and changes the print size; resample keeps the print size and scales the pixels.",
    settingsDescription:
      'JSON string with options:\n- `dpi` (integer 1-2400, default 300) - Print resolution to write\n- `mode` (string, default "metadataOnly") - One of: metadataOnly, resample\n',
    requestExample: {
      file: "photo.png",
      settings: '{"dpi":300,"mode":"metadataOnly"}',
    },
    include422: false,
  },
  "bulk-rename": {
    summary: "Bulk rename",
    description:
      "Rename multiple images using a pattern template. Supports {{index}}, {{padded}}, and {{original}} tokens. Returns a ZIP file.",
    multiFile: true,
    fileDescription: "Multiple image files to rename",
    settingsDescription:
      'JSON string with options:\n- `pattern` (string 1-1000, default "image-{{index}}") - Naming pattern template\n- `startIndex` (number, default 1) - Starting index number\n',
    response200: {
      description: "ZIP archive with results",
      content: {
        "application/zip": {
          schema: {
            type: "string",
            format: "binary",
          },
          example: "(binary data)",
        },
      },
    },
    include422: false,
  },
  "image-to-pdf": {
    description: "Convert one or more images into a PDF document.",
    multiFile: true,
    fileDescription: "One or more image files to include in the PDF",
    settingsDescription:
      'JSON string with options:\n- `pageSize` (string, default "A4") - One of: A4, Letter, A3, A5\n- `orientation` (string, default "portrait") - One of: portrait, landscape\n- `margin` (number 0-500, default 20) - Page margin in points\n- `targetSize` (object, optional) - Target output file size\n  - `value` (number, required) - Positive number (decimals allowed)\n  - `unit` (string, required) - One of: KB, MB\n  Minimum effective target is 50KB. When set, images are compressed as JPEG with quality auto-tuned to meet the target.\n- `collate` (boolean, default true) - When true, all images go into one PDF. When false, each image becomes a separate PDF and the result is a ZIP.\n',
    response200: {
      description: "Generated PDF (downloadUrl points to .pdf file)",
      content: {
        "application/json": {
          schema: {
            allOf: [
              {
                $ref: "#/components/schemas/ToolResponse",
              },
              {
                type: "object",
                properties: {
                  pages: {
                    type: "integer",
                    description: "Number of images/pages in the PDF",
                  },
                  compression: {
                    type: "object",
                    description: "Present only when targetSize was specified",
                    properties: {
                      targetRequested: {
                        type: "integer",
                        description: "Target size in bytes",
                      },
                      targetMet: {
                        type: "boolean",
                        description: "Whether the target was achieved",
                      },
                      jpegQuality: {
                        type: "integer",
                        description: "Final JPEG quality used (10-95)",
                      },
                    },
                  },
                },
              },
            ],
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.png",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            pages: 1,
            compression: {
              targetRequested: 1,
              targetMet: true,
              jpegQuality: 1,
            },
          },
        },
      },
    },
  },
  favicon: {
    operationId: "generateFavicon",
    summary: "Favicon generator",
    description:
      "Generate a complete favicon set (16px to 512px PNGs, ICO, and manifest.json) from an image. Returns a ZIP file.",
    fileDescription: "Image file to use as favicon source",
    response200: {
      description: "ZIP archive with results",
      content: {
        "application/zip": {
          schema: {
            type: "string",
            format: "binary",
          },
          example: "(binary data)",
        },
      },
    },
    include422: false,
  },
  "adjust-colors": {
    summary: "Color adjustments",
    description:
      "Consolidated color adjustment tool. Adjusts brightness, contrast, exposure, saturation, temperature, tint, hue, sharpness, color channels, and effects in a single pass.\n",
    settingsDescription:
      'JSON string with options:\n- `brightness` (number -100 to 100, default 0) - Brightness adjustment\n- `contrast` (number -100 to 100, default 0) - Contrast adjustment\n- `exposure` (number -100 to 100, default 0) - Exposure adjustment (gamma)\n- `saturation` (number -100 to 100, default 0) - Color saturation\n- `temperature` (number -100 to 100, default 0) - Color temperature (cool to warm)\n- `tint` (number -100 to 100, default 0) - Tint shift (green to magenta)\n- `hue` (integer, default 0) - Hue rotation in degrees. Any integer is accepted and wrapped into -180 to 180\n- `sharpness` (number 0 to 100, default 0) - Sharpness enhancement\n- `red` (number 0-200, default 100) - Red channel multiplier\n- `green` (number 0-200, default 100) - Green channel multiplier\n- `blue` (number 0-200, default 100) - Blue channel multiplier\n- `effect` (string, default "none") - One of: none, grayscale, sepia, invert\n',
    include422: false,
  },
  sharpening: {
    operationId: "sharpenImage",
    description:
      "Sharpen an image using adaptive, unsharp mask, or high-pass methods with optional noise reduction.",
    settingsDescription:
      'JSON string with options:\n- `method` (string, default "adaptive") - One of: adaptive, unsharp-mask, high-pass\n- `sigma` (number 0.5-10, default 1.0) - Gaussian sigma (adaptive)\n- `m1` (number 0-10, default 1.0) - Flat area sharpening (adaptive)\n- `m2` (number 0-20, default 3.0) - Jagged area sharpening (adaptive)\n- `x1` (number 0-10, default 2.0) - Flat/jagged threshold (adaptive)\n- `y2` (number 0-50, default 12) - Maximum brightening (adaptive)\n- `y3` (number 0-50, default 20) - Maximum darkening (adaptive)\n- `amount` (number 0-100000000, default 100) - Sharpen amount (unsharp-mask)\n- `radius` (number 0.1-5, default 1.0) - Blur radius (unsharp-mask)\n- `threshold` (number 0-255, default 0) - Luminance threshold (unsharp-mask)\n- `strength` (number 0-100, default 50) - Blend strength (high-pass)\n- `kernelSize` (integer, default 3) - One of: 3, 5 (high-pass)\n- `denoise` (string, default "off") - One of: off, light, medium, strong\n',
    include422: false,
  },
  "replace-color": {
    summary: "Replace color",
    description: "Replace a specific color in an image with another color or transparency.",
    settingsDescription:
      'JSON string with options:\n- `sourceColor` (hex string, default "#FF0000") - Color to replace\n- `targetColor` (hex string, default "#00FF00") - Replacement color\n- `makeTransparent` (boolean, default false) - Make matched pixels transparent instead\n- `tolerance` (number 0-255, default 30) - Color matching tolerance\n',
    include422: false,
  },
  "color-blindness": {
    operationId: "simulateColorBlindness",
    summary: "Color blindness simulation",
    description:
      "Simulate how an image appears to people with various types of color vision deficiency.",
    settingsDescription:
      'JSON string with options:\n- `simulationType` (enum, default "deuteranomaly") -- Type of color vision deficiency to simulate. One of: protanopia, deuteranopia, tritanopia, protanomaly, deuteranomaly, tritanomaly, achromatopsia, blueConeMonochromacy\n',
    include422: false,
  },
  "remove-background": {
    summary: "Remove background",
    description: "Remove the background from an image using AI (rembg). Runs locally.",
    settingsDescription:
      "JSON string with options:\n- `model` (string, optional) - AI model name (one of: u2net, isnet-general-use, bria-rmbg, birefnet-general-lite, birefnet-portrait, birefnet-general, birefnet-matting, birefnet-hr-matting)\n- `edgeRefine` (integer 0-3, optional) - Edge refinement level\n- `decontaminate` (boolean, optional) - Remove background color spill\nBackground and effect settings belong on `POST /api/v1/tools/image/remove-background/effects` (or `/batch` and pipelines).\n",
  },
  "remove-gif-background": {
    summary: "Remove background from an animated image",
    description:
      "Remove the background from an animated GIF, WebP, or APNG frame by frame using AI (rembg). Runs locally.",
    requestBody: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            required: ["file"],
            properties: {
              file: {
                type: "string",
                format: "binary",
                description: "Animated image file (GIF, animated WebP, or APNG)",
              },
              settings: {
                type: "string",
                description:
                  "JSON string with options:\n- `model` (string, optional) - AI model name (one of: u2net, isnet-general-use, bria-rmbg, birefnet-general-lite, birefnet-portrait, birefnet-general, birefnet-matting, birefnet-hr-matting)\n- `outputFormat` (string, optional) - One of: webp, apng, gif\n- `backgroundType` (string, optional) - One of: transparent, color, gradient, blur, image\n- `backgroundColor` (string, optional) - Hex color for the color background\n- `gradientColor1` (string, optional) - First gradient color\n- `gradientColor2` (string, optional) - Second gradient color\n- `gradientAngle` (number, optional) - Gradient angle in degrees\n- `blurIntensity` (number 0-100, optional) - Blur strength for the blur background\n- `shadowEnabled` (boolean, optional) - Enable drop shadow\n- `shadowOpacity` (number 0-100, optional) - Shadow opacity\n- `edgeRefine` (number 0-3, optional) - Edge refinement level\n- `decontaminate` (boolean, optional) - Remove background color spill\n",
              },
              backgroundImage: {
                type: "string",
                format: "binary",
                description: 'Background image, required when backgroundType is "image"',
              },
              clientJobId: {
                type: "string",
                pattern: "^(?!\\d+$)(?!.*\\.\\.)[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$",
                maxLength: 128,
                description: "Client-provided job ID for SSE progress tracking",
              },
            },
          },
          example: {
            file: "photo.png",
            settings: "{}",
            backgroundImage: "photo.png",
            clientJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
          },
        },
      },
    },
    response400Description: "Invalid input (not animated, over the frame cap, or bad settings)",
    include422: false,
  },
  upscale: {
    operationId: "upscaleImage",
    summary: "Image upscaling",
    description: "Upscale an image using AI (Real-ESRGAN). Runs locally.",
    fileDescription: "Image file to upscale",
    settingsDescription:
      'JSON string with options:\n- `scale` (number, default 2) - Upscale factor\n- `model` (string, default "auto") - AI model name\n- `faceEnhance` (boolean, default false) - Enable face enhancement\n- `denoise` (number, default 0) - Denoise strength\n- `format` (string, default "auto") - Output format (auto, png, jpg, jpeg, webp, tiff, gif, avif, heic, heif, jxl)\n- `quality` (number, default 95) - Output quality (1-100)\n',
  },
  "erase-object": {
    summary: "Object eraser",
    description:
      "Erase objects from an image using a mask. White areas in the mask indicate regions to erase. Uses LaMa inpainting.",
    requestBody: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            required: ["image", "mask"],
            properties: {
              image: {
                type: "string",
                format: "binary",
                description: "Source image file",
              },
              mask: {
                type: "string",
                format: "binary",
                description: "Mask image (white areas will be erased)",
              },
              format: {
                type: "string",
                enum: [
                  "auto",
                  "png",
                  "jpg",
                  "jpeg",
                  "webp",
                  "tiff",
                  "gif",
                  "avif",
                  "heic",
                  "heif",
                  "jxl",
                ],
                default: "auto",
                description: "Output format",
              },
              quality: {
                type: "integer",
                minimum: 1,
                maximum: 100,
                default: 95,
                description: "Output quality",
              },
              clientJobId: {
                type: "string",
                pattern: "^(?!\\d+$)(?!.*\\.\\.)[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$",
                maxLength: 128,
                description: "Client-provided job ID for SSE progress tracking",
              },
            },
          },
          example: {
            image: "photo.png",
            mask: "photo.png",
            format: "auto",
            quality: 95,
            clientJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
          },
        },
      },
    },
  },
  ocr: {
    operationId: "extractText",
    summary: "OCR / text extraction",
    description:
      "Extract text from an image locally. The built-in Fast tier uses\nTesseract. Balanced and Best use the optional signed RapidOCR runtime\nwith pinned PP-OCR ONNX models. Explicit tier requests never silently\ndowngrade to another tier.\n",
    requestBody: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            required: ["file"],
            properties: {
              file: {
                type: "string",
                format: "binary",
                maxLength: 536870912,
                description: "Image file to extract text from",
              },
              settings: {
                type: "string",
                description:
                  'JSON string with options:\n- `quality` (string, optional) - One of: fast, balanced, best. When both quality and engine are omitted, uses the best available tier in this order: best, balanced, fast. Korean never selects fast; it uses best, then balanced, or returns an accurate-runtime install/compatibility error\n- `language` (string, default "auto") - One of: auto, en, de, fr, es, zh, ja, ko, ar. Korean and Arabic are unsupported by fast and the legacy tesseract alias\n- `enhance` (boolean, optional) - Improve local contrast. Fast applies it directly; accurate tiers retain the variant only when calibrated scoring improves the result. Defaults to true for Best and false for Fast/Balanced\n- `engine` (string, deprecated) - Compatibility alias: tesseract maps to fast; the legacy paddleocr value maps to balanced but does not load PaddlePaddle\n',
              },
              clientJobId: {
                type: "string",
                pattern: "^(?!\\d+$)(?!.*\\.\\.)[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$",
                maxLength: 128,
              },
            },
          },
          example: {
            file: "photo.png",
            settings: "{}",
            clientJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
          },
        },
      },
    },
    response202: {
      description:
        "Accepted after validation and enqueueing. Track progress via SSE at /api/v1/jobs/{jobId}/progress; processing failures arrive in the terminal failed event.",
      headers: {
        Location: {
          description: "Status URL for the job (same value as statusUrl).",
          schema: {
            type: "string",
          },
        },
      },
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["jobId", "async"],
            properties: {
              statusUrl: {
                type: "string",
                example: "/api/v1/jobs/3f9c2a1e",
              },
              progressUrl: {
                type: "string",
                example: "/api/v1/jobs/3f9c2a1e/progress",
              },
              jobId: {
                type: "string",
              },
              progressJobId: {
                type: "string",
              },
              artifactJobId: {
                type: "string",
              },
              async: {
                type: "boolean",
                const: true,
              },
            },
          },
          example: {
            statusUrl: "/api/v1/jobs/3f9c2a1e",
            progressUrl: "/api/v1/jobs/3f9c2a1e/progress",
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            progressJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            artifactJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            async: true,
          },
        },
      },
    },
    extraResponses: {
      "409": {
        description: "Requested Balanced/Best runtime is not installed",
        content: {
          "application/json": {
            schema: {
              $ref: "#/components/schemas/FeatureNotInstalledError",
            },
          },
        },
      },
      "413": {
        description:
          "The image is over the upload limit (`MAX_UPLOAD_SIZE_MB`, never more than 512 MiB for OCR).",
        content: {
          "application/json": {
            schema: {
              $ref: "#/components/schemas/Error",
            },
          },
        },
      },
      "501": {
        description: "Requested Balanced/Best runtime is incompatible with this host",
        content: {
          "application/json": {
            schema: {
              $ref: "#/components/schemas/FeatureNotInstalledError",
            },
          },
        },
      },
      "503": {
        description:
          "The server could not add the OCR job to its queue (`OCR_QUEUE_FAILED`). Retry shortly; if it persists, check that Redis is running and reachable.",
        content: {
          "application/json": {
            schema: {
              $ref: "#/components/schemas/Error",
            },
          },
        },
      },
    },
    include422: false,
  },
  "ocr-pdf": {
    description:
      "Extract text from scanned PDF documents page by page. Fast uses the\nbuilt-in Tesseract runtime. Balanced and Best use the optional signed\nRapidOCR runtime with pinned PP-OCR ONNX models. Explicit tier requests\nnever silently downgrade. A request can select at most\nMAX_OCR_PDF_PAGES pages (default 50; 0 means unlimited).\n",
    fileDescription: "PDF file to process (.pdf)",
    fileSchemaExtra: {
      maxLength: 536870912,
    },
    settingsDescription:
      'JSON string with options:\n- `quality` (string, optional) - One of: fast, balanced, best. When both quality and engine are omitted, uses the best available tier in this order: best, balanced, fast. Korean never selects fast; it uses best, then balanced, or returns an accurate-runtime install/compatibility error\n- `language` (string, default "auto") - One of: auto, en, de, fr, es, zh, ja, ko, ar. Korean and Arabic are unsupported by fast and the legacy tesseract alias\n- `pages` (string, default "all") - Page selection, e.g. "all", "1-3", "1,3,5"\n- `enhance` (boolean, optional) - Improve local contrast. Fast applies it directly; accurate tiers retain the variant only when calibrated scoring improves the result. Defaults to true for Best and false for Fast/Balanced\n- `outputFormat` (string, default "text") - One of: text, pdf. text returns a plain-text transcript; pdf returns the selected pages as a searchable PDF with an invisible text layer. pdf works with every quality tier; balanced and best need an accurate OCR pack with text-layer support, and a pack built before it returns 501 FEATURE_INCOMPATIBLE (ocr-pack-update-required)\n- `engine` (string, deprecated) - Compatibility alias: tesseract maps to fast; the legacy paddleocr value maps to balanced but does not load PaddlePaddle\n',
    response202: {
      description:
        "Accepted for async processing. Track progress via SSE at /api/v1/jobs/{jobId}/progress.",
      headers: {
        Location: {
          description: "Status URL for the job (same value as statusUrl).",
          schema: {
            type: "string",
          },
        },
      },
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["jobId", "async"],
            properties: {
              statusUrl: {
                type: "string",
                example: "/api/v1/jobs/3f9c2a1e",
              },
              progressUrl: {
                type: "string",
                example: "/api/v1/jobs/3f9c2a1e/progress",
              },
              jobId: {
                type: "string",
              },
              progressJobId: {
                type: "string",
              },
              artifactJobId: {
                type: "string",
              },
              async: {
                type: "boolean",
                const: true,
              },
            },
          },
          example: {
            statusUrl: "/api/v1/jobs/3f9c2a1e",
            progressUrl: "/api/v1/jobs/3f9c2a1e/progress",
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            progressJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            artifactJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            async: true,
          },
        },
      },
    },
    extraResponses: {
      "409": {
        description: "Requested Balanced/Best runtime is not installed",
        content: {
          "application/json": {
            schema: {
              $ref: "#/components/schemas/FeatureNotInstalledError",
            },
          },
        },
      },
      "413": {
        description:
          "The PDF is over the upload limit (`MAX_UPLOAD_SIZE_MB`, never more than 512 MiB for OCR).",
        content: {
          "application/json": {
            schema: {
              $ref: "#/components/schemas/Error",
            },
          },
        },
      },
      "501": {
        description: "Requested Balanced/Best runtime is incompatible with this host",
        content: {
          "application/json": {
            schema: {
              $ref: "#/components/schemas/FeatureNotInstalledError",
            },
          },
        },
      },
      "503": {
        description:
          "The server could not add the PDF OCR job to its queue (`OCR_QUEUE_FAILED`). Retry shortly; if it persists, check that Redis is running and reachable.",
        content: {
          "application/json": {
            schema: {
              $ref: "#/components/schemas/Error",
            },
          },
        },
      },
    },
  },
  "blur-faces": {
    description: "Detect and blur faces in an image for privacy. Uses OpenCV. Runs locally.",
    settingsDescription:
      "JSON string with options:\n- `blurRadius` (number 1-100, default 30) - Blur strength radius\n- `sensitivity` (number 0-1, default 0.5) - Face detection sensitivity\n",
  },
  "smart-crop": {
    summary: "Smart crop",
    description: "Smart crop with three modes - subject focus, face focus, or auto trim.",
    settingsDescription:
      'JSON string with options:\n- `mode` (string, default "subject") - One of: subject, face, trim, attention (alias for subject), content (alias for trim)\n- `strategy` (string, default "attention") - One of: attention, entropy (subject mode)\n- `width` (integer, optional) - Target width in pixels\n- `height` (integer, optional) - Target height in pixels\n- `padding` (integer 0-50, default 0) - Padding percentage around focus area\n- `facePreset` (string, default "head-shoulders") - One of: closeup, head-shoulders, upper-body, half-body (face mode)\n- `sensitivity` (number 0-1, default 0.5) - Face detection sensitivity (face mode)\n- `threshold` (integer 0-255, default 30) - Trim tolerance (trim mode)\n- `padToSquare` (boolean, default false) - Pad to square after trimming (trim mode)\n- `padColor` (string, default "#ffffff") - Hex color for padding (trim mode)\n- `targetSize` (integer, optional) - Target size for padded output (trim mode)\n- `quality` (integer 1-100, optional) - Output quality\n',
    includeClientJobId: false,
    response200Description: "Processed image",
    response202: null,
    include422: false,
  },
  "product-photo-finish": {
    description:
      "Crop a studio product photo around the object and lift its exposure. Background removal finds the\nobject, the crop grows by the margin and is cut from the original, and a per-image gamma lift\nbrightens dark objects without touching a black backdrop. Requires the background-removal feature\nbundle to be installed.\n",
    settingsDescription:
      'JSON string with options:\n- `margin` (integer 0-50, default 6) - Space kept around the object, as a percent of its size split across both sides\n- `liftStrength` (number 0-2, default 1) - Multiplier on the exposure lift; 0 leaves the exposure alone\n- `backdrop` (string, default "keep") - One of: keep, color\n- `backgroundColor` (string, default "#ffffff") - Hex color used when backdrop is color\n- `outputFormat` (string, default "png") - One of: png, jpeg, webp, avif\n- `quality` (integer 1-100, optional) - Output quality for jpeg, webp, and avif\n',
  },
  "remove-text-watermark": {
    description:
      "Erase a text watermark. Give fixed regions (fractions of the image, so one preset fits any\nphoto size), turn on detection to find the text with OCR, or both: detection then stays inside\nthe regions. The mask is inpainted with LaMa. When detection finds nothing the image comes back\nunchanged with a warning. Requires the Object Eraser feature bundle; the Balanced and Best\ndetectors also need the OCR pack.\n",
    settingsDescription:
      'JSON string with options:\n- `regions` (array, max 8, default []) - Rectangles `{x, y, width, height}` as fractions 0-1 of the image\n- `detect` (boolean, default false) - Find text with OCR instead of erasing the regions as drawn\n- `sensitivity` (integer 0-100, default 50) - Higher also erases text the detector is less sure about\n- `padding` (integer 0-100, default 20) - Percent of each text box height added on every side\n- `detector` (string, default "fast") - One of: fast, balanced, best\n- `language` (string, default "en") - One of: auto, en, de, fr, es, zh, ja, ko, ar\n- `outputFormat` (string, default "png") - One of: png, jpeg, webp, avif\n- `quality` (integer 1-100, optional) - Output quality for jpeg, webp, and avif\n',
  },
  "image-enhancement": {
    operationId: "enhanceImage",
    summary: "Image enhancement",
    description:
      "AI-powered automatic image enhancement. Analyzes the image and applies\ncorrections for exposure, contrast, white balance, saturation, sharpness,\nand noise based on the selected scene mode.\n",
    settingsDescription:
      'JSON string with options:\n- `mode` (string, default "auto") - One of: auto, portrait, landscape, low-light, food, document\n- `intensity` (number 0-100, default 50) - Overall enhancement intensity\n- `corrections` (object, optional) - Toggle individual corrections:\n  - `exposure` (boolean, default true)\n  - `contrast` (boolean, default true)\n  - `whiteBalance` (boolean, default true)\n  - `saturation` (boolean, default true)\n  - `sharpness` (boolean, default true)\n  - `denoise` (boolean, default true)\n- `deepEnhance` (boolean, default false) - Use AI noise removal for deeper enhancement (requires noise-removal feature)\n',
    include422: false,
  },
  "enhance-faces": {
    summary: "Face enhancement",
    description:
      "AI-powered face enhancement using GFPGAN or CodeFormer. Detects faces\nin the image and enhances facial details, skin texture, and clarity.\nRequires the enhance-faces feature bundle to be installed.\n",
    fileDescription: "Image file containing faces",
    settingsDescription:
      'JSON string with options:\n- `model` (string, default "auto") - One of: auto, gfpgan, codeformer\n- `strength` (number 0-1, default 0.8) - Enhancement strength\n- `onlyCenterFace` (boolean, default false) - Only enhance the center face\n- `sensitivity` (number 0-1, default 0.5) - Face detection sensitivity\n',
  },
  colorize: {
    operationId: "colorizeImage",
    summary: "Colorize",
    description:
      "AI-powered photo colorization. Converts black-and-white or grayscale\nphotographs to full color using DDColor with OpenCV DNN fallback. Requires\nthe colorize feature bundle to be installed.\n",
    fileDescription: "Grayscale or B&W image file",
    settingsDescription:
      'JSON string with options:\n- `intensity` (number 0-1, default 1.0) - Colorization intensity\n- `model` (string, default "auto") - One of: auto, ddcolor, opencv\n',
  },
  "noise-removal": {
    operationId: "removeNoise",
    summary: "Noise removal",
    description:
      "AI-powered noise removal using the Python sidecar. Supports multiple\nquality tiers from quick preview to maximum quality. Requires the\nnoise-removal feature bundle to be installed.\n",
    settingsDescription:
      'JSON string with options:\n- `tier` (string, default "balanced") - One of: quick, balanced, quality, maximum\n- `strength` (number, default 50) - Denoising strength\n- `detailPreservation` (number, default 50) - Detail preservation level\n- `colorNoise` (number, default 30) - Color noise reduction\n- `format` (string, default "original") - One of: original, png, jpeg, webp, avif, jxl\n- `quality` (number, default 90) - Output quality (1-100)\n',
  },
  "red-eye-removal": {
    operationId: "removeRedEye",
    summary: "Red-eye removal",
    description:
      "AI-powered red-eye detection and removal. Detects faces and corrects\nred-eye artifacts in photographs. Requires the red-eye-removal feature\nbundle to be installed.\n",
    settingsDescription:
      "JSON string with options:\n- `sensitivity` (number 0-100, default 50) - Detection sensitivity\n- `strength` (number 0-100, default 70) - Correction strength\n- `format` (string, optional) - Output format\n- `quality` (number 1-100, default 90) - Output quality\n",
  },
  "restore-photo": {
    summary: "Photo restoration",
    description:
      "AI-powered photo restoration pipeline. Repairs scratches, enhances faces,\ndenoises, and optionally colorizes old or damaged photographs. Requires\nthe photo-restoration feature bundle to be installed.\n",
    settingsDescription:
      "JSON string with options:\n- `scratchRemoval` (boolean, default true) - Enable scratch repair\n- `faceEnhancement` (boolean, default true) - Enhance detected faces\n- `fidelity` (number 0-1, default 0.7) - Face enhancement fidelity\n- `denoise` (boolean, default true) - Enable denoising\n- `denoiseStrength` (number 0-100, default 25) - Denoising strength\n- `colorize` (boolean, default false) - Colorize grayscale photos\n- `colorizeStrength` (number 0-100, default 85) - Colorization strength\n",
  },
  "passport-photo": {
    requestBody: null,
    operationId: "passportPhotoTool",
    description:
      "Guidance endpoint for the two-phase passport photo flow. Use\n`/api/v1/tools/image/passport-photo/analyze` to analyze an image,\nthen `/api/v1/tools/image/passport-photo/generate` to create the final\npassport photo. This base route returns a 400 guidance error when the\nrequired feature bundles are installed, or 409 when they are missing.\n",
    response202: null,
    response400Description: "Use the analyze or generate endpoint",
  },
  "content-aware-resize": {
    summary: "Content-aware resize",
    description:
      "Resize an image using seam carving to intelligently remove or insert content while preserving important features.",
    settingsDescription:
      "JSON string with options:\n- `width` (number, optional) - Target width in pixels\n- `height` (number, optional) - Target height in pixels\n- `protectFaces` (boolean, default false) - Detect and protect faces from distortion\n- `blurRadius` (number 0-20, default 4) - Blur radius for energy map\n- `sobelThreshold` (number 1-20, default 2) - Edge detection threshold\n- `square` (boolean, default false) - Crop to square aspect ratio\n\nAt least one of `width`, `height`, or `square` must be provided.\n",
    include422: false,
  },
  "ai-canvas-expand": {
    summary: "AI canvas expand (experimental)",
    description:
      "Expand an image canvas using AI outpainting. Extends the image in any\ndirection by generating new content that blends seamlessly with the\noriginal. Uses LaMa-based outpainting. Requires the ai-canvas-expand\nfeature bundle to be installed.\n",
    fileDescription: "Image file to expand",
    settingsDescription:
      'JSON string with options:\n- `extendTop` (integer >= 0, default 0) - Pixels to extend upward\n- `extendRight` (integer >= 0, default 0) - Pixels to extend rightward\n- `extendBottom` (integer >= 0, default 0) - Pixels to extend downward\n- `extendLeft` (integer >= 0, default 0) - Pixels to extend leftward\n- `tier` (string, default "balanced") - One of: fast, balanced, high\n- `format` (string, default "auto") - One of: auto, png, jpg, jpeg, webp, tiff, gif, avif, heic, heif, jxl\n- `quality` (integer 1-100, default 95) - Output quality\n\nAt least one extend direction must be greater than 0.\n',
    response400Description: "Invalid input (or no extend direction > 0)",
  },
  "transcribe-audio": {
    description:
      "AI-powered speech-to-text transcription using faster-whisper. Outputs\nplain text, SRT, or VTT subtitle formats. Requires the transcription\nfeature bundle to be installed.\n",
    fileDescription: "Audio file to transcribe",
    settingsDescription:
      'JSON string with options:\n- `language` (string, default "auto") - One of: auto, en, de, fr, es, zh, ja, ko, id, th, vi\n- `outputFormat` (string, default "txt") - One of: txt, srt, vtt\n',
  },
  "stem-separation": {
    summary: "Separate stems",
    description:
      "Split a song into stems with Demucs. Two-stem mode returns vocals and\naccompaniment; four-stem mode returns drums, bass, other and vocals. Every\nstem is a separate file in the returned ZIP. Requires the `stem-separation`\nfeature bundle to be installed.\n",
    fileDescription: "Audio file to separate",
    requestExample: {
      file: "song.mp3",
      settings: '{"mode":"four-stem","model":"htdemucs","outputFormat":"mp3"}',
      clientJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
    },
    settingsDescription:
      'JSON string with options:\n- `mode` (string, default "two-stem") - One of: two-stem, four-stem\n- `model` (string, default "htdemucs") - One of: htdemucs, htdemucs_ft (four models, slower, higher quality)\n- `outputFormat` (string, default "mp3") - One of: mp3, wav, flac\n',
  },
  "auto-subtitles": {
    description:
      "AI-powered subtitle generation from video audio tracks using\nfaster-whisper. Supports auto-detection and 10 explicit languages.\nRequires the transcription feature bundle to be installed.\n",
    fileDescription: "Video file to transcribe",
    settingsDescription:
      'JSON string with options:\n- `language` (string, default "auto") - One of: auto, en, de, fr, es, zh, ja, ko, id, th, vi\n- `format` (string, default "srt") - One of: srt, vtt\n',
  },
  "transparency-fixer": {
    operationId: "fixTransparency",
    summary: "Fix fake transparency",
    description:
      'Fix "fake transparent" PNGs that have fringing, halos, or semi-transparent\nartifacts from a previous background removal. Uses BiRefNet HR-matting\n(2048x2048) to produce a clean alpha channel with configurable defringe\nprocessing. Falls back to birefnet-general, then u2net on OOM. Requires\nthe background-removal feature bundle to be installed.\n',
    fileDescription: "PNG image with fake or damaged transparency",
    settingsDescription:
      'JSON string with options:\n- `defringe` (number 0-100, default 30) - Edge defringe strength to remove color contamination\n- `outputFormat` (string, default "png") - One of: png, webp\n- `removeWatermark` (boolean, default false) - Apply median filter to reduce watermark artifacts before matting\n',
  },
  "background-replace": {
    summary: "Background replace",
    description:
      "AI-powered background replacement. Removes the subject's background\nand composites it onto a solid color or gradient. Requires the\nbackground-removal feature bundle to be installed.\n",
    settingsDescription:
      'JSON string with options:\n- `backgroundType` (string, default "color") - One of: color, gradient\n- `color` (string, default "#ffffff") - Background hex color (when backgroundType is color)\n- `gradientColor1` (string, optional) - First gradient hex color\n- `gradientColor2` (string, optional) - Second gradient hex color\n- `gradientAngle` (integer 0-360, default 180) - Gradient angle in degrees\n- `feather` (integer 0-20, default 0) - Edge feathering radius\n- `format` (string, default "png") - One of: png, webp\n',
  },
  "blur-background": {
    summary: "Blur background",
    description:
      "AI-powered background blur. Removes the background, blurs the\noriginal, and composites the sharp subject on top. Requires the\nbackground-removal feature bundle to be installed.\n",
    settingsDescription:
      'JSON string with options:\n- `intensity` (integer 1-100, default 50) - Blur intensity\n- `feather` (integer 0-20, default 0) - Edge feathering radius\n- `format` (string, default "png") - One of: png, webp\n',
  },
  "watermark-text": {
    operationId: "addTextWatermark",
    summary: "Text watermark",
    description: "Add a text watermark to an image.",
    settingsDescription:
      'JSON string with options:\n- `text` (string 1-500, required) - Watermark text\n- `fontSize` (number 8-16383, default 48) - Font size in pixels\n- `color` (hex string, default "#000000") - Text color\n- `opacity` (number 0-100, default 50) - Opacity percentage\n- `position` (string, default "center") - One of: center, top-left, top-right, bottom-left, bottom-right, tiled\n- `rotation` (number -360 to 360, default 0) - Text rotation angle\n',
    include422: false,
  },
  "watermark-image": {
    operationId: "addImageWatermark",
    summary: "Image watermark",
    description: "Add an image watermark overlay.",
    requestBody: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            required: ["file", "watermark"],
            properties: {
              file: {
                type: "string",
                format: "binary",
                description: "Main image file",
              },
              watermark: {
                type: "string",
                format: "binary",
                description: "Watermark overlay image",
              },
              settings: {
                type: "string",
                description:
                  'JSON string with options:\n- `position` (string, default "bottom-right") - One of: center, top-left, top-right, bottom-left, bottom-right\n- `opacity` (number 0-100, default 50) - Watermark opacity percentage\n- `scale` (number 1-100, default 25) - Watermark size as percentage of base image\n',
              },
            },
          },
          example: {
            file: "photo.png",
            watermark: "photo.png",
            settings: "{}",
          },
        },
      },
    },
    include422: false,
  },
  "text-overlay": {
    operationId: "addTextOverlay",
    summary: "Text overlay",
    description: "Add styled text overlay with optional background box.",
    settingsDescription:
      'JSON string with options:\n- `text` (string, required) - Overlay text. There is no fixed length limit; the settings payload size is the bound\n- `fontSize` (number 8-200, default 48) - Font size in pixels\n- `color` (hex string, default "#FFFFFF") - Text color\n- `position` (string, default "bottom") - One of: top, center, bottom, custom\n- `x` (number 0-100, default 50) - Horizontal centre of the text as a percentage of image width; used when position is custom\n- `y` (number 0-100, default 50) - Vertical centre of the text as a percentage of image height; used when position is custom\n- `wrap` (boolean, default true) - Wrap long text onto several lines\n- `maxWidth` (number 10-100, default 90) - Widest a wrapped line may get, as a percentage of image width\n- `backgroundBox` (boolean, default false) - Show background box behind text\n- `backgroundColor` (hex string, default "#000000") - Background box color\n- `shadow` (boolean, default true) - Add text shadow\n',
    include422: false,
  },
  annotate: {
    operationId: "annotateImage",
    summary: "Annotate Image",
    description:
      "Annotate an image using an optional transparent overlay PNG layer or declarative arrow, shape, text, and blur items.",
    multiFile: true,
    fileDescription: "Source image file, optionally followed by a transparent PNG overlay layer",
    settingsDescription:
      'JSON string with options:\n- `annotations` (array, default []) - Declarative annotation items (arrow, rect, ellipse, line, text, blur) with coordinates, color, strokeWidth, fontSize, opacity, and blurSigma\n- `format` (string, default "auto") - One of: auto, png, jpeg, jpg, webp, avif, tiff\n- `quality` (integer 1-100, default 95) - Output compression quality for lossy formats\n',
    includeClientJobId: true,
    requestExample: {
      file: ["photo.png"],
      settings: "{}",
      clientJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
    },
    response200Description: "Annotated image",
    include422: false,
  },
  compose: {
    operationId: "composeImages",
    summary: "Image composition",
    description: "Composite an overlay image onto a base image with blend modes.",
    requestBody: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            required: ["file", "overlay"],
            properties: {
              file: {
                type: "string",
                format: "binary",
                description: "Base image file",
              },
              overlay: {
                type: "string",
                format: "binary",
                description: "Overlay image file",
              },
              settings: {
                type: "string",
                description:
                  'JSON string with options:\n- `x` (number, default 0) - Horizontal offset of overlay\n- `y` (number, default 0) - Vertical offset of overlay\n- `opacity` (number 0-100, default 100) - Overlay opacity percentage\n- `blendMode` (string, default "over") - One of: over, multiply, screen, overlay, darken, lighten, hard-light, soft-light, difference, exclusion\n',
              },
            },
          },
          example: {
            file: "photo.png",
            overlay: "photo.png",
            settings: "{}",
          },
        },
      },
    },
    include422: false,
  },
  "meme-generator": {
    requestBody: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            properties: {
              file: {
                type: "string",
                format: "binary",
                description: "Custom image file (optional if using templateId)",
              },
              settings: {
                type: "string",
                description:
                  'JSON string with options:\n- `templateId` (string, optional) - ID of a meme template from /api/v1/meme-templates\n- `textLayout` (string, default "top-bottom") - One of: top-bottom, top-only, bottom-only, center, side-by-side\n- `textBoxes` (array of {id, text}) - Text content for each position\n- `fontFamily` (string, default "anton") - One of: anton, arial-black, comic-sans, montserrat, bebas-neue, permanent-marker, roboto\n- `fontSize` (number 8-200, optional) - Font size in pixels\n- `textColor` (hex string, default "#ffffff") - Text color\n- `strokeColor` (hex string, default "#000000") - Text outline color\n- `textAlign` (string, default "center") - One of: left, center, right\n- `allCaps` (boolean, default true) - Convert text to uppercase\n',
              },
            },
          },
          example: {
            file: "photo.png",
            settings: "{}",
          },
        },
        "application/json": {
          schema: {
            type: "object",
            description: "Template mode - send templateId and textBoxes as JSON body",
            properties: {
              templateId: {
                type: "string",
                description: "ID of a meme template",
              },
              textBoxes: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: {
                      type: "string",
                    },
                    text: {
                      type: "string",
                    },
                  },
                },
              },
            },
          },
          example: {
            templateId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            textBoxes: [
              {
                id: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
                text: "example",
              },
            ],
          },
        },
      },
    },
    operationId: "generateMeme",
    summary: "Meme generator",
    description:
      "Create memes using templates or custom images. Supports two modes: (1) Template mode - send JSON body with `templateId` and `textBoxes`. (2) Custom image mode - send multipart with `file` and `settings`.\n",
    response200Description: "Processed meme image",
    response400Description: "Invalid input or template not found",
  },
  info: {
    operationId: "getImageInfo",
    summary: "Image info",
    description:
      "Get detailed metadata about an image including dimensions, format, color space, and EXIF data.",
    fileDescription: "Image file to inspect",
    response200: {
      description: "Image metadata",
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: {
              width: {
                type: "integer",
              },
              height: {
                type: "integer",
              },
              filename: {
                type: "string",
              },
              format: {
                type: "string",
              },
              colorSpace: {
                type: "string",
              },
              channels: {
                type: "integer",
              },
              bitDepth: {
                type: "string",
              },
              density: {
                type: ["integer", "null"],
              },
              hasAlpha: {
                type: "boolean",
              },
              fileSize: {
                type: "integer",
              },
              hasExif: {
                type: "boolean",
              },
              isProgressive: {
                type: "boolean",
              },
              orientation: {
                type: ["integer", "null"],
              },
              hasProfile: {
                type: "boolean",
              },
              hasIcc: {
                type: "boolean",
              },
              hasXmp: {
                type: "boolean",
              },
              pages: {
                type: "integer",
              },
              histogram: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    channel: {
                      type: "string",
                    },
                    min: {
                      type: "number",
                    },
                    max: {
                      type: "number",
                    },
                    mean: {
                      type: "number",
                    },
                    stdev: {
                      type: "number",
                    },
                  },
                },
              },
            },
          },
          example: {
            width: 1,
            height: 1,
            filename: "photo.png",
            format: "example",
            colorSpace: "example",
            channels: 1,
            bitDepth: "example",
            density: 1,
            hasAlpha: true,
            fileSize: 1,
            hasExif: true,
            isProgressive: true,
            orientation: 1,
            hasProfile: true,
            hasIcc: true,
            hasXmp: true,
            pages: 1,
            histogram: [
              {
                channel: "example",
                min: 1,
                max: 1,
                mean: 1,
                stdev: 1,
              },
            ],
          },
        },
      },
    },
  },
  "alt-text": {
    summary: "Generate alt text",
    description:
      "Describe an image in one sentence for use as an `alt` attribute. Runs the\nSalesforce BLIP image-captioning model locally and returns a plain-text\ncaption. Requires the `blip-image-captioning` feature bundle. Captions\nare model-generated, so review them before publishing.\n",
    fileDescription: "Image file to describe",
    requestExample: {
      file: "photo.jpg",
      settings: '{"length":"short","style":"neutral"}',
      clientJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
    },
  },
  compare: {
    operationId: "compareImages",
    summary: "Image compare",
    description: "Compare two images and generate a visual difference report.",
    requestBody: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            required: ["file1", "file2"],
            properties: {
              file1: {
                type: "string",
                format: "binary",
                description: "First image to compare",
              },
              file2: {
                type: "string",
                format: "binary",
                description: "Second image to compare",
              },
            },
          },
          example: {
            file1: "photo.png",
            file2: "photo.png",
          },
        },
      },
    },
    response200: {
      description: "Comparison result",
      content: {
        "application/json": {
          schema: {
            allOf: [
              {
                $ref: "#/components/schemas/ToolResponse",
              },
              {
                type: "object",
                properties: {
                  similarity: {
                    type: "number",
                    description: "Similarity percentage (0-100)",
                  },
                  dimensions: {
                    type: "object",
                    properties: {
                      width: {
                        type: "integer",
                      },
                      height: {
                        type: "integer",
                      },
                    },
                  },
                },
              },
            ],
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.png",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            similarity: 1,
            dimensions: {
              width: 1,
              height: 1,
            },
          },
        },
      },
    },
  },
  "find-duplicates": {
    summary: "Find duplicates",
    description: "Find duplicate images in a set using perceptual hashing.",
    multiFile: true,
    fileDescription: "Multiple image files to check for duplicates",
    settingsDescription:
      "JSON string with options:\n- `threshold` (number 0-20, default 8) - Hamming distance threshold for duplicate detection\n",
    response200: {
      description: "Duplicate groups",
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: {
              totalImages: {
                type: "integer",
              },
              duplicateGroups: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    groupId: {
                      type: "integer",
                    },
                    files: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          filename: {
                            type: "string",
                          },
                          similarity: {
                            type: "number",
                          },
                          width: {
                            type: "integer",
                          },
                          height: {
                            type: "integer",
                          },
                          fileSize: {
                            type: "integer",
                          },
                          format: {
                            type: "string",
                          },
                          isBest: {
                            type: "boolean",
                          },
                          thumbnail: {
                            type: ["string", "null"],
                          },
                        },
                      },
                    },
                  },
                },
              },
              uniqueImages: {
                type: "integer",
              },
              spaceSaveable: {
                type: "integer",
              },
              skippedFiles: {
                type: "array",
                description: "Files that could not be processed (present only when non-empty)",
                items: {
                  type: "object",
                  properties: {
                    filename: {
                      type: "string",
                    },
                    reason: {
                      type: "string",
                    },
                  },
                },
              },
            },
          },
          example: {
            totalImages: 1,
            duplicateGroups: [
              {
                groupId: 1,
                files: [
                  {
                    filename: "photo.png",
                    similarity: 1,
                    width: 1,
                    height: 1,
                    fileSize: 1,
                    format: "example",
                    isBest: true,
                    thumbnail: "example",
                  },
                ],
              },
            ],
            uniqueImages: 1,
            spaceSaveable: 1,
            skippedFiles: [
              {
                filename: "photo.png",
                reason: "example",
              },
            ],
          },
        },
      },
    },
  },
  "color-palette": {
    operationId: "extractColorPalette",
    summary: "Color palette",
    description: "Extract the dominant colors from an image.",
    fileDescription: "Image file to analyze",
    response200: {
      description: "Dominant colors",
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: {
              filename: {
                type: "string",
              },
              colors: {
                type: "array",
                items: {
                  type: "string",
                },
                description: "Hex color strings",
              },
              count: {
                type: "integer",
              },
            },
          },
          example: {
            filename: "photo.png",
            colors: ["example"],
            count: 1,
          },
        },
      },
    },
    include422: false,
  },
  "qr-generate": {
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["text"],
            properties: {
              text: {
                type: "string",
                maxLength: 7089,
                description:
                  "Text to encode in the QR code (up to 7089 characters; actual capacity depends on the error correction level and encoding)",
              },
              size: {
                type: "integer",
                minimum: 100,
                maximum: 10000,
                default: 400,
                description: "Image size in pixels",
              },
              errorCorrection: {
                type: "string",
                enum: ["L", "M", "Q", "H"],
                default: "M",
              },
              foreground: {
                type: "string",
                default: "#000000",
                description: "Foreground color (hex)",
              },
              background: {
                type: "string",
                default: "#FFFFFF",
                description: "Background color (hex)",
              },
            },
          },
          example: {
            text: "example",
            size: 400,
            errorCorrection: "M",
            foreground: "#000000",
            background: "#FFFFFF",
          },
        },
      },
    },
    operationId: "generateQrCode",
    summary: "QR code generator",
    description:
      "Generate a QR code image from text. This tool accepts a JSON body, not multipart.",
    response200Description: "Generated QR code",
    include422: false,
    extraResponses: {
      "503": {
        $ref: "#/components/responses/ServiceUnavailable",
      },
    },
  },
  "html-to-image": {
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            oneOf: [
              {
                required: ["url"],
              },
              {
                required: ["html"],
              },
            ],
            properties: {
              url: {
                type: "string",
                format: "uri",
                description:
                  "URL to capture (http/https only). Provide either url or html, not both.",
              },
              html: {
                type: "string",
                minLength: 1,
                maxLength: 5000000,
                description:
                  "HTML document to render instead of a URL, up to 5 MB (5,000,000 characters). Provide either url or html, not both.",
              },
              format: {
                type: "string",
                enum: ["jpg", "png", "webp"],
                default: "png",
              },
              quality: {
                type: "integer",
                minimum: 1,
                maximum: 100,
                default: 90,
              },
              fullPage: {
                type: "boolean",
                default: false,
              },
              devicePreset: {
                type: "string",
                enum: ["desktop", "tablet", "mobile", "custom"],
                default: "desktop",
              },
              viewportWidth: {
                type: "integer",
                minimum: 320,
                maximum: 3840,
                default: 1280,
              },
              viewportHeight: {
                type: "integer",
                minimum: 320,
                maximum: 2160,
                default: 720,
              },
              clientJobId: {
                type: "string",
                pattern: "^(?!\\d+$)(?!.*\\.\\.)[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$",
                maxLength: 128,
                description: "Client-provided job ID for SSE progress tracking",
              },
            },
          },
          example: {
            url: "https://example.com/",
            format: "png",
            quality: 90,
            fullPage: false,
            devicePreset: "desktop",
            viewportWidth: 1280,
            viewportHeight: 720,
          },
        },
      },
    },
    operationId: "captureWebpage",
    summary: "Capture webpage as image",
    description:
      "Capture a webpage or an inline HTML document as a high-quality screenshot image. Accepts a JSON body with either a URL or HTML, plus capture options. Inline HTML is limited to 5 MB, and the viewport is 320-3840 pixels wide and 320-2160 pixels tall. The capture runs as a queued job. A capture that finishes inside the sync window answers 200 with the result; a slower one answers 202 with a job id, and the result arrives on the job's progress stream at /api/v1/jobs/{jobId}/progress. Releases up to 2.3.0 always held the request open and answered 200.",
    response200Description: "Screenshot captured successfully",
    response202: true,
    response400Description: "Invalid URL or parameters",
    include422: false,
    extraResponses: {
      "429": {
        $ref: "#/components/responses/RateLimited",
      },
      "503": {
        description:
          "Browser service unavailable (`BROWSER_NOT_AVAILABLE` when Chromium is not installed, `BROWSER_CRASHED` when the browser was disabled or became unavailable after repeated render crashes), or the server cannot store the capture input or result (`workspace-cap`, `disk-free-floor`, `storage-full`, `storage-not-writable`, `storage-write-failed`, or `storage-unavailable`). Retry after a short wait; a storage fault clears when space is freed or the storage service recovers.",
        content: {
          "application/json": {
            schema: {
              $ref: "#/components/schemas/Error",
            },
          },
        },
      },
      "504": {
        description: "Page load timeout",
        content: {
          "application/json": {
            schema: {
              $ref: "#/components/schemas/Error",
            },
          },
        },
      },
    },
  },
  "barcode-read": {
    operationId: "readBarcode",
    summary: "Barcode reader",
    description: "Read QR codes and barcodes from an image.",
    fileDescription: "Image file containing barcode or QR code",
    settingsDescription:
      "JSON string with options:\n- `tryHarder` (boolean, default true) - Enable more aggressive barcode detection\n",
    response200: {
      description: "Decoded barcode data",
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: {
              filename: {
                type: "string",
              },
              barcodes: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    type: {
                      type: "string",
                    },
                    text: {
                      type: "string",
                    },
                    position: {
                      type: "object",
                      properties: {
                        topLeft: {
                          type: "object",
                          properties: {
                            x: {
                              type: "number",
                            },
                            y: {
                              type: "number",
                            },
                          },
                        },
                        topRight: {
                          type: "object",
                          properties: {
                            x: {
                              type: "number",
                            },
                            y: {
                              type: "number",
                            },
                          },
                        },
                        bottomLeft: {
                          type: "object",
                          properties: {
                            x: {
                              type: "number",
                            },
                            y: {
                              type: "number",
                            },
                          },
                        },
                        bottomRight: {
                          type: "object",
                          properties: {
                            x: {
                              type: "number",
                            },
                            y: {
                              type: "number",
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
              annotatedUrl: {
                type: ["string", "null"],
              },
              previewUrl: {
                type: ["string", "null"],
              },
            },
          },
          example: {
            filename: "photo.png",
            barcodes: [
              {
                type: "example",
                text: "example",
                position: {
                  topLeft: {
                    x: 1,
                    y: 1,
                  },
                  topRight: {
                    x: 1,
                    y: 1,
                  },
                  bottomLeft: {
                    x: 1,
                    y: 1,
                  },
                  bottomRight: {
                    x: 1,
                    y: 1,
                  },
                },
              },
            ],
            annotatedUrl: "example",
            previewUrl: "example",
          },
        },
      },
    },
  },
  "image-to-base64": {
    description:
      "Convert one or more images to Base64-encoded strings with data URIs.\nSupports optional format conversion and resizing. Returns both the raw\nBase64 string and a ready-to-use data URI for each file.\n",
    multiFile: true,
    fileDescription: "One or more image files to convert",
    settingsDescription:
      'JSON string with options:\n- `outputFormat` (string, default "original") - One of: original, jpeg, png, webp, avif, jxl\n- `quality` (integer 1-100, default 80) - Output quality for lossy formats\n- `maxWidth` (integer, default 0) - Max width in pixels (0 = no limit)\n- `maxHeight` (integer, default 0) - Max height in pixels (0 = no limit)\n',
    response200: {
      description: "Base64-encoded results",
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: {
              results: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    filename: {
                      type: "string",
                    },
                    mimeType: {
                      type: "string",
                    },
                    width: {
                      type: "integer",
                    },
                    height: {
                      type: "integer",
                    },
                    originalSize: {
                      type: "integer",
                      description: "Original file size in bytes",
                    },
                    encodedSize: {
                      type: "integer",
                      description: "Base64 string size in bytes",
                    },
                    overheadPercent: {
                      type: "number",
                      description: "Size overhead of Base64 encoding",
                    },
                    base64: {
                      type: "string",
                      description: "Raw Base64-encoded image data",
                    },
                    dataUri: {
                      type: "string",
                      description: "Complete data URI (data:mime;base64,...)",
                    },
                  },
                },
              },
              errors: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    filename: {
                      type: "string",
                    },
                    error: {
                      type: "string",
                    },
                  },
                },
              },
            },
          },
          example: {
            results: [
              {
                filename: "photo.png",
                mimeType: "example",
                width: 1,
                height: 1,
                originalSize: 1,
                encodedSize: 1,
                overheadPercent: 1,
                base64: "example",
                dataUri: "example",
              },
            ],
            errors: [
              {
                filename: "photo.png",
                error: "example",
              },
            ],
          },
        },
      },
    },
    include422: false,
  },
  "barcode-generate": {
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["text"],
            properties: {
              text: {
                type: "string",
                minLength: 1,
                description:
                  "Text to encode in the barcode. There is no fixed limit; each format rejects text it cannot hold",
              },
              type: {
                type: "string",
                enum: ["code128", "ean13", "upca", "code39", "itf14", "datamatrix"],
                default: "code128",
                description: "Barcode format",
              },
              scale: {
                type: "integer",
                minimum: 1,
                maximum: 8,
                default: 3,
                description: "Image scale factor",
              },
              includeText: {
                type: "boolean",
                default: true,
                description: "Whether to render the text below the barcode",
              },
            },
          },
          example: {
            text: "example",
            type: "code128",
            scale: 3,
            includeText: true,
          },
        },
      },
    },
    operationId: "generateBarcode",
    summary: "Barcode generator",
    description:
      "Generate a barcode image from text. This tool accepts a JSON body, not multipart.",
    response200Description: "Generated barcode",
    include422: false,
    extraResponses: {
      "503": {
        $ref: "#/components/responses/ServiceUnavailable",
      },
    },
  },
  "aspect-ratio-calculator": {
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["width", "height"],
            properties: {
              width: {
                type: "number",
                minimum: 0.0001,
                maximum: 1000000,
                description: "Original width",
              },
              height: {
                type: "number",
                minimum: 0.0001,
                maximum: 1000000,
                description: "Original height",
              },
              newWidth: {
                type: "number",
                minimum: 0.0001,
                maximum: 1000000,
                description: "New width to solve the height from",
              },
              newHeight: {
                type: "number",
                minimum: 0.0001,
                maximum: 1000000,
                description: "New height to solve the width from",
              },
              round: {
                type: "boolean",
                default: true,
                description:
                  "Round the solved dimension to whole pixels (minimum 1); otherwise keep two decimals",
              },
            },
          },
          example: {
            width: 1920,
            height: 1080,
            newWidth: 1280,
            round: true,
          },
        },
      },
    },
    operationId: "calculateAspectRatio",
    summary: "Aspect ratio calculator",
    description:
      "Work out the width or height that keeps an aspect ratio, and the simplified ratio (1920x1080 is 16:9). Send newWidth or newHeight, not both; with neither, only the ratio comes back. This tool accepts a JSON body, not multipart.",
    response200: {
      description: "Solved dimensions and simplified ratio",
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["width", "height", "ratio", "ratioDecimal", "newWidth", "newHeight"],
            properties: {
              width: {
                type: "number",
              },
              height: {
                type: "number",
              },
              ratio: {
                type: "string",
                description: "Simplified ratio, such as 16:9",
              },
              ratioDecimal: {
                type: "number",
                description: "Width divided by height, to four decimals",
              },
              newWidth: {
                type: ["number", "null"],
              },
              newHeight: {
                type: ["number", "null"],
              },
            },
          },
          example: {
            width: 1920,
            height: 1080,
            ratio: "16:9",
            ratioDecimal: 1.7778,
            newWidth: 1280,
            newHeight: 720,
          },
        },
      },
    },
    include422: false,
  },
  collage: {
    operationId: "createCollage",
    description: "Combine multiple images into a grid collage.",
    multiFile: true,
    fileDescription: "Multiple image files to combine",
    settingsDescription:
      'JSON string with options:\n- `templateId` (string, required) - Template ID defining the grid layout\n- `cells` (array, optional) - Per-cell configuration overrides. Set a cell\'s `imageIndex` to `-1` to leave it empty\n- `gap` (number 0-500, default 8) - Gap between images in pixels\n- `cornerRadius` (number 0-500, default 0) - Corner rounding radius\n- `backgroundColor` (string, default "#FFFFFF") - Background fill color\n- `aspectRatio` (string, default "free") - Aspect ratio constraint\n- `outputFormat` (string, default "png") - One of: png, jpeg, webp, avif, jxl\n- `quality` (number 1-100, default 90) - Output quality\n\nWithout `cells`, send one image per template cell. Fewer images return 400 with code `INVALID_SETTINGS`. Images beyond the template\'s cell count are ignored and named in the response\'s `warnings`.\n',
    requestExample: {
      file: ["photo-1.png", "photo-2.png"],
      settings: '{"templateId":"2-h-equal"}',
    },
    response200: {
      description: "Processed image",
      content: {
        "application/json": {
          schema: {
            allOf: [
              {
                $ref: "#/components/schemas/ToolResponse",
              },
              {
                type: "object",
                properties: {
                  warnings: {
                    type: "array",
                    items: {
                      type: "string",
                    },
                    description:
                      "Present when more images were uploaded than the template holds. Names the ignored files.",
                  },
                },
              },
            ],
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.png",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
          },
        },
      },
    },
    include422: false,
  },
  stitch: {
    operationId: "stitchImages",
    description: "Join multiple images horizontally, vertically, or in a grid layout.",
    multiFile: true,
    fileDescription: "Two or more image files to stitch together",
    settingsDescription:
      'JSON string with options:\n- `direction` (string, default "horizontal") - One of: horizontal, vertical, grid\n- `gridColumns` (integer 2-100, default 2) - Columns when direction is grid\n- `resizeMode` (string, default "fit") - One of: fit, original, stretch, crop\n- `alignment` (string, default "center") - One of: start, center, end\n- `gap` (number 0-1000, default 0) - Gap between images in pixels\n- `border` (number 0-500, default 0) - Border width in pixels\n- `cornerRadius` (number 0-500, default 0) - Corner radius in pixels\n- `backgroundColor` (hex string, default "#FFFFFF") - Hex color for background and gap fill\n- `format` (string, default "png") - One of: png, jpeg, webp, avif, jxl\n- `quality` (number 1-100, default 90) - Output quality\n',
    response200Description: "Stitched image",
    include422: false,
  },
  split: {
    operationId: "splitImage",
    description: "Split an image into a grid of tiles. Returns a ZIP file.",
    fileDescription: "Image file to split",
    settingsDescription:
      'JSON string with options:\n- `columns` (number 1-100, default 3) - Number of columns\n- `rows` (number 1-100, default 3) - Number of rows\n- `tileWidth` (number, min 10, optional) - Fixed tile width in pixels\n- `tileHeight` (number, min 10, optional) - Fixed tile height in pixels\n- `outputFormat` (string, default "original") - One of: original, png, jpg, webp, avif, jxl\n- `quality` (number 1-100, default 90) - Output quality\n',
    response200: {
      description: "ZIP archive with results",
      content: {
        "application/zip": {
          schema: {
            type: "string",
            format: "binary",
          },
          example: "(binary data)",
        },
      },
    },
    include422: false,
  },
  "multi-photo-extract": {
    description:
      "Detect separate photos on a scanned album page with a background threshold and connected regions, crop each one, and return a ZIP with one file per photo. Best on photos with clear margins on a light, even background.",
    fileDescription: "Scanned album page to process",
    settingsDescription:
      'JSON string with options:\n- `backgroundTolerance` (integer 1-255, default 28) - How far a pixel must differ from the page background to count as part of a photo. Raise for dark or noisy scans, lower when a pale photo is missed\n- `minArea` (number 0.1-50, default 1) - Smallest photo box as a percentage of the page area\n- `maxPhotos` (integer 1-50, default 20) - Maximum number of photos to return\n- `padding` (integer 0-200, default 0) - Pixels to add around each crop\n- `outputFormat` (string, default "png") - One of: png, jpg, webp\n- `quality` (integer 1-100, default 90) - Output quality for jpg and webp\n',
    requestExample: {
      file: "album-page.png",
      settings: '{"backgroundTolerance": 28, "minArea": 1, "outputFormat": "png"}',
    },
    response200: {
      description: "ZIP archive with one cropped file per detected photo",
      content: {
        "application/json": {
          schema: {
            allOf: [
              {
                $ref: "#/components/schemas/ToolResponse",
              },
              {
                type: "object",
                properties: {
                  count: {
                    type: "integer",
                    description: "Photos detected and cropped",
                  },
                  width: {
                    type: "integer",
                    description: "Oriented source width in pixels",
                  },
                  height: {
                    type: "integer",
                    description: "Oriented source height in pixels",
                  },
                  photos: {
                    type: "array",
                    description: "Detected boxes in source pixel coordinates, in reading order",
                    items: {
                      type: "object",
                      properties: {
                        left: {
                          type: "integer",
                        },
                        top: {
                          type: "integer",
                        },
                        width: {
                          type: "integer",
                        },
                        height: {
                          type: "integer",
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/album_photos.zip",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            count: 2,
            width: 2480,
            height: 3508,
            photos: [
              {
                left: 120,
                top: 180,
                width: 900,
                height: 700,
              },
              {
                left: 1200,
                top: 180,
                width: 900,
                height: 700,
              },
            ],
          },
        },
      },
    },
    response400Description: "Invalid input, or a page with no detected photos",
    include422: false,
  },
  border: {
    operationId: "addBorder",
    summary: "Border and frame",
    description: "Add a border, rounded corners, padding, or shadow to an image.",
    settingsDescription:
      'JSON string with options:\n- `borderWidth` (number 0-16383, default 10) - Border thickness in pixels\n- `borderColor` (hex string, default "#000000") - Border color\n- `padding` (number 0-200, default 0) - Inner padding in pixels\n- `paddingColor` (hex string, default "#FFFFFF") - Padding fill color\n- `cornerRadius` (number 0-2000, default 0) - Corner rounding radius\n- `shadow` (boolean, default false) - Enable drop shadow\n- `shadowBlur` (number 1-200, default 15) - Drop shadow blur radius\n- `shadowOffsetX` (number -50 to 50, default 0) - Shadow horizontal offset\n- `shadowOffsetY` (number -50 to 50, default 5) - Shadow vertical offset\n- `shadowColor` (hex string, default "#000000") - Drop shadow color\n- `shadowOpacity` (number 0-100, default 40) - Shadow opacity percentage\n',
    include422: false,
  },
  beautify: {
    operationId: "beautifyScreenshot",
    summary: "Beautify screenshot",
    description:
      "Add gradient backgrounds, device frames, shadows, watermarks, and social\nmedia sizing to screenshots. Supports solid, linear-gradient, radial-gradient,\nimage, and transparent backgrounds. Includes macOS, Windows, browser, iPhone,\nMacBook, and iPad device frames. Social media presets for Twitter, LinkedIn,\nInstagram, Facebook, and Product Hunt.\n",
    requestBody: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            required: ["file"],
            properties: {
              file: {
                type: "string",
                format: "binary",
                description: "Screenshot or image file to beautify",
              },
              backgroundImage: {
                type: "string",
                format: "binary",
                description:
                  'Optional image for image backgrounds (used when backgroundType is "image")',
              },
              settings: {
                type: "string",
                description:
                  'JSON string with options:\n- `backgroundType` (string, default "linear-gradient") -- One of: solid, linear-gradient, radial-gradient, image, transparent\n- `backgroundColor` (hex string, default "#667eea") -- Background color (for solid backgrounds)\n- `gradientStops` (array, default [{color:"#667eea",position:0},{color:"#764ba2",position:100}]) -- Array of {color, position} objects for gradient backgrounds\n- `gradientAngle` (number 0-360, default 135) -- Gradient angle in degrees\n- `padding` (number 0-256, default 64) -- Space between screenshot and canvas edge in pixels\n- `borderRadius` (number 0-64, default 12) -- Corner rounding radius for the screenshot\n- `shadowPreset` (string, default "subtle") -- One of: none, subtle, medium, dramatic, custom\n- `shadowBlur` (number 0-100, default 20) -- Shadow blur radius (used with custom shadow preset)\n- `shadowOffsetX` (number -50 to 50, default 0) -- Shadow horizontal offset\n- `shadowOffsetY` (number -50 to 50, default 10) -- Shadow vertical offset\n- `shadowColor` (hex string, default "#000000") -- Shadow color\n- `shadowOpacity` (number 0-100, default 30) -- Shadow opacity percentage\n- `frame` (string, default "none") -- One of: none, macos-light, macos-dark, windows-light, windows-dark, browser-light, browser-dark, iphone, iphone-dark, macbook, macbook-dark, ipad, ipad-dark\n- `frameTitle` (string, optional) -- Title text shown in window title bars\n- `socialPreset` (string, default "none") -- One of: none, twitter, linkedin, instagram-square, instagram-story, facebook, producthunt\n- `watermarkText` (string, optional) -- Watermark text to overlay\n- `watermarkPosition` (string, default "bottom-right") -- One of: top-left, top-right, bottom-left, bottom-right, center\n- `watermarkOpacity` (number 0-100, default 50) -- Watermark opacity percentage\n- `outputFormat` (string, default "png") -- One of: png, jpeg, webp\n',
              },
            },
          },
          example: {
            file: "photo.png",
            backgroundImage: "photo.png",
            settings: "{}",
          },
        },
      },
    },
    response200Description: "Beautified image",
    include422: false,
  },
  "circle-crop": {
    summary: "Circle crop",
    description:
      "Crop an image to a centered circle with transparent corners, optional border, and adjustable zoom/offset.",
    settingsDescription:
      'JSON string with options:\n- `zoom` (number 1-5, default 1) - Zoom factor (>=1 crops tighter)\n- `offsetX` (number 0-1, default 0.5) - Horizontal center position\n- `offsetY` (number 0-1, default 0.5) - Vertical center position\n- `borderWidth` (integer 0-200, default 0) - Border width in pixels\n- `borderColor` (string, default "#ffffff") - Border hex color\n- `background` (string, default "transparent") - "transparent" or a hex color for corners\n- `outputSize` (integer 16-16383, optional) - Final square dimension in pixels\n',
    include422: false,
  },
  "rounded-crop": {
    summary: "Rounded crop",
    description:
      "Crop an image to a rounded square or squircle with transparent corners, optional border, and adjustable zoom/offset.",
    settingsDescription:
      'JSON string with options:\n- `shape` (string, default "rounded-square") - "rounded-square" or "squircle"\n- `cornerRadius` (number 0-50, default 25) - Corner radius as a percent of the shorter side (rounded-square only)\n- `zoom` (number 1-5, default 1) - Zoom factor (>=1 crops tighter)\n- `offsetX` (number 0-1, default 0.5) - Horizontal center position\n- `offsetY` (number 0-1, default 0.5) - Vertical center position\n- `borderWidth` (integer 0-200, default 0) - Border width in pixels\n- `borderColor` (string, default "#ffffff") - Border hex color\n- `background` (string, default "transparent") - "transparent" or a hex color for corners\n- `outputSize` (integer 16-4096, optional) - Final square dimension in pixels\n',
    include422: false,
  },
  duotone: {
    description: "Apply a two-color duotone effect with custom shadow and highlight colors.",
    settingsDescription:
      'JSON string with options:\n- `shadow` (string, default "#1e3a8a") - Shadow hex color\n- `highlight` (string, default "#fbbf24") - Highlight hex color\n- `intensity` (integer 0-100, default 100) - Effect intensity (0 = original, 100 = full duotone)\n',
    include422: false,
  },
  "image-pad": {
    summary: "Image pad",
    description:
      "Pad an image to a target aspect ratio with a solid color, transparent, or blurred background.",
    settingsDescription:
      'JSON string with options:\n- `target` (string, default "1:1") - One of: 16:9, 9:16, 1:1, 4:3, 3:4, custom\n- `ratioW` (integer 1-100, default 1) - Custom ratio width (when target is custom)\n- `ratioH` (integer 1-100, default 1) - Custom ratio height (when target is custom)\n- `background` (string, default "color") - One of: color, transparent, blur\n- `color` (string, default "#ffffff") - Background hex color (when background is color)\n- `padding` (integer 0-50, default 0) - Extra padding as percentage of canvas\n',
    include422: false,
  },
  pixelate: {
    description: "Apply a pixelation effect to the full image or a specific rectangular region.",
    settingsDescription:
      "JSON string with options:\n- `blockSize` (integer 2-128, default 12) - Pixel block size\n- `region` (object, optional) - Restrict pixelation to a rectangle:\n  - `left` (integer >= 0) - Left offset in pixels\n  - `top` (integer >= 0) - Top offset in pixels\n  - `width` (integer >= 1) - Region width in pixels\n  - `height` (integer >= 1) - Region height in pixels\n",
    include422: false,
  },
  vignette: {
    description:
      "Add a vignette effect with adjustable strength, color, radius, softness, roundness, and center position.",
    settingsDescription:
      'JSON string with options:\n- `strength` (number 0.1-1, default 0.5) - Vignette opacity\n- `color` (string, default "#000000") - Vignette hex color\n- `radius` (integer 0-100, default 70) - Outer radius as percentage of half-diagonal\n- `softness` (integer 0-100, default 50) - Feather softness (higher = more gradual)\n- `roundness` (integer 0-100, default 100) - 100 = circle, 0 = ellipse matching image aspect ratio\n- `centerX` (integer 0-100, default 50) - Horizontal center position as percentage\n- `centerY` (integer 0-100, default 50) - Vertical center position as percentage\n',
    include422: false,
  },
  "gif-webp": {
    summary: "GIF/WebP converter",
    description:
      "Convert animated GIF to WebP and vice versa, preserving all frames. Only accepts .gif and .webp inputs.",
    fileDescription: "GIF or WebP file to convert",
    settingsDescription:
      "JSON string with options:\n- `quality` (integer 1-100, default 80) - Output quality for WebP encoding\n- `lossless` (boolean, default false) - Use lossless WebP compression\n- `resizePercent` (integer 10-100, default 100) - Scale the output by percentage\n",
    response200Description: "Converted animation",
    include422: false,
  },
  histogram: {
    description:
      "Generate an RGB histogram chart from an image. Returns a PNG histogram\nimage plus per-channel statistics and raw 256-bin histogram data in\nthe response JSON.\n",
    fileDescription: "Image file to analyze",
    response200: {
      description: "Histogram image and channel statistics",
      content: {
        "application/json": {
          schema: {
            allOf: [
              {
                $ref: "#/components/schemas/ToolResponse",
              },
              {
                type: "object",
                properties: {
                  bins: {
                    type: "object",
                    description: "Raw 256-bin histogram arrays per channel",
                    properties: {
                      r: {
                        type: "array",
                        items: {
                          type: "integer",
                        },
                      },
                      g: {
                        type: "array",
                        items: {
                          type: "integer",
                        },
                      },
                      b: {
                        type: "array",
                        items: {
                          type: "integer",
                        },
                      },
                      lum: {
                        type: "array",
                        items: {
                          type: "integer",
                        },
                      },
                    },
                  },
                  stats: {
                    type: "object",
                    description: "Per-channel statistics",
                    properties: {
                      r: {
                        type: "object",
                        properties: {
                          mean: {
                            type: "integer",
                          },
                          median: {
                            type: "integer",
                          },
                          stdev: {
                            type: "number",
                          },
                        },
                      },
                      g: {
                        type: "object",
                        properties: {
                          mean: {
                            type: "integer",
                          },
                          median: {
                            type: "integer",
                          },
                          stdev: {
                            type: "number",
                          },
                        },
                      },
                      b: {
                        type: "object",
                        properties: {
                          mean: {
                            type: "integer",
                          },
                          median: {
                            type: "integer",
                          },
                          stdev: {
                            type: "number",
                          },
                        },
                      },
                      lum: {
                        type: "object",
                        properties: {
                          mean: {
                            type: "integer",
                          },
                          median: {
                            type: "integer",
                          },
                          stdev: {
                            type: "number",
                          },
                        },
                      },
                    },
                  },
                  mean: {
                    type: "object",
                    description: "Backward-compatible mean values",
                    properties: {
                      r: {
                        type: "integer",
                      },
                      g: {
                        type: "integer",
                      },
                      b: {
                        type: "integer",
                      },
                    },
                  },
                  max: {
                    type: "object",
                    description: "Backward-compatible max bin values",
                    properties: {
                      r: {
                        type: "integer",
                      },
                      g: {
                        type: "integer",
                      },
                      b: {
                        type: "integer",
                      },
                    },
                  },
                },
              },
            ],
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.png",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            bins: {
              r: [1],
              g: [1],
              b: [1],
              lum: [1],
            },
            stats: {
              r: {
                mean: 1,
                median: 1,
                stdev: 1,
              },
              g: {
                mean: 1,
                median: 1,
                stdev: 1,
              },
              b: {
                mean: 1,
                median: 1,
                stdev: 1,
              },
              lum: {
                mean: 1,
                median: 1,
                stdev: 1,
              },
            },
            mean: {
              r: 1,
              g: 1,
              b: 1,
            },
            max: {
              r: 1,
              g: 1,
              b: 1,
            },
          },
        },
      },
    },
    include422: false,
  },
  "lqip-placeholder": {
    summary: "LQIP placeholder",
    description:
      "Generate a tiny low-quality image placeholder. Returns a small image\nfile plus a base64 data URI, ready-to-use HTML img tag, and CSS\nbackground snippet in the response JSON.\n",
    settingsDescription:
      'JSON string with options:\n- `width` (integer 4-16383, default 16) - Target width in pixels\n- `blur` (number 0-20, default 2) - Blur radius (for blur strategy)\n- `strategy` (string, default "blur") - One of: blur, pixelate, solid\n- `format` (string, default "webp") - One of: webp, png, jpeg\n- `quality` (integer 1-100, default 50) - Output quality\n',
    response200: {
      description: "LQIP placeholder image and data URI",
      content: {
        "application/json": {
          schema: {
            allOf: [
              {
                $ref: "#/components/schemas/ToolResponse",
              },
              {
                type: "object",
                properties: {
                  dataUri: {
                    type: "string",
                    description: "Complete data URI (data:mime;base64,...)",
                  },
                  width: {
                    type: "integer",
                    description: "Placeholder width in pixels",
                  },
                  height: {
                    type: "integer",
                    description: "Placeholder height in pixels",
                  },
                  bytes: {
                    type: "integer",
                    description: "Placeholder file size in bytes",
                  },
                  strategy: {
                    type: "string",
                    description: "Strategy used (blur, pixelate, or solid)",
                  },
                  html: {
                    type: "string",
                    description: "Ready-to-use HTML img tag",
                  },
                  css: {
                    type: "string",
                    description: "Ready-to-use CSS background-image snippet",
                  },
                },
              },
            ],
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.png",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            dataUri: "example",
            width: 1,
            height: 1,
            bytes: 1,
            strategy: "example",
            html: "example",
            css: "example",
          },
        },
      },
    },
    include422: false,
  },
  "mockup-generator": {
    summary: "Mockup generator",
    description:
      'Place a design onto a product template with a perspective warp. Built-in\ntemplates (phones, tablets, laptops, a monitor, posters, a mug, a t-shirt)\ntake one design image. With `template: "custom"` send two images, the design\nfirst and your own template image second, and give the four corners of the\nprint area. Returns the composited image plus the output size and where the\ndesign\'s corners landed.\n',
    fileDescription: "The design image, plus a template image as the second file in custom mode",
    settingsDescription:
      'JSON string with options:\n- `template` (string, default "iphone") - A built-in template id (iphone, iphone-dark, ipad, ipad-dark, macbook, macbook-dark, phone-tilted, monitor, poster-frame, poster-angled, mug, tshirt) or "custom"\n- `customCorners` (array of 4 `{x, y}` objects, each 0-1) - Print area corners as fractions of the template image, clockwise from the top-left. Custom mode only\n- `fit` (string, default "cover") - How the design fills the print area: cover, contain, or stretch\n- `backgroundType` (string, default "transparent") - One of: transparent, solid, linear-gradient, radial-gradient\n- `backgroundColor` (string, default "#f3f4f6") - Hex color for the solid background\n- `gradientStops` (array) - Two or more `{color, position}` stops for gradient backgrounds\n- `gradientAngle` (number 0-360, default 135) - Angle of the linear gradient\n- `padding` (integer 0-256, default 0) - Space around the mockup in pixels\n- `shadowPreset` (string, default "none") - One of: none, subtle, medium, dramatic\n- `outputFormat` (string, default "png") - One of: png, jpeg, webp\n',
    requestExample: {
      file: ["design.png"],
      settings: '{"template":"phone-tilted"}',
    },
    response200: {
      description: "Mockup image with output size and design corner positions",
      content: {
        "application/json": {
          example: {
            jobId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
            downloadUrl: "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
            originalSize: 48000,
            processedSize: 210000,
            template: "phone-tilted",
            width: 1400,
            height: 1400,
            designCorners: [
              { x: 430, y: 260 },
              { x: 930, y: 200 },
              { x: 990, y: 1160 },
              { x: 380, y: 1230 },
            ],
          },
          schema: {
            allOf: [
              {
                $ref: "#/components/schemas/ToolResponse",
              },
              {
                type: "object",
                properties: {
                  template: {
                    type: "string",
                  },
                  width: {
                    type: "integer",
                  },
                  height: {
                    type: "integer",
                  },
                  designCorners: {
                    type: "array",
                    description:
                      "Output pixel position of the design's corners: top-left, top-right, bottom-right, bottom-left",
                    items: {
                      type: "object",
                      properties: {
                        x: {
                          type: "number",
                        },
                        y: {
                          type: "number",
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        },
      },
    },
    include422: false,
  },
  "sprite-sheet": {
    summary: "Sprite sheet",
    description:
      "Combine multiple images into a single sprite sheet grid. Accepts\n2 to 64 images. Each image is resized to match the first image's\ndimensions. Returns the sprite sheet image plus frame coordinate\nmetadata.\n",
    fileDescription: "Two or more image files to combine (max 64)",
    settingsDescription:
      'JSON string with options:\n- `columns` (integer 1-16, default 4) - Number of columns in the grid\n- `padding` (integer 0-64, default 0) - Padding between cells in pixels\n- `background` (string, default "#ffffff") - Background hex color\n- `format` (string, default "png") - One of: png, webp, jpeg\n- `quality` (integer 1-100, default 90) - Output quality\n',
    requestExample: {
      file: ["photo.png"],
      settings: "{}",
    },
    response200: {
      description: "Sprite sheet image with frame metadata",
      content: {
        "application/json": {
          schema: {
            allOf: [
              {
                $ref: "#/components/schemas/ToolResponse",
              },
              {
                type: "object",
                properties: {
                  frames: {
                    type: "array",
                    description: "Per-frame coordinates in the sprite sheet",
                    items: {
                      type: "object",
                      properties: {
                        index: {
                          type: "integer",
                        },
                        left: {
                          type: "integer",
                        },
                        top: {
                          type: "integer",
                        },
                        width: {
                          type: "integer",
                        },
                        height: {
                          type: "integer",
                        },
                      },
                    },
                  },
                  cols: {
                    type: "integer",
                    description: "Number of columns",
                  },
                  rows: {
                    type: "integer",
                    description: "Number of rows",
                  },
                  cellWidth: {
                    type: "integer",
                    description: "Cell width in pixels",
                  },
                  cellHeight: {
                    type: "integer",
                    description: "Cell height in pixels",
                  },
                  canvasWidth: {
                    type: "integer",
                    description: "Total canvas width in pixels",
                  },
                  canvasHeight: {
                    type: "integer",
                    description: "Total canvas height in pixels",
                  },
                },
              },
            ],
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.png",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            frames: [
              {
                index: 1,
                left: 1,
                top: 1,
                width: 1,
                height: 1,
              },
            ],
            cols: 1,
            rows: 1,
            cellWidth: 1,
            cellHeight: 1,
            canvasWidth: 1,
            canvasHeight: 1,
          },
        },
      },
    },
    include422: false,
  },
  "svg-to-raster": {
    summary: "SVG to raster",
    description: "Convert an SVG file to a raster image format at custom scale and DPI.",
    fileDescription: "SVG file to convert",
    settingsDescription:
      'JSON string with options:\n- `width` (number 1-65536, optional) - Output width in pixels\n- `height` (number 1-65536, optional) - Output height in pixels\n- `dpi` (number 36-2400, default 300) - Render density for SVG rasterization\n- `quality` (number 1-100, default 90) - Output quality for lossy formats\n- `backgroundColor` (hex string, default "#00000000") - Background color\n- `outputFormat` (string, default "png") - One of: png, jpg, webp, avif, tiff, gif, heif, jxl\n',
    include422: false,
  },
  vectorize: {
    operationId: "vectorizeImage",
    description:
      "Convert a raster image to SVG vector format using potrace (B&W) or VTracer (color).\n\nRuns as a queued job. A trace that finishes inside the synchronous wait window\nanswers 200 with the result; a longer one (large or detailed color input) answers\n202 with a job id. Follow its progress over SSE, then fetch the SVG.\n",
    settingsDescription:
      'JSON string with options:\n- `colorMode` (string, default "bw") - One of: bw, color\n- `threshold` (number 0-255, default 128) - B&W binarization threshold\n- `colorPrecision` (number 1-16, default 6) - Color bits per channel\n- `layerDifference` (number 1-128, default 6) - Color gradient step\n- `filterSpeckle` (number 1-256, default 4) - Noise filter size\n- `pathMode` (string, default "spline") - One of: none, polygon, spline\n- `cornerThreshold` (number 0-180, default 60) - Corner detection angle\n- `invert` (boolean, default false) - Invert colors before tracing\n',
    includeClientJobId: true,
    response200Description: "Processed image (downloadUrl points to .svg file)",
    response202: true,
  },
  "gif-tools": {
    operationId: "processGif",
    summary: "GIF tools",
    description:
      "Resize, optimize, speed-adjust, reverse, extract frames from, or rotate animated GIFs.",
    fileDescription: "GIF file to process",
    settingsDescription:
      'JSON string with options:\n- `mode` (string, default "resize") - One of: resize, optimize, speed, reverse, extract, rotate\n- `width` (number 1-16384, optional) - Target width in pixels (resize mode)\n- `height` (number 1-16384, optional) - Target height in pixels (resize mode)\n- `percentage` (number 1-500, optional) - Scale by percentage (resize mode)\n- `colors` (number, default 256) - Color palette size, one of: 2, 4, 16, 256 (optimize mode)\n- `dither` (number 0-1, default 1.0) - Dither amount (optimize mode)\n- `effort` (number 1-10, default 7) - Compression effort (optimize mode)\n- `speedFactor` (number 0.1-10, default 1.0) - Speed multiplier (speed mode)\n- `extractMode` (string, default "single") - One of: single, range, all (extract mode)\n- `frameNumber` (number, default 0) - Frame index to extract (extract/single mode)\n- `frameStart` (number, default 0) - Start frame index (extract/range mode)\n- `frameEnd` (number, optional) - End frame index (extract/range mode)\n- `extractFormat` (string, default "png") - One of: png, webp (extract mode)\n- `angle` (number, optional) - Rotation angle, one of: 90, 180, 270 (rotate mode)\n- `flipH` (boolean, default false) - Flip horizontally (rotate mode)\n- `flipV` (boolean, default false) - Flip vertically (rotate mode)\n- `loop` (number 0-100, default 0) - Loop count, 0 = infinite\n',
    include422: false,
  },
  "pdf-to-image": {
    summary: "PDF to image",
    description:
      "Convert PDF pages to images. Returns individual page downloads and a ZIP of all pages.",
    fileDescription: "PDF file to convert",
    settingsDescription:
      'JSON string with options:\n- `format` (string, default "png") - Output format: png, jpg, webp, avif, tiff, gif, heic, heif, jxl\n- `dpi` (number 36-2400, default 150) - Resolution in dots per inch\n- `quality` (number 1-100, default 85) - Output quality\n- `colorMode` (string, default "color") - One of: color, grayscale, bw\n- `pages` (string, default "all") - Page selection, e.g. "all", "1-3", "1,3,5"\n',
    response200: {
      description: "Converted pages",
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: {
              jobId: {
                type: "string",
              },
              downloadUrl: {
                type: "string",
                description: "URL to download all pages as ZIP",
              },
              originalSize: {
                type: "integer",
                description: "Input PDF size in bytes",
              },
              processedSize: {
                type: "integer",
                description: "Output ZIP size in bytes",
              },
              pageCount: {
                type: "integer",
                description: "Total pages in the PDF",
              },
              selectedPages: {
                type: "array",
                items: {
                  type: "integer",
                },
              },
              format: {
                type: "string",
              },
              pages: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    page: {
                      type: "integer",
                    },
                    downloadUrl: {
                      type: "string",
                    },
                    size: {
                      type: "integer",
                    },
                  },
                },
              },
              zipUrl: {
                type: "string",
                description: "URL to download all pages as ZIP",
              },
              zipSize: {
                type: "integer",
              },
            },
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "example",
            originalSize: 1,
            processedSize: 1,
            pageCount: 1,
            selectedPages: [1],
            format: "example",
            pages: [
              {
                page: 1,
                downloadUrl: "example",
                size: 1,
              },
            ],
            zipUrl: "example",
            zipSize: 1,
          },
        },
      },
    },
    include422: false,
  },
  "convert-video": {
    description: "Convert videos between MP4, MOV, WebM, AVI, and MKV.",
  },
  "compress-video": {
    description: "Shrink video file size with quality control, or compress to a target file size.",
    settingsDescription:
      'JSON string with options:\n- `mode` (string, default "quality") - One of: quality, targetSize\n- `quality` (string, default "balanced") - One of: light, balanced, strong. Used when mode is "quality"\n- `resolution` (string, default "original") - One of: original, 1080p, 720p, 480p\n- `targetSizeKb` (number, required with mode "targetSize") - Target file size in KB, where 1 KB = 1000 bytes. Target mode always writes H.264 MP4, derives a video bitrate from the probed duration minus the audio track, and retries once at a lower rate; the response then adds `targetKb` and `targetMet`. A target too small for a watchable picture is refused with TARGET_SIZE_EXCEEDED\n',
  },
  "trim-video": {
    description: "Cut a clip out of a video.",
    settingsDescription:
      'JSON string with options:\n- `mode` (string, default "range") - One of: range, ends. "range" keeps startS to endS; "ends" removes cutStartS from the start and cutEndS from the end, resolved against the probed duration\n- `startS` (number >= 0, default 0) - Start time in seconds. Used when mode is "range"\n- `endS` (number, required when mode is "range") - End time in seconds (must be after startS). Used when mode is "range"\n- `cutStartS` (number >= 0, default 0) - Seconds to cut from the start. Used when mode is "ends"\n- `cutEndS` (number >= 0, default 0) - Seconds to cut from the end. Used when mode is "ends"; at least one of cutStartS or cutEndS must be above 0\n- `precise` (boolean, default false) - Re-encode the whole range for exact start and end frames instead of copying from the next keyframe\n',
    include422: false,
  },
  "mute-video": {
    description: "Remove the audio track from a video.",
    include422: false,
  },
  "video-to-gif": {
    description: "Turn a video clip into an animated GIF.",
    settingsDescription:
      "JSON string with options:\n- `fps` (integer 1-30, default 12) - Output frame rate\n- `width` (integer 64-1280, default 480) - Output width in pixels\n- `startS` (number >= 0, default 0) - Start time in seconds\n- `durationS` (number 0-60, default 5) - Duration in seconds\n",
  },
  "resize-video": {
    description: "Scale a video to a new resolution or preset size.",
    settingsDescription:
      'JSON string with options:\n- `width` (integer 16-7680, optional) - Target width in pixels\n- `height` (integer 16-4320, optional) - Target height in pixels\n- `preset` (string, default "custom") - One of: custom, 2160p, 1440p, 1080p, 720p, 480p, 360p. When "custom", at least width or height is required\n',
    include422: false,
  },
  "crop-video": {
    description: "Crop a region out of a video.",
    settingsDescription:
      "JSON string with options:\n- `width` (integer >= 16, required) - Crop region width in pixels\n- `height` (integer >= 16, required) - Crop region height in pixels\n- `x` (integer >= 0, default 0) - Horizontal offset from top-left\n- `y` (integer >= 0, default 0) - Vertical offset from top-left\n",
    include422: false,
  },
  "rotate-video": {
    description: "Rotate or flip a video.",
    include422: false,
  },
  "change-fps": {
    description: "Change the frame rate of a video.",
    settingsDescription:
      "JSON string with options:\n- `fps` (number 1-120, default 30) - Target frame rate\n",
    include422: false,
  },
  "interpolate-video": {
    description: "Raise the frame rate of a video by generating new in-between frames.",
    settingsDescription:
      'JSON string with options:\n- `mode` (string, default "fps") - "fps" sets an absolute target rate, "multiplier" multiplies the source rate\n- `fps` (number 1-240, default 60) - Target frame rate, used when mode is "fps"\n- `multiplier` (number, default 2) - Source-rate multiplier. One of: 2, 4. Used when mode is "multiplier"\n- `quality` (string, default "standard") - Motion search preset. One of: standard, high\n',
    requestExample: {
      file: "clip.mp4",
      settings: '{"mode":"multiplier","multiplier":2}',
      clientJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
    },
    response200: {
      description: "Processed video",
      content: {
        "application/json": {
          schema: {
            $ref: "#/components/schemas/ToolResponse",
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/clip_interpolated.mp4",
            originalSize: 12500000,
            processedSize: 18400000,
          },
        },
      },
    },
    response202: null,
    include422: false,
  },
  "upscale-video": {
    description:
      "Enlarge a video 2x or 4x with Real-ESRGAN, one frame at a time, and copy the original audio across. Needs the Upscale & Enhance feature and a GPU; a CPU-only server answers 400. Limited by `VIDEO_UPSCALE_MAX_DURATION_S`, `VIDEO_UPSCALE_MAX_FRAMES` and `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS`.",
    settingsDescription:
      "JSON string with options:\n- `scale` (number, default 2) - Upscale factor. One of: 2, 4\n",
    requestExample: {
      file: "clip.mp4",
      settings: '{"scale":2}',
      clientJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
    },
    include422: false,
  },
  "video-color": {
    description: "Adjust brightness, contrast, saturation, and gamma.",
    settingsDescription:
      "JSON string with options:\n- `brightness` (number -1 to 1, default 0) - Brightness adjustment\n- `contrast` (number 0-4, default 1) - Contrast multiplier\n- `saturation` (number 0-3, default 1) - Saturation multiplier\n- `gamma` (number 0.1-10, default 1) - Gamma correction\n",
    include422: false,
  },
  "video-speed": {
    description: "Speed up or slow down a video.",
    settingsDescription:
      "JSON string with options:\n- `factor` (number 0.25-4, default 2) - Speed multiplier (2 = double speed, 0.5 = half speed)\n- `keepPitch` (boolean, default true) - Preserve audio pitch when changing speed\n",
    include422: false,
  },
  "reverse-video": {
    description:
      "Play a video clip backwards. Limited to clips up to 5 minutes by default; set `REVERSE_VIDEO_MAX_DURATION_S` to raise the limit, or to 0 for unlimited.",
    include422: false,
  },
  "video-loudnorm": {
    description:
      "Normalize video audio to -16 LUFS for streaming and podcast playback (EBU R128 loudness measurement).",
    include422: false,
  },
  "aspect-pad": {
    description: "Fit a video to a social aspect ratio with bars, a blurred fill, or a crop.",
    settingsDescription:
      'JSON string with options:\n- `target` (string, default "9:16") - One of: 16:9, 9:16, 1:1, 4:5, 4:3, 3:4, custom\n- `ratioW` (integer 1-100, default 1) - Custom ratio width, used when target is "custom"\n- `ratioH` (integer 1-100, default 1) - Custom ratio height, used when target is "custom"\n- `fill` (string, default "pad") - One of: pad, blur, crop\n- `color` (string, default "#000000") - Hex color for padding bars when fill is "pad" (e.g. "#000000")\n- `blur` (number 2-50, default 20) - Gaussian blur sigma for the background when fill is "blur"\n',
    include422: false,
  },
  "blur-pad": {
    description: "Fill bars with a blurred copy of the video.",
    settingsDescription:
      'JSON string with options:\n- `target` (string, default "16:9") - One of: 16:9, 9:16, 1:1, 4:3, 3:4\n- `blur` (number 2-50, default 20) - Gaussian blur sigma for the background\n',
    include422: false,
  },
  "watermark-video": {
    description: "Burn a text watermark onto video frames.",
    settingsDescription:
      'JSON string with options:\n- `text` (string, required) - Watermark text (1-200 characters)\n- `position` (string, default "br") - One of: tl, tc, tr, l, c, r, bl, bc, br\n- `fontSize` (integer 8-120, default 36) - Font size in pixels\n- `opacity` (number 0.05-1, default 0.5) - Watermark opacity\n- `color` (string, default "#ffffff") - Hex color for the text (e.g. "#ffffff")\n',
    include422: false,
  },
  "stabilize-video": {
    description: "Reduce camera shake with two-pass stabilization.",
    settingsDescription:
      "JSON string with options:\n- `smoothing` (integer 5-60, default 15) - Smoothing window size in frames\n",
  },
  "gif-to-video": {
    description: "Convert an animated GIF into an MP4, WebM, or MOV video.",
    fileDescription: "GIF file to convert",
    response200Description: "Converted video",
    include422: false,
  },
  "video-to-webp": {
    description: "Convert a video clip into an animated WebP image.",
    settingsDescription:
      "JSON string with options:\n- `fps` (integer 1-30, default 12) - Output frame rate\n- `width` (integer 16-1920, default 480) - Output width in pixels\n- `quality` (integer 1-100, default 75) - WebP compression quality\n- `loop` (boolean, default true) - Loop the animation\n",
    response200Description: "Converted animated WebP",
    include422: false,
  },
  "video-to-avif": {
    description: "Convert a video clip into an animated AVIF image.",
    settingsDescription:
      "JSON string with options:\n- `fps` (integer 1-30, default 12) - Output frame rate\n- `width` (integer 64-1280, default 480) - Output width in pixels\n- `startS` (number >= 0, default 0) - Start time in seconds\n- `durationS` (number 0-60, default 5) - Duration in seconds\n- `quality` (integer 1-100, default 50) - AVIF quality\n- `loop` (boolean, default true) - Loop the animation\n",
  },
  "video-to-frames": {
    description: "Extract frames from a video as a ZIP of images.",
    settingsDescription:
      'JSON string with options:\n- `mode` (string, default "all") - One of: all, nth, timestamps\n- `n` (integer 2-1000, default 10) - Extract every Nth frame (used when mode is "nth")\n- `timestamps` (string, default "") - Comma-separated timestamps in seconds (required when mode is "timestamps")\n- `format` (string, default "png") - One of: png, jpg\n',
    response200Description: "ZIP archive containing extracted frames",
    include422: false,
  },
  "merge-videos": {
    description:
      "Join multiple video clips into one MP4 file. All inputs are\nnormalized to the first video's resolution and 30 fps.\n",
    fileDescription: "Two or more video files to merge (up to 10)",
    requestExample: {
      file: ["photo.png"],
      clientJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
    },
  },
  "replace-audio": {
    description: "Swap the audio track of a video with another file.",
    fileDescription: "A video file followed by an audio file (exactly 2 files)",
    requestExample: {
      file: ["photo.png"],
    },
    include422: false,
  },
  "burn-subtitles": {
    description: "Permanently render subtitles onto video frames.",
    fileDescription: "A video file followed by a subtitle file (.srt, .vtt, .ass)",
    settingsDescription:
      "JSON string with options:\n- `fontSize` (integer 8-72, default 24) - Subtitle font size in pixels\n",
    requestExample: {
      file: ["photo.png"],
      settings: "{}",
      clientJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
    },
  },
  "embed-subtitles": {
    description: "Mux a subtitle track into the video container.",
    fileDescription: "A video file followed by a subtitle file (.srt, .vtt, .ass)",
    settingsDescription:
      'JSON string with options:\n- `language` (string, default "eng") - ISO 639-2/B language code (3 lowercase letters, e.g. "eng", "fra", "deu")\n',
    requestExample: {
      file: ["photo.png"],
      settings: "{}",
    },
    include422: false,
  },
  "extract-subtitles": {
    description: "Pull the subtitle track out of a video as an SRT, WebVTT or ASS file.",
    fileDescription: "Video file with an embedded subtitle track",
    settingsDescription:
      'JSON string with options:\n- `format` (string, default "srt") - Output format. One of: srt, vtt, ass\n',
    requestExample: {
      file: "photo.png",
    },
    response200Description: "Extracted subtitle file",
    include422: false,
  },
  "convert-subtitles": {
    description:
      "Convert a subtitle file between SRT, WebVTT and ASS. Converting from\nASS drops its positioning and effects. Input is capped by\nMAX_SUBTITLE_SIZE_MB (1 MB by default).\n",
    fileDescription: "Subtitle file (.srt, .vtt or .ass)",
    settingsDescription:
      'JSON string with options:\n- `format` (string, default "srt") - Output format. One of: srt, vtt, ass\n- `encoding` (string, default "auto") - Text encoding of the input. One of: auto, utf-8, windows-1252, windows-1250, windows-1251, windows-1256, iso-8859-2, gb18030, big5, shift_jis, euc-kr. "auto" reads valid UTF-8 as is and otherwise assumes Windows-1252\n',
    includeClientJobId: true,
    requestExample: {
      file: "subtitles.ass",
      settings: '{"format":"srt"}',
      clientJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
    },
    response200: {
      description: "Converted subtitle file",
      content: {
        "application/json": {
          schema: {
            $ref: "#/components/schemas/ToolResponse",
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/subtitles.srt",
            originalSize: 2048,
            processedSize: 1536,
          },
        },
      },
    },
    include422: false,
  },
  "images-to-video": {
    description: "Turn a set of images into a slideshow video.",
    fileDescription: "Two or more image files (up to 60)",
    settingsDescription:
      'JSON string with options:\n- `outputFormat` (string, default "mp4") - One of: mp4, gif, webp\n- `secondsPerImage` (number 0.5-10, default 2) - MP4 only. Display duration per image in seconds\n- `resolution` (string, default "720p") - MP4 only. One of: 1080p, 720p, square\n- `fps` (integer 10-60, default 30) - MP4 only. Output frame rate\n- `frameDelayMs` (integer 20-10000, default 500) - GIF and WebP only. Time each image is shown, in milliseconds\n- `loop` (integer 0-100, default 0) - GIF and WebP only. Times the animation plays; 0 loops forever\n',
    requestExample: {
      file: ["photo.png"],
      settings: "{}",
    },
    response200Description: "Generated slideshow video",
    include422: false,
  },
  "video-metadata": {
    description:
      "Strip metadata from a video and report what was found. The `metadata.removed` array lists the names of the format tags that were removed (values are not returned). An empty array means no tags were removed.",
    response200Description: "Processed video with metadata report",
    include422: false,
  },
  "convert-audio": {
    description:
      "Convert audio between MP3, WAV, OGG, and more, or compress it to a target file size.",
    settingsDescription:
      'JSON string with options:\n- `format` (string, default "mp3") - One of: mp3, wav, ogg, flac, m4a\n- `mode` (string, default "bitrate") - One of: bitrate, targetSize\n- `bitrateKbps` (integer 32-320, default 192) - Output bitrate in kbps. Used when mode is "bitrate"\n- `targetSizeKb` (number, required with mode "targetSize") - Target file size in KB, where 1 KB = 1000 bytes. Target mode needs mp3 or m4a output and derives a constant bitrate from the probed duration, never below 32 kbps; the response then adds `targetKb`, `targetMet`, and the chosen `bitrateKbps`. Other formats are refused with AUDIO_TARGET_FORMAT_UNSUPPORTED, and a target below the floor with AUDIO_TARGET_UNREACHABLE\n- `sampleRate` (integer, one of 8000, 16000, 22050, 32000, 44100, 48000, 96000; default source rate) - Output sample rate in Hz. 96000 is available for formats other than mp3; mp3 tops out at 48000. Omit to keep the source rate.\n',
    include422: false,
  },
  "trim-audio": {
    description: "Cut a section out of an audio file.",
    settingsDescription:
      'JSON string with options:\n- `mode` (string, default "range") - One of: range, ends. "range" keeps startS to endS; "ends" removes cutStartS from the start and cutEndS from the end, resolved against the probed duration\n- `startS` (number, min 0, default 0) - Start time in seconds. Used when mode is "range"\n- `endS` (number, required when mode is "range") - End time in seconds (must be after start). Used when mode is "range"\n- `cutStartS` (number, min 0, default 0) - Seconds to cut from the start. Used when mode is "ends"\n- `cutEndS` (number, min 0, default 0) - Seconds to cut from the end. Used when mode is "ends"; at least one of cutStartS or cutEndS must be above 0\n',
    include422: false,
  },
  "extract-audio": {
    description: "Pull the audio track out of a video.",
    fileDescription: "Video file to extract audio from",
    response200Description: "Extracted audio file",
    include422: false,
  },
  "volume-adjust": {
    description: "Increase or decrease audio volume by a fixed gain.",
    settingsDescription:
      "JSON string with options:\n- `gainDb` (number -30 to 30, default 3) - Volume adjustment in decibels\n",
    include422: false,
  },
  "normalize-audio": {
    description:
      "Normalize audio to -16 LUFS for streaming and podcast playback (EBU R128 loudness measurement).",
    include422: false,
  },
  "fade-audio": {
    description: "Add fade-in and fade-out effects to audio.",
    settingsDescription:
      "JSON string with options:\n- `fadeInS` (number 0-30, default 1) - Fade-in duration in seconds\n- `fadeOutS` (number 0-30, default 1) - Fade-out duration in seconds\nAt least one of `fadeInS` or `fadeOutS` must be above 0.\n",
    include422: false,
  },
  "reverse-audio": {
    description: "Play audio backwards.",
    include422: false,
  },
  "audio-speed": {
    description: "Speed up or slow down audio playback.",
    settingsDescription:
      "JSON string with options:\n- `factor` (number 0.25-4, default 1.5) - Speed multiplier (0.25 = quarter speed, 4 = quadruple speed)\n",
    include422: false,
  },
  "pitch-shift": {
    description: "Raise or lower pitch by semitones without changing speed.",
    settingsDescription:
      "JSON string with options:\n- `semitones` (integer -12 to 12, default 3) - Semitones to shift (must be nonzero)\n",
    include422: false,
  },
  "audio-channels": {
    description: "Convert between mono, stereo, or swap left and right channels.",
    include422: false,
  },
  "silence-removal": {
    operationId: "removeSilence",
    description: "Strip silent sections from audio.",
    settingsDescription:
      "JSON string with options:\n- `thresholdDb` (number -80 to -20, default -50) - Silence threshold in dB\n- `minSilenceS` (number 0.1-5, default 0.5) - Minimum silence duration in seconds to remove\n",
    include422: false,
  },
  "noise-reduction": {
    operationId: "reduceNoise",
    description: "Reduce background noise with FFT-based denoising.",
    include422: false,
  },
  "merge-audio": {
    description: "Combine multiple audio files into one sequential track.",
    fileDescription: "Two or more audio files to merge (max 10)",
    requestExample: {
      file: ["photo.png"],
      settings: "{}",
    },
    include422: false,
  },
  "split-audio": {
    description:
      "Split audio by time, equal parts, or silence detection. Returns a\nToolResponse with a downloadUrl pointing to a ZIP archive of segments.\n",
    fileDescription: "Audio file to split",
    settingsDescription:
      'JSON string with options:\n- `mode` (string, default "time") - One of: time, parts, silence\n- `segmentS` (number 1-3600, default 60) - Segment length in seconds (mode=time)\n- `parts` (integer 2-20, default 2) - Number of equal parts (mode=parts)\n- `thresholdDb` (number -80 to -20, default -40) - Silence threshold in dB (mode=silence)\n- `minSilenceS` (number 0.1-10, default 0.3) - Minimum silence gap in seconds (mode=silence)\n',
    response200Description: "Processed audio (downloadUrl points to a ZIP archive)",
    include422: false,
  },
  "ringtone-maker": {
    description: "Create a ringtone clip (.m4r) from any audio file.",
    settingsDescription:
      "JSON string with options:\n- `startS` (number, min 0, default 0) - Start time in seconds\n- `durationS` (number 1-30, default 30) - Clip duration in seconds\n",
    include422: false,
  },
  "waveform-image": {
    description: "Generate a waveform visualization as a PNG image from an audio file.",
    settingsDescription:
      'JSON string with options:\n- `width` (integer 256-3840, default 1024) - Image width in pixels\n- `height` (integer 64-1080, default 256) - Image height in pixels\n- `color` (string, default "#4f46e5") - Waveform hex color (e.g. "#4f46e5")\n',
    response200Description: "Processed image",
    include422: false,
  },
  "waveform-to-audio": {
    description: "Rebuild an audio envelope from a waveform image.",
    fileDescription: "Image file holding the waveform",
    settingsDescription:
      'JSON string with options:\n- `duration` (number 0.5-120, default 5) - Output length in seconds\n- `carrier` (string, default "tone") - One of: tone, noise\n- `frequency` (number 40-12000, default 220) - Tone pitch in Hz, ignored for noise\n- `gainDb` (number -30 to 24, default 0) - Gain in dB\n- `channelMode` (string, default "mono") - One of: mono, stereo\n',
    response200: {
      description: "Processed audio",
      content: {
        "application/json": {
          schema: {
            $ref: "#/components/schemas/ToolResponse",
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.wav",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
          },
        },
      },
    },
    include422: false,
  },
  "audio-metadata": {
    description:
      "View, edit, or strip audio tags (ID3). The response includes a\n`metadata` object with container, durationS, bitrateKbps, and tags\nalongside the standard ToolResponse fields.\n",
    settingsDescription:
      "JSON string with options:\n- `strip` (boolean, default false) - Remove all existing metadata\n- `title` (string, optional, max 500) - Set the title tag\n- `artist` (string, optional, max 500) - Set the artist tag\n- `album` (string, optional, max 500) - Set the album tag\n",
    response200Description: "Processed audio with metadata",
    include422: false,
  },
  "merge-pdf": {
    description: "Combine multiple PDFs into one. Requires at least two files.",
    fileDescription: "Two or more PDF files to merge (max 20)",
    requestExample: {
      file: ["photo.png"],
    },
    response200Description: "Merged PDF",
    include422: false,
  },
  "split-pdf": {
    description:
      'Extract pages or split into parts. In "range" mode returns a single PDF\nwith the selected pages. In "every" mode splits into chunks of N pages\nand returns a ZIP archive containing the parts.\n',
    fileDescription: "PDF file to split",
    settingsDescription:
      'JSON string with options:\n- `mode` (string, default "range") - One of: range, every\n- `range` (string, optional) - Page range in qpdf syntax, e.g. "1-5,8,10-z" (required when mode is "range")\n- `everyN` (integer 1-500, optional) - Split into chunks of N pages (required when mode is "every")\n',
    response200Description: "Split PDF or ZIP archive of parts",
    include422: false,
  },
  "compress-pdf": {
    description:
      'Shrink PDF file size by downsampling embedded images. In "quality" mode\na 1-100 slider controls image DPI. In "targetSize" mode a binary search\nfinds the highest DPI that fits the target. If compression would enlarge\nthe file, the original bytes are returned unchanged.\n',
    fileDescription: "PDF file to compress",
    settingsDescription:
      'JSON string with options:\n- `mode` (string, default "quality") - One of: quality, targetSize\n- `quality` (integer 1-100, optional) - Compression quality (higher = less compression). Used in quality mode\n- `targetSizeKb` (number, optional) - Target file size in KB, where 1 KB = 1000 bytes. Used in targetSize mode\n',
    includeClientJobId: false,
    response200Description: "Compressed PDF",
    response202: null,
    include422: false,
  },
  "rotate-pdf": {
    description: "Rotate pages in a PDF by 90, 180, or 270 degrees.",
    settingsDescription:
      'JSON string with options:\n- `angle` (integer, default 90) - One of: 90, 180, 270\n- `range` (string, default "1-z") - Page range in qpdf syntax, e.g. "1-5,8" ("1-z" = all pages)\n',
    response200Description: "Rotated PDF",
    include422: false,
  },
  "convert-document": {
    summary: "Convert document",
    description: "Convert between Word, OpenDocument, RTF, and plain text formats.",
    fileDescription: "Document file to convert (.docx, .doc, .odt, .rtf, .txt)",
    include422: false,
  },
  "convert-presentation": {
    summary: "Convert presentation",
    description: "Convert between PowerPoint and OpenDocument presentation formats.",
    fileDescription: "Presentation file to convert (.pptx, .ppt, .odp)",
    include422: false,
  },
  "convert-spreadsheet": {
    summary: "Convert spreadsheet",
    fileDescription: "Spreadsheet file to convert (.xlsx, .xls, .ods, .csv)",
    include422: false,
  },
  "excel-to-pdf": {
    fileDescription: "Spreadsheet file to convert (.xlsx, .xls, .ods, .csv)",
    include422: false,
  },
  "word-to-pdf": {
    description: "Convert Word documents to PDF.",
    fileDescription: "Word document to convert (.docx, .doc, .odt, .rtf, .txt)",
    include422: false,
  },
  "extract-pages": {
    summary: "Extract pages",
    description: "Pull selected pages into a new PDF.",
    fileDescription: "PDF file to extract from",
    settingsDescription:
      'JSON string with options:\n- `range` (string, required) - Page range in qpdf syntax, e.g. "1-5,8,10-z"\n',
    response200Description: "Extracted pages as a new PDF",
    include422: false,
  },
  "remove-pages": {
    summary: "Remove pages",
    description: "Delete specific pages from a PDF. Cannot remove every page.",
    settingsDescription:
      'JSON string with options:\n- `pages` (string, required) - Page range to remove in qpdf syntax, e.g. "3,5-7"\n',
    response200Description: "PDF with pages removed",
    include422: false,
  },
  "organize-pdf": {
    description: "Reorder pages with an explicit page order.",
    fileDescription: "PDF file to reorganize",
    settingsDescription:
      'JSON string with options:\n- `order` (string, required) - Desired page order in qpdf syntax, e.g. "3,1,2,5-z"\n',
    response200Description: "Reorganized PDF",
    include422: false,
  },
  "multi-tool-pdf": {
    description:
      "Assemble a PDF from an explicit page plan - reorder, duplicate, rotate, or delete pages and pull pages in from additional PDFs, in one submission.",
    fileDescription:
      "One or more PDF files (max 20); the document being edited comes first, then the extra documents in the order added",
    settingsDescription:
      "JSON string with options:\n- `items` (array, required) - Output page plan in output order (max 1200); each item is `{doc, page, rot?}` where `doc` is the 0-based upload index, `page` is a 1-based page number, and `rot` is an optional clockwise rotation (90, 180, or 270) recorded on that output position\n- `pageCounts` (array, required) - Real page count of each uploaded document, in upload order; plans referencing a page beyond its document's count are rejected with 400\n",
    response200Description: "Assembled PDF",
    include422: false,
  },
  "protect-pdf": {
    description:
      "Add password protection with AES-256 encryption. Passwords are redacted from audit logs.",
    fileDescription: "PDF file to protect",
    settingsDescription:
      "JSON string with options:\n- `userPassword` (string 1-256 chars, required) - Password required to open the PDF\n- `ownerPassword` (string 1-256 chars, optional) - Owner password for permissions; defaults to userPassword if omitted\n",
    response200Description: "Encrypted PDF",
    include422: false,
  },
  "unlock-pdf": {
    description:
      "Remove password protection from a PDF. The correct password must be provided. Passwords are redacted from audit logs.",
    fileDescription: "Password-protected PDF file",
    settingsDescription:
      "JSON string with options:\n- `password` (string 1-256 chars, required) - Password to decrypt the PDF\n",
    response200Description: "Decrypted PDF",
    include422: false,
  },
  "unlock-office": {
    summary: "Unlock Office file",
    description:
      "Remove sheet and workbook protection from an .xlsx, .docx, or .pptx file, or decrypt it with a known password. Passwords are redacted from audit logs.",
    fileDescription: "Office file (.xlsx, .docx, or .pptx)",
    settingsDescription:
      "JSON string with options:\n- `password` (string 1-256 chars, optional) - Password to decrypt an encrypted file\n",
    requestExample: {
      file: "budget.xlsx",
      settings: "{}",
    },
    response200: {
      description: "Unlocked Office file",
      content: {
        "application/json": {
          schema: {
            $ref: "#/components/schemas/ToolResponse",
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.xlsx",
            originalSize: 18200,
            processedSize: 18140,
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
          },
        },
      },
    },
    include422: false,
  },
  "repair-pdf": {
    description:
      "Attempt to repair a damaged or corrupted PDF. Structural validation is skipped on input to allow malformed files.",
    fileDescription: "Damaged PDF file to repair",
    response200Description: "Repaired PDF",
    include422: false,
  },
  "linearize-pdf": {
    summary: "Web-optimize PDF",
    description: "Linearize a PDF for fast web viewing (progressive download).",
    fileDescription: "PDF file to linearize",
    response200Description: "Linearized PDF",
    include422: false,
  },
  "grayscale-pdf": {
    description: "Convert all colors in a PDF to grayscale.",
    fileDescription: "PDF file to convert",
    response200Description: "Grayscale PDF",
    include422: false,
  },
  "pdfa-convert": {
    description: "Convert a PDF to archival PDF/A-2 format for long-term preservation.",
    fileDescription: "PDF file to convert",
    response200Description: "PDF/A-2 compliant file",
    include422: false,
  },
  "crop-pdf": {
    description: "Crop all pages by margins or to a region.",
    fileDescription: "PDF file to crop",
    settingsDescription:
      'JSON string with options (all values in points):\n- `mode` ("uniform" | "sides" | "region", default "uniform") - How to crop. Each mode reads only its own fields\n- `margin` (number 0-2000, default 20) - `uniform`: crop margin for every edge\n- `top`, `right`, `bottom`, `left` (number 0-2000, default 0) - `sides`: crop margin for each edge\n- `x`, `y` (number 0-14400, default 0) - `region`: offset from each page\'s left and top edges\n- `width`, `height` (number 1-14400, default 288 and 432) - `region`: size of the region, which must fit inside every page\n',
    response200Description: "Cropped PDF",
    include422: false,
  },
  "resize-pdf-pages": {
    description:
      "Resize every page to a preset or custom size, such as a 4x6 in shipping label. Content is scaled to fit and centered without rasterizing.",
    fileDescription: "PDF file to resize",
    settingsDescription:
      'JSON string with options:\n- `pageSize` (string, default "4x6in") - One of: 4x6in, 100x150mm, a4, a5, a6, letter, legal, custom\n- `width` (number, default 4) - Custom page width, used when pageSize is custom\n- `height` (number, default 6) - Custom page height, used when pageSize is custom\n- `unit` (string, default "in") - Unit for the custom size: in or mm. Each custom side must be 0.5-200 in (12.7-5080 mm)\n- `keepOrientation` (boolean, default false) - Turn the target size to match each page\'s orientation instead of forcing width x height\n',
    response200Description: "Resized PDF",
    include422: false,
  },
  "nup-pdf": {
    description: "Arrange multiple pages per sheet (e.g. 2-up, 4-up).",
    settingsDescription:
      "JSON string with options:\n- `perSheet` (integer, default 2) - One of: 2, 3, 4, 8, 9, 12, 16\n- `border` (boolean, default true) - Draw a border around each page; set to false to leave the pages unframed\n- `margin` (number, default 0) - Space around each imposed page in points, from 0 to 72\n",
    response200Description: "N-up PDF",
    include422: false,
  },
  "booklet-pdf": {
    description: "Arrange pages for folding into a booklet (impose for duplex printing).",
    settingsDescription:
      "JSON string with options:\n- `perSheet` (integer, default 2) - One of: 2, 4, 6, 8\n",
    response200Description: "Booklet-imposed PDF",
    include422: false,
  },
  "watermark-pdf": {
    description: "Add a text watermark to every page of a PDF.",
    fileDescription: "PDF file to watermark",
    settingsDescription:
      'JSON string with options:\n- `text` (string 1-200 chars, required) - Watermark text\n- `position` (string, default "c") - One of: tl, tc, tr, l, c, r, bl, bc, br\n- `fontSize` (integer 6-72, default 48) - Font size in points\n- `opacity` (number 0.05-1, default 0.3) - Watermark opacity\n- `rotation` (number -180 to 180, default 45) - Rotation angle in degrees\n',
    response200Description: "Watermarked PDF",
    include422: false,
  },
  "pdf-page-numbers": {
    summary: "PDF page numbers",
    description: 'Add page numbers ("Page N of M") to every page of a PDF.',
    settingsDescription:
      'JSON string with options:\n- `position` (string, default "bc") - One of: bl, bc, br, tl, tc, tr\n- `fontSize` (integer 6-24, default 10) - Font size in points\n',
    response200Description: "PDF with page numbers",
    include422: false,
  },
  "flatten-pdf": {
    description: "Bake forms and annotations into page content.",
    fileDescription: "PDF file to process (.pdf)",
    include422: false,
  },
  "redact-pdf": {
    description:
      "Permanently remove text, or any area you mark, from a PDF (verified true redaction).",
    fileDescription: "PDF file to process (.pdf)",
    settingsDescription:
      "JSON string with options (at least one of `terms` or `areas` is required):\n- `terms` (string[]) - Text strings to redact (up to 50 terms, each up to 200 characters)\n- `areas` (object[]) - Regions to redact, up to 200, each `{page, x, y, w, h}`: `page` is 0-based, the rest are fractions of the page as displayed (top-left origin)\n- `fill` (string, default black) - Colour of the box left behind: black or white\n- `caseSensitive` (boolean, default false) - Whether term matching is case-sensitive\n",
    response200: {
      description: "Processed PDF",
      content: {
        "application/json": {
          schema: {
            allOf: [
              {
                $ref: "#/components/schemas/ToolResponse",
              },
              {
                type: "object",
                properties: {
                  found: {
                    type: "integer",
                    description: "Number of redacted occurrences found",
                  },
                  areas: {
                    type: "integer",
                    description: "Number of areas redacted",
                  },
                },
              },
            ],
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.png",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            found: 1,
            areas: 0,
          },
        },
      },
    },
    include422: false,
  },
  "annotate-pdf": {
    description: "Add text boxes, rectangles and lines to PDF pages.",
    fileDescription: "PDF file to process (.pdf)",
    settingsDescription:
      "JSON string with options:\n- `items` (object[], required) - 1-200 items. Each has `kind` (text, rect or line) and a placement `{page, x, y, w, h}`: `page` is 0-based, the rest are fractions of the page as displayed (top-left origin). Text items take `text`, `fontSize`, `font` (helv, tiro, cour), `bold` and `color`; rect items take `color`, `fill` and `strokeWidth`; line items take `color`, `strokeWidth` and `flip`\n",
    include422: false,
  },
  "edit-pdf": {
    operationId: "editPdfTool",
    description:
      "Apply an edit document to a PDF: text edits, text boxes, images, annotations, form values and fields, redactions, page order, document options, encryption and a certificate signature. Send a `file` for a one-off edit, or the `sessionId` of an editor session. Open a session with `POST /api/v1/tools/pdf/edit-pdf/session`, upload images, inserted PDFs and certificates to `/session/{id}/assets`, and close it with `DELETE /session/{id}`. The session routes and the edit document schema are in the REST API reference.",
    requestBody: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            required: ["ops"],
            properties: {
              file: {
                type: "string",
                format: "binary",
                description: "PDF to edit. Omit when sending sessionId.",
              },
              password: {
                type: "string",
                description: "Open password of an encrypted file",
              },
              sessionId: {
                type: "string",
                description: "Editor session to save, instead of a file",
              },
              ops: {
                type: "string",
                description:
                  "Edit document as JSON (version 1): pages, objects, document options and export options. May also be sent as a file part when it is over 1 MB.",
              },
              clientJobId: {
                type: "string",
                pattern: "^(?!\\d+$)(?!.*\\.\\.)[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$",
                maxLength: 128,
                description: "Client-provided job ID for SSE progress tracking",
              },
              fileId: {
                type: "string",
                description: "Optional file library ID to save the edited result to",
              },
              saveMode: {
                type: "string",
                enum: ["new", "overwrite"],
                description: "How to save to the library when fileId is set",
              },
            },
          },
          example: {
            file: "document.pdf",
            ops: '{"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}',
          },
        },
      },
    },
    response200Description:
      "Edited PDF. The body also carries `warnings`, `replaceSkipped` and `readOnlyFilled`.",
    response202: true,
    response400Description: "Invalid input or edit document",
  },
  "sign-pdf": {
    operationId: "signPdfTool",
    description:
      "Stamp one or more signature PNG images onto a PDF using normalized page placements.",
    requestBody: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            required: ["file", "placements", "sig0"],
            properties: {
              file: {
                type: "string",
                format: "binary",
                description: "PDF file to sign",
              },
              sig0: {
                type: "string",
                format: "binary",
                description:
                  "First signature image. Additional signatures use sig1, sig2, and so on.",
              },
              placements: {
                type: "string",
                description:
                  "JSON array of placement objects with sig, page, x, y, w, and h. Coordinates are page fractions with top-left origin.",
              },
              clientJobId: {
                type: "string",
                pattern: "^(?!\\d+$)(?!.*\\.\\.)[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$",
                maxLength: 128,
                description: "Client-provided job ID for SSE progress tracking",
              },
              fileId: {
                type: "string",
                description: "Optional file library ID to save the signed result as a new version",
              },
            },
          },
          example: {
            file: "photo.png",
            sig0: "photo.png",
            placements: "example",
            clientJobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            fileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
          },
        },
      },
    },
    response200Description: "Signed PDF",
    response202: true,
    response400Description: "Invalid input or settings",
  },
  "fill-pdf-form": {
    description:
      "Type into a PDF's AcroForm fields and bake the values into the page, so the download is no longer an editable form.",
    fileDescription: "PDF file with form fields (.pdf)",
    settingsDescription:
      "JSON string with options:\n- `fields` (object, optional) - Field name to value. A string for text and choice fields, a boolean for checkboxes, and an array of strings for a multi-select list box.\n- `flatten` (boolean, optional) - Bake the filled widgets into the page content. Defaults to true.\n",
    requestExample: {
      file: "form.pdf",
      settings: '{"fields":{"full_name":"Jane Doe","subscribed":true},"flatten":true}',
    },
    response200: {
      description: "Processed PDF",
      content: {
        "application/json": {
          schema: {
            $ref: "#/components/schemas/ToolResponse",
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.pdf",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
          },
        },
      },
    },
    include422: false,
  },
  "pdf-to-text": {
    summary: "PDF to text",
    description: "Extract plain text from a PDF.",
    fileDescription: "PDF file to process (.pdf)",
    response200: {
      description: "Extracted text file",
      content: {
        "application/json": {
          schema: {
            allOf: [
              {
                $ref: "#/components/schemas/ToolResponse",
              },
              {
                type: "object",
                properties: {
                  chars: {
                    type: "integer",
                    description: "Number of characters extracted",
                  },
                  unreadablePages: {
                    type: "object",
                    description:
                      "Present only when some pages had characters that didn't read as text (fonts with no usable ToUnicode map). Those pages stay in the .txt as extracted.",
                    properties: {
                      count: {
                        type: "integer",
                        description: "Pages whose text layer didn't read as text",
                      },
                      total: {
                        type: "integer",
                        description: "Pages in the PDF",
                      },
                    },
                  },
                  partlyUnreadablePages: {
                    type: "object",
                    description:
                      "Present only when some pages read as text but also held text in a font with no usable ToUnicode map. Those lines stay in the .txt as extracted.",
                    properties: {
                      count: {
                        type: "integer",
                        description: "Pages that read as text but also held unreadable text",
                      },
                      total: {
                        type: "integer",
                        description: "Pages in the PDF",
                      },
                    },
                  },
                },
              },
            ],
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.png",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            chars: 1,
          },
        },
      },
    },
    include422: false,
  },
  "pdf-to-excel": {
    description:
      "Extract a PDF's tables into a spreadsheet. Each detected table becomes its own sheet, named after the page it came from. A scanned PDF with no text layer is refused with 422 and code NO_TEXT_LAYER, so run OCR on it instead.",
    fileDescription: "PDF file to process (.pdf)",
    settingsDescription:
      'JSON string with options:\n- `mode` (string, default "tables") - One of: tables, text. tables extracts detected tables only; text writes one sheet per page with one row per text line\n- `output` (string, default "xlsx") - One of: xlsx, csv. csv returns one file per sheet, zipped when there is more than one\n- `pages` (string, default "") - Page spec such as 1-3, 5, 8-10. Empty means every page\n',
    requestExample: {
      file: "statement.pdf",
      settings: '{"mode":"tables","output":"xlsx","pages":"1-5"}',
    },
    response200: {
      description: "Excel workbook or CSV files",
      content: {
        "application/json": {
          schema: {
            allOf: [
              {
                $ref: "#/components/schemas/ToolResponse",
              },
              {
                type: "object",
                properties: {
                  sheets: {
                    type: "integer",
                    description: "Sheets in the workbook, or files in the CSV zip",
                  },
                  tables: {
                    type: "integer",
                    description: "Tables detected, in tables mode",
                  },
                  pages: {
                    type: "integer",
                    description: "Pages the run read",
                  },
                  scannedPages: {
                    type: "object",
                    description:
                      "Present only when some selected pages had no text at all and were skipped",
                    properties: {
                      count: {
                        type: "integer",
                        description: "Pages with no extractable text",
                      },
                      total: {
                        type: "integer",
                        description: "Pages the run read",
                      },
                    },
                  },
                },
              },
            ],
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/statement.xlsx",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            sheets: 1,
            tables: 1,
            pages: 1,
          },
        },
      },
    },
    include422: false,
  },
  "pdf-to-markdown": {
    description:
      "Convert a PDF to Markdown. Headings are inferred from font size, and lists, links and ruled tables are kept where the PDF has real structure; images are dropped. A scanned PDF with no text layer is refused with 422 and code NO_TEXT_LAYER, so run OCR on it instead.",
    fileDescription: "PDF file to convert (.pdf)",
    response200: {
      description: "Markdown file",
      content: {
        "application/json": {
          schema: {
            allOf: [
              {
                $ref: "#/components/schemas/ToolResponse",
              },
              {
                type: "object",
                properties: {
                  chars: {
                    type: "integer",
                    description: "Number of characters in the Markdown output",
                  },
                },
              },
            ],
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.md",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            chars: 1,
          },
        },
      },
    },
    include422: false,
  },
  "pdf-to-word": {
    description: "Best for text-based PDFs; scanned pages need OCR.",
    fileDescription: "PDF file to convert (.pdf)",
    include422: false,
  },
  "extract-pdf-images": {
    summary: "Extract images from PDF",
    description:
      "Extract the image objects a PDF embeds at their native resolution. Returns the single image when one is found, otherwise a ZIP of every image. Soft masks are merged into alpha and CMYK or indexed streams are written as PNG.",
    fileDescription: "PDF file to process (.pdf)",
    settingsDescription:
      'JSON string with options:\n- `pages` (string, default "all") - Pages to read, all or a list such as 1-3, 5, 8-10\n- `minSize` (integer, default 0) - Skip pictures narrower or shorter than this many pixels (0-16383). 0 keeps every size\n- `format` (string, default "original") - original keeps the bytes stored in the PDF; png or jpg re-encodes every picture\n',
    requestExample: {
      file: "photo.png",
      settings: '{"minSize": 64, "format": "original"}',
    },
    response200: {
      description: "Extracted image, or a ZIP when more than one image is found",
      content: {
        "application/json": {
          schema: {
            allOf: [
              {
                $ref: "#/components/schemas/ToolResponse",
              },
              {
                type: "object",
                properties: {
                  count: {
                    type: "integer",
                    description: "Images extracted",
                  },
                  pages: {
                    type: "integer",
                    description: "Pages in the PDF",
                  },
                  format: {
                    type: "string",
                    description: "Format requested for this run",
                  },
                  images: {
                    type: "array",
                    description: "One entry per extracted image, in page order",
                    items: {
                      type: "object",
                      properties: {
                        page: {
                          type: "integer",
                          description: "1-based page the image was found on",
                        },
                        name: {
                          type: "string",
                          description:
                            "Entry name inside the ZIP, or the output name when a single image was found",
                        },
                        width: {
                          type: "integer",
                          description: "Native width in pixels",
                        },
                        height: {
                          type: "integer",
                          description: "Native height in pixels",
                        },
                        size: {
                          type: "integer",
                          description: "Output bytes",
                        },
                        ext: {
                          type: "string",
                          description: "Output file extension",
                        },
                      },
                    },
                  },
                  skippedSmall: {
                    type: "integer",
                    description: "Images left out because they were under minSize",
                  },
                  skippedLarge: {
                    type: "integer",
                    description: "Images left out because they exceeded the 100 megapixel cap",
                  },
                  duplicates: {
                    type: "integer",
                    description: "Repeat uses of an image already extracted, skipped",
                  },
                },
              },
            ],
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.png",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            count: 1,
            pages: 1,
            format: "original",
            images: [
              {
                page: 1,
                name: "page-1-img-1.jpg",
                width: 1600,
                height: 1200,
                size: 420000,
                ext: "jpg",
              },
            ],
            skippedSmall: 0,
            skippedLarge: 0,
            duplicates: 0,
          },
        },
      },
    },
    response400Description: "Invalid input, or a PDF with no embedded images",
    include422: false,
  },
  "pdf-metadata": {
    summary: "PDF metadata",
    description: "Read and write PDF document metadata.",
    fileDescription: "PDF file to process (.pdf)",
    settingsDescription:
      "JSON string with options:\n- `title` (string, optional, max 500) - Document title\n- `author` (string, optional, max 500) - Document author\n- `subject` (string, optional, max 500) - Document subject\n- `keywords` (string, optional, max 500) - Document keywords\n- `stripAll` (boolean, optional) - Remove the whole Info dictionary (dates, Creator, Producer, custom keys) and the XMP stream before writing the fields above. Stripping XMP breaks PDF/A conformance.\n- `removeAttachments` (boolean, optional) - Also remove embedded files from the PDF. Requires stripAll to be true.\n",
    response200: {
      description: "Processed PDF with updated metadata",
      content: {
        "application/json": {
          schema: {
            allOf: [
              {
                $ref: "#/components/schemas/ToolResponse",
              },
              {
                type: "object",
                properties: {
                  metadata: {
                    type: "object",
                    description: "The resulting PDF metadata fields",
                  },
                  stripped: {
                    type: "object",
                    description: "Present when `stripAll` was set. What the strip removed.",
                    properties: {
                      removed: {
                        type: "array",
                        items: {
                          type: "string",
                        },
                        description: "Info dictionary keys that were present",
                      },
                      xmpRemoved: {
                        type: "boolean",
                        description: "Whether an XMP metadata stream was removed",
                      },
                      pdfa: {
                        type: "string",
                        nullable: true,
                        description:
                          "PDF/A level the input declared (for example 2B), null when none",
                      },
                    },
                  },
                },
              },
            ],
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.png",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            metadata: {},
          },
        },
      },
    },
    include422: false,
  },
  "powerpoint-to-pdf": {
    description: "Convert presentations to PDF.",
    fileDescription: "Presentation file to convert (.pptx, .ppt, .odp)",
    include422: false,
  },
  "html-to-pdf": {
    fileDescription: "HTML file to convert (.html, .htm)",
    include422: false,
  },
  "docx-to-markdown": {
    description:
      "Convert a Word document (.docx) to Markdown. A document with images comes back as a ZIP holding the Markdown file and a media folder; a document without images comes back as a single .md file. A corrupt DOCX is refused with 400 and code DOCUMENT_UNREADABLE.",
    fileDescription: "Word document to convert (.docx)",
    response200Description: "Markdown file, or a ZIP when the document has images",
    include422: false,
  },
  "markdown-to-docx": {
    description: "Convert a Markdown file to a Word document (DOCX).",
    fileDescription: "Markdown file to convert (.md, .markdown)",
    response200Description: "Processed document",
    include422: false,
  },
  "markdown-to-html": {
    fileDescription: "Markdown file to convert (.md, .markdown)",
    response200Description: "Processed document",
    include422: false,
  },
  "markdown-to-pdf": {
    fileDescription: "Markdown file to convert (.md, .markdown)",
    include422: false,
  },
  "epub-convert": {
    fileDescription: "EPUB file to convert (.epub)",
    include422: false,
  },
  "to-epub": {
    description: "Convert Word, Markdown, HTML, or plain text files to EPUB.",
    fileDescription: "Document file to convert (.docx, .md, .html, .txt)",
    include422: false,
  },
  "chart-maker": {
    description:
      "Create bar, line, or pie charts from CSV or JSON data. Returns a PNG image. When rows were left out because their value cell held text that isn't a number, the response adds `chartRows` ({charted, skipped}); blank rows aren't counted.",
    fileDescription: "CSV or JSON data file",
    settingsDescription:
      'JSON string with options:\n- `kind` (string, default "bar") - One of: bar, line, pie\n- `title` (string, optional) - Chart title (max 120 characters)\n- `width` (integer 320-2048, default 960) - Chart width in pixels\n- `height` (integer 240-1536, default 540) - Chart height in pixels\n',
    response200Description: "Generated chart image",
    include422: false,
  },
  "csv-excel": {
    description:
      "Convert between CSV and Excel (XLSX), both directions. Upload a CSV or TSV file to get XLSX, or upload an XLSX file to get CSV.",
    fileDescription: "CSV, TSV, or XLSX file to convert",
    settingsDescription:
      "JSON string with options:\n- `sheet` (integer, min 1, default 1) - Worksheet number to export when converting from XLSX\n",
    response200Description: "Converted file",
    include422: false,
  },
  "csv-json": {
    description:
      "Convert between CSV and JSON, both directions. Upload a CSV or TSV file to get JSON, or upload a JSON array of objects to get CSV.",
    fileDescription: "CSV, TSV, or JSON file to convert",
    settingsDescription:
      "JSON string with options:\n- `pretty` (boolean, default true) - Pretty-print JSON output with indentation\n- `typed` (boolean, default false) - Coerce numeric, boolean, and empty CSV cells to JSON numbers, booleans, and null when converting CSV to JSON. Leading-zero numbers, exponent forms, and integers outside the safe range stay text.\n",
    response200Description: "Converted file",
    include422: false,
  },
  "csv-to-sql": {
    description:
      "Convert a CSV, TSV, or Excel worksheet into SQL CREATE TABLE and INSERT statements. Identifiers and values are quoted for the selected dialect, so the output can be run as-is.",
    fileDescription: "CSV, TSV, or XLSX file to convert",
    settingsDescription:
      'JSON string with options:\n- `tableName` (string, default "data") - Name of the generated table\n- `dialect` (`postgres`, `mysql`, or `sqlite`, default `postgres`) - SQL dialect for identifier and string quoting\n- `createTable` (boolean, default true) - Emit a CREATE TABLE statement\n- `rowsPerInsert` (integer 1-1000, default 100) - Rows in each INSERT statement\n- `sheet` (integer, default 1) - Worksheet number for XLSX input\n',
    requestExample: {
      file: "people.csv",
      settings: '{"tableName":"people","dialect":"postgres"}',
    },
    response200: {
      description: "SQL file",
      content: {
        "application/json": {
          schema: {
            $ref: "#/components/schemas/ToolResponse",
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/output.sql",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
          },
        },
      },
    },
    include422: false,
  },
  "json-xml": {
    description:
      "Convert between JSON and XML, both directions. Upload a JSON file to get XML, or upload an XML file to get JSON.",
    fileDescription: "JSON or XML file to convert",
    settingsDescription:
      "JSON string with options:\n- `pretty` (boolean, default true) - Pretty-print output with indentation\n",
    response200Description: "Converted file",
    include422: false,
  },
  "split-csv": {
    description:
      "Split a CSV file into smaller files by row count. Returns a ZIP archive containing the parts.",
    fileDescription: "CSV or TSV file to split",
    settingsDescription:
      "JSON string with options:\n- `rowsPerFile` (integer 1-1000000, default 1000) - Number of data rows per output file\n- `keepHeader` (boolean, default true) - Repeat the header row in each output file\n",
    response200Description: "ZIP archive containing split CSV parts",
    include422: false,
  },
  "merge-csvs": {
    description:
      "Combine multiple CSV or TSV files with matching columns into one merged file. All files must have the same column headers.",
    fileDescription: "Two or more CSV or TSV files to merge (2-20 files)",
    requestExample: {
      file: ["photo.png"],
    },
    response200Description: "Merged CSV file",
    include422: false,
  },
  "merge-text": {
    description:
      "Combine multiple text, Markdown or email files into one, in the order they are uploaded. Text files must be UTF-8; each .eml message is flattened to a short From, To, Date and Subject header block, an Attachments line with the attachment filenames, and the message body (its text/plain part, or the HTML converted to text). The output keeps the shared extension when every input has the same one, otherwise it is plain text. CSV inputs and any upload that includes an .eml come back as .txt, because each CSV file brings its own header row and an email is flattened to text.",
    fileDescription:
      "Two or more .txt, .md, .markdown, .csv, .log or .eml files to merge (2-50 files)",
    settingsDescription:
      "JSON string with options:\n- `separator` (blank-line | rule | filename-heading, default blank-line) - What goes between files: a blank line, a `---` rule, or each file's name as a heading\n",
    requestExample: {
      file: ["notes-1.md", "notes-2.md"],
      settings: '{"separator":"filename-heading"}',
    },
    response200: {
      description: "Merged text file",
      content: {
        "application/json": {
          schema: {
            $ref: "#/components/schemas/ToolResponse",
          },
          example: {
            jobId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
            downloadUrl: "/api/v1/download/abc123/merged.md",
            originalSize: 1,
            processedSize: 1,
            previewUrl: "example",
            savedFileId: "3f2c8a1e-6b7d-4c9a-9e1f-2a5b8c7d6e4f",
          },
        },
      },
    },
    include422: false,
  },
  "yaml-json": {
    description:
      "Convert between YAML and JSON, both directions. Upload a YAML file to get JSON, or upload a JSON file to get YAML.",
    fileDescription: "YAML (.yaml, .yml) or JSON file to convert",
    response200Description: "Converted file",
    include422: false,
  },
  "xml-to-csv": {
    description:
      "Extract repeating elements from an XML file into a CSV table. Automatically finds the first array of objects in the XML tree.",
    fileDescription: "XML file to convert",
    response200Description: "Extracted CSV file",
    include422: false,
  },
  "convert-font": {
    description:
      "Convert a font between TTF, OTF, WOFF and WOFF2. WOFF and WOFF2 keep the outlines unchanged. OTF to TTF redraws cubic curves as quadratic ones within 1 font unit; TTF to OTF keeps the shapes, rounding control points to whole font units. Embedding permissions (OS/2 fsType) are kept. Font collections (.ttc) are rejected.",
    fileDescription: "TTF, OTF, WOFF, or WOFF2 font to convert",
    settingsDescription:
      "JSON string with options:\n- `format` (string, one of ttf, otf, woff, woff2, default ttf) - Output format\n",
    response200Description: "Converted font",
    include422: false,
  },
  "convert-case": {
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["text", "mode"],
            properties: {
              text: {
                type: "string",
                minLength: 1,
                maxLength: 1000000,
                description: "Text to convert",
              },
              mode: {
                type: "string",
                enum: [
                  "upper",
                  "lower",
                  "sentence",
                  "title",
                  "capitalized",
                  "inverse",
                  "alternating",
                  "camel",
                  "pascal",
                  "snake",
                  "kebab",
                ],
                description: "Target case",
              },
              locale: {
                type: "string",
                maxLength: 64,
                description:
                  "BCP 47 language tag for language-specific casing, such as the Turkish dotted and dotless i. Without it, casing is language-independent.",
              },
            },
          },
          example: {
            text: "the lord of the rings",
            mode: "title",
          },
        },
      },
    },
    description:
      "Change text to another case: UPPER, lower, Sentence, Title, Capitalized,\niNVERSE, aLtErNaTiNg, camelCase, PascalCase, snake_case or kebab-case. This\ntool accepts a JSON body, not multipart, and answers with the converted\ntext instead of a file to download.\n\n`title` keeps short English words lowercase unless they start or end the\nline. `camel`, `pascal`, `snake` and `kebab` split on spaces, punctuation\nand existing case changes, and convert each line on its own.\n",
    response200: {
      description: "Converted text",
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["mode", "result"],
            properties: {
              mode: {
                type: "string",
                enum: [
                  "upper",
                  "lower",
                  "sentence",
                  "title",
                  "capitalized",
                  "inverse",
                  "alternating",
                  "camel",
                  "pascal",
                  "snake",
                  "kebab",
                ],
              },
              result: {
                type: "string",
                description: "The converted text",
              },
            },
          },
          example: {
            mode: "title",
            result: "The Lord of the Rings",
          },
        },
      },
    },
    include422: false,
  },
  "proportion-calculator": {
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["a", "b", "c"],
            properties: {
              a: {
                type: "number",
                description: "First known value. Must not be 0 in direct mode.",
              },
              b: {
                type: "number",
                description: "The value that goes with a",
              },
              c: {
                type: "number",
                description: "Third known value. Must not be 0 in inverse mode.",
              },
              mode: {
                type: "string",
                enum: ["direct", "inverse"],
                default: "direct",
                description: "Direct or inverse proportion",
              },
            },
          },
          example: {
            a: 3,
            b: 6,
            c: 10,
            mode: "direct",
          },
        },
      },
    },
    description:
      "Solve the rule of three: given three values, find the fourth. Takes a\nJSON body, not multipart, and answers with a number instead of a file.\n\n`direct`: A is to B as C is to X, so X = B * C / A. `inverse`: A * B =\nC * X, so X = A * B / C. The answer is rounded to 15 significant digits.\n",
    response200: {
      description: "The missing value",
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["mode", "x"],
            properties: {
              mode: {
                type: "string",
                enum: ["direct", "inverse"],
              },
              x: {
                type: "number",
                description: "The value that goes with c",
              },
            },
          },
          example: {
            mode: "direct",
            x: 20,
          },
        },
      },
    },
    response400Description: "Invalid input, a zero divisor, or an answer out of range",
    include422: false,
  },
  base64: {
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["text", "mode"],
            properties: {
              text: {
                type: "string",
                minLength: 1,
                maxLength: 1000000,
                description: "Text to encode, or Base64 to decode",
              },
              mode: {
                type: "string",
                enum: ["encode", "decode"],
                description: "Conversion direction",
              },
              urlSafe: {
                type: "boolean",
                default: false,
                description:
                  "When encoding, use the URL-safe alphabet (`-` and `_`) without padding. Ignored when decoding.",
              },
            },
          },
          example: {
            text: "Hello, World!",
            mode: "encode",
            urlSafe: false,
          },
        },
      },
    },
    operationId: "base64Text",
    description:
      "Encode UTF-8 text to Base64, or decode Base64 back to UTF-8 text. This tool\naccepts a JSON body, not multipart, and answers with the converted text\ninstead of a file to download.\n\nDecoding ignores whitespace and line breaks, accepts input with or without\npadding, and takes both the standard (`+`, `/`) and URL-safe (`-`, `_`)\nalphabets. Input that is not Base64 fails with `ENCODED_TEXT_INVALID`;\nBase64 that decodes to binary data rather than UTF-8 text fails with\n`DECODED_DATA_NOT_TEXT`.\n",
    response200: {
      description: "Converted text",
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["mode", "result"],
            properties: {
              mode: {
                type: "string",
                enum: ["encode", "decode"],
              },
              result: {
                type: "string",
                description: "The Base64 output when encoding, or the decoded text when decoding",
              },
            },
          },
          example: {
            mode: "encode",
            result: "SGVsbG8sIFdvcmxkIQ==",
          },
        },
      },
    },
    response400Description:
      "Invalid input, input that is not Base64, or Base64 that does not decode to text",
    include422: false,
  },
  "create-zip": {
    description:
      "Bundle multiple files into a single ZIP archive. Duplicate filenames are automatically deduplicated.",
    fileDescription: "Two or more files to bundle (2-50 files, any type)",
    requestExample: {
      file: ["photo.png"],
    },
    response200Description: "ZIP archive",
    include422: false,
  },
  "extract-zip": {
    description:
      "Safely extract files from a ZIP archive with bomb protection. Single-file archives return the file directly; multi-file archives return a flat ZIP.",
    fileDescription: "ZIP archive to extract",
    response200Description: "Extracted file or repackaged ZIP archive",
    include422: false,
  },
};
