// check-pdb.mjs <exe> <pdb>: the exe's CodeView entry names this PDB's GUID.
// A PDB is an MSF container; the GUID sits in stream 1, after three u32s.
import { readFileSync } from "node:fs";

const [exe, pdb] = process.argv.slice(2).map((f) => readFileSync(f));

function fail(message) {
  console.error(`check-pdb: ${message}`);
  process.exit(1);
}

const rsds = exe.indexOf(Buffer.from("RSDS"));
if (rsds < 0) fail("the exe has no CodeView entry");
const want = exe.subarray(rsds + 4, rsds + 20).toString("hex");

if (pdb.toString("latin1", 0, 24) !== "Microsoft C/C++ MSF 7.00") fail("not a PDB");
const page = pdb.readUInt32LE(32);
const directoryBytes = pdb.readUInt32LE(44);
const directoryMap = pdb.readUInt32LE(52) * page;
const pages = (bytes) => Math.ceil(bytes / page);
const directory = Buffer.concat(
  Array.from({ length: pages(directoryBytes) }, (_, i) => {
    const at = pdb.readUInt32LE(directoryMap + i * 4) * page;
    return pdb.subarray(at, at + page);
  }),
);
const streams = directory.readUInt32LE(0);
const size = (i) => {
  const bytes = directory.readUInt32LE(4 + i * 4);
  return bytes === 0xffffffff ? 0 : bytes;
};
const info = directory.readUInt32LE(4 + streams * 4 + pages(size(0)) * 4) * page;
const have = pdb.subarray(info + 12, info + 28).toString("hex");
if (want !== have) fail(`the exe wants ${want}, the PDB is ${have}`);
