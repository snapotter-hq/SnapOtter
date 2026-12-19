import { describe, expect, it } from "vitest";
import { imageXObjects } from "../../helpers/pdf-image-xobjects.js";

const IMAGE_DATA = Buffer.from([0x78, 0x9c, 0x00, 0xff, 0x10]);

function pdfWithObjects(objects: string[]): Buffer {
  return Buffer.from(
    `%PDF-1.7\n${objects.join("\n")}trailer\n<< /Root 1 0 R >>\n%%EOF\n`,
    "latin1",
  );
}

function imageObject(dict: string, data: Buffer, length = String(data.length)): string {
  return `5 0 obj\n<<${dict}/Length ${length}>>\nstream\n${data.toString("latin1")}\nendstream\nendobj\n`;
}

// Same dictionary, three layouts real producers emit: pydyf (WeasyPrint) with a
// space after Subtype, MuPDF without one after its Producer scrub, and a
// dictionary split across lines, which the PDF grammar allows.
const SPACED = "/Type /XObject/Subtype /Image/Width 1/Height 1/ColorSpace /DeviceRGB";
const COMPACT = "/Type /XObject/Subtype/Image/Width 1/Height 1/ColorSpace /DeviceRGB";
const MULTILINE =
  "\n/Type /XObject\n/Subtype /Image\n/Width 1\n/Height 1\n/ColorSpace /DeviceRGB\n";

describe("imageXObjects", () => {
  it("finds an image with pydyf's spaced subtype", () => {
    const images = imageXObjects(pdfWithObjects([imageObject(SPACED, IMAGE_DATA)]));
    expect(images).toHaveLength(1);
    expect(images[0].dict).toMatch(/\/Subtype\s*\/Image/);
    expect(images[0].data).toEqual(IMAGE_DATA);
  });

  it("finds an image with MuPDF's compact subtype", () => {
    const images = imageXObjects(pdfWithObjects([imageObject(COMPACT, IMAGE_DATA)]));
    expect(images).toHaveLength(1);
    expect(images[0].dict).toMatch(/\/Subtype\s*\/Image/);
    expect(images[0].data).toEqual(IMAGE_DATA);
  });

  it("finds an image whose dictionary spans lines", () => {
    const images = imageXObjects(pdfWithObjects([imageObject(MULTILINE, IMAGE_DATA)]));
    expect(images).toHaveLength(1);
    expect(images[0].data).toEqual(IMAGE_DATA);
  });

  it("collapses serializer whitespace so the same image compares equal", () => {
    const [spaced] = imageXObjects(pdfWithObjects([imageObject(SPACED, IMAGE_DATA)]));
    const [compact] = imageXObjects(pdfWithObjects([imageObject(COMPACT, IMAGE_DATA)]));
    const [multiline] = imageXObjects(pdfWithObjects([imageObject(MULTILINE, IMAGE_DATA)]));
    expect(compact).toEqual(spaced);
    expect(multiline).toEqual(spaced);
  });

  it("keeps stream bytes in the comparison", () => {
    const other = Buffer.from([0x78, 0x9c, 0x01, 0x02]);
    const [first] = imageXObjects(pdfWithObjects([imageObject(SPACED, IMAGE_DATA)]));
    const [second] = imageXObjects(pdfWithObjects([imageObject(SPACED, other)]));
    expect(second).not.toEqual(first);
  });

  it("ignores streams that are not image XObjects", () => {
    const content = "4 0 obj\n<< /Length 4 >>\nstream\nq Q\n\nendstream\nendobj\n";
    const pdf = pdfWithObjects([content, imageObject(SPACED, IMAGE_DATA)]);
    expect(imageXObjects(pdf)).toHaveLength(1);
  });

  it("falls back to endstream when Length is an indirect reference", () => {
    const object = imageObject(SPACED, IMAGE_DATA, "9 0 R");
    expect(imageXObjects(pdfWithObjects([object]))[0].data).toEqual(IMAGE_DATA);
  });
});
