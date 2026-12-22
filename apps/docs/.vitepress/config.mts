import { defineConfig, type HeadConfig } from "vitepress";
import llmstxt from "vitepress-plugin-llms";
import { pagefindPlugin } from "vitepress-plugin-pagefind";
import pkg from "../../../package.json";
import { publicSiteAnalyticsScript } from "../../../packages/shared/src/analytics/public-site.ts";
import { SUPPORTED_LOCALES, TRANSLATION_LOADERS } from "../../../packages/shared/src/i18n/index.ts";
import { envAnchors } from "./env-anchors.mts";
import { t } from "./i18n/ui.mjs";
import { buildJsonLd } from "./jsonld.mts";
import {
  llmsIgnoreFiles,
  llmsIgnorePatterns,
  llmsSidebar,
  stripHeadingIdsFromLlmsOutputs,
} from "./llms-sidebar.mjs";
import { stripTranslatedSitemapItems } from "./sitemap-items.mts";
import { copySponsorLogos, sponsorAssetsPlugin } from "./sponsors-assets.mjs";

const NON_EN = SUPPORTED_LOCALES.filter((l) => l.code !== "en");
const HOSTNAME = "https://docs.snapotter.com";

// Full PostHog SDK, shared with the landing site. Emitted only when the deploy
// workflow passes PUBLIC_POSTHOG_KEY, so local, fork and e2e builds carry
// nothing. VitePress routes client-side; the shared config captures pageviews
// on history changes for that reason. Unlike Astro, VitePress does not load a
// .env file into process.env for this config, so a local key has to be set in
// the shell.
const analyticsScript = publicSiteAnalyticsScript({
  key: process.env.PUBLIC_POSTHOG_KEY ?? "",
  host: process.env.PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com",
});
const analyticsHead: HeadConfig[] = analyticsScript ? [["script", {}, analyticsScript]] : [];

// Matches a path whose first segment is one of the translated locales, with or
// without a leading slash (VitePress hands transformItems a relative page path,
// but the sitemap stream is happy either way).
const TRANSLATED_PREFIX = new RegExp(`^/?(${NON_EN.map((l) => l.code).join("|")})(/|$)`);

// Prefix every `link` in a sidebar/nav tree with /<locale>.
// biome-ignore lint/suspicious/noExplicitAny: VitePress nav/sidebar item trees are recursively typed.
function prefixLinks(items: any[], locale: string): any[] {
  return (items ?? []).map((it) => {
    const next = { ...it };
    if (typeof next.link === "string" && next.link.startsWith("/")) {
      next.link = `/${locale}${next.link}`;
    }
    if (Array.isArray(next.items)) next.items = prefixLinks(next.items, locale);
    return next;
  });
}

// Translate top-level nav labels for a locale via the shared UI catalog. Labels
// with no mapping (e.g. the version item) pass through unchanged. The nav is a
// flat list, so no recursion is needed here.
const NAV_KEY: Record<string, string> = {
  Guide: "nav.guide",
  Tools: "nav.tools",
  "API Reference": "nav.apiReference",
  Changelog: "nav.changelog",
};
// biome-ignore lint/suspicious/noExplicitAny: VitePress nav item trees are recursively typed.
function localizeNav(items: any[], locale: string): any[] {
  return (items ?? []).map((it) => {
    const next = { ...it };
    const key = NAV_KEY[next.text];
    if (key) next.text = t(locale, key);
    return next;
  });
}

