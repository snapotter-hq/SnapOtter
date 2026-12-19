import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function read(path: string): string {
  return readFileSync(resolve(root, path), "utf8");
}

/** Normalizes a build-context path the way Docker's ignore rules do. */
function cleanPath(path: string): string {
  return path
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".")
    .join("/");
}

function escapeRegexChar(char: string): string {
  return /[.+()|{}^$*?[\]\\]/.test(char) ? `\\${char}` : char;
}

/** Converts a Docker pattern (Go filepath.Match plus `**`) to an anchored regex. */
function globToRegExp(pattern: string): RegExp {
  if (pattern.startsWith("**") && pattern[2] !== "/") {
    // Moby treats a leading `**` without a slash as a suffix match.
    return new RegExp(`^.*${pattern.slice(2).split("").map(escapeRegexChar).join("")}$`);
  }

  let regex = "^";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i] as string;
    if (char === "*") {
      if (pattern[i + 1] === "*") {
        i++;
        if (pattern[i + 1] === "/") {
          i++;
          regex += "(?:.*/)?";
        } else if (i === pattern.length - 1) {
          regex += ".*";
        } else {
          regex += "(?:.*/)?";
        }
      } else {
        regex += "[^/]*";
      }
    } else if (char === "?") {
      regex += "[^/]";
    } else if (char === "[") {
      const end = pattern.indexOf("]", i + 1);
      if (end === -1) {
        regex += "\\[";
      } else {
        regex += `[${pattern.slice(i + 1, end)}]`;
        i = end;
      }
    } else if (char === "\\" && i + 1 < pattern.length) {
      i++;
      regex += escapeRegexChar(pattern[i] as string);
    } else {
      regex += escapeRegexChar(char);
    }
  }
  return new RegExp(`${regex}$`);
}

interface IgnoreRule {
  negated: boolean;
  regex: RegExp;
}

function ignoreRules(source: string): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (const raw of source.split("\n")) {
    let line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const negated = line.startsWith("!");
    if (negated) line = line.slice(1);
    rules.push({ negated, regex: globToRegExp(cleanPath(line)) });
  }
  return rules;
}

/** Docker matches a rule against the path itself and each parent directory. */
function ruleMatches(rule: IgnoreRule, path: string): boolean {
  if (rule.regex.test(path)) return true;
  for (let slash = path.lastIndexOf("/"); slash > 0; slash = path.lastIndexOf("/", slash - 1)) {
    if (rule.regex.test(path.slice(0, slash))) return true;
  }
  return false;
}

function isIgnored(path: string, rules: IgnoreRule[]): boolean {
  let ignored = false;
  for (const rule of rules) {
    if (ruleMatches(rule, path)) ignored = !rule.negated;
  }
  return ignored;
}

/** Sources that a Dockerfile copies from the build context (skipping --from). */
function contextCopies(dockerfile: string): string[] {
  const sources = new Set<string>();
  for (const line of read(dockerfile).split("\n")) {
    const words = line.trim().split(/\s+/);
    if (words[0] !== "COPY") continue;
    const args = words.slice(1).filter((word) => !word.startsWith("--"));
    // A COPY --from reads another stage or image, not the build context.
    if (words.some((word) => word.startsWith("--from="))) continue;
    for (const source of args.slice(0, -1)) sources.add(source);
  }
  return [...sources].sort();
}

