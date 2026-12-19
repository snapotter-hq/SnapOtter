import { createWriteStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pdfTablesPy, qpdfPageCount } from "@snapotter/doc-engine";
import { MAX_PAGE_SPEC_LENGTH } from "@snapotter/shared";
import archiver from "archiver";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { sheetsToXlsx, type XlsxSheet } from "../../lib/csv-to-xlsx.js";
import { unparseCsv } from "../../lib/csv-write.js";
import { noTextLayerError } from "../../lib/no-text-layer.js";
import { parsePageSpec } from "../../lib/page-spec.js";
import { InputValidationError } from "../../modality/contract.js";
import { createToolRoute } from "../tool-factory.js";

const PAGE_SPEC = /^$|^[0-9rz][0-9rz, -]*$/i;

export const settingsSchema = z.object({
  /**
   * Detected tables only, or every selected page's text laid out line by line.
   * The second is the fallback for a PDF whose tables carry no ruling lines,
   * where the finder cannot see them.
   */
  mode: z.enum(["tables", "text"]).default("tables"),
  output: z.enum(["xlsx", "csv"]).default("xlsx"),
  /** Blank means every page; otherwise the same spec the page tools accept. */
  pages: z.string().max(MAX_PAGE_SPEC_LENGTH).regex(PAGE_SPEC, "Invalid page range").default(""),
});

const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Excel truncates a cell at 32,767 characters and its writer refuses longer
// ones. A PDF cell that big is a broken layout rather than real data, so the
// text is clipped instead of failing the whole extraction.
const MAX_CELL_CHARS = 32_767;

function clipCell(cell: unknown): string {
  const text = cell == null ? "" : String(cell);
  return text.length > MAX_CELL_CHARS ? text.slice(0, MAX_CELL_CHARS) : text;
}

/** Excel rejects these in a sheet name and caps the whole name at 31 characters. */
function sheetName(name: string): string {
  return name.replace(/[[\]:*?/\\]/g, " ").slice(0, 31);
}

interface Sheet {
  /** Excel tab name, unique within the workbook. */
  name: string;
  /** Archive member name for the CSV output. */
  file: string;
  rows: string[][];
}

/** Name each sheet after where it came from, numbering tables within a page. */
export function nameSheets(
  sheets: readonly { page: number; rows: string[][] }[],
  mode: "tables" | "text",
): Sheet[] {
  const perPage = new Map<number, number>();
  return sheets.map((sheet) => {
    const index = (perPage.get(sheet.page) ?? 0) + 1;
    perPage.set(sheet.page, index);
    const label = mode === "tables" ? `Page ${sheet.page} Table ${index}` : `Page ${sheet.page}`;
    const file =
      mode === "tables" ? `page-${sheet.page}-table-${index}.csv` : `page-${sheet.page}.csv`;
    return { name: sheetName(label), file, rows: sheet.rows.map((row) => row.map(clipCell)) };
  });
}

/** Quote cells so a comma or quote inside one can't shift the columns. */
export function rowsToCsv(rows: string[][]): string {
  return unparseCsv(rows, { newline: "\n" });
}

async function zipCsvs(sheets: readonly Sheet[], scratchDir: string, zipPath: string) {
  const paths: string[] = [];
  for (const sheet of sheets) {
    const path = join(scratchDir, sheet.file);
    await writeFile(path, rowsToCsv(sheet.rows), "utf8");
    paths.push(path);
  }
  await new Promise<void>((resolve, reject) => {
    const output = createWriteStream(zipPath);
    const archive = archiver("zip", { zlib: { level: 5 } });
    output.on("close", () => resolve());
    archive.on("error", reject);
    archive.pipe(output);
    for (let i = 0; i < paths.length; i++) {
      archive.file(paths[i], { name: sheets[i].file });
    }
    void archive.finalize();
  });
}

export function registerPdfToExcel(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "pdf-to-excel",
    settingsSchema,
    process: async () => {
      throw new Error("pdf-to-excel is v2-only");
    },
    processV2: async (ctx) => {
      const settings = settingsSchema.parse(ctx.settings);
      const input = ctx.inputs[0];
      const base = input.filename.replace(/\.[^.]+$/, "");
      const inPath = join(ctx.scratchDir, `in-${input.filename.replace(/[^A-Za-z0-9._-]/g, "_")}`);
      await writeFile(inPath, input.buffer);

      ctx.report(5, "Reading pages");
      const totalPages = await qpdfPageCount(inPath, { signal: ctx.signal });
      // Blank means every page. A bad or out-of-range spec is the user's input
      // and comes back as the 400 the page tools send.
      const pages = [...parsePageSpec(settings.pages.trim() || "1-z", totalPages)].sort(
        (a, b) => a - b,
      );

      ctx.report(15, settings.mode === "tables" ? "Finding tables" : "Reading text");
      const { sheets, stats } = await pdfTablesPy(
        inPath,
        join(ctx.scratchDir, "tables.json"),
        settings.mode,
        pages,
        { signal: ctx.signal },
      );

      if (sheets.length === 0) {
        // Nothing readable at all is a scan, and the web app turns that code
        // into an OCR button instead of a dead end (#1164). A PDF with text but
        // no ruled tables is a different problem: the finder simply can't see
        // them, so point at the mode that still gives the user something.
        if (stats.textPages === 0) throw noTextLayerError({ unreadablePages: 0 });
        throw new InputValidationError(
          "No tables were found on the selected pages. This PDF may draw its tables without ruling lines, or they may be images. Try the full text mode, or run PDF OCR first if the pages are scanned.",
          422,
        );
      }

      const named = nameSheets(sheets, settings.mode);
      const resultPayload: Record<string, unknown> = {
        sheets: named.length,
        pages: stats.pages,
        ...(settings.mode === "tables" ? { tables: stats.tables } : {}),
        // A mixed document keeps its text pages and skips the scans; say how
        // many, so the missing pages aren't silent (#1067).
        ...(stats.scannedPages > 0
          ? { scannedPages: { count: stats.scannedPages, total: stats.pages } }
          : {}),
      };

      if (settings.output === "csv" && named.length > 1) {
        ctx.report(85, "Writing CSV files");
        const zipPath = join(ctx.scratchDir, `${base}_csv.zip`);
        await zipCsvs(named, ctx.scratchDir, zipPath);
        // A CSV holds one table, so several sheets become one file each in a
        // ZIP, the same shape split-csv returns.
        return {
          scratchPath: zipPath,
          filename: `${base}_csv.zip`,
          contentType: "application/zip",
          resultPayload,
        };
      }

      ctx.report(85, settings.output === "xlsx" ? "Writing workbook" : "Writing CSV");
      if (settings.output === "csv") {
        return {
          buffer: Buffer.from(rowsToCsv(named[0].rows), "utf8"),
          filename: `${base}.csv`,
          contentType: "text/csv; charset=utf-8",
          resultPayload,
        };
      }
      const xlsxSheets: XlsxSheet[] = named.map((sheet) => ({
        name: sheet.name,
        rows: sheet.rows,
      }));
      return {
        buffer: await sheetsToXlsx(xlsxSheets),
        filename: `${base}.xlsx`,
        contentType: XLSX_CONTENT_TYPE,
        resultPayload,
      };
    },
  });
}