// Structural sidebar labels -> UI-catalog key. Individual tool names (the
// /tools/ leaves) come from the app catalog instead (TOOL_NAMES below). The
// acronym-only guide labels (OIDC / SSO, SAML SSO) are absent on purpose. Reuses nav.* / home.mod.* / home.card.* keys where the label matches.
const SIDEBAR_KEY: Record<string, string> = {
  Guide: "nav.guide",
  Tools: "nav.tools",
  Image: "home.mod.image",
  Video: "home.mod.video",
  Audio: "home.mod.audio",
  PDF: "home.mod.pdf",
  Files: "home.mod.files",
  Essentials: "sidebar.cat.essentials",
  Optimization: "sidebar.cat.optimization",
  Adjustments: "sidebar.cat.adjustments",
  "Watermark & Overlay": "sidebar.cat.watermarkOverlay",
  Utilities: "sidebar.cat.utilities",
  Layout: "sidebar.cat.layout",
  Format: "sidebar.cat.format",
  "AI Tools": "sidebar.cat.aiTools",
  "API reference": "sidebar.sec.apiReference",
  "Error codes": "sidebar.sec.errorCodes",
  Project: "sidebar.sec.project",
  "REST API": "home.card.restApi",
  "Conversion Presets": "sidebar.page.conversionPresets",
  CLI: "sidebar.page.cli",
  "Image engine": "sidebar.page.imageEngine",
  "AI engine": "sidebar.page.aiEngine",
  "OpenWebUI & OpenAPI": "sidebar.page.openwebui",
  Changelog: "nav.changelog",
  "Getting started": "sidebar.guide.gettingStarted",
  Architecture: "sidebar.guide.architecture",
  Configuration: "sidebar.guide.configuration",
  "SCIM Provisioning": "sidebar.guide.scimProvisioning",
  "Users, Roles & Permissions": "sidebar.guide.usersRolesPermissions",
  Database: "sidebar.guide.database",
  "Upgrading from 1.x": "sidebar.guide.upgrading",
  Deployment: "sidebar.guide.deployment",
  "SnapOtter for Linux": "sidebar.guide.desktopLinux",
  "SnapOtter for Windows": "sidebar.guide.desktopWindows",
  "SnapOtter for Mac": "sidebar.guide.desktopMacos",
  "Security & Hardening": "sidebar.guide.securityHardening",
  "Account Recovery": "sidebar.guide.accountRecovery",
  "What SnapOtter collects": "sidebar.guide.telemetry",
  "Supported Formats": "sidebar.guide.supportedFormats",
  "Hardware requirements": "sidebar.guide.hardware",
  "Low-resource setups": "sidebar.guide.lowResource",
  "Docker tags": "sidebar.guide.dockerTags",
  "Developer guide": "sidebar.guide.developer",
  "Translation guide": "sidebar.guide.translations",
  Contributing: "sidebar.guide.contributing",
};

const TOOL_NAMES: Record<string, Record<string, { name: string }>> = Object.fromEntries(
  await Promise.all(
    NON_EN.map(async (l) => [l.code, (await TRANSLATION_LOADERS[l.code]()).tools] as const),
  ),
);

// Translate a locale's sidebar tree. Only "structural" nodes are eligible:
// group headers (anything with child items) and non-tool doc pages (/guide/,
// /api/, /changelog). Tool leaves (/tools/) take the name the app shows for that
// tool id, so the docs and the app never disagree on what a tool is called.
// biome-ignore lint/suspicious/noExplicitAny: VitePress sidebar item trees are recursively typed.
function localizeSidebar(items: any[], locale: string): any[] {
  return (items ?? []).map((it) => {
    const next = { ...it };
    const link = typeof next.link === "string" ? next.link : "";
    const structural =
      Array.isArray(next.items) ||
      link.startsWith("/guide/") ||
      link.startsWith("/api/") ||
      link === "/changelog" ||
      link === "/tools/conversion-presets";
    if (structural) {
      const key = SIDEBAR_KEY[next.text];
      if (key) next.text = t(locale, key);
    } else if (link.startsWith("/tools/")) {
      const toolId = link.slice(link.lastIndexOf("/") + 1);
      next.text = TOOL_NAMES[locale]?.[toolId]?.name ?? next.text;
    }
    if (Array.isArray(next.items)) next.items = localizeSidebar(next.items, locale);
    return next;
  });
}

