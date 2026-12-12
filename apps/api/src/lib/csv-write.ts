import Papa from "papaparse";

// A cell that starts with = + - @ TAB or CR is read as a formula by Excel and
// LibreOffice (=HYPERLINK, DDE, remote references), so a hostile input file can
// run something on the machine of whoever opens the output (#5914). Papa's
// escapeFormulae prefixes a single quote, which keeps the viewer from evaluating
// the cell. A plain number (-3, +5, -1.5e3, 12%) is left alone so numeric data
// stays usable: a lone sign followed by digits is not a formula.
const FORMULA_CELL = /^(?![+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?%?$)[=+\-@\t\r]/;

/**
 * Serialise rows to CSV with formula-looking cells neutralised. Every CSV writer
 * that copies untrusted cell text goes through this instead of `Papa.unparse`.
 */
export function unparseCsv(
  data: Parameters<typeof Papa.unparse>[0],
  config: Papa.UnparseConfig = {},
): string {
  return Papa.unparse(data, { ...config, escapeFormulae: FORMULA_CELL });
}
