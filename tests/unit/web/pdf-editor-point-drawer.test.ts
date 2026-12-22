// @vitest-environment jsdom
import type { Point } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import type { PageGeometry } from "@/components/pdf-editor/page-geometry-context";
import { createPointDrawer } from "@/components/pdf-editor/tools/point-drawer";
import type { ToolPointerContext } from "@/components/pdf-editor/tools/tool-handlers";

const geometry = { pageId: "p1", scale: 1 } as PageGeometry;
let clock = 0;

function ctx(point: Point, extra: { buttons?: number } = {}): ToolPointerContext {
  clock += 1000;
  return {
    point,
    viewportPoint: point,
    geometry,
    event: { pointerId: 1, shiftKey: false, timeStamp: clock, ...extra } as PointerEvent,
    viewport: {} as ToolPointerContext["viewport"],
  };
}

function polygonDrawer(commits: Point[][]) {
  return createPointDrawer({
    cursor: "crosshair",
    resetKey: () => "polygon",
    minPoints: () => 3,
    maxPoints: () => 1000,
    dragCommit: () => false,
    constrain: (_points, p) => p,
    draft: () => null,
    commit: (points) => commits.push(points),
  });
}

describe("point drawer", () => {
  it("places the first vertex where a dragged press began, not where it was released", () => {
    const commits: Point[][] = [];
    const drawer = polygonDrawer(commits);
    const { handler } = drawer;
    handler.onPointerDown?.(ctx({ x: 10, y: 10 }));
    handler.onPointerMove?.(ctx({ x: 40, y: 40 }, { buttons: 1 }));
    handler.onPointerUp?.(ctx({ x: 60, y: 60 }));
    for (const p of [
      { x: 100, y: 10 },
      { x: 100, y: 100 },
    ]) {
      handler.onPointerDown?.(ctx(p));
      handler.onPointerUp?.(ctx(p));
    }
    drawer.finish();
    expect(commits).toEqual([
      [
        { x: 10, y: 10 },
        { x: 100, y: 10 },
        { x: 100, y: 100 },
      ],
    ]);
  });

  it("places a plain click at the click", () => {
    const commits: Point[][] = [];
    const drawer = polygonDrawer(commits);
    for (const p of [
      { x: 5, y: 5 },
      { x: 50, y: 5 },
      { x: 50, y: 50 },
    ]) {
      drawer.handler.onPointerDown?.(ctx(p));
      drawer.handler.onPointerUp?.(ctx(p));
    }
    drawer.finish();
    expect(commits[0][0]).toEqual({ x: 5, y: 5 });
  });
});
