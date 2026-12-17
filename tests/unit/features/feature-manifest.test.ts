import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const manifestPath = join(import.meta.dirname, "../../../docker/feature-manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
const bundles = manifest.bundles;
const bundleBuilder = readFileSync(
  join(import.meta.dirname, "../../../docker/build-bundle.sh"),
  "utf-8",
);
const dockerfileSource = readFileSync(
  join(import.meta.dirname, "../../../docker/Dockerfile"),
  "utf-8",
);

function getAllPackages(bundleId: string): string[] {
  const bundle = bundles[bundleId];
  const common = bundle.packages.common ?? [];
  const amd64 = bundle.packages.amd64 ?? [];
  const arm64 = bundle.packages.arm64 ?? [];
  return [...common, ...amd64, ...arm64].map((p: string) => p.split(/[=<>!\s[]/)[0].toLowerCase());
}

function getBasePackages(): string[] {
  return (manifest.basePackages ?? []).map((p: string) => p.split(/[=<>!\s[]/)[0].toLowerCase());
}

function bundleIncludesPackage(bundleId: string, pkg: string): boolean {
  const all = [...getAllPackages(bundleId), ...getBasePackages()];
  return all.some((p) => p === pkg.toLowerCase());
}

function archPackagesInclude(bundleId: string, arch: "amd64" | "arm64", pkg: string): boolean {
  const archPkgs = (bundles[bundleId].packages[arch] ?? []).map((p: string) =>
    p.split(/[=<>!\s[]/)[0].toLowerCase(),
  );
  return archPkgs.some((p: string) => p === pkg.toLowerCase());
}

describe("Feature manifest structure", () => {
  it("manifest has valid version fields", () => {
    expect(manifest.manifestVersion).toBe(2);
    expect(manifest.pythonVersion).toBeDefined();
    expect(manifest.basePackages).toBeInstanceOf(Array);
  });

  it("all 10 bundles are defined", () => {
    expect(Object.keys(bundles)).toHaveLength(10);
    expect(bundles["background-removal"]).toBeDefined();
    expect(bundles["face-detection"]).toBeDefined();
    expect(bundles["object-eraser-colorize"]).toBeDefined();
    expect(bundles["inpaint-hq"]).toBeDefined();
    expect(bundles["upscale-enhance"]).toBeDefined();
    expect(bundles["blip-image-captioning"]).toBeDefined();
    expect(bundles["photo-restoration"]).toBeDefined();
    expect(bundles.ocr).toBeDefined();
    expect(bundles.transcription).toBeDefined();
    expect(bundles["stem-separation"]).toBeDefined();
  });

  it("every bundle has required fields", () => {
    for (const [id, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
      expect(bundle.name, `${id} missing name`).toBeDefined();
      expect(bundle.description, `${id} missing description`).toBeDefined();
      expect(bundle.packages, `${id} missing packages`).toBeDefined();
      expect(bundle.enablesTools, `${id} missing enablesTools`).toBeDefined();

      const pkgs = bundle.packages as Record<string, unknown>;
      expect(pkgs.common, `${id} missing packages.common`).toBeInstanceOf(Array);
      expect(pkgs.amd64, `${id} missing packages.amd64`).toBeInstanceOf(Array);
      expect(pkgs.arm64, `${id} missing packages.arm64`).toBeInstanceOf(Array);
    }
  });

  it("every bundle has at least one enabled tool", () => {
    for (const [id, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
      const tools = bundle.enablesTools as string[];
      expect(tools.length, `${id} has no enabled tools`).toBeGreaterThan(0);
    }
  });
});

describe("Feature manifest: cross-bundle dependency agreement", () => {
  // #669: the arm64 transcription bundle baked huggingface_hub 1.22.0 (pulled
  // transitively by unpinned faster-whisper at bundle-build time) while
  // inpaint-hq's transformers needs hub <1.0. Bundles ship as diffs against
  // the base venv, so last-writer-wins left 1.22.0 in the shared venv and the
  // hq install failed verification on arm64.
  function pinnedVersions(): Map<string, Map<string, string>> {
    const byPackage = new Map<string, Map<string, string>>();
    for (const [bundleId, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
      const pkgs = bundle.packages as Record<string, string[]>;
      const specs = [...(pkgs.common ?? []), ...(pkgs.amd64 ?? []), ...(pkgs.arm64 ?? [])];
      for (const spec of specs) {
        const m = /^([A-Za-z0-9_.-]+)(?:\[[^\]]*\])?==(\S+)$/.exec(spec);
        if (!m) continue;
        const name = m[1].toLowerCase();
        const perBundle = byPackage.get(name) ?? new Map<string, string>();
        perBundle.set(bundleId, m[2]);
        byPackage.set(name, perBundle);
      }
    }
    return byPackage;
  }

  it("bundles that pin the same package agree on the version", () => {
    for (const [pkg, byBundle] of pinnedVersions()) {
      const versions = new Set(byBundle.values());
      expect(
        versions.size,
        `${pkg} is pinned to different versions across bundles: ${JSON.stringify([...byBundle.entries()])}`,
      ).toBe(1);
    }
  });

  it("huggingface-hub is constrained and every bundle pin matches the constraint", () => {
    const constraints: string[] = manifest.constraints ?? [];
    const hub = constraints.find((c) => c.toLowerCase().startsWith("huggingface-hub=="));
    expect(
      hub,
      "constraints must pin huggingface-hub so no bundle rebuild can strand hub 1.x in the shared venv",
    ).toBeDefined();
    const version = (hub ?? "").split("==")[1];
    for (const [bundleId, v] of pinnedVersions().get("huggingface-hub") ?? new Map()) {
      expect(v, `${bundleId} pins huggingface-hub differently from the constraint`).toBe(version);
    }
  });
});

describe("Feature manifest: shared-venv numpy-1.x ABI closure lock", () => {
  // Legacy feature bundles still share one venv. A package that upgrades numpy
  // can strand scipy/scikit-learn/pandas wheels on the wrong ABI and break every
  // legacy sidecar tool. The v3 OCR runtime is isolated from this closure, but
  // build-bundle.sh must keep applying these constraints to legacy bundles.
  const constraints = (manifest.constraints ?? []) as string[];

  it("manifest declares a non-empty constraints array", () => {
    expect(manifest.constraints).toBeInstanceOf(Array);
    expect(constraints.length).toBeGreaterThan(0);
  });

  it("constraints pin every numpy-2.x-closure package to an exact version", () => {
    const pinned = new Map<string, string>();
    for (const c of constraints) {
      const m = c.match(/^([A-Za-z0-9_.-]+)==(.+)$/);
      expect(m, `constraint "${c}" must be an exact ==pin`).not.toBeNull();
      if (m) pinned.set(m[1].toLowerCase(), m[2]);
    }
    for (const pkg of ["numpy", "scipy", "scikit-learn", "scikit-image", "pandas"]) {
      expect(pinned.has(pkg), `constraints must pin ${pkg} to a numpy-1.x-ABI version`).toBe(true);
    }
  });

  it("constraints numpy matches basePackages numpy (single source of truth)", () => {
    const cNumpy = constraints.find((c) => c.toLowerCase().startsWith("numpy=="));
    const bNumpy = (manifest.basePackages as string[]).find((c) =>
      c.toLowerCase().startsWith("numpy=="),
    );
    expect(cNumpy).toBeDefined();
    expect(cNumpy).toBe(bNumpy);
  });
});

describe("Feature manifest: mediapipe dependency (regression for #129)", () => {
  it("upscale-enhance bundle includes mediapipe for amd64", () => {
    expect(archPackagesInclude("upscale-enhance", "amd64", "mediapipe")).toBe(true);
  });

  it("upscale-enhance bundle includes mediapipe for arm64", () => {
    expect(archPackagesInclude("upscale-enhance", "arm64", "mediapipe")).toBe(true);
  });
});

describe("Feature manifest: bundle dependency completeness", () => {
  const TOOL_REQUIRED_PACKAGES: Record<string, { bundle: string; requires: string[] }> = {
    "enhance-faces": {
      bundle: "upscale-enhance",
      requires: ["mediapipe", "codeformer-pip", "realesrgan"],
    },
    "blur-faces": {
      bundle: "face-detection",
      requires: ["mediapipe"],
    },
    "red-eye-removal": {
      bundle: "face-detection",
      requires: ["mediapipe"],
    },
    "remove-background": {
      bundle: "background-removal",
      requires: ["rembg"],
    },
    "erase-object": {
      bundle: "object-eraser-colorize",
      requires: ["huggingface-hub"],
    },
    upscale: {
      bundle: "upscale-enhance",
      requires: ["realesrgan"],
    },
    "noise-removal": {
      bundle: "upscale-enhance",
      requires: ["einops"],
    },
    "restore-photo": {
      bundle: "photo-restoration",
      requires: ["mediapipe", "codeformer-pip", "realesrgan"],
    },
    ocr: {
      bundle: "ocr",
      // PDF rasterization happens in the lean base image via Ghostscript. The
      // optional accurate runtime contains recognition dependencies only.
      requires: ["rapidocr", "onnxruntime"],
    },
    colorize: {
      bundle: "object-eraser-colorize",
      requires: ["huggingface-hub"],
    },
  };

  for (const [toolId, { bundle, requires }] of Object.entries(TOOL_REQUIRED_PACKAGES)) {
    for (const pkg of requires) {
      it(`${bundle} bundle includes ${pkg} (needed by ${toolId})`, () => {
        expect(
          bundleIncludesPackage(bundle, pkg),
          `Bundle "${bundle}" is missing "${pkg}" which is required by tool "${toolId}". ` +
            `This will cause an ImportError at runtime when "${toolId}" is used.`,
        ).toBe(true);
      });
    }
  }
});

describe("Feature manifest: mediapipe version consistency", () => {
  const MEDIAPIPE_BUNDLES = [
    "face-detection",
    "background-removal",
    "upscale-enhance",
    "photo-restoration",
  ];

  it("all bundles use the same mediapipe version for amd64", () => {
    const versions: string[] = [];
    for (const bundleId of MEDIAPIPE_BUNDLES) {
      const amd64Pkgs = bundles[bundleId].packages.amd64 as string[];
      const mp = amd64Pkgs.find((p: string) => p.startsWith("mediapipe"));
      if (mp) versions.push(mp);
    }
    expect(versions.length).toBeGreaterThan(0);
    expect(
      new Set(versions).size,
      `Inconsistent mediapipe versions on amd64: ${versions.join(", ")}`,
    ).toBe(1);
  });

  it("all bundles use the same mediapipe version for arm64", () => {
    const versions: string[] = [];
    for (const bundleId of MEDIAPIPE_BUNDLES) {
      const arm64Pkgs = bundles[bundleId].packages.arm64 as string[];
      const mp = arm64Pkgs.find((p: string) => p.startsWith("mediapipe"));
      if (mp) versions.push(mp);
    }
    expect(versions.length).toBeGreaterThan(0);
    expect(
      new Set(versions).size,
      `Inconsistent mediapipe versions on arm64: ${versions.join(", ")}`,
    ).toBe(1);
  });
});

describe("Feature manifest: architecture parity", () => {
  it("every bundle with amd64 packages has arm64 packages", () => {
    for (const [id, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
      const pkgs = bundle.packages as Record<string, string[]>;
      if (pkgs.amd64.length > 0) {
        expect(pkgs.arm64.length, `${id} has amd64 packages but no arm64 packages`).toBeGreaterThan(
          0,
        );
      }
    }
  });

  it("mediapipe is present on both architectures when present on either", () => {
    for (const [id, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
      const pkgs = bundle.packages as Record<string, string[]>;
      const hasAmd64 = pkgs.amd64.some((p: string) => p.startsWith("mediapipe"));
      const hasArm64 = pkgs.arm64.some((p: string) => p.startsWith("mediapipe"));
      if (hasAmd64 || hasArm64) {
        expect(hasAmd64, `${id}: mediapipe in arm64 but missing from amd64`).toBe(true);
        expect(hasArm64, `${id}: mediapipe in amd64 but missing from arm64`).toBe(true);
      }
    }
  });
});

describe("Feature manifest: requiresAvx (#4680)", () => {
  // Measured under qemu-x86_64 with a CPU model that has no AVX (#4723):
  // MediaPipe 1.x aborts face detection there ("compiled with avx enabled"),
  // while 0.10.35 and earlier run it. onnxruntime, onnxruntime-gpu, torch and
  // ctranslate2 run too (#4680). The amd64 bundles pin mediapipe 0.10.35, so
  // nothing needs the flag. Flag a bundle again only after measuring that a
  // wheel it ships needs AVX.
  const flagged = Object.entries(bundles)
    .filter(([, bundle]) => (bundle as { requiresAvx?: unknown }).requiresAvx === true)
    .map(([id]) => id)
    .sort();

  it("is a boolean wherever it is set", () => {
    for (const [id, bundle] of Object.entries(bundles)) {
      const value = (bundle as { requiresAvx?: unknown }).requiresAvx;
      expect(value === undefined || typeof value === "boolean", id).toBe(true);
    }
  });

  it("flags no bundle while amd64 pins a mediapipe that runs without AVX", () => {
    expect(flagged).toEqual([]);
  });
});

describe("Feature manifest: mediapipe pin (#4723)", () => {
  // A range let each rebuild pick up whatever MediaPipe was newest that day,
  // and 1.x silently stopped running on CPUs without AVX. Linux aarch64 has no
  // 0.10.35 wheel, so arm64 pins the 1.0.0 the published arm64 bundles carry.
  const EXPECTED = { amd64: "mediapipe==0.10.35", arm64: "mediapipe==1.0.0" } as const;
  const repoRoot = join(import.meta.dirname, "../../..");

  for (const arch of ["amd64", "arm64"] as const) {
    it(`every ${arch} bundle that ships mediapipe pins ${EXPECTED[arch]}`, () => {
      const specs = Object.entries<Record<string, unknown>>(bundles).flatMap(([id, bundle]) =>
        ((bundle.packages as Record<string, string[]>)[arch] ?? [])
          .filter((p) => p.startsWith("mediapipe"))
          .map((p) => `${id}: ${p}`),
      );
      expect(specs.length).toBeGreaterThan(0);
      for (const spec of specs) expect(spec.endsWith(`: ${EXPECTED[arch]}`), spec).toBe(true);
    });
  }

  for (const file of ["requirements.txt", "requirements-gpu.txt"]) {
    it(`packages/ai/python/${file} pins the same mediapipe per machine`, () => {
      const lines = readFileSync(join(repoRoot, "packages/ai/python", file), "utf-8")
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.startsWith("mediapipe"));
      expect(lines).toEqual([
        `${EXPECTED.amd64}; platform_machine != "aarch64"`,
        `${EXPECTED.arm64}; platform_machine == "aarch64"`,
      ]);
    });
  }
});

describe("Feature manifest: torch dependents install after the pinned torch (#4752)", () => {
  // build-bundle.sh installs common packages first, then the arch list in
  // order. A torch dependent installed before the pinned torch resolves the
  // newest PyPI torch and its CUDA 13 wheels; the cu126 torch then replaces
  // torch but leaves cuDNN cu13 and friends behind (inpaint-hq shipped both).
  // pipFlags --no-deps entries (codeformer-pip) pull nothing, so they may stay in common.
  const TORCH_DEPENDENTS = ["accelerate", "lpips", "basicsr", "realesrgan", "gfpgan"];
  const name = (spec: string) => spec.split(/[=<>!\s[]/)[0].toLowerCase();

  for (const [id, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
    const pkgs = bundle.packages as Record<string, string[]>;
    for (const arch of ["amd64", "arm64"] as const) {
      const list = pkgs[arch] ?? [];
      const torchAt = list.findIndex((p) => name(p) === "torch");
      if (torchAt < 0) continue;
      it(`${id} (${arch}) installs every torch dependent after torch`, () => {
        for (const spec of pkgs.common ?? []) {
          expect(TORCH_DEPENDENTS.includes(name(spec)), `${spec} is in common`).toBe(false);
        }
        list.forEach((spec, i) => {
          if (TORCH_DEPENDENTS.includes(name(spec))) expect(i, spec).toBeGreaterThan(torchAt);
        });
      });
    }
  }
});

describe("Feature manifest: Blackwell GPU stack alignment (#120)", () => {
  // Blackwell (sm_100/sm_120) needs both halves of the GPU stack on CUDA 12.8:
  // the base image, whose cuBLAS/cuFFT ship the Blackwell kernels, and the
  // torch wheels, which carry the sm_120 SASS. The cu126 pair was the failure
  // in #120, so a one-sided bump has to fail here instead of on a user's card.
  const baseLine =
    dockerfileSource.split(/\r?\n/).find((line) => line.includes(" AS base-linux-amd64")) ?? "";
  const baseMatch = baseLine.match(/nvidia\/cuda:(\d+)\.(\d+)\./);
  const cudaFamily = baseMatch ? `${baseMatch[1]}${baseMatch[2]}` : "";

  it("pins the amd64 CUDA base to a recognizable version", () => {
    expect(cudaFamily).toBe("128");
  });

  for (const [id, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
    const amd64 = (bundle.packages as Record<string, string[]>).amd64 ?? [];
    if (!amd64.some((spec) => /\btorch==/.test(spec))) continue;
    it(`${id} amd64 torch pins match the CUDA ${baseMatch?.[1]}.${baseMatch?.[2]} base`, () => {
      const spec = amd64.join(" ");
      expect(spec, `${id} pins torch outside the cu${cudaFamily} family`).toContain(
        `+cu${cudaFamily}`,
      );
      expect(spec, `${id} uses a different wheel index than the base image`).toContain(
        `https://download.pytorch.org/whl/cu${cudaFamily}`,
      );
      expect(spec, `${id} still carries the pre-Blackwell cu126 wheels`).not.toContain("cu126");
    });
  }

  it("ships torch in all three GPU bundles the Blackwell fix covers", () => {
    for (const id of ["upscale-enhance", "photo-restoration", "inpaint-hq"]) {
      expect(
        (bundles[id].packages.amd64 as string[]).some((spec) => /\btorch==/.test(spec)),
        `${id} amd64 must pin torch`,
      ).toBe(true);
    }
  });

  it("leaves the arm64 bundles on the CPU wheel index", () => {
    for (const [id, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
      const arm64 = (bundle.packages as Record<string, string[]>).arm64 ?? [];
      if (!arm64.some((spec) => /\btorch==/.test(spec))) continue;
      const spec = arm64.join(" ");
      expect(spec, `${id} arm64 must stay CPU-only`).not.toContain("+cu");
      expect(spec, `${id} arm64 must use the CPU wheel index`).toContain(
        "https://download.pytorch.org/whl/cpu",
      );
    }
  });
});

describe("Feature manifest: enablesTools consistency with shared features", () => {
  it("manifest enablesTools matches features.ts for each bundle", async () => {
    const { FEATURE_BUNDLES } = await import("@snapotter/shared");
    for (const [id, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
      const manifestTools = (bundle.enablesTools as string[]).sort();
      const sharedTools = FEATURE_BUNDLES[id].enablesTools.sort();
      expect(manifestTools, `${id}: manifest enablesTools diverges from features.ts`).toEqual(
        sharedTools,
      );
    }
  });

  it("manifest name, description and estimatedSize match features.ts for each bundle (#4306)", async () => {
    const { FEATURE_BUNDLES } = await import("@snapotter/shared");
    for (const [id, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
      const shared = FEATURE_BUNDLES[id];
      for (const field of ["name", "description", "estimatedSize"] as const) {
        expect(bundle[field], `${id}: manifest ${field} diverges from features.ts`).toBe(
          shared[field],
        );
      }
    }
  });

  it("manifest smokeImports matches features.ts for each bundle (#1237)", async () => {
    const { FEATURE_BUNDLES } = await import("@snapotter/shared");
    for (const [id, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
      const manifestSmoke = [...(bundle.smokeImports as string[])];
      const sharedSmoke = (FEATURE_BUNDLES[id] as { smokeImports?: string[] }).smokeImports;
      expect(sharedSmoke, `${id}: features.ts smokeImports diverges from manifest`).toEqual(
        manifestSmoke,
      );
    }
  });
});

describe("Feature manifest: estimatedSize brackets the real download (#4577)", () => {
  // The install prompt falls back to estimatedSize when it has no archive size
  // for the host (native mode, or before the manifest loads). That set the
  // amd64 transcription download at 846 MB while the prompt said "600 MB".
  // The quote may overstate the smaller arm64 archive, but it must include the
  // largest one, so no host is told a download will be smaller than it is.
  const SIZE_UNITS: Record<string, number> = {
    B: 1,
    KB: 1e3,
    MB: 1e6,
    GB: 1e9,
    KiB: 1024,
    MiB: 1024 ** 2,
    GiB: 1024 ** 3,
  };

  function parseSizeRange(label: string): { min: number; max: number } {
    const tokens = [...label.matchAll(/(\d+(?:\.\d+)?)\s*(KiB|MiB|GiB|KB|MB|GB|B)?/g)].map(
      (match) => ({ value: Number(match[1]), unit: match[2] }),
    );
    // A shared trailing unit applies to earlier bare numbers: "4-5 GB".
    for (let i = tokens.length - 1; i >= 0; i--) {
      if (!tokens[i].unit) tokens[i].unit = tokens[i + 1]?.unit;
    }
    for (let i = 0; i < tokens.length; i++) {
      if (!tokens[i].unit) tokens[i].unit = tokens[i - 1]?.unit;
    }
    if (tokens.length === 0 || tokens.some((token) => !token.unit)) {
      throw new Error(`unparsable estimatedSize: ${label}`);
    }
    const bytes = tokens.map((token) => token.value * SIZE_UNITS[token.unit as string]);
    return { min: Math.min(...bytes), max: Math.max(...bytes) };
  }

  function downloadsFor(bundle: Record<string, unknown>): number[] {
    const sizes: number[] = [];
    for (const archive of Object.values((bundle.archives ?? {}) as Record<string, unknown>)) {
      const compressed = (archive as { compressedSize?: unknown }).compressedSize;
      if (typeof compressed === "number" && compressed > 0) sizes.push(compressed);
    }
    for (const target of Object.values((bundle.targets ?? {}) as Record<string, unknown>)) {
      const compressed = (target as { compressedSizeEstimate?: unknown }).compressedSizeEstimate;
      if (typeof compressed === "number" && compressed > 0) sizes.push(compressed);
    }
    return sizes;
  }

  for (const [id, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
    it(`${id}: quote contains the largest download`, () => {
      const downloads = downloadsFor(bundle);
      if (downloads.length === 0) return;
      const quote = parseSizeRange(bundle.estimatedSize as string);
      const largest = Math.max(...downloads);
      expect(
        largest,
        `${id}: largest download ${largest} B is below the quoted ${bundle.estimatedSize}`,
      ).toBeGreaterThanOrEqual(quote.min);
      expect(
        largest,
        `${id}: largest download ${largest} B is above the quoted ${bundle.estimatedSize}`,
      ).toBeLessThanOrEqual(quote.max);
    });
  }
});

describe("OCR optional capability mapping", () => {
  it("keeps OCR tools available while associating them with the optional accurate pack", async () => {
    const {
      TOOL_BUNDLE_MAP,
      TOOL_OPTIONAL_BUNDLE_MAP,
      getBundleForTool,
      getOptionalBundleForTool,
      getRequiredBundlesForTool,
    } = await import("@snapotter/shared");

    for (const toolId of ["ocr", "ocr-pdf"]) {
      expect(TOOL_BUNDLE_MAP[toolId]).toBeUndefined();
      expect(TOOL_OPTIONAL_BUNDLE_MAP[toolId]).toBe("ocr");
      expect(getRequiredBundlesForTool(toolId)).toEqual([]);
      expect(getBundleForTool(toolId)).toBeNull();
      expect(getOptionalBundleForTool(toolId)?.id).toBe("ocr");
    }
  });
});

describe("Manifest v2 archive fields", () => {
  const ARCH_VARIANTS = ["amd64-gpu", "arm64-cpu"] as const;

  it("manifest version is 2", () => {
    expect(manifest.manifestVersion).toBe(2);
  });

  it("has bundleRepo field", () => {
    // The HuggingFace account was renamed from deepsafe; HF redirects the old
    // repo id, so images that still name it keep downloading.
    expect(manifest.bundleRepo).toBe("SnapOtter/feature-bundles");
  });

  it("every legacy v2 bundle has archives with both arch variants, except one prepared for its first publication", () => {
    for (const [id, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
      if (bundle.runtimeFormatVersion === 3) continue;
      // A bundle can land its manifest definition before its first archive is
      // published (#175). `pendingPublication` makes that state explicit, and
      // the install path refuses it until the archives are filled in.
      if (bundle.pendingPublication) continue;
      const archives = bundle.archives as Record<string, unknown>;
      expect(archives, `${id} missing archives`).toBeDefined();
      for (const arch of ARCH_VARIANTS) {
        expect(archives[arch], `${id} missing archives["${arch}"]`).toBeDefined();
      }
    }
  });

  it("keeps the pending bundle publishable: no archives and an explicit flag", () => {
    const pending = Object.entries<Record<string, unknown>>(bundles).filter(
      ([, bundle]) => bundle.pendingPublication,
    );
    expect(pending.map(([id]) => id)).toEqual(["blip-image-captioning", "stem-separation"]);
    for (const [, bundle] of pending) expect(bundle.archives).toEqual({});
  });

  describe("stem-separation licence and egress guards (#1088)", () => {
    const stem = bundles["stem-separation"];
    const allPackages = [
      ...stem.packages.common,
      ...stem.packages.amd64,
      ...stem.packages.arm64,
      ...stem.postInstall,
    ].join(" ");

    it("never installs diffq (CC BY-NC) or lameenc (LGPL), and uses no quantized model", () => {
      expect(allPackages).not.toMatch(/diffq|lameenc/i);
      const ids = stem.models.map((m: { id: string }) => m.id).join(" ");
      expect(ids).not.toMatch(/_q\b|mdx/);
    });

    it("pins the maintained adefossez fork release and skips its dependency resolution", () => {
      expect(stem.packages.common).toContain("demucs==4.1.0");
      // Without --no-deps pip pulls lameenc and sphn, which the sidecar never imports.
      expect(stem.pipFlags["demucs==4.1.0"]).toBe("--no-deps");
    });

    it("bakes both weight sets into the bundle from the adefossez Hugging Face repos", () => {
      const byId = Object.fromEntries(
        stem.models.map((m: { id: string; args: string[] }) => [m.id, m.args]),
      );
      expect(byId["demucs-htdemucs"]).toEqual(["adefossez/HTDemucs", "demucs-htdemucs"]);
      expect(byId["demucs-htdemucs-ft"]).toEqual(["adefossez/HTDemucs-ft", "demucs-htdemucs-ft"]);
    });

    it("enables only the stem-separation tool", () => {
      expect(stem.enablesTools).toEqual(["stem-separation"]);
    });
  });

  it("each legacy v2 archive entry has file, sha256, compressedSize, extractedSize", () => {
    for (const [id, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
      if (bundle.runtimeFormatVersion === 3) continue;
      if (bundle.pendingPublication) continue;
      const archives = bundle.archives as Record<string, Record<string, unknown>>;
      for (const arch of ARCH_VARIANTS) {
        const entry = archives[arch];
        expect(typeof entry.file, `${id}/${arch} file should be string`).toBe("string");
        expect(entry.file as string, `${id}/${arch} file should end with .tar.gz`).toMatch(
          /\.tar\.gz$/,
        );
        expect(typeof entry.sha256, `${id}/${arch} sha256 should be string`).toBe("string");
        expect(entry.sha256 as string, `${id}/${arch} sha256 should be 64 hex chars`).toMatch(
          /^[0-9a-f]{64}$/,
        );
        expect(typeof entry.compressedSize, `${id}/${arch} compressedSize should be number`).toBe(
          "number",
        );
        expect(
          entry.compressedSize as number,
          `${id}/${arch} compressedSize should be > 0`,
        ).toBeGreaterThan(0);
        expect(typeof entry.extractedSize, `${id}/${arch} extractedSize should be number`).toBe(
          "number",
        );
        // Every legacy v2 archive must record its measured extractedSize (> 0)
        // so install_feature.py never falls back to the 3x compressedSize
        // estimate that demanded 18.4 GB for background-removal (#1248).
        expect(
          entry.extractedSize as number,
          `${id}/${arch} extractedSize should be > 0`,
        ).toBeGreaterThan(0);
      }
    }
  });

  it("build-bundle.sh takes the OpenCV reinstall from the basePackages pin without leaking contrib dirs into the delta", () => {
    // The version lives in feature-manifest.json only; a second literal here
    // drifts when basePackages bumps (#5431).
    expect(bundleBuilder).not.toContain("4.10.0.84");
    expect(bundleBuilder).not.toContain("opencv-contrib-python-headless==");
    expect(bundleBuilder).toContain("opencv_contrib_python.libs");
  });

  it("archive file paths include version prefix", () => {
    const version = manifest.imageVersion;
    for (const [id, bundle] of Object.entries<Record<string, unknown>>(bundles)) {
      if (bundle.runtimeFormatVersion === 3) continue;
      if (bundle.pendingPublication) continue;
      const archives = bundle.archives as Record<string, Record<string, unknown>>;
      for (const arch of ARCH_VARIANTS) {
        expect(
          archives[arch].file as string,
          `${id}/${arch} file should include v${version}/`,
        ).toContain(`v${version}/`);
      }
    }
  });
});

describe("Feature bundle model provenance", () => {
  const modelEntries = Object.entries<{
    models?: Array<{
      id: string;
      url?: string;
      downloadFn?: string;
      revision?: string;
      sha256?: string;
    }>;
  }>(bundles).flatMap(([bundleId, bundle]) =>
    (bundle.models ?? []).map((model) => ({ bundleId, ...model })),
  );

  it("binds every direct and rembg model to an exact SHA-256 digest", () => {
    for (const model of modelEntries) {
      if (!model.url && model.downloadFn !== "rembg_session") continue;
      expect(
        model.sha256,
        `${model.bundleId}/${model.id} must declare its authoritative SHA-256`,
      ).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it("pins every Hugging Face snapshot to an immutable commit revision", () => {
    for (const model of modelEntries) {
      if (model.downloadFn !== "hf_snapshot") continue;
      expect(
        model.revision,
        `${model.bundleId}/${model.id} must pin a Hugging Face commit`,
      ).toMatch(/^[a-f0-9]{40}$/);
    }
  });

  it("keeps duplicate model provenance identical between bundles", () => {
    const provenance = new Map<string, string>();
    for (const model of modelEntries) {
      const value = JSON.stringify({
        url: model.url,
        downloadFn: model.downloadFn,
        revision: model.revision,
        sha256: model.sha256,
      });
      const existing = provenance.get(model.id);
      if (existing) expect(value, `${model.id} provenance drifted between bundles`).toBe(existing);
      else provenance.set(model.id, value);
    }
  });

  it("makes bundle model acquisition fail closed", () => {
    expect(bundleBuilder).toContain("def verify_sha256(path, expected, model_id):");
    expect(bundleBuilder).toContain('expected_sha256 = model.get("sha256")');
    expect(bundleBuilder).toContain('kwargs["revision"] = revision');
    expect(bundleBuilder).toContain("raise RuntimeError(");
    expect(bundleBuilder).toContain("verify_sha256(dest, expected_sha256, model_id)");
    expect(bundleBuilder).not.toContain("WARNING: {model_id} is {size:,} bytes");
  });
});
