import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function read(path: string): string {
  return readFileSync(resolve(root, path), "utf8");
}

/** Sources under `prefix` that a Dockerfile copies from the build context. */
function contextCopies(dockerfile: string, prefix: string): string[] {
  const sources = new Set<string>();
  for (const line of read(dockerfile).split("\n")) {
    const words = line.trim().split(/\s+/);
    if (words[0] !== "COPY") continue;
    const args = words.slice(1).filter((word) => !word.startsWith("--"));
    // A COPY --from reads another stage or image, not the build context.
    if (words.some((word) => word.startsWith("--from="))) continue;
    for (const source of args.slice(0, -1)) {
      if (source.startsWith(prefix)) sources.add(source);
    }
  }
  return [...sources].sort();
}

describe("production image build context (#6550)", () => {
  const copied = contextCopies("docker/Dockerfile", "scripts/");

  it("finds the scripts the production Dockerfile copies", () => {
    // Guards the parser: an empty list would make the checks below vacuous.
    expect(copied).toContain("scripts/bake-analytics.mjs");
    expect(copied).toContain("scripts/bundle-api.mjs");
    expect(copied).toContain("scripts/install-image-codecs.sh");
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
    for (const script of copied) {
      expect(patterns, `.dockerignore should re-include ${script}`).toContain(`!${script}`);
    }
  });

  it("treats a change to any copied script as a docker change in CI", () => {
    const filter = read(".github/workflows/ci.yml")
      .split("\n")
      .find((line) => line.includes("docker=true; break"));
    expect(filter, "ci.yml should have a docker change filter").toBeDefined();
    const globs = (filter ?? "").trim().split(")")[0].split("|");
    for (const script of copied) {
      expect(globs, `the docker change filter should list ${script}`).toContain(script);
    }
  });
});
