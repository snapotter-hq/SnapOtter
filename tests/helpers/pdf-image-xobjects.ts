/**
 * Read image XObjects out of a PDF without assuming a producer's byte layout.
 *
 * An image XObject is a stream object, so its dictionary is always written in
 * the file body, but every producer formats it differently: pydyf (WeasyPrint)
 * writes "/Subtype /Image" on one line, MuPDF writes "/Subtype/Image", and a
 * dictionary may legally span lines. The html-to-pdf test used to regex raw
 * bytes, which missed those layouts (#4207). This walks the stream object
 * headers instead and returns each image dictionary with whitespace collapsed
 * plus its raw stream bytes, so two documents embed the same image when their
 * entries are deeply equal.
 */
export interface PdfImageXObject {
  /** Dictionary text with whitespace collapsed, so serializers compare equal. */
  dict: string;
  /** Raw stream bytes (usually Flate-compressed). */
  data: Buffer;
}

const IMAGE_SUBTYPE = /\/Subtype\s*\/Image\b/;
// A direct length only. "/Length 12 0 R" is an indirect reference, handled by
// falling back to the endstream marker.
const DIRECT_LENGTH = /\/Length\s+(\d+)\b(?!\s+\d+\s+R\b)/;
const STREAM_START = /\bstream(\r\n|\n|\r)/;

export function imageXObjects(pdf: Buffer): PdfImageXObject[] {
  // latin1 keeps one char per byte, so string offsets index the buffer.
  const text = pdf.toString("latin1");
  const objects: PdfImageXObject[] = [];
  const objectStart = /(?:^|[\r\n])(\d+)\s+(\d+)\s+obj\b/g;

  let match: RegExpExecArray | null = objectStart.exec(text);
  while (match !== null) {
    const headerStart = match.index + match[0].length;
    const objectEnd = text.indexOf("endobj", headerStart);
    // A stream's payload can contain bytes that look like an object start or
    // endobj. Bound the header at the object's own end and then jump past its
    // endstream so the payload is never scanned.
    const stream = objectEnd === -1 ? null : STREAM_START.exec(text.slice(headerStart, objectEnd));
    if (!stream) {
      objectStart.lastIndex = objectEnd === -1 ? text.length : objectEnd + "endobj".length;
      match = objectStart.exec(text);
      continue;
    }

    const headerEnd = headerStart + stream.index;
    const header = text.slice(headerStart, headerEnd);
    const dataStart = headerEnd + stream[0].length;
    const direct = DIRECT_LENGTH.exec(header);
    const dataEnd = direct
      ? Math.min(dataStart + Number(direct[1]), pdf.length)
      : text.indexOf("endstream", dataStart);

    const endstream = text.indexOf("endstream", dataEnd);
    const afterStream = endstream === -1 ? dataEnd : endstream + "endstream".length;
    const nextEndobj = text.indexOf("endobj", afterStream);
    objectStart.lastIndex = nextEndobj === -1 ? text.length : nextEndobj + "endobj".length;

    if (IMAGE_SUBTYPE.test(header) && endstream !== -1) {
      let data: Buffer;
      if (direct) {
        data = pdf.subarray(dataStart, dataEnd);
      } else {
        // One EOL before endstream is the stream's terminator, not image data.
        let trimmed = endstream;
        if (text[trimmed - 1] === "\n") trimmed -= 1;
        if (text[trimmed - 1] === "\r") trimmed -= 1;
        data = pdf.subarray(dataStart, trimmed);
      }
      objects.push({
        dict: header
          .replace(/\s+/g, " ")
          .replace(/\s*\/\s*/g, "/")
          .trim(),
        data,
      });
    }

    match = objectStart.exec(text);
  }

  return objects;
}