function trackedFiles(): string[] {
  const result = spawnSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ls-files failed: ${result.stderr}`);
  return result.stdout.split("\0").filter(Boolean);
}

describe("production image build context (#6550)", () => {
  const copied = contextCopies("docker/Dockerfile");
  const copiedScripts = copied.filter((source) => source.startsWith("scripts/"));

  it("parses every COPY instruction in the production Dockerfile", () => {
    const lines = read("docker/Dockerfile")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /^copy\b/i.test(line));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      // Fail loudly if a future Dockerfile uses a form contextCopies does not
      // read instead of silently dropping the source from the checks above.
      expect(line.endsWith("\\"), `continuation on ${line} needs parser support`).toBe(false);
      expect(line, `unsupported COPY form: ${line}`).toMatch(/^COPY (?!\[)/);
    }
  });

  it("finds the scripts the production Dockerfile copies", () => {
    // Guards the parser: an empty or partial list would make the checks below
    // vacuous.
    expect(copiedScripts).toContain("scripts/bake-analytics.mjs");
    expect(copiedScripts).toContain("scripts/bundle-api.mjs");
    expect(copiedScripts).toContain("scripts/install-image-codecs.sh");
    expect(copied).toContain("apps/api/src");
    expect(copied).toContain("docker/entrypoint.sh");
    expect(copied).toContain("packages/ai/python");
  });

  it("re-includes every copied script in the root .dockerignore", () => {
    // scripts/* is stripped from the context, so a COPY without a matching
    // negation fails the build with "not found". `docker build --check` in PR
    // CI does not resolve COPY sources, so nothing else catches it before the
    // nightly and release builds.
    const patterns = read(".dockerignore")
      .split("\n")
      .map((line) => line.trim());
    expect(patterns).toContain("scripts/*");
    for (const script of copiedScripts) {
      expect(patterns, `.dockerignore should re-include ${script}`).toContain(`!${script}`);
    }
  });

  it("treats a change to any copied script as a docker change in CI", () => {
    const filter = read(".github/workflows/ci.yml")
      .split("\n")
      .find((line) => line.includes("docker=true; break"));
    expect(filter, "ci.yml should have a docker change filter").toBeDefined();
    const globs = (filter ?? "").trim().split(")")[0].split("|");
    for (const script of copiedScripts) {
      expect(globs, `the docker change filter should list ${script}`).toContain(script);
    }
  });

  it("copies only tracked sources that the root .dockerignore keeps in the context", () => {
    const rules = ignoreRules(read(".dockerignore"));
    const tracked = trackedFiles();
    const trackedSet = new Set(tracked);

    for (const source of copied) {
      const path = cleanPath(source);
      if (/[*?[\]]/.test(path)) {
        const regex = globToRegExp(path);
        const matches = tracked.filter((file) => regex.test(file));
        expect(matches.length, `COPY ${source} should match a tracked file`).toBeGreaterThan(0);
        for (const match of matches) {
          expect(
            isIgnored(match, rules),
            `.dockerignore should keep ${match} for COPY ${source}`,
          ).toBe(false);
        }
        continue;
      }

      const exists = trackedSet.has(path) || tracked.some((file) => file.startsWith(`${path}/`));
      expect(exists, `COPY ${source} should name a path tracked in git`).toBe(true);
      if (exists) {
        expect(isIgnored(path, rules), `.dockerignore should keep ${source} in the context`).toBe(
          false,
        );
      }
    }
  });
});

describe("dockerignore matching", () => {
  const ignored = (path: string, patterns: string[]) =>
    isIgnored(path, ignoreRules(patterns.join("\n")));

  it("matches a pattern without a slash at the context root only", () => {
    expect(ignored("tests/unit/foo.test.ts", ["tests"])).toBe(true);
    expect(ignored("apps/api/tests/foo.test.ts", ["tests"])).toBe(false);
    expect(ignored("README.md", ["*.md"])).toBe(true);
    expect(ignored("apps/docs/guide.md", ["*.md"])).toBe(false);
  });

  it("matches a directory pattern against its descendants", () => {
    expect(ignored("docs/guide.md", ["docs"])).toBe(true);
    expect(ignored("docs/nested/guide.md", ["docs"])).toBe(true);
    expect(ignored("apps/docs/guide.md", ["docs"])).toBe(false);
  });

  it("supports ** across path segments", () => {
    expect(ignored("a/b/c.md", ["**/*.md"])).toBe(true);
    expect(ignored("c.md", ["**/*.md"])).toBe(true);
    expect(ignored("docs/a/b", ["docs/**"])).toBe(true);
    expect(ignored("other/docs/a", ["docs/**"])).toBe(false);
    expect(ignored("a/b", ["a/**/b"])).toBe(true);
    expect(ignored("a/x/b", ["a/**/b"])).toBe(true);
    expect(ignored("logs/app.log", ["**.log"])).toBe(true);
  });

  it("supports ?, character classes, escapes and leading path noise", () => {
    expect(ignored("file1.txt", ["file?.txt"])).toBe(true);
    expect(ignored("file10.txt", ["file?.txt"])).toBe(false);
    expect(ignored("b.txt", ["[ab].txt"])).toBe(true);
    expect(ignored("c.txt", ["[ab].txt"])).toBe(false);
    expect(ignored("literal*.txt", ["literal\\*.txt"])).toBe(true);
    expect(ignored("literalx.txt", ["literal\\*.txt"])).toBe(false);
    expect(ignored("docs/guide.md", ["/docs"])).toBe(true);
    expect(ignored("docs/guide.md", ["./docs"])).toBe(true);
  });

  it("lets the last matching rule win, including negations", () => {
    expect(ignored("scripts/bundle-api.mjs", ["scripts/*"])).toBe(true);
    expect(ignored("scripts/bundle-api.mjs", ["scripts/*", "!scripts/bundle-api.mjs"])).toBe(false);
    expect(
      ignored("scripts/bundle-api.mjs", ["scripts/*", "!scripts/bundle-api.mjs", "scripts/*"]),
    ).toBe(true);
    expect(ignored("docs/keep.md", ["docs", "!docs/keep.md"])).toBe(false);
  });
});
