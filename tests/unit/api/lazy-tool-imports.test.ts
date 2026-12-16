/**
 * #2707: heavy native, WASM, and browser dependencies must be loaded lazily
 * inside tool handlers rather than at module evaluation / route registration
 * time, so API startup does not pay their RSS footprint when those tools are
 * idle.
 */
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const root = resolve(import.meta.dirname, "../../..");
const apiRequire = createRequire(resolve(root, "apps/api/package.json"));

function resolveApiPackage(specifier: string, esmEntry?: string): string {
  const resolved = realpathSync(apiRequire.resolve(specifier));
  if (!esmEntry) return resolved;
  return resolve(dirname(resolved), esmEntry);
}

const HEAVY_TARGETS = [
  {
    name: "playwright (via html-to-image -> browser-service)",
    routeModule: "../../../apps/api/src/routes/tools/html-to-image.js",
    registerFn: "registerHtmlToImage",
    packages: [{ specifier: "playwright", resolved: resolveApiPackage("playwright", "index.mjs") }],
  },
  {
    name: "mupdf (via pdf-to-image)",
    routeModule: "../../../apps/api/src/routes/tools/pdf-to-image.js",
    registerFn: "registerPdfToImage",
    packages: [{ specifier: "mupdf", resolved: resolveApiPackage("mupdf") }],
  },
  {
    name: "pdfkit (via image-to-pdf)",
    routeModule: "../../../apps/api/src/routes/tools/image-to-pdf.js",
    registerFn: "registerImageToPdf",
    packages: [{ specifier: "pdfkit", resolved: resolveApiPackage("pdfkit") }],
  },
  {
    name: "bwip-js/node (via barcode-generate)",
    routeModule: "../../../apps/api/src/routes/tools/barcode-generate.js",
    registerFn: "registerBarcodeGenerate",
    packages: [
      {
        specifier: "bwip-js/node",
        resolved: resolveApiPackage("bwip-js/node", "bwip-js-node.mjs"),
      },
    ],
  },
  {
    name: "opentype.js (via meme-generator -> meme-text-renderer)",
    routeModule: "../../../apps/api/src/routes/tools/meme-generator.js",
    registerFn: "registerMemeGenerator",
    packages: [{ specifier: "opentype.js", resolved: resolveApiPackage("opentype.js") }],
  },
  {
    name: "@neplex/vectorizer and potrace (via vectorize)",
    routeModule: "../../../apps/api/src/routes/tools/vectorize.js",
    registerFn: "registerVectorize",
    packages: [
      { specifier: "@neplex/vectorizer", resolved: resolveApiPackage("@neplex/vectorizer") },
      { specifier: "potrace", resolved: resolveApiPackage("potrace") },
    ],
  },
  {
    name: "zxing-wasm/reader (via barcode-read)",
    routeModule: "../../../apps/api/src/routes/tools/barcode-read.js",
    registerFn: "registerBarcodeRead",
    packages: [
      {
        specifier: "zxing-wasm/reader",
        resolved: resolve(root, "apps/api/node_modules/zxing-wasm/dist/es/reader/index.js"),
      },
    ],
  },
  {
    name: "qrcode (via qr-generate)",
    routeModule: "../../../apps/api/src/routes/tools/qr-generate.js",
    registerFn: "registerQrGenerate",
    packages: [{ specifier: "qrcode", resolved: resolveApiPackage("qrcode") }],
  },
  {
    name: "postal-mime (via merge-text)",
    routeModule: "../../../apps/api/src/routes/tools/merge-text.js",
    registerFn: "registerMergeText",
    packages: [{ specifier: "postal-mime", resolved: resolveApiPackage("postal-mime") }],
  },
] as const;

const mockedIds: string[] = [];

afterEach(() => {
  for (const id of mockedIds.splice(0)) {
    vi.doUnmock(id);
  }
  vi.resetModules();
});

describe("lazy heavy tool imports (#2707)", () => {
  for (const target of HEAVY_TARGETS) {
    it(`does not load ${target.name} on module import or route registration`, async () => {
      vi.resetModules();
      const loaded: string[] = [];

      for (const pkg of target.packages) {
        for (const id of new Set([pkg.specifier, pkg.resolved])) {
          mockedIds.push(id);
          vi.doMock(id, () => {
            loaded.push(pkg.specifier);
            return {};
          });
        }
      }

      const mod = (await import(target.routeModule)) as Record<string, (app: unknown) => void>;
      const fakeApp = {
        get: vi.fn(),
        post: vi.fn(),
        put: vi.fn(),
        delete: vi.fn(),
        patch: vi.fn(),
        addHook: vi.fn(),
      };
      mod[target.registerFn](fakeApp);

      expect(loaded).toEqual([]);
    });
  }
});
