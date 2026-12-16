import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  compareHeaviestFirst,
  costOf,
  DOCKER_FILE_COST_SECONDS,
  FILE_COST_SECONDS,
  partitionByCost,
} from "../../helpers/shard-partition.js";

const repoRoot = path.resolve(__dirname, "../../..");

/** Every spec under a tests/ subdirectory, repo-relative, sorted. Mirrors the CI glob. */
function specsUnder(suite: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.test\.tsx?$/.test(entry.name)) out.push(path.relative(repoRoot, full));
    }
  };
  walk(path.join(repoRoot, "tests", suite));
  return out.sort();
}

/** Every spec vitest.config.ts collects, including the package test roots. */
function allSpecs(): string[] {
  const roots = [
    "tests/unit",
    "tests/integration",
    ...readdirSync(path.join(repoRoot, "packages")).map((pkg) => `packages/${pkg}/tests`),
  ];
  const out: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(entry.name)) {
        out.push(path.relative(repoRoot, full));
      }
    }
  };
  for (const root of roots) walk(path.join(repoRoot, root));
  return out.sort();
}

/** Specs the docker test-unit service runs: everything except its --exclude pairs. */
function dockerSuiteSpecs(): string[] {
  const compose = readFileSync(path.resolve(repoRoot, "docker/docker-compose.test.yml"), "utf8");
  const start = compose.indexOf("  test-unit:\n");
  const end = compose.indexOf("  test-e2e:\n");
  const service = compose.slice(start, end);
  const excluded = new Set(
    [...service.matchAll(/"--exclude",\s*"\*\*\/([^"]+)"/g)].map((match) => match[1]),
  );
  return allSpecs().filter((spec) => !excluded.has(spec));
}

const integrationSpecs = () => specsUnder("integration");
const dockerSpecs = () => dockerSuiteSpecs();

/**
 * The four costliest specs, read from the table rather than hardcoded so this
 * survives specs being split, renamed, or reweighted.
 */
const HEAVYWEIGHTS = Object.entries(FILE_COST_SECONDS)
  .sort(([, a], [, b]) => b - a)
  .slice(0, 4)
  .map(([file]) => file);

