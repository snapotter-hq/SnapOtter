import { readFileSync } from "node:fs";

const [bin, label = bin] = process.argv.slice(2);
if (!bin) {
  console.error("usage: check-release-binary.mjs <binary> [label]");
  process.exit(2);
}
const bytes = readFileSync(bin);

function fail(message) {
  console.error(`check-release-binary: ${label} ${message}`);
  process.exit(1);
}

function peDebugInfo(buf) {
  if (buf.length < 2 || buf[0] !== 0x4d || buf[1] !== 0x5a) return { pe: false };
  if (buf.length < 0x40) return { pe: true, error: "truncated DOS header" };
  const pe = buf.readUInt32LE(0x3c);
  if (pe + 24 > buf.length || buf.toString("latin1", pe, pe + 4) !== "PE\0\0") {
    return { pe: true, error: "invalid PE header" };
  }
  const coff = pe + 4;
  const sections = buf.readUInt16LE(coff + 2);
  const optSize = buf.readUInt16LE(coff + 16);
  const opt = coff + 20;
  if (opt + optSize > buf.length) return { pe: true, error: "truncated optional header" };
  const magic = buf.readUInt16LE(opt);
  const dirs = opt + (magic === 0x20b ? 112 : 96);
  const debugDir = dirs + 6 * 8;
  if (debugDir + 8 > buf.length) return { pe: true, error: "truncated data directory" };
  const rva = buf.readUInt32LE(debugDir);
  const size = buf.readUInt32LE(debugDir + 4);
  if ((rva === 0) !== (size === 0)) {
    return { pe: true, error: "incomplete debug directory" };
  }
  if (rva === 0) return { pe: true, size: 0, entries: [] };

  const table = opt + optSize;
  let fileOff = -1;
  for (let i = 0; i < sections; i++) {
    const off = table + i * 40;
    if (off + 40 > buf.length) break;
    const virtualSize = buf.readUInt32LE(off + 8);
    const virtualAddress = buf.readUInt32LE(off + 12);
    const rawSize = buf.readUInt32LE(off + 16);
    const rawPtr = buf.readUInt32LE(off + 20);
    if (rva >= virtualAddress && rva < virtualAddress + Math.max(virtualSize, rawSize)) {
      fileOff = rawPtr + (rva - virtualAddress);
      break;
    }
  }
  if (fileOff < 0 || fileOff + size > buf.length) {
    return { pe: true, error: "debug directory outside the file" };
  }
  if (size % 28 !== 0) return { pe: true, error: "malformed debug directory size" };

  const entries = [];
  for (let off = 0; off + 28 <= size; off += 28) {
    const at = fileOff + off;
    const type = buf.readUInt32LE(at + 12);
    const dataSize = buf.readUInt32LE(at + 16);
    const dataPtr = buf.readUInt32LE(at + 24);
    let name = "";
    if (type === 2 && dataSize >= 24 && dataPtr > 0 && dataPtr + dataSize <= buf.length) {
      const raw = buf.subarray(dataPtr + 24, dataPtr + dataSize);
      const nul = raw.indexOf(0);
      name = raw.subarray(0, nul === -1 ? raw.length : nul).toString("latin1");
    }
    entries.push({ type, name });
  }
  return { pe: true, size, entries };
}

function debugTypeName(type) {
  const names = { 2: "CodeView", 12: "VC_FEATURE", 13: "POGO" };
  return names[type] ?? `type ${type}`;
}

if (bytes.indexOf(Buffer.from("snapotter-fleet-test-build")) >= 0) {
  fail("contains the fleet-test feature");
}
const debug = peDebugInfo(bytes);
const windowsTarget =
  /\.exe$/iu.test(label) || (bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a);
if (windowsTarget && (!debug.pe || debug.error)) {
  fail(`is not a valid PE binary (${debug.error ?? "missing PE header"})`);
}
if (debug.pe && debug.error) fail(`has an invalid PE debug directory (${debug.error})`);
// link.exe writes VC_FEATURE (counts of compiler checks, no names) next to
// every CodeView entry.
const symbols = process.env.SNAPOTTER_DESKTOP_SYMBOLS === "1";
const unexpected = (debug.entries ?? []).filter(
  (entry) =>
    !symbols ||
    !(entry.type === 12 || (entry.type === 2 && entry.name === "snapotter-desktop.pdb")),
);
if (debug.pe && (unexpected.length > 0 || (debug.size > 0 && !symbols))) {
  const summary = unexpected
    .map((entry) =>
      entry.name ? `${debugTypeName(entry.type)} (${entry.name})` : debugTypeName(entry.type),
    )
    .join(", ");
  fail(`has a PE debug directory (${summary || `${debug.size} bytes`})`);
}
if (bytes.indexOf(Buffer.from("http://localhost:5174")) >= 0) {
  fail("contains the development server URL (http://localhost:5174)");
}
for (const prefix of ["C:\\Users\\", "C:/Users/"]) {
  if (bytes.indexOf(Buffer.from(prefix)) >= 0) fail(`contains a Windows builder path (${prefix})`);
}
