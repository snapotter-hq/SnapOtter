import type { AnnotMeta, EditObject, InspectAnnot, InspectPage, PageRef } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  collectComments,
  commentAuthors,
  EMPTY_META,
  entryMeta,
  existingThread,
  filterComments,
  groupByPage,
  NO_FILTER,
  originalMeta,
  parsePdfDate,
  statusFromState,
} from "../../../apps/web/src/lib/pdf-editor/comments.js";

function annot(partial: Partial<InspectAnnot> & { xref: number; type: string }): InspectAnnot {
  return {
    rect: { x0: 10, y0: 10, x1: 50, y1: 30 },
    color: null,
    fill: null,
    opacity: 1,
    width: 1,
    dash: null,
    contents: "",
    author: "",
    created: "",
    modified: "",
    rd: null,
    irtXref: null,
    state: null,
    appearance: null,
    ...partial,
  };
}

function inspectPage(index: number, annots: InspectAnnot[]): InspectPage {
  return {
    index,
    rotation: 0,
    rect: { x0: 0, y0: 0, x1: 612, y1: 792 },
    mediabox: { x0: 0, y0: 0, x1: 612, y1: 792 },
    cropbox: { x0: 0, y0: 0, x1: 612, y1: 792 },
    transform: [1, 0, 0, -1, 0, 792],
    label: "",
    spans: [],
    widgets: [],
    annots,
    links: [],
  };
}

const pages: PageRef[] = [
  { id: "p1", kind: "source", source: "base", index: 0, rotate: 0, cropBox: null },
  { id: "p2", kind: "source", source: "base", index: 1, rotate: 0, cropBox: null },
];

const highlight = annot({
  xref: 12,
  type: "Highlight",
  contents: "Check this",
  author: "Ana",
  created: "D:20261201093000Z",
});
const reply = annot({
  xref: 14,
  type: "Text",
  irtXref: 12,
  contents: "Done",
  author: "Ben",
  created: "D:20261202100000+01'00'",
});
const status = annot({ xref: 15, type: "Text", irtXref: 12, state: "/Accepted", author: "Ben" });

const inspect = new Map([
  ["base:0", inspectPage(0, [highlight, reply, status])],
  ["base:1", inspectPage(1, [annot({ xref: 30, type: "Square", author: "Cy" })])],
]);

const note = (id: string, pageId: string, meta?: AnnotMeta) =>
  ({
    id,
    pageId,
    type: "note",
    point: { x: 100, y: 100 },
    color: "#ffd400",
    icon: "Comment",
    ...(meta ? { meta } : {}),
  }) as EditObject;

describe("parsePdfDate", () => {
  it("reads full, partial and offset PDF dates", () => {
    expect(parsePdfDate("D:20261201093000Z")).toBe("2026-12-01T09:30:00.000Z");
    expect(parsePdfDate("D:20261202100000+01'00'")).toBe("2026-12-02T09:00:00.000Z");
    expect(parsePdfDate("D:2026")).toBe("2026-01-01T00:00:00.000Z");
    expect(parsePdfDate("")).toBeNull();
    expect(parsePdfDate("yesterday")).toBeNull();
  });
});

describe("statusFromState", () => {
  it("maps review states and ignores others", () => {
    expect(statusFromState("/Accepted")).toBe("accepted");
    expect(statusFromState("Cancelled")).toBe("cancelled");
    expect(statusFromState("/Marked")).toBeNull();
    expect(statusFromState(null)).toBeNull();
  });
});

describe("existingThread", () => {
  it("rebuilds contents, replies and the last status from IRT children", () => {
    const { meta, authors } = existingThread(inspect.get("base:0") as InspectPage, highlight);
    expect(meta).toEqual({
      contents: "Check this",
      replies: [{ id: "x14", contents: "Done", createdAt: "2026-12-02T09:00:00.000Z" }],
      status: "accepted",
    });
    expect(authors.get("x14")).toBe("Ben");
  });
});

