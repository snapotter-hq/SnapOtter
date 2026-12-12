import { unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  isEncryptedOfficeContainer,
  removeProtectionElement,
  stripOfficeProtection,
} from "../src/office.js";

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`;

function makePackage(parts: Record<string, string>): Buffer {
  const files: Record<string, Uint8Array> = {};
  for (const [name, xml] of Object.entries(parts)) {
    files[name] = new TextEncoder().encode(xml);
  }
  return Buffer.from(zipSync(files));
}

function readPackage(buffer: Buffer): Record<string, string> {
  const files = unzipSync(new Uint8Array(buffer));
  const out: Record<string, string> = {};
  for (const [name, data] of Object.entries(files)) {
    out[name] = new TextDecoder().decode(data);
  }
  return out;
}

const WORKBOOK =
  '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>';
const WORKSHEET_OPEN =
  '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';
const WORKSHEET_CLOSE = "<sheetData/></worksheet>";

function xlsx(sheet: string, workbook = WORKBOOK): Buffer {
  return makePackage({
    "[Content_Types].xml": CONTENT_TYPES,
    "xl/workbook.xml": workbook,
    "xl/worksheets/sheet1.xml": `${WORKSHEET_OPEN}${sheet}${WORKSHEET_CLOSE}`,
  });
}

describe("removeProtectionElement", () => {
  it("removes a self-closing element and its attributes", () => {
    expect(
      removeProtectionElement(
        '<worksheet><sheetProtection algorithmName="SHA-512" hashValue="abc" saltValue="def" spinCount="100000" sheet="1"/><sheetData/></worksheet>',
        "sheetProtection",
      ),
    ).toBe("<worksheet><sheetData/></worksheet>");
  });

  it("removes a namespace-prefixed element", () => {
    expect(
      removeProtectionElement(
        '<x:worksheet><x:sheetProtection sheet="1"/></x:worksheet>',
        "sheetProtection",
      ),
    ).toBe("<x:worksheet></x:worksheet>");
  });

  it("removes a paired element with its contents", () => {
    expect(
      removeProtectionElement(
        "<worksheet><sheetProtection><shadow/></sheetProtection><sheetData/></worksheet>",
        "sheetProtection",
      ),
    ).toBe("<worksheet><sheetData/></worksheet>");
  });

  it("steps over a > inside a quoted attribute", () => {
    expect(
      removeProtectionElement(
        '<worksheet><sheetProtection name="a>b"/></worksheet>',
        "sheetProtection",
      ),
    ).toBe("<worksheet></worksheet>");
  });

  it("leaves a longer element name alone", () => {
    const xml = "<worksheet><sheetProtectionExtra/></worksheet>";
    expect(removeProtectionElement(xml, "sheetProtection")).toBe(xml);
  });
});

function throwsCode(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (err) {
    expect((err as { code?: string }).code).toBe(code);
    return;
  }
  throw new Error(`expected the call to fail with ${code}`);
}

describe("stripOfficeProtection", () => {
  it("strips sheet protection from an xlsx and keeps the rest of the XML", () => {
    const input = xlsx('<sheetProtection sheet="1" objects="1" scenarios="1"/>');
    const result = stripOfficeProtection(input);

    expect(result.kind).toBe("xlsx");
    expect(result.removed).toEqual(["sheetProtection"]);
    expect(result.modifiedParts).toEqual(["xl/worksheets/sheet1.xml"]);
    const parts = readPackage(result.buffer);
    expect(parts["xl/worksheets/sheet1.xml"]).toBe(`${WORKSHEET_OPEN}${WORKSHEET_CLOSE}`);
    expect(parts["xl/workbook.xml"]).toBe(WORKBOOK);
    expect(parts["[Content_Types].xml"]).toBe(CONTENT_TYPES);
  });

  it("strips workbook structure protection", () => {
    const workbook =
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><workbookProtection workbookPassword="CBEB" lockStructure="1"/><sheets><sheet name="Sheet1" sheetId="1"/></sheets></workbook>';
    const result = stripOfficeProtection(xlsx("", workbook));

    expect(result.removed).toEqual(["workbookProtection"]);
    expect(readPackage(result.buffer)["xl/workbook.xml"]).not.toContain("workbookProtection");
  });

  it("strips document protection from docx and modifyVerifier from pptx", () => {
    const docx = makePackage({
      "[Content_Types].xml": CONTENT_TYPES,
      "word/document.xml": "<w:document><w:body/></w:document>",
      "word/settings.xml":
        '<w:settings><w:documentProtection w:edit="readOnly" w:enforcement="1"/><w:zoom w:percent="100"/></w:settings>',
    });
    const docxResult = stripOfficeProtection(docx);
    expect(docxResult.kind).toBe("docx");
    expect(docxResult.removed).toEqual(["documentProtection"]);
    expect(readPackage(docxResult.buffer)["word/settings.xml"]).toContain(
      '<w:zoom w:percent="100"/>',
    );

    const pptx = makePackage({
      "[Content_Types].xml": CONTENT_TYPES,
      "ppt/presentation.xml":
        '<p:presentation><p:modifyVerifier p:algorithmName="SHA-512" p:hashValue="ab"/></p:presentation>',
    });
    const pptxResult = stripOfficeProtection(pptx);
    expect(pptxResult.kind).toBe("pptx");
    expect(pptxResult.removed).toEqual(["modifyVerifier"]);
    expect(readPackage(pptxResult.buffer)["ppt/presentation.xml"]).toBe(
      "<p:presentation></p:presentation>",
    );
  });

  it("returns the package unchanged when no protection element is present", () => {
    const result = stripOfficeProtection(xlsx(""));
    expect(result.removed).toEqual([]);
    expect(result.modifiedParts).toEqual([]);
    expect(readPackage(result.buffer)["xl/worksheets/sheet1.xml"]).toBe(
      `${WORKSHEET_OPEN}${WORKSHEET_CLOSE}`,
    );
  });

  it("rejects a zip that is not an Office package with a coded input error", () => {
    const notOffice = makePackage({ "hello.txt": "hi" });
    throwsCode(() => stripOfficeProtection(notOffice), "NOT_OFFICE_PACKAGE");
  });

  it("rejects corrupt input with a coded input error", () => {
    throwsCode(() => stripOfficeProtection(Buffer.from("not a zip at all")), "NOT_OFFICE_PACKAGE");
  });

  it("rejects an entry name that escapes the archive", () => {
    const hostile = makePackage({
      "[Content_Types].xml": CONTENT_TYPES,
      "xl/workbook.xml": WORKBOOK,
      "../evil.xml": "<evil/>",
    });
    throwsCode(() => stripOfficeProtection(hostile), "NOT_OFFICE_PACKAGE");
  });
});

describe("isEncryptedOfficeContainer", () => {
  it("recognises the OLE2 compound file header", () => {
    expect(
      isEncryptedOfficeContainer(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])),
    ).toBe(true);
  });

  it("does not treat a zip or a short buffer as encrypted", () => {
    expect(isEncryptedOfficeContainer(Buffer.from("PK\x03\x04"))).toBe(false);
    expect(isEncryptedOfficeContainer(Buffer.from([0xd0, 0xcf]))).toBe(false);
  });
});
