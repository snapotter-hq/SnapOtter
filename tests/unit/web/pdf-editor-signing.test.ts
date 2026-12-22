import { emptyEditDocument, type PageRef } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import type { FieldView } from "../../../apps/web/src/lib/pdf-editor/forms.js";
import { placePicture } from "../../../apps/web/src/lib/pdf-editor/placement.js";
import {
  CERT_MAX_BYTES,
  certFileProblem,
  DEFAULT_SIGNATURE_FIELD_SIZE,
  SIGNATURE_MAX_SIZE,
  signatureFieldAt,
  signatureFieldRect,
  unsignedSignatureFields,
  withDigitalSignature,
} from "../../../apps/web/src/lib/pdf-editor/signing.js";

const LETTER = { x0: 0, y0: 0, x1: 612, y1: 792 };

function view(name: string, fieldType: FieldView["fieldType"], rect: FieldView["rect"]) {
  return { name, fieldType, rect, pageId: "p1" } as FieldView;
}

describe("visual signature placement", () => {
  it("a clicked signature is at most 200 points wide, keeping its aspect", () => {
    const placed = placePicture({ width: 600, height: 150 }, { x: 300, y: 400 }, LETTER, 0, {
      max: SIGNATURE_MAX_SIZE.signature,
    });
    expect(placed.rect.x1 - placed.rect.x0).toBeCloseTo(200);
    expect(placed.rect.y1 - placed.rect.y0).toBeCloseTo(50);
    expect((placed.rect.x0 + placed.rect.x1) / 2).toBeCloseTo(300);
    expect((placed.rect.y0 + placed.rect.y1) / 2).toBeCloseTo(400);
  });

  it("a small signature keeps its natural size", () => {
    const placed = placePicture({ width: 120, height: 40 }, { x: 300, y: 400 }, LETTER, 0, {
      max: SIGNATURE_MAX_SIZE.signature,
    });
    expect(placed.rect.x1 - placed.rect.x0).toBeCloseTo(120);
  });

  it("fits into a field rect, centred, keeping its aspect", () => {
    const target = { x0: 100, y0: 600, x1: 300, y1: 650 };
    // Wide picture: limited by the field's width.
    const wide = placePicture({ width: 800, height: 100 }, { x: 0, y: 0 }, LETTER, 0, { target });
    expect(wide.rect.x0).toBeCloseTo(100);
    expect(wide.rect.x1).toBeCloseTo(300);
    expect(wide.rect.y1 - wide.rect.y0).toBeCloseTo(25);
    expect((wide.rect.y0 + wide.rect.y1) / 2).toBeCloseTo(625);
    // Tall picture: limited by the field's height, grown to fill it.
    const tall = placePicture({ width: 100, height: 100 }, { x: 0, y: 0 }, LETTER, 0, { target });
    expect(tall.rect.y0).toBeCloseTo(600);
    expect(tall.rect.y1).toBeCloseTo(650);
    expect(tall.rect.x1 - tall.rect.x0).toBeCloseTo(50);
    expect((tall.rect.x0 + tall.rect.x1) / 2).toBeCloseTo(200);
  });
});

describe("signature fields", () => {
  const views = [
    view("name", "text", { x0: 0, y0: 0, x1: 100, y1: 20 }),
    view("Signed", "signature", { x0: 100, y0: 100, x1: 200, y1: 140 }),
    view("Empty", "signature", { x0: 100, y0: 100, x1: 200, y1: 140 }),
  ];

  it("finds the unsigned signature field under a point", () => {
    expect(signatureFieldAt(views, { x: 150, y: 120 }, new Set(["Signed"]))?.name).toBe("Empty");
    expect(signatureFieldAt(views, { x: 50, y: 10 }, new Set())).toBeNull();
    expect(signatureFieldAt(views, { x: 150, y: 120 }, new Set(["Signed", "Empty"]))).toBeNull();
  });

  it("a click draws a standard field centred on it, a drag the box drawn, both on the page", () => {
    const click = signatureFieldRect({ x: 300, y: 400 }, { x: 300, y: 400 }, false, LETTER);
    expect(click.x1 - click.x0).toBe(DEFAULT_SIGNATURE_FIELD_SIZE.width);
    expect(click.y1 - click.y0).toBe(DEFAULT_SIGNATURE_FIELD_SIZE.height);
    expect((click.x0 + click.x1) / 2).toBe(300);
    const drag = signatureFieldRect({ x: 300, y: 400 }, { x: 100, y: 350 }, true, LETTER);
    expect(drag).toEqual({ x0: 100, y0: 350, x1: 300, y1: 400 });
    const edge = signatureFieldRect({ x: 5, y: 5 }, { x: 5, y: 5 }, false, LETTER);
    expect(edge.x0).toBe(0);
    expect(edge.y0).toBe(0);
  });

  it("lists signature fields a certificate can sign", () => {
    const page: PageRef = {
      id: "p1",
      kind: "source",
      source: "base",
      index: 0,
      rotate: 0,
      cropBox: null,
    };
    const names = unsignedSignatureFields(
      {
        fieldNames: [
          { name: "Signed", fieldType: "signature" },
          { name: "Empty", fieldType: "signature" },
          { name: "Gone", fieldType: "signature" },
          { name: "name", fieldType: "text" },
        ],
      },
      [page],
      new Map(),
      [],
      ["Gone"],
      new Set(["Signed"]),
    );
    expect(names).toEqual(["Empty"]);
  });
});

describe("certificate signing input", () => {
  it("accepts .p12 and .pfx files up to 100 KB", () => {
    expect(certFileProblem({ name: "me.p12", size: 2000 })).toBeNull();
    expect(certFileProblem({ name: "ME.PFX", size: CERT_MAX_BYTES })).toBeNull();
    expect(certFileProblem({ name: "me.pem", size: 2000 })).toBe("type");
    expect(certFileProblem({ name: "me.p12", size: CERT_MAX_BYTES + 1 })).toBe("size");
  });

  it("adds the signature to a copy of the document, never the original", () => {
    const doc = emptyEditDocument([
      { id: "p1", kind: "source", source: "base", index: 0, rotate: 0, cropBox: null },
    ]);
    const before = JSON.stringify(doc);
    const signed = withDigitalSignature(doc, {
      certAssetId: "c1",
      certPassword: "secret",
      field: { kind: "invisible" },
      reason: "",
      location: "",
      contactInfo: "",
    });
    expect(signed.export.digitalSignature?.certPassword).toBe("secret");
    expect(JSON.stringify(doc)).toBe(before);
  });
});
