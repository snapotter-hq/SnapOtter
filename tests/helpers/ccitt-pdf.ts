import { Buffer } from "node:buffer";

const PAGE = 64;
// Eight-row bands of black, the way a scanned page of text blocks out. A
// blank page would render white whether or not pdf.js decoded it, so the bands
// are what lets a render assertion tell "decoded" from "went blank" (#2106).
const BLACK_BANDS = [
  [8, 16],
  [24, 32],
  [40, 48],
];

// T.6 (CCITT Group 4) run codes. Each run is a makeup code for its multiple of
// 64 plus a terminating code for the remainder, so a full 64-pixel run is two
// codes (#2106).
const WHITE_MAKEUP_64 = "11011";
const WHITE_TERMINATING_0 = "00110101";
const BLACK_MAKEUP_64 = "0000001111";
const BLACK_TERMINATING_0 = "0000110111";
// Horizontal mode: a white run then a black run, both 1D coded. Every row here
// is emitted this way rather than with vertical modes, which keeps the encoder
// to one branch and stays valid T.6.
const HORIZONTAL = "001";
const WHITE_ROW = `${HORIZONTAL}${WHITE_MAKEUP_64}${WHITE_TERMINATING_0}${BLACK_TERMINATING_0}`;
const BLACK_ROW = `${HORIZONTAL}${WHITE_TERMINATING_0}${BLACK_MAKEUP_64}${BLACK_TERMINATING_0}`;

function isBlackRow(row: number): boolean {
  return BLACK_BANDS.some(([from, to]) => row >= from && row < to);
}

// A one-page PDF holding a 64x64 CCITT Group 4 image (the usual compression
// for B&W scans) with black bands across it. Built by hand to keep a binary
// fixture out of the repo. The encoder emits MSB-first bits, as PDF expects.
export function buildCcittPdf(): Uint8Array {
  const bits = Array.from({ length: PAGE }, (_, row) =>
    isBlackRow(row) ? BLACK_ROW : WHITE_ROW,
  ).join("");
  const padded = bits + "0".repeat((8 - (bits.length % 8)) % 8);
  const g4 = Buffer.alloc(padded.length / 8);
  for (let i = 0; i < padded.length; i++) {
    if (padded[i] === "1") g4[i >> 3] |= 0x80 >> (i & 7);
  }

  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (data: Buffer | string) => {
    const buf = typeof data === "string" ? Buffer.from(data, "latin1") : data;
    parts.push(buf);
    length += buf.length;
  };
  const object = (n: number, body: string) => {
    offsets[n] = length;
    push(`${n} 0 obj\n${body}\nendobj\n`);
  };

  push("%PDF-1.5\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  object(
    3,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 64 64] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>",
  );
  const content = "q 64 0 0 64 0 0 cm /Im0 Do Q";
  object(4, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  offsets[5] = length;
  push("5 0 obj\n");
  push(
    `<< /Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns 64 /Rows 64 >> /Length ${g4.length} >>\nstream\n`,
  );
  push(g4);
  push("\nendstream\nendobj\n");

  const xref = length;
  push("xref\n0 6\n0000000000 65535 f \n");
  for (let i = 1; i <= 5; i++) push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Uint8Array(Buffer.concat(parts));
}
