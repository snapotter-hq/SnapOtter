import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { load } from "js-yaml";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  assertOnlyDesktopChanges,
  isDesktopReleased,
  overlayDesktopDocs,
  SWITCH_FILE,
} from "../../../scripts/overlay-desktop-docs.mjs";

/**
 * #6715: the docs deploy from a release tag, and the desktop guides are added
 * from main once the desktop apps are out. The fixture repo is built from the
 * real docs files, so reformatting the sidebar in a way the script can't read
 * fails here rather than on launch day.
 */

const repo = path.resolve(import.meta.dirname, "../../..");
const script = path.join(repo, "scripts/overlay-desktop-docs.mjs");
const THEME = "apps/docs/.vitepress";
const THEME_FILES = [`${THEME}/config.mts`, `${THEME}/i18n/ui.mjs`, `${THEME}/i18n/overrides.mjs`];
const isDesktopLine = (line: string) => /\/guide\/desktop-|sidebar\.guide\.desktop/.test(line);

const guideDirs = [
  "apps/docs/guide",
  ...readdirSync(path.join(repo, "apps/docs"))
    .filter((name) => existsSync(path.join(repo, "apps/docs", name, "guide/deployment.md")))
    .map((name) => `apps/docs/${name}/guide`),
];

const scratch = mkdtempSync(path.join(tmpdir(), "overlay-desktop-docs-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let root: string;
let tag: string;

const git = (...args: string[]) =>
  execFileSync(
    "git",
    ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
    { encoding: "utf8" },
  );
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const write = (file: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const commit = () => {
  git("add", "-A");
  git("-c", "commit.gpgsign=false", "commit", "-qm", "x", "--allow-empty");
  return git("rev-parse", "HEAD").trim();
};
const changes = () =>
  git("status", "--porcelain", "--untracked-files=all").trimEnd().split("\n").filter(Boolean);
const setSwitch = (value: boolean) =>
  write(SWITCH_FILE, `export const DESKTOP_RELEASED: boolean = ${value};\n`);

/** Commits main as `edit` leaves it, then puts the checkout back on the tag. */
function commitMain(edit: () => void): string {
  git("checkout", "-q", "main");
  edit();
  const sha = commit();
  git("checkout", "-q", "--detach", tag);
  return sha;
}

beforeEach(() => {
  root = mkdtempSync(path.join(scratch, "repo-"));
  git("init", "-q", "-b", "main");

  // The tag: today's docs with everything desktop taken out.
  for (const file of THEME_FILES) {
    const text = readFileSync(path.join(repo, file), "utf8");
    write(
      file,
      text
        .split("\n")
        .filter((line) => !isDesktopLine(line))
        .join("\n"),
    );
  }
  for (const dir of guideDirs) write(`${dir}/deployment.md`, "# Deployment\n");
  tag = commit();

  // Main: the real files, plus unreleased changes that must stay behind.
  for (const file of THEME_FILES) cpSync(path.join(repo, file), path.join(root, file));
  for (const dir of guideDirs) {
    for (const name of readdirSync(path.join(repo, dir))) {
      if (name.startsWith("desktop-")) {
        cpSync(path.join(repo, dir, name), path.join(root, dir, name));
      }
    }
    write(`${dir}/deployment.md`, "# Deployment\n\nUNRELEASED_SETTING\n");
  }
  write("apps/docs/guide/low-resource.md", "# Unreleased page\n");
  commit();
  git("checkout", "-q", "--detach", tag);
});

describe("desktop docs overlay (#6715)", () => {
  it("changes nothing while the switch file is missing or false", () => {
    const missing = commitMain(() => {});
    expect(overlayDesktopDocs({ root, source: missing })).toBe("off");
    const off = commitMain(() => setSwitch(false));
    expect(overlayDesktopDocs({ root, source: off })).toBe("off");
    expect(changes()).toEqual([]);
  });

  it("refuses a switch it can't read instead of guessing", () => {
    const source = commitMain(() =>
      write(SWITCH_FILE, "export const DESKTOP_RELEASED = Boolean(process.env.X);\n"),
    );
    expect(() => overlayDesktopDocs({ root, source })).toThrow("Can't read DESKTOP_RELEASED");
  });

  it("can read this repo's own switch file", () => {
    const real = path.join(repo, SWITCH_FILE);
    const text = existsSync(real) ? readFileSync(real, "utf8") : undefined;
    const source = commitMain(() => text !== undefined && write(SWITCH_FILE, text));
    expect(typeof isDesktopReleased(root, source)).toBe("boolean");
  });

  it("adds the pages and sidebar entries for every locale, and nothing else", () => {
    const source = commitMain(() => {
      setSwitch(true);
      write(
        THEME_FILES[0],
        read(THEME_FILES[0]).replace(
          '          { text: "Database"',
          '          { text: "Unreleased", link: "/guide/low-resource" },\n          { text: "Database"',
        ),
      );
    });
    expect(overlayDesktopDocs({ root, source })).toBe("applied");

    const slugs = ["desktop-linux", "desktop-macos", "desktop-windows"];
    const pages = guideDirs.flatMap((dir) => slugs.map((slug) => `${dir}/${slug}.md`));
    expect(guideDirs).toHaveLength(21);
    expect(changes().sort()).toEqual(
      [...THEME_FILES.map((f) => ` M ${f}`), ...pages.map((f) => `?? ${f}`)].sort(),
    );
    for (const page of pages) {
      expect(read(page)).toBe(readFileSync(path.join(repo, page), "utf8"));
    }

    // The fixture's tag is main minus the desktop lines, so putting them back
    // in the right places gives main's files exactly.
    for (const file of THEME_FILES) {
      expect(read(file)).toBe(readFileSync(path.join(repo, file), "utf8"));
    }
    expect(read("apps/docs/guide/deployment.md")).not.toContain("UNRELEASED_SETTING");
  });

  it("leaves a tag that already has the pages alone", () => {
    const source = commitMain(() => setSwitch(true));
    write("apps/docs/guide/desktop-linux.md", "# Older guide\n");
    commit();
    expect(overlayDesktopDocs({ root, source })).toBe("in-tag");
    expect(changes()).toEqual([]);
  });

  it("skips a locale the tag doesn't have", () => {
    git("checkout", "-q", "main");
    git("checkout", "-q", "--detach", tag);
    const source = commitMain(() => {
      setSwitch(true);
      write("apps/docs/he/guide/deployment.md", "# x\n");
      write("apps/docs/he/guide/desktop-linux.md", "# x\n");
    });
    expect(overlayDesktopDocs({ root, source })).toBe("applied");
    expect(existsSync(path.join(root, "apps/docs/he"))).toBe(false);
  });

  it.each([
    [
      "a page without a sidebar link",
      "Sidebar links",
      () => {
        for (const dir of guideDirs) write(`${dir}/desktop-bsd.md`, "# x\n");
      },
    ],
    [
      "a missing translation",
      "Desktop guide pages",
      () => rmSync(path.join(root, "apps/docs/ar/guide/desktop-linux.md")),
    ],
    [
      "a missing locale label",
      "Sidebar labels for zh-CN",
      () =>
        write(
          THEME_FILES[2],
          read(THEME_FILES[2]).replace(/^ {4}"sidebar\.guide\.desktopLinux".*\n/m, ""),
        ),
    ],
    [
      "an entry that is more than a label",
      "Unrecognised desktop entry",
      () =>
        write(
          THEME_FILES[1],
          read(THEME_FILES[1]).replace(
            '"sidebar.guide.desktopLinux": "SnapOtter for Linux",',
            '"sidebar.guide.desktopLinux": label("x"),',
          ),
        ),
    ],
  ])("fails before writing on %s", (_name, message, edit) => {
    const source = commitMain(() => {
      setSwitch(true);
      edit();
    });
    expect(() => overlayDesktopDocs({ root, source })).toThrow(message);
    expect(changes()).toEqual([]);
  });

  it("fails if the checkout already differs from the tag", () => {
    const source = commitMain(() => setSwitch(true));
    write("apps/docs/guide/deployment.md", "# Edited\n");
    expect(() => overlayDesktopDocs({ root, source })).toThrow("uncommitted changes");
  });

  describe("path guard", () => {
    it.each([
      ["another docs page", () => write("apps/docs/guide/deployment.md", "UNRELEASED\n")],
      ["a new docs page", () => write("apps/docs/guide/low-resource.md", "x\n")],
      ["a path that only looks like a guide", () => write("apps/docs/guide/desktop-x/y.md", "x\n")],
      ["a deleted page", () => rmSync(path.join(root, "apps/docs/guide/deployment.md"))],
      ["a file outside the docs", () => write("package.json", "{}\n")],
      [
        "another sidebar entry",
        () =>
          write(
            THEME_FILES[0],
            read(THEME_FILES[0]).replace(
              '          { text: "Database"',
              '          { text: "X", link: "/guide/x" },\n          { text: "Database"',
            ),
          ),
      ],
      [
        "a removed sidebar entry",
        () =>
          write(THEME_FILES[0], read(THEME_FILES[0]).replace(/^ {10}\{ text: "Database".*\n/m, "")),
      ],
      [
        "another translation",
        () => write(THEME_FILES[2], read(THEME_FILES[2]).replace("SnapOtter", "Other")),
      ],
    ])("rejects %s after a good overlay", (_name, edit) => {
      const source = commitMain(() => setSwitch(true));
      overlayDesktopDocs({ root, source });
      expect(() => assertOnlyDesktopChanges(root)).not.toThrow();
      edit();
      expect(() => assertOnlyDesktopChanges(root)).toThrow("The overlay may not");
    });
  });

  it("runs from the command line, through a symlink, and exits non-zero on failure", () => {
    const source = commitMain(() => setSwitch(true));
    const link = path.join(mkdtempSync(path.join(scratch, "link-")), "overlay.mjs");
    symlinkSync(script, link);
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [link, ...args], { encoding: "utf8" });

    const bad = run("--source", "main", "--root", root);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("::error::--source must be a full commit SHA");

    const good = run("--source", source, "--root", root);
    expect(good.stderr).toBe("");
    expect(good.status).toBe(0);
    expect(good.stdout).toContain("overlay applied");
  });
});

describe("deploy-docs.yml wiring", () => {
  const workflow = load(
    readFileSync(path.join(repo, ".github/workflows/deploy-docs.yml"), "utf8"),
  ) as {
    jobs: {
      deploy: {
        steps: { name?: string; if?: string; run?: string; env?: Record<string, string> }[];
      };
    };
  };
  const steps = workflow.jobs.deploy.steps;
  const index = steps.findIndex((step) => step.name === "Add the desktop guides from main");

  it("overlays between setup and the build, only from main", () => {
    expect(index).toBeGreaterThan(0);
    expect(steps[index + 1]?.name).toBe("Build Docs");
    expect(steps[index].if).toBe("github.ref == 'refs/heads/main'");
    expect(steps[index].env?.WORKFLOW_SHA).toBe("$" + "{{ github.sha }}");
    expect(steps[index].run).toMatch(/^set -euo pipefail$/m);
  });
});
