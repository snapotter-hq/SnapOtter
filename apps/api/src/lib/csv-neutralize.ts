import { readFile, rename, rm, writeFile } from "node:fs/promises";
import Papa from "papaparse";
import { unparseCsv } from "./csv-write.js";

/**
 * Rewrite a CSV another program produced (LibreOffice's spreadsheet export) so
 * formula-looking cells stay text (#6023). LibreOffice writes comma-separated
 * values, so the delimiter is fixed instead of guessed, and the original line
 * ending is kept. The whole file is parsed in memory, the same size class as
 * the converted file the route already buffers.
 */
export async function neutralizeCsvFile(path: string): Promise<void> {
  const text = await readFile(path, "utf8");
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const rows = Papa.parse<string[]>(text, { delimiter: ",", newline, skipEmptyLines: false }).data;
  // The empty tail after a final newline parses as one more row; it isn't data.
  const last = rows[rows.length - 1];
  if (text.endsWith("\n") && last?.length === 1 && last[0] === "") rows.pop();
  const csv = unparseCsv(rows, { delimiter: ",", newline });
  const tmpPath = `${path}.neutralized`;
  try {
    await writeFile(tmpPath, text.endsWith("\n") ? csv + newline : csv);
    await rename(tmpPath, path);
  } catch (err) {
    await rm(tmpPath, { force: true });
    throw err;
  }
}