export default defineConfig({
  async buildEnd(siteConfig) {
    await stripHeadingIdsFromLlmsOutputs(siteConfig.outDir);
    await copySponsorLogos(siteConfig.outDir);
  },
  title: "SnapOtter",
  description:
    "Documentation for SnapOtter, the open-source file toolkit. 200+ tools for image, video, audio, PDF, and file processing. Local AI, pipelines, REST API.",
  base: "/",
  appearance: { initialValue: "light" },
  srcDir: ".",
  outDir: "./.vitepress/dist",
  ignoreDeadLinks: [/localhost/],

  // Extension-less URLs in both internal links and the sitemap, so they match
  // the clean canonical/hreflang emitted in transformHead below. Without this
  // the sitemap listed .html URLs that Cloudflare Pages 308-redirects to the
  // clean form, so Google indexed the redirecting variant and overrode our
  // canonical (GSC "Duplicate, Google chose different canonical"). CF Pages
  // serves the clean URL at 200, so no extra server config is needed.
  cleanUrls: true,

  // Only the English tree is submitted. The translated trees are noindexed in
  // transformHead below, and submitting pages we ask Google not to index is a
  // contradiction that shows up in Search Console as sitemap coverage errors.
  // The helper also drops each surviving item's locale `links`, because
  // VitePress would otherwise emit them as xhtml:link alternates to noindexed
  // translations.
  sitemap: {
    hostname: HOSTNAME,
    transformItems: (items) => stripTranslatedSitemapItems(items, TRANSLATED_PREFIX),
  },

  // VitePress defaults to shiki's `github-light`, whose comment (#6a737d, 4.45:1)
  // and string (#22863a, 4.28:1) tokens both miss AA against the code-block
  // background. The high-contrast variant is built for exactly this and is bundled
  // with shiki already. Dark mode was never the failing side.
  markdown: {
    theme: { light: "github-light-high-contrast", dark: "github-dark" },
    config: (md) => {
      envAnchors(md);
    },
  },

  head: [
    ...analyticsHead,
    ["meta", { name: "theme-color", content: "#E07832" }],
    [
      "link",
      {
        rel: "preload",
        href: "/fonts/bricolage-grotesque-var.woff2",
        as: "font",
        type: "font/woff2",
        crossorigin: "",
      },
    ],
    ["link", { rel: "icon", type: "image/png", sizes: "48x48", href: "/favicon.png" }],
    ["link", { rel: "icon", type: "image/x-icon", href: "/favicon.ico" }],
    ["link", { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" }],
    ["link", { rel: "llms-txt", href: "/llms.txt" }],
    ["meta", { property: "og:type", content: "website" }],
    ["meta", { property: "og:site_name", content: "SnapOtter Docs" }],
    ["meta", { property: "og:image", content: "https://docs.snapotter.com/og-image.png" }],
    ["meta", { property: "og:image:width", content: "1280" }],
    ["meta", { property: "og:image:height", content: "640" }],
    ["meta", { property: "og:image:alt", content: "SnapOtter - Self-Hosted File Processing" }],
    ["meta", { name: "twitter:card", content: "summary_large_image" }],
    ["meta", { name: "twitter:site", content: "@SnapOtterHQ" }],
    ["meta", { name: "twitter:image", content: "https://docs.snapotter.com/og-image.png" }],
  ],

  transformHead({ pageData }) {
    // Widened past the 2-tuple form so the JSON-LD <script> tags below, which
    // carry inner text as a third element, typecheck.
    const head: Array<[string, Record<string, string>] | [string, Record<string, string>, string]> =
      [];
    const rel = pageData.relativePath.replace(/(^|\/)index\.md$/, "$1").replace(/\.md$/, "");
    const codes = NON_EN.map((l) => l.code);
    const firstSeg = rel.split("/")[0];
    const isLocale = codes.includes(firstSeg);
    const enRel = isLocale ? rel.split("/").slice(1).join("/") : rel;
    const current = isLocale ? firstSeg : "en";

    const urlFor = (code: string) =>
      code === "en" ? `${HOSTNAME}/${enRel}` : `${HOSTNAME}/${code}/${enRel}`;

    head.push(["link", { rel: "canonical", href: urlFor(current) }]);

    // The translated trees are machine translations of pages whose unique body is
    // already small next to the shared chrome (nav, sidebar, 21-language switcher).
    // At 20 locales x 182 pages Google read the lot as one duplicate cluster and
    // began electing arbitrary representatives across languages: it picked
    // /changelog as the canonical for /tools/image/favicon, and
    // /uk/guide/getting-started for /nl/tools/image/resize. Most were dropped, and
    // carrying 3,640 pages it refused to index starved the English ones of crawl
    // budget.
    //
    // Self-canonical rather than a cross-canonical to English: pairing noindex with
    // a canonical pointing elsewhere sends two conflicting instructions. "follow"
    // keeps the outbound links live. Readers lose nothing, since the language
    // switcher and every in-page link behave exactly as before.
    if (isLocale) {
      head.push(["meta", { name: "robots", content: "noindex, follow" }]);
    }

    // No hreflang. The annotation only means something between pages that can all
    // be indexed, and English is now the only one; pointing it at noindexed URLs is
    // ignored at best. Restore this alongside the noindex above if the translated
    // trees ever become indexable again.
    const ogLocale = current === "en" ? "en_US" : current.replace("-", "_");
    head.push(["meta", { property: "og:locale", content: ogLocale }]);
    head.push(["meta", { property: "og:url", content: urlFor(current) }]);
    head.push(["meta", { property: "og:title", content: pageData.title }]);
    if (pageData.description) {
      head.push(["meta", { property: "og:description", content: pageData.description }]);
      head.push(["meta", { name: "twitter:description", content: pageData.description }]);
    }
    head.push(["meta", { name: "twitter:title", content: pageData.title }]);

    // Structured data. buildJsonLd returns nothing for the noindexed locale
    // trees, so this only fires on the indexable English pages.
    for (const schema of buildJsonLd({
      hostname: HOSTNAME,
      enRel,
      isLocale,
      title: pageData.title,
      description: pageData.description,
      softwareVersion: pkg.version,
    })) {
      head.push(["script", { type: "application/ld+json" }, JSON.stringify(schema)]);
    }
    return head;
  },

  vite: {
    build: {
      rollupOptions: {
        onwarn(warning, defaultHandler) {
          if (
            warning.code === "INVALID_ANNOTATION" &&
            warning.id?.includes("@vueuse/core/dist/index.js")
          ) {
            return;
          }
          defaultHandler(warning);
        },
      },
    },
    plugins: [
      sponsorAssetsPlugin(),
      pagefindPlugin({
        btnPlaceholder: t("en", "search.btnPlaceholder"),
        placeholder: t("en", "search.placeholder"),
        emptyText: t("en", "search.emptyText"),
        heading: t("en", "search.heading"),
        // Show a few sub-section matches per page so deep-linked headings surface.
        pageResultCount: 3,
        // Per-locale placeholders. No forceLanguage: Pagefind auto-detects per
        // <html lang> (VitePress sets it per locale) and langReload loads the
        // right index on switch.
        locales: Object.fromEntries(
          NON_EN.map((l) => [
            l.code,
            {
              btnPlaceholder: t(l.code, "search.btnPlaceholder"),
              placeholder: t(l.code, "search.placeholder"),
              emptyText: t(l.code, "search.emptyText"),
              heading: t(l.code, "search.heading"),
              pageResultCount: 3,
            },
          ]),
        ),
      }),
      llmstxt({
        domain: "https://docs.snapotter.com",
        sidebar: llmsSidebar,
        ignoreFiles: llmsIgnoreFiles(NON_EN.map((l) => l.code)),
        ignoreFilesPerOutput: llmsIgnorePatterns(NON_EN.map((l) => l.code)),
        customLLMsTxtTemplate: `# {title}

{description}

{details}

## Docs

{toc}

## Tools

Every tool has its own page at \`https://docs.snapotter.com/tools/<section>/<toolId>.md\`, for example [Resize Image](https://docs.snapotter.com/tools/image/resize.md), [Trim Video](https://docs.snapotter.com/tools/video/trim-video.md) or [Merge PDFs](https://docs.snapotter.com/tools/pdf/merge-pdf.md). Sections are \`image\`, \`video\`, \`audio\`, \`pdf\` and \`files\`. [Conversion Presets](https://docs.snapotter.com/tools/conversion-presets.md) lists the format converters, and [llms-full.txt](https://docs.snapotter.com/llms-full.txt) has every tool page in full.

## API Quick Reference

- Base URL: \`http://localhost:1349\`
- Auth: Session token via \`POST /api/auth/login\` or API key (\`Authorization: Bearer si_...\`)
- Tools: \`POST /api/v1/tools/{section}/{toolId}\` (multipart: file + settings JSON)
- Batch: \`POST /api/v1/tools/{section}/{toolId}/batch\` (multiple files, returns ZIP)
- Pipelines: \`POST /api/v1/pipeline/execute\` (chain tools sequentially)
- Interactive API docs on running instance: \`/api/docs\`
- OpenAPI spec on running instance: \`/api/v1/openapi.yaml\`

## Source

- [GitHub](https://github.com/snapotter-hq/SnapOtter)
- License: AGPLv3 (commercial license also available)
`,
        customTemplateVariables: {
          description:
            "SnapOtter is a self-hosted, open-source file processing platform with 200+ tools across image, video, audio, PDF, and files. Includes AI/ML tools. Runs via Docker Compose with GPU auto-detection.",
          details:
            "Process images (resize, compress, convert, remove backgrounds, upscale, OCR), videos (trim, merge, subtitles), audio (normalize, transcribe, convert), PDFs (merge, split, watermark, redact), and files (CSV, JSON, XML conversion) - without sending files to external services.",
        },
      }),
    ],
  },

  themeConfig: buildBaseTheme(),

  locales: {
    root: { label: "English", lang: "en" },
    ...Object.fromEntries(
      NON_EN.map((l) => [
        l.code,
        {
          label: l.nativeName,
          lang: l.code,
          dir: l.dir,
          link: `/${l.code}/`,
          themeConfig: {
            ...themeLabels(l.code),
            nav: prefixLinks(localizeNav(buildBaseTheme().nav, l.code), l.code),
            sidebar: prefixLinks(localizeSidebar(buildBaseTheme().sidebar, l.code), l.code),
            editLink: {
              pattern: "https://github.com/snapotter-hq/snapotter/edit/main/apps/docs/:path",
              text: t(l.code, "sidebar.editLink"),
            },
          },
        },
      ]),
    ),
  },
});

// Labels the VitePress default theme prints itself (appearance toggle, mobile
// menu, outline, doc pager, footer) unless themeConfig overrides them. Shared
// by the root theme and every locale so none of the chrome falls back to English.
function themeLabels(locale: string) {
  return {
    darkModeSwitchTitle: t(locale, "theme.darkModeSwitchTitle"),
    lightModeSwitchTitle: t(locale, "theme.lightModeSwitchTitle"),
    darkModeSwitchLabel: t(locale, "theme.darkModeSwitchLabel"),
    sidebarMenuLabel: t(locale, "theme.sidebarMenuLabel"),
    returnToTopLabel: t(locale, "theme.returnToTopLabel"),
    langMenuLabel: t(locale, "theme.langMenuLabel"),
    skipToContentLabel: t(locale, "theme.skipToContentLabel"),
    lastUpdatedText: t(locale, "theme.lastUpdatedText"),
    outlineTitle: t(locale, "theme.outlineTitle"),
    docFooter: {
      prev: t(locale, "theme.docFooterPrev"),
      next: t(locale, "theme.docFooterNext"),
    },
    footer: {
      message: t(locale, "theme.footerMessage"),
      copyright: t(locale, "theme.footerCopyright"),
    },
  };
}

// Function declaration (hoisted) so defineConfig above can call it while the
// nav/sidebar/footer tree stays defined once. Root uses it verbatim; each locale
// gets a /<locale>-prefixed copy of nav + sidebar via prefixLinks().
function buildBaseTheme() {
  return {
    logo: "/logo.png",
    ...themeLabels("en"),

    nav: [
      // No "Home" item: the logo already links home, and dropping it keeps the
      // nav within the viewport at 768px (see github-stars.css for the wider
      // responsive-nav fix).
      { text: "Guide", link: "/guide/getting-started" },
      { text: "Tools", link: "/tools/image/resize" },
      { text: "API Reference", link: "/api/rest" },
      { text: "Changelog", link: "/changelog" },
      {
        text: `v${pkg.version}`,
        link: "/changelog",
      },
    ],

    sidebar: [
      {
        text: "Guide",
        items: [
          { text: "Getting started", link: "/guide/getting-started" },
          { text: "Architecture", link: "/guide/architecture" },
          { text: "Configuration", link: "/guide/configuration" },
          { text: "OIDC / SSO", link: "/guide/oidc" },
          { text: "SAML SSO", link: "/guide/saml" },
          { text: "SCIM Provisioning", link: "/guide/scim" },
          { text: "Users, Roles & Permissions", link: "/guide/users-roles" },
          { text: "Database", link: "/guide/database" },
          { text: "Upgrading from 1.x", link: "/guide/upgrading" },
          { text: "Deployment", link: "/guide/deployment" },
          { text: "SnapOtter for Linux", link: "/guide/desktop-linux" },
          { text: "SnapOtter for Windows", link: "/guide/desktop-windows" },
          { text: "SnapOtter for Mac", link: "/guide/desktop-macos" },
          { text: "Security & Hardening", link: "/guide/security" },
          { text: "Account Recovery", link: "/guide/account-recovery" },
          { text: "What SnapOtter collects", link: "/guide/telemetry" },
          { text: "Supported Formats", link: "/guide/supported-formats" },
          { text: "Hardware requirements", link: "/guide/deployment#hardware-requirements" },
          { text: "Low-resource setups", link: "/guide/low-resource" },
          { text: "Docker tags", link: "/guide/docker-tags" },
          { text: "Developer guide", link: "/guide/developer" },
          { text: "Translation guide", link: "/guide/translations" },
          { text: "Contributing", link: "/guide/contributing" },
        ],
      },
      {
        text: "Tools",
        items: [
          { text: "Conversion Presets", link: "/tools/conversion-presets" },
          {
            text: "Image",
            collapsed: false,
            items: [
              {
                text: "Essentials",
                items: [
                  { text: "Resize Image", link: "/tools/image/resize" },
                  { text: "Crop Image", link: "/tools/image/crop" },
                  { text: "Scan Document", link: "/tools/image/document-scanner" },
                  { text: "Rotate & Flip Image", link: "/tools/image/rotate" },
                  { text: "Convert Image", link: "/tools/image/convert" },
                  { text: "Compress Image", link: "/tools/image/compress" },
                  { text: "Signature for Forms", link: "/tools/image/signature-for-forms" },
                ],
              },
              {
                text: "Optimization",
                items: [
                  { text: "Optimize for Web", link: "/tools/image/optimize-for-web" },
                  { text: "Optimize SVG", link: "/tools/image/optimize-svg" },
                  { text: "Remove Image Metadata", link: "/tools/image/strip-metadata" },
                  { text: "Edit Image Metadata", link: "/tools/image/edit-metadata" },
                  { text: "Set Image DPI", link: "/tools/image/image-dpi" },
                  { text: "Bulk Rename", link: "/tools/image/bulk-rename" },
                  { text: "Image to PDF", link: "/tools/image/image-to-pdf" },
                  { text: "Favicon Generator", link: "/tools/image/favicon" },
                ],
              },
              {
                text: "Adjustments",
                items: [
                  { text: "Adjust Colors", link: "/tools/image/adjust-colors" },
                  { text: "Sharpen Image", link: "/tools/image/sharpening" },
                  { text: "Replace & Invert Color", link: "/tools/image/replace-color" },
                  { text: "Color Blindness Simulation", link: "/tools/image/color-blindness" },
                  { text: "Duotone", link: "/tools/image/duotone" },
                  { text: "Pixelate", link: "/tools/image/pixelate" },
                  { text: "Vignette", link: "/tools/image/vignette" },
                ],
              },
              {
                text: "Watermark & Overlay",
                items: [
                  { text: "Text Watermark", link: "/tools/image/watermark-text" },
                  { text: "Image Watermark", link: "/tools/image/watermark-image" },
                  { text: "Text Overlay", link: "/tools/image/text-overlay" },
                  { text: "Annotate Image", link: "/tools/image/annotate" },
                  { text: "Image Composition", link: "/tools/image/compose" },
                  { text: "Meme Generator", link: "/tools/image/meme-generator" },
                ],
              },
              {
                text: "Utilities",
                items: [
                  { text: "Image Info", link: "/tools/image/info" },
                  { text: "Image Compare", link: "/tools/image/compare" },
                  { text: "Find Duplicates", link: "/tools/image/find-duplicates" },
                  { text: "Color Palette", link: "/tools/image/color-palette" },
                  { text: "QR Code Generator", link: "/tools/image/qr-generate" },
                  { text: "HTML to Image", link: "/tools/image/html-to-image" },
                  { text: "Barcode Reader", link: "/tools/image/barcode-read" },
                  { text: "Image to Base64", link: "/tools/image/image-to-base64" },
                  { text: "Histogram", link: "/tools/image/histogram" },
                  { text: "LQIP Placeholder", link: "/tools/image/lqip-placeholder" },
                  { text: "Barcode Generator", link: "/tools/image/barcode-generate" },
                  { text: "Aspect Ratio Calculator", link: "/tools/image/aspect-ratio-calculator" },
                ],
              },
              {
                text: "Layout",
                items: [
                  { text: "Collage & Grid", link: "/tools/image/collage" },
                  { text: "Stitch Images", link: "/tools/image/stitch" },
                  { text: "Split Image", link: "/tools/image/split" },
                  { text: "Border & Frame", link: "/tools/image/border" },
                  { text: "Beautify Screenshot", link: "/tools/image/beautify" },
                  { text: "Mockup Generator", link: "/tools/image/mockup-generator" },
                  { text: "Circle Crop", link: "/tools/image/circle-crop" },
                  { text: "Image Pad", link: "/tools/image/image-pad" },
                  { text: "Sprite Sheet", link: "/tools/image/sprite-sheet" },
                ],
              },
              {
                text: "Format",
                items: [
                  { text: "SVG to Raster", link: "/tools/image/svg-to-raster" },
                  { text: "Image to SVG", link: "/tools/image/vectorize" },
                  { text: "GIF Tools", link: "/tools/image/gif-tools" },
                  { text: "GIF/WebP Converter", link: "/tools/image/gif-webp" },
                ],
              },
              {
                text: "AI Tools",
                items: [
                  { text: "AI Alt Text", link: "/tools/image/alt-text" },
                  { text: "Remove Background", link: "/tools/image/remove-background" },
                  { text: "Image Upscaling", link: "/tools/image/upscale" },
                  { text: "Object Eraser", link: "/tools/image/erase-object" },
                  { text: "Remove Text Watermark", link: "/tools/image/remove-text-watermark" },
                  { text: "Extract Text from Image (OCR)", link: "/tools/image/ocr" },
                  { text: "Blur Faces & PII", link: "/tools/image/blur-faces" },
                  { text: "Smart Crop", link: "/tools/image/smart-crop" },
                  { text: "Product Photo Finish", link: "/tools/image/product-photo-finish" },
                  { text: "Image Enhancement", link: "/tools/image/image-enhancement" },
                  { text: "Face Enhancement", link: "/tools/image/enhance-faces" },
                  { text: "AI Colorization", link: "/tools/image/colorize" },
                  { text: "Noise Removal", link: "/tools/image/noise-removal" },
                  { text: "Red Eye Removal", link: "/tools/image/red-eye-removal" },
                  { text: "Photo Restoration", link: "/tools/image/restore-photo" },
                  { text: "Passport Photo", link: "/tools/image/passport-photo" },
                  { text: "Content-Aware Resize", link: "/tools/image/content-aware-resize" },
                  { text: "AI Canvas Expand", link: "/tools/image/ai-canvas-expand" },
                  { text: "PNG Transparency Fixer", link: "/tools/image/transparency-fixer" },
                  { text: "Background Replace", link: "/tools/image/background-replace" },
                  { text: "Blur Background", link: "/tools/image/blur-background" },
                ],
              },
            ],
          },
          {
            text: "Video",
            items: [
              { text: "Convert Video", link: "/tools/video/convert-video" },
              { text: "Compress Video", link: "/tools/video/compress-video" },
              { text: "Trim Video", link: "/tools/video/trim-video" },
              { text: "Mute Video", link: "/tools/video/mute-video" },
              { text: "Video to GIF", link: "/tools/video/video-to-gif" },
              { text: "Resize Video", link: "/tools/video/resize-video" },
              { text: "Crop Video", link: "/tools/video/crop-video" },
              { text: "Rotate Video", link: "/tools/video/rotate-video" },
              { text: "Change FPS", link: "/tools/video/change-fps" },
              { text: "Interpolate Video", link: "/tools/video/interpolate-video" },
              { text: "Upscale Video", link: "/tools/video/upscale-video" },
              { text: "Video Color", link: "/tools/video/video-color" },
              { text: "Video Speed", link: "/tools/video/video-speed" },
              { text: "Reverse Video", link: "/tools/video/reverse-video" },
              { text: "Normalize Video Audio", link: "/tools/video/video-loudnorm" },
              { text: "Aspect Pad", link: "/tools/video/aspect-pad" },
              { text: "Blur Pad", link: "/tools/video/blur-pad" },
              { text: "Watermark Video", link: "/tools/video/watermark-video" },
              { text: "Stabilize Video", link: "/tools/video/stabilize-video" },
              { text: "GIF to Video", link: "/tools/video/gif-to-video" },
              { text: "Video to WebP", link: "/tools/video/video-to-webp" },
              { text: "Video to AVIF", link: "/tools/video/video-to-avif" },
              { text: "Video to Frames", link: "/tools/video/video-to-frames" },
              { text: "Merge Videos", link: "/tools/video/merge-videos" },
              { text: "Replace Audio", link: "/tools/video/replace-audio" },
              { text: "Burn Subtitles", link: "/tools/video/burn-subtitles" },
              { text: "Embed Subtitles", link: "/tools/video/embed-subtitles" },
              { text: "Extract Subtitles", link: "/tools/video/extract-subtitles" },
              { text: "Convert Subtitles", link: "/tools/video/convert-subtitles" },
              { text: "Images to Video", link: "/tools/video/images-to-video" },
              { text: "Clean Video Metadata", link: "/tools/video/video-metadata" },
              { text: "Auto Subtitles", link: "/tools/video/auto-subtitles" },
              { text: "Extract Audio", link: "/tools/video/extract-audio" },
            ],
          },
          {
            text: "Audio",
            items: [
              { text: "Convert Audio", link: "/tools/audio/convert-audio" },
              { text: "Trim Audio", link: "/tools/audio/trim-audio" },
              { text: "Adjust Volume", link: "/tools/audio/volume-adjust" },
              { text: "Normalize Audio", link: "/tools/audio/normalize-audio" },
              { text: "Fade Audio", link: "/tools/audio/fade-audio" },
              { text: "Reverse Audio", link: "/tools/audio/reverse-audio" },
              { text: "Audio Speed", link: "/tools/audio/audio-speed" },
              { text: "Pitch Shift", link: "/tools/audio/pitch-shift" },
              { text: "Audio Channels", link: "/tools/audio/audio-channels" },
              { text: "Silence Removal", link: "/tools/audio/silence-removal" },
              { text: "Noise Reduction", link: "/tools/audio/noise-reduction" },
              { text: "Merge Audio", link: "/tools/audio/merge-audio" },
              { text: "Split Audio", link: "/tools/audio/split-audio" },
              { text: "Ringtone Maker", link: "/tools/audio/ringtone-maker" },
              { text: "Waveform Image", link: "/tools/audio/waveform-image" },
              { text: "Waveform to Audio", link: "/tools/audio/waveform-to-audio" },
              { text: "Audio Metadata", link: "/tools/audio/audio-metadata" },
              { text: "Transcribe Audio", link: "/tools/audio/transcribe-audio" },
              { text: "Stem Separation", link: "/tools/audio/stem-separation" },
            ],
          },
          {
            text: "PDF",
            items: [
              { text: "PDF to Image", link: "/tools/pdf/pdf-to-image" },
              {
                text: "Extract Images from PDF",
                link: "/tools/pdf/extract-pdf-images",
              },
              { text: "Merge PDFs", link: "/tools/pdf/merge-pdf" },
              { text: "Split PDF", link: "/tools/pdf/split-pdf" },
              { text: "Compress PDF", link: "/tools/pdf/compress-pdf" },
              { text: "Rotate PDF", link: "/tools/pdf/rotate-pdf" },
              { text: "Extract Pages", link: "/tools/pdf/extract-pages" },
              { text: "Remove Pages", link: "/tools/pdf/remove-pages" },
              { text: "Organize PDF", link: "/tools/pdf/organize-pdf" },
              { text: "PDF Multi-Tool", link: "/tools/pdf/multi-tool-pdf" },
              { text: "Protect PDF", link: "/tools/pdf/protect-pdf" },
              { text: "Unlock PDF", link: "/tools/pdf/unlock-pdf" },
              { text: "Repair PDF", link: "/tools/pdf/repair-pdf" },
              { text: "Web-Optimize PDF", link: "/tools/pdf/linearize-pdf" },
              { text: "Grayscale PDF", link: "/tools/pdf/grayscale-pdf" },
              { text: "PDF/A Converter", link: "/tools/pdf/pdfa-convert" },
              { text: "Crop PDF", link: "/tools/pdf/crop-pdf" },
              { text: "Resize PDF Pages", link: "/tools/pdf/resize-pdf-pages" },
              { text: "Pages Per Sheet (N-up)", link: "/tools/pdf/nup-pdf" },
              { text: "Booklet PDF", link: "/tools/pdf/booklet-pdf" },
              { text: "Watermark PDF", link: "/tools/pdf/watermark-pdf" },
              { text: "PDF Page Numbers", link: "/tools/pdf/pdf-page-numbers" },
              { text: "Fill PDF Form", link: "/tools/pdf/fill-pdf-form" },
              { text: "Flatten PDF", link: "/tools/pdf/flatten-pdf" },
              { text: "Redact PDF", link: "/tools/pdf/redact-pdf" },
              { text: "Annotate PDF", link: "/tools/pdf/annotate-pdf" },
              { text: "Sign PDF", link: "/tools/pdf/sign-pdf" },
              { text: "PDF to Text", link: "/tools/pdf/pdf-to-text" },
              { text: "PDF to Excel", link: "/tools/pdf/pdf-to-excel" },
              { text: "PDF to Markdown", link: "/tools/pdf/pdf-to-markdown" },
              { text: "PDF to Word", link: "/tools/pdf/pdf-to-word" },
              { text: "PDF Metadata", link: "/tools/pdf/pdf-metadata" },
              { text: "PDF OCR", link: "/tools/pdf/ocr-pdf" },
            ],
          },
          {
            text: "Files",
            items: [
              { text: "Convert Document", link: "/tools/files/convert-document" },
              { text: "Convert Presentation", link: "/tools/files/convert-presentation" },
              { text: "Convert Spreadsheet", link: "/tools/files/convert-spreadsheet" },
              { text: "Excel to PDF", link: "/tools/files/excel-to-pdf" },
              { text: "Word to PDF", link: "/tools/files/word-to-pdf" },
              { text: "Unlock Office File", link: "/tools/files/unlock-office" },
              { text: "PowerPoint to PDF", link: "/tools/files/powerpoint-to-pdf" },
              { text: "HTML to PDF", link: "/tools/files/html-to-pdf" },
              { text: "Markdown to Word", link: "/tools/files/markdown-to-docx" },
              { text: "Word to Markdown", link: "/tools/files/docx-to-markdown" },
              { text: "Markdown to HTML", link: "/tools/files/markdown-to-html" },
              { text: "Markdown to PDF", link: "/tools/files/markdown-to-pdf" },
              { text: "Convert from EPUB", link: "/tools/files/epub-convert" },
              { text: "Convert to EPUB", link: "/tools/files/to-epub" },
              { text: "Chart Maker", link: "/tools/files/chart-maker" },
              { text: "CSV to Excel", link: "/tools/files/csv-excel" },
              { text: "CSV to JSON", link: "/tools/files/csv-json" },
              { text: "CSV / Excel to SQL", link: "/tools/files/csv-to-sql" },
              { text: "JSON to XML", link: "/tools/files/json-xml" },
              { text: "Split CSV", link: "/tools/files/split-csv" },
              { text: "Merge CSVs", link: "/tools/files/merge-csvs" },
              { text: "Merge Text Files", link: "/tools/files/merge-text" },
              { text: "Convert YAML / JSON", link: "/tools/files/yaml-json" },
              { text: "XML to CSV", link: "/tools/files/xml-to-csv" },
              { text: "Convert Font", link: "/tools/files/convert-font" },
              { text: "Convert Case", link: "/tools/files/convert-case" },
              { text: "Proportion Calculator", link: "/tools/files/proportion-calculator" },
              { text: "Base64 Encode / Decode", link: "/tools/files/base64" },
              { text: "Create ZIP", link: "/tools/files/create-zip" },
              { text: "Extract ZIP", link: "/tools/files/extract-zip" },
            ],
          },
        ],
      },
      {
        text: "API reference",
        items: [
          { text: "REST API", link: "/api/rest" },
          { text: "CLI", link: "/api/cli" },
          { text: "OpenWebUI & OpenAPI", link: "/api/openwebui" },
          { text: "Error codes", link: "/api/errors" },
          { text: "Image engine", link: "/api/image-engine" },
          { text: "AI engine", link: "/api/ai" },
        ],
      },
      {
        text: "Project",
        items: [{ text: "Changelog", link: "/changelog" }],
      },
    ],

    socialLinks: [
      { icon: "github", link: "https://github.com/snapotter-hq/snapotter" },
      { icon: "discord", link: "https://discord.gg/hr3s7HPUsr" },
    ],

    editLink: {
      pattern: "https://github.com/snapotter-hq/snapotter/edit/main/apps/docs/:path",
      text: "Edit this page on GitHub",
    },
  };
}
