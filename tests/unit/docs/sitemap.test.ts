import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripTranslatedSitemapItems } from "../../../apps/docs/.vitepress/sitemap-items.mjs";

const CONFIG = readFileSync(
  resolve(import.meta.dirname, "../../../apps/docs/.vitepress/config.mts"),
  "utf8",
);
const TRANSLATED_PREFIX = /^\/?(de|fr|ja)(\/|$)/;

describe("stripTranslatedSitemapItems", () => {
  it("keeps English items and removes their locale alternates", () => {
    const out = stripTranslatedSitemapItems(
      [
        {
          url: "/tools/image/resize",
          links: [
            { lang: "en", url: "/tools/image/resize" },
            { lang: "de", url: "/de/tools/image/resize" },
          ],
        },
        { url: "/de/tools/image/resize" },
        { url: "/changelog" },
      ],
      TRANSLATED_PREFIX,
    );

    expect(out).toEqual([{ url: "/tools/image/resize", links: [] }, { url: "/changelog" }]);
  });

  it("is wired into the VitePress sitemap transform", () => {
    expect(CONFIG).toMatch(/from "\.\/sitemap-items\.mts"/);
    expect(CONFIG).toMatch(/stripTranslatedSitemapItems\(items, TRANSLATED_PREFIX\)/);
  });
});
