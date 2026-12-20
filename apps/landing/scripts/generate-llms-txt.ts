// Generates public/llms.txt from the shared catalog and landing data so the
// machine-readable index cannot drift from the tool, alternative, and
// self-hosted pages the site actually serves.
import { realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SECTIONS, TOOLS, toolSection } from "@snapotter/shared";
import { ALTERNATIVES } from "../src/data/alternatives.ts";
import { USE_CASES } from "../src/data/use-cases.ts";

const BASE = "https://snapotter.com";

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Build the full public/llms.txt contents from canonical landing data. */
export function buildLandingLlmsTxt(): string {
  const lines: string[] = [
    "# SnapOtter",
    "",
    "> SnapOtter is an open-source (AGPLv3) file toolkit you host yourself for working with images, PDFs, documents, video and audio. It runs 200+ tools on your own server through a browser UI, a REST API and multi-step pipelines, including local AI for background removal, upscaling, OCR and transcription. People use it as a private alternative to online tools like iLovePDF, remove.bg and CloudConvert. It installs with Docker.",
    "",
    "Files are processed on your own server with no data sent to external APIs. Deploy once with Docker and use it as much as you need.",
    "",
    "## Getting Started",
    "",
    "- [Documentation](https://docs.snapotter.com/guide/getting-started): Installation, configuration, and deployment guide",
    "- [Documentation for AI agents](https://docs.snapotter.com/llms.txt): Guide index with per-page Markdown copies and links to all tool docs",
    "- [Docker Hub](https://hub.docker.com/r/snapotter/snapotter): Official Docker image with multi-arch support (ARM + x86)",
    "- [GitHub](https://github.com/snapotter-hq/SnapOtter): Source code, issues, and contributions",
    "- [API Reference](https://docs.snapotter.com/api/rest): Full REST API with OpenAPI documentation",
    "- [Demo](https://demo.snapotter.com): Try SnapOtter without installing",
  ];

  for (const section of [...SECTIONS].sort((a, b) => a.order - b.order)) {
    const tools = TOOLS.filter((tool) => toolSection(tool) === section.id);
    lines.push("", `## ${section.name} Tools`, "");
    for (const tool of tools) {
      const url = `${BASE}/tools/${section.id}/${tool.id}/`;
      lines.push(`- [${oneLine(tool.name)}](${url}): ${oneLine(tool.description)}`);
    }
  }

  lines.push("", "## Self-Hosted Guides", "");
  for (const useCase of USE_CASES) {
    lines.push(
      `- [${oneLine(useCase.h1)}](${BASE}/self-hosted/${useCase.slug}/): ${oneLine(useCase.metaDescription)}`,
    );
  }

  lines.push("", "## Self-Hosted Alternatives", "");
  for (const alternative of ALTERNATIVES) {
    lines.push(
      `- [${oneLine(alternative.h1)}](${BASE}/alternatives/${alternative.slug}/): ${oneLine(alternative.metaDescription)}`,
    );
  }

  lines.push(
    "",
    "## AI Models (all running locally)",
    "",
    "Background Removal (rembg), Super-Resolution (RealESRGAN 2x/4x), Object Eraser (LaMa inpainting), local image/PDF OCR (Tesseract or RapidOCR with PP-OCR ONNX models), Speech Transcription (faster-whisper), Face Detection (MediaPipe), Face Enhancement, AI Colorization, Noise Removal, Red Eye Removal, Photo Restoration, Smart Crop, Content-Aware Resize, AI Canvas Expand (outpainting), Background Replace, Blur Background, PNG Transparency Fixer, Passport Photo.",
    "",
    "Models install on demand as feature bundles, so a fresh instance downloads only what you turn on.",
    "",
    "Fast OCR is built into the image and adds about 25 MiB. The optional signed RapidOCR pack adds Balanced and Best tiers on Linux amd64 and arm64, uses CPU on CPU-only and NVIDIA hosts, and is about 208-234 MiB to download / 409-488 MiB installed depending on the target. The signed release index binds the exact compressed and extracted sizes used during verification. Explicit OCR tiers never silently downgrade.",
    "",
    "## Enterprise Features",
    "",
    "SAML SSO (Okta, Azure AD, Google Workspace, any OIDC), SCIM Provisioning, Multi-Factor Auth (TOTP), Multi-Tenancy, Per-Tool Permissions, Role-Based Access Control (admin/editor/user + custom), Audit Log Export, S3-Compatible Storage (AWS S3, MinIO, R2), Webhooks, API Keys with Scoped Permissions.",
    "",
    "## Key Features",
    "",
    "- Self-hosted: all processing on your infrastructure, no cloud dependency",
    "- Privacy-first: files never leave your network, air-gapped capable",
    "- 200+ tools across 5 modalities (image, video, audio, PDF, files)",
    "- Local AI models, no external API calls",
    "- Batch processing with ZIP output",
    "- Pipeline automation: chain tools sequentially",
    "- Full REST API with OpenAPI documentation",
    "- 21 languages supported",
    "- Docker: single container with Postgres + Redis bundled",
    "- Kubernetes and bare metal deployment",
    "- ARM and x86 architectures",
    "- Free layer-based image editor with brushes, shapes, filters, curves, and keyboard shortcuts",
    "- Open source: AGPLv3 with commercial license available",
    "",
    "## Links",
    "",
    "- Website: https://snapotter.com",
    "- Documentation: https://docs.snapotter.com",
    "- GitHub: https://github.com/snapotter-hq/SnapOtter",
    "- Docker Hub: https://hub.docker.com/r/snapotter/snapotter",
    "- Discord: https://discord.gg/hr3s7HPUsr",
    "- Contact: contact@snapotter.com",
    "",
  );

  return lines.join("\n");
}

/** Absolute path to the generated file. */
export const LANDING_LLMS_PATH = fileURLToPath(new URL("../public/llms.txt", import.meta.url));

function writeLandingLlms() {
  const content = buildLandingLlmsTxt();
  writeFileSync(LANDING_LLMS_PATH, content);
  console.log(`wrote ${LANDING_LLMS_PATH} (${content.length} bytes)`);
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  writeLandingLlms();
}
