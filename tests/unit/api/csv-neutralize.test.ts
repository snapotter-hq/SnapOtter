import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { neutralizeCsvFile } from "../../../apps/api/src/lib/csv-neutralize.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "csv-neutralize-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function run(input: string): Promise<string> {
  const path = join(dir, "in.csv");
  await writeFile(path, input);
  await neutralizeCsvFile(path);
  return readFile(path, "utf8");
}

describe("neutralizeCsvFile", () => {
  it("prefixes a quote to formula-looking cells and keeps numbers (#6023)", async () => {
    expect(await run("=1+1,-3,@SUM(A1),+cmd,ok\n")).toBe(`"'=1+1",-3,"'@SUM(A1)","'+cmd",ok\n`);
  });

  it("leaves a file without sigil cells byte for byte alone", async () => {
    const csv = 'a,b\n1,"x,y"\n"he said ""hi""","line\nbreak"\n,\n';
    expect(await run(csv)).toBe(csv);
  });

  it("keeps CRLF line endings and a missing final newline", async () => {
    expect(await run("a,b\r\n=x,2")).toBe(`a,b\r\n"'=x",2`);
  });

  it("keeps blank rows of a one-column sheet", async () => {
    expect(await run("a\n\nb\n")).toBe("a\n\nb\n");
  });

  it("does not re-escape a cell that already starts with a quote", async () => {
    expect(await run("'=1+1,2\n")).toBe("'=1+1,2\n");
  });
});