describe("partitionByCost", () => {
  // The whole point of the helper: a shard must never silently drop a spec.
  // These two invariants are what make the CI change coverage-neutral.
  describe("partition is total and disjoint", () => {
    it("places every input file in exactly one bin", () => {
      const files = integrationSpecs();
      const bins = partitionByCost(files, 4);
      const flat = bins.flat();

      expect(flat.slice().sort()).toEqual(files.slice().sort());
      expect(new Set(flat).size).toBe(files.length);
    });

    it("holds for shard counts 1 through 8", () => {
      const files = integrationSpecs();
      for (let count = 1; count <= 8; count++) {
        const flat = partitionByCost(files, count).flat();
        expect(new Set(flat).size, `count=${count} lost or duplicated a file`).toBe(files.length);
        expect(flat.slice().sort(), `count=${count} changed the file set`).toEqual(
          files.slice().sort(),
        );
      }
    });

    it("returns exactly `count` bins even when files are scarce", () => {
      expect(partitionByCost(["a.test.ts", "b.test.ts"], 4)).toHaveLength(4);
      expect(partitionByCost([], 4)).toHaveLength(4);
      expect(partitionByCost([], 4).flat()).toEqual([]);
    });
  });

  // Each shard is a separate vitest process computing the partition
  // independently, so all of them must agree or specs get run twice or never.
  describe("determinism across processes", () => {
    it("is stable across repeated calls", () => {
      const files = integrationSpecs();
      expect(partitionByCost(files, 4)).toEqual(partitionByCost(files, 4));
    });

    it("ignores input ordering", () => {
      const files = integrationSpecs();
      const shuffled = files.slice().reverse();
      expect(partitionByCost(shuffled, 4)).toEqual(partitionByCost(files, 4));
    });
  });

  describe("balance", () => {
    it("splits the four heavyweight matrix specs across different bins", () => {
      const bins = partitionByCost(integrationSpecs(), 4);
      const landedIn = HEAVYWEIGHTS.map((h) => bins.findIndex((b) => b.includes(h)));

      expect(landedIn).not.toContain(-1);
      expect(new Set(landedIn).size).toBe(HEAVYWEIGHTS.length);
    });

    it("keeps the costliest bin within 25% of the ideal share", () => {
      const files = integrationSpecs();
      const bins = partitionByCost(files, 4);
      const cost = (b: string[]) => b.reduce((sum, f) => sum + costOf(f), 0);
      const ideal = cost(files) / 4;
      const heaviest = Math.max(...bins.map(cost));

      // A spec is never split, so the floor is the single costliest file.
      const floor = Math.max(ideal, ...files.map((file) => costOf(file)));
      expect(heaviest).toBeLessThanOrEqual(floor * 1.25);
    });
  });

  describe("costOf", () => {
    it("returns the measured cost for every listed spec", () => {
      for (const [file, seconds] of Object.entries(FILE_COST_SECONDS)) {
        expect(costOf(file)).toBe(seconds);
      }
    });

    it("falls back to a default for unmeasured specs", () => {
      expect(costOf("tests/integration/does/not/exist.test.ts")).toBeGreaterThan(0);
    });

    it("matches regardless of leading slash or absolute prefix", () => {
      const known = HEAVYWEIGHTS[0];
      expect(costOf(`/${known}`)).toBe(costOf(known));
      expect(costOf(path.join(repoRoot, known))).toBe(costOf(known));
    });
  });

  describe("compareHeaviestFirst", () => {
    it("puts the costliest spec first and orders ties by path", () => {
      const sorted = [
        "tests/unit/b.test.ts",
        HEAVYWEIGHTS[1],
        "tests/unit/a.test.ts",
        HEAVYWEIGHTS[0],
      ]
        .slice()
        .sort(compareHeaviestFirst);
      expect(sorted).toEqual([
        HEAVYWEIGHTS[0],
        HEAVYWEIGHTS[1],
        "tests/unit/a.test.ts",
        "tests/unit/b.test.ts",
      ]);
    });

    it("orders absolute moduleIds the same as repo-relative paths", () => {
      const files = HEAVYWEIGHTS.slice().reverse();
      const absolute = files.map((f) => path.join(repoRoot, f)).sort(compareHeaviestFirst);
      expect(absolute.map((f) => path.relative(repoRoot, f))).toEqual(
        files.slice().sort(compareHeaviestFirst),
      );
    });
  });

  describe("cost table hygiene", () => {
    it("only lists specs that still exist", () => {
      const onDisk = new Set([...integrationSpecs(), ...specsUnder("unit"), ...allSpecs()]);
      const stale = Object.keys(FILE_COST_SECONDS).filter((f) => !onDisk.has(f));
      expect(stale, `cost table references deleted specs: ${stale.join(", ")}`).toEqual([]);
    });

    it("holds only existing, positive costs in the docker table", () => {
      const onDisk = new Set(allSpecs());
      const stale = Object.keys(DOCKER_FILE_COST_SECONDS).filter((f) => !onDisk.has(f));
      expect(stale, `docker cost table references deleted specs: ${stale.join(", ")}`).toEqual([]);
      for (const [file, seconds] of Object.entries(DOCKER_FILE_COST_SECONDS)) {
        expect(Number.isFinite(seconds) && seconds > 0, `${file} has bad cost ${seconds}`).toBe(
          true,
        );
      }
    });
  });

  // The docker container measures a different cost profile than host CI: in
  // nightly run 49298660827 the container put format-matrix-multimodal at
  // ~657s of test time while host CI rates it ~246s, so host weights clustered
  // its heaviest neighbours into shard 2 (20m45s / 32m46s / 26m30s).
  describe("docker cost profile", () => {
    it("splits every docker suite spec across shards without loss or duplicates", () => {
      const files = dockerSpecs();
      for (const count of [1, 2, 3, 6]) {
        const bins = partitionByCost(files, count, "docker");
        expect(bins).toHaveLength(count);
        const flat = bins.flat();
        expect(new Set(flat).size, `count=${count} lost or duplicated a file`).toBe(files.length);
        expect(flat.slice().sort(), `count=${count} changed the file set`).toEqual(
          files.slice().sort(),
        );
      }
    });

    it("keeps the local 1/1 case running every file in one shard", () => {
      const files = dockerSpecs();
      expect(partitionByCost(files, 1, "docker")).toEqual([
        files.slice().sort((a, b) => compareHeaviestFirst(a, b, "docker")),
      ]);
    });

    it("ignores input ordering when partitioning for docker", () => {
      const files = dockerSpecs();
      const shuffled = files.slice().reverse();
      expect(partitionByCost(shuffled, 3, "docker")).toEqual(partitionByCost(files, 3, "docker"));
    });

    it("splits the costliest docker specs across different bins", () => {
      const files = dockerSpecs();
      const heaviest = Object.entries(DOCKER_FILE_COST_SECONDS)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 3)
        .map(([file]) => file);
      const bins = partitionByCost(files, 3, "docker");
      const landedIn = heaviest.map((file) => bins.findIndex((bin) => bin.includes(file)));
      expect(landedIn).not.toContain(-1);
      expect(new Set(landedIn).size).toBe(heaviest.length);
    });

    it("keeps the costliest docker bin within 25% of the ideal share", () => {
      const files = dockerSpecs();
      const bins = partitionByCost(files, 3, "docker");
      const cost = (bin: string[]) => bin.reduce((sum, file) => sum + costOf(file, "docker"), 0);
      const ideal = cost(files) / 3;
      const heaviest = Math.max(...bins.map(cost));
      // A spec is never split, so the floor is the single costliest docker file.
      const floor = Math.max(ideal, ...files.map((file) => costOf(file, "docker")));
      expect(heaviest).toBeLessThanOrEqual(floor * 1.25);
    });

    it("reads docker weights separately from host CI weights", () => {
      for (const [file, seconds] of Object.entries(DOCKER_FILE_COST_SECONDS)) {
        expect(costOf(file, "docker")).toBe(seconds);
      }
      // A file listed in both profiles keeps each profile's own weight.
      const multimodal = "tests/integration/generated/format-matrix-multimodal.test.ts";
      expect(costOf(multimodal)).toBe(FILE_COST_SECONDS[multimodal]);
      expect(costOf(multimodal, "docker")).toBe(DOCKER_FILE_COST_SECONDS[multimodal]);
      expect(costOf(multimodal, "docker")).toBeGreaterThan(FILE_COST_SECONDS[multimodal]);
    });

    it("orders ties by path within the docker profile too", () => {
      const sorted = [
        "tests/unit/b.test.ts",
        "tests/unit/a.test.ts",
        "tests/integration/generated/format-matrix-multimodal.test.ts",
      ].sort((a, b) => compareHeaviestFirst(a, b, "docker"));
      expect(sorted[0]).toBe("tests/integration/generated/format-matrix-multimodal.test.ts");
      expect(sorted.slice(1)).toEqual(["tests/unit/a.test.ts", "tests/unit/b.test.ts"]);
    });
  });
});
