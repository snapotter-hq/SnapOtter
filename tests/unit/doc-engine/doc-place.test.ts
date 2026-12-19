import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hasPython, pythonBin } from "../../helpers/python-gate.js";

/**
 * doc_place maps placement fractions (the page as pdf.js displays it) onto
 * PyMuPDF's unrotated, crop-relative page space (#4835). The arithmetic is pure,
 * so it runs under plain python3 in CI, where PyMuPDF is not installed; the
 * rendered-pixel proof on real PDFs is in the fitz-gated integration tests.
 */
const PYTHON_DIR = path.resolve(__dirname, "../../../packages/ai/python");

function unrotate(
  width: number,
  height: number,
  rotation: number,
  rect: [number, number, number, number],
): number[] {
  const script = [
    "import json, sys",
    "from doc_place import unrotate_rect",
    "a = json.loads(sys.argv[1])",
    "print(json.dumps(unrotate_rect(*a)))",
  ].join("\n");
  const res = spawnSync(
    pythonBin as string,
    ["-c", script, JSON.stringify([width, height, rotation, ...rect])],
    { encoding: "utf8", env: { ...process.env, PYTHONPATH: PYTHON_DIR } },
  );
  if (res.status !== 0) throw new Error(res.stderr);
  return JSON.parse(res.stdout);
}

// A 600 x 800 page (unrotated) and the rect (0.1, 0.2) + (0.3 x 0.1) of what is
// displayed. Displayed size is 600x800, or 800x600 when rotated a quarter turn,
// so the displayed rect is x 80..320, y 120..180 there; ux = vy, uy = 800 - vx
// at 90 degrees and ux = 600 - vy, uy = vx at 270.
const expectClose = (actual: number[], expected: number[]) => {
  expect(actual).toHaveLength(4);
  actual.forEach((v, i) => {
    expect(v).toBeCloseTo(expected[i], 6);
  });
};
describe.skipIf(!hasPython)("doc_place.unrotate_rect", () => {
  it.each([
    // rotation, expected [x0, y0, x1, y1] in the unrotated page
    [0, [60, 160, 240, 240]],
    [90, [120, 480, 180, 720]],
    [180, [600 - 240, 800 - 240, 600 - 60, 800 - 160]],
    [270, [420, 80, 480, 320]],
  ])("rotation %i", (rotation, expected) => {
    const fractions: [number, number, number, number] = [0.1, 0.2, 0.3, 0.1];
    expectClose(unrotate(600, 800, rotation as number, fractions), expected as number[]);
  });

  it("is the identity at rotation 0 for any size", () => {
    expectClose(unrotate(500, 700, 0, [0.5, 0.5, 0.25, 0.25]), [250, 350, 375, 525]);
  });

  it("keeps a bleed past the page edge", () => {
    expectClose(unrotate(600, 800, 0, [-0.1, 0.9, 0.3, 0.3]), [-60, 720, 120, 960]);
  });

  it("treats 360 and negative turns like their quarter-turn equivalents", () => {
    const f: [number, number, number, number] = [0.1, 0.2, 0.3, 0.1];
    expectClose(unrotate(600, 800, 360, f), unrotate(600, 800, 0, f));
    expectClose(unrotate(600, 800, -90, f), unrotate(600, 800, 270, f));
  });
});

// The helpers pass their own tests even if a script stops calling them, so pin
// the wiring: every script that places things on a page maps through doc_place.
describe("doc_place wiring", () => {
  const read = (name: string) => readFileSync(path.join(PYTHON_DIR, name), "utf8");
  it.each(["doc_sign.py", "doc_redact.py", "doc_annotate.py"])(
    "%s places through upright() and doc_place",
    (file) => {
      const main = read(file);
      expect(main).toMatch(/from doc_place import/);
      expect(main).toMatch(/with upright\(page\)/);
    },
  );
  it("doc_sign.py no longer builds the rect from page.rect directly", () => {
    expect(read("doc_sign.py")).not.toMatch(/page\.rect/);
  });
  it("doc_annotate is on the docs dispatcher allowlist", () => {
    expect(read("dispatcher.py")).toMatch(/"doc_annotate"/);
  });
});