describe("collectComments", () => {
  it("lists existing annotations without their replies, then new objects, per page", () => {
    const doc = { pages, objects: [note("n1", "p1"), note("n2", "p2")] };
    const entries = collectComments(doc, inspect, "admin");
    expect(entries.map((e) => e.key)).toEqual(["x:p1:12", "o:n1", "x:p2:30", "o:n2"]);
    const first = entries[0];
    expect(first).toMatchObject({
      kind: "highlight",
      author: "Ana",
      date: "2026-12-01T09:30:00.000Z",
      contents: "Check this",
      status: "accepted",
      pending: false,
    });
    expect(first.replies).toEqual([
      {
        id: "x14",
        contents: "Done",
        createdAt: "2026-12-02T09:00:00.000Z",
        author: "Ben",
        editable: false,
      },
    ]);
    expect(entries[1]).toMatchObject({ kind: "note", author: "admin", date: null, pending: true });
  });

  it("shows a patched thread with existing reply authors kept and new replies editable", () => {
    const meta = {
      contents: "Changed",
      replies: [
        { id: "x14", contents: "Done", createdAt: "2026-12-02T09:00:00.000Z" },
        { id: "r1", contents: "Thanks", createdAt: "2026-12-22T00:00:00.000Z" },
      ],
      status: "completed" as const,
    };
    const doc = {
      pages,
      objects: [{ id: "pa", pageId: "p1", type: "annotPatch", xref: 12, meta } as EditObject],
    };
    const [entry] = collectComments(doc, inspect, "admin");
    expect(entry.contents).toBe("Changed");
    expect(entry.status).toBe("completed");
    expect(entry.pending).toBe(true);
    expect(entry.replies.map((r) => [r.author, r.editable])).toEqual([
      ["Ben", false],
      ["admin", true],
    ]);
    expect(entryMeta(entry)).toEqual(meta);
  });

  it("dates a new object by its meta's creation time and still marks it unsaved", () => {
    const createdAt = "2026-12-22T08:00:00.000Z";
    const doc = { pages, objects: [note("n1", "p1", { ...EMPTY_META, createdAt })] };
    const entry = collectComments(doc, inspect, "admin").find((e) => e.key === "o:n1");
    expect(entry).toMatchObject({ date: createdAt, pending: true });
  });

  it("hides deleted and replaced annotations", () => {
    const doc = {
      pages,
      objects: [
        { id: "d", pageId: "p1", type: "annotDelete", xref: 12 } as EditObject,
        {
          id: "s",
          pageId: "p2",
          type: "shape",
          shape: "rect",
          rect: { x0: 0, y0: 0, x1: 10, y1: 10 },
          color: "#000000",
          fill: null,
          width: 1,
          dash: null,
          opacity: 1,
          replacesXref: 30,
        } as EditObject,
      ],
    };
    expect(collectComments(doc, inspect, "admin").map((e) => e.key)).toEqual(["o:s"]);
  });

  it("gives the original meta of an existing annotation", () => {
    expect(originalMeta({ pages }, inspect, "p1", 12)?.contents).toBe("Check this");
    expect(originalMeta({ pages }, inspect, "p1", 99)).toBeNull();
  });
});

describe("filters and grouping", () => {
  const doc = { pages, objects: [note("n1", "p1"), note("n2", "p2")] };
  const entries = collectComments(doc, inspect, "admin");

  it("filters by kind, author and status", () => {
    expect(filterComments(entries, { ...NO_FILTER, kind: "note" }).map((e) => e.key)).toEqual([
      "o:n1",
      "o:n2",
    ]);
    expect(filterComments(entries, { ...NO_FILTER, author: "Cy" }).map((e) => e.key)).toEqual([
      "x:p2:30",
    ]);
    expect(filterComments(entries, { ...NO_FILTER, status: "accepted" }).map((e) => e.key)).toEqual(
      ["x:p1:12"],
    );
  });

  it("lists authors and groups by page", () => {
    expect(commentAuthors(entries)).toEqual(["admin", "Ana", "Cy"]);
    expect(groupByPage(entries).map((g) => [g.pageIndex, g.entries.length])).toEqual([
      [0, 2],
      [1, 2],
    ]);
  });
});
