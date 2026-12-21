import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../../..");
const FILES = ["apps/landing/public/robots.txt", "apps/docs/public/robots.txt"];
const REQUIRED = [
  "GPTBot",
  "Google-Extended",
  "ClaudeBot",
  "PerplexityBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "Claude-SearchBot",
  "Claude-User",
  "Perplexity-User",
  "Applebot-Extended",
  "cohere-ai",
];

describe("robots.txt explicit crawler policy", () => {
  it.each(FILES)("%s names every search, user, and training bot explicitly", (file) => {
    const text = readFileSync(path.join(ROOT, file), "utf8");
    for (const bot of REQUIRED) {
      expect(text, bot).toContain(`User-agent: ${bot}\nAllow: /`);
    }
    expect(text).toContain("User-agent: *\nAllow: /");
  });

  it("keeps Google and Bing separate from each host's sitemap lines", () => {
    const landing = readFileSync(path.join(ROOT, FILES[0]), "utf8");
    expect(landing).toContain("Sitemap: https://snapotter.com/sitemap-index.xml");
    expect(landing).toContain("Sitemap: https://docs.snapotter.com/sitemap.xml");
    const docs = readFileSync(path.join(ROOT, FILES[1]), "utf8");
    expect(docs).toContain("Sitemap: https://docs.snapotter.com/sitemap.xml");
  });
});
