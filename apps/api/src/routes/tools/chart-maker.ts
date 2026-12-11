import { isToolInputError, ToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import Papa from "papaparse";
import sharp from "sharp";
import { z } from "zod";
import { env } from "../../config.js";
import { withImageEncodeContextV2 } from "../../lib/image-error.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  kind: z.enum(["bar", "line", "pie"]).default("bar"),
  title: z.string().max(120).optional(),
  width: z.number().int().min(320).max(2048).default(960),
  height: z.number().int().min(240).max(1536).default(540),
});

const PALETTE = [
  "#4e79a7",
  "#f28e2b",
  "#e15759",
  "#76b7b2",
  "#59a14f",
  "#edc948",
  "#b07aa1",
  "#ff9da7",
  "#9c755f",
  "#bab0ac",
];

/** XML-escape user-supplied text before embedding in SVG. */
function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

interface DataPoint {
  label: string;
  value: number;
}

/**
 * A grid of raw cells plus, when the source had them, the column names.
 * CSV builds one from the parsed rows and JSON from the object keys, so both
 * go through the same column detection below.
 */
interface Table {
  /** Column names, used to name columns back to the user in errors. */
  header?: string[];
  rows: string[][];
}

const JSON_SHAPES =
  'Chart Maker reads JSON as an array of objects ([{"label": "Q1", "value": 12}]), ' +
  'an object of name to number ({"Q1": 12}), or an array wrapped in a single ' +
  'property ({"data": [...]}).';

/**
 * Every data problem shares one code, so the web app shows one translated
 * reason; the English message keeps the specifics for API callers (#4727).
 */
function chartDataError(message: string): ToolInputError {
  return new ToolInputError(message, { code: "CHART_DATA_INVALID" });
}

/**
 * Refuse a chart over MAX_CHART_DATA_POINTS (#4383). 100 is the readability
 * default; the point cap is a runtime limit, so an operator raises it for
 * their own server, and 0 lifts it. The message names the setting because a
 * caller with a 1.1M-row export cannot guess where the ceiling came from.
 */
export function assertChartPointCount(count: number): void {
  const limit = env.MAX_CHART_DATA_POINTS;
  if (limit <= 0 || count <= limit) return;
  throw chartDataError(
    `Too many data points (${limit} limit; set MAX_CHART_DATA_POINTS, 0 for unlimited)`,
  );
}

/** A column carries the values only if MORE than half its rows hold a number. */
const NUMERIC_MAJORITY = 0.5;

/**
 * Error messages wider than friendlyError's 280-character limit collapse to a
 * generic "Processing failed", which would throw away the column names that
 * are the point of this message. Stay well under it.
 */
function noNumericColumnMessage(header: string[] | undefined, width: number): string {
  const lead = "Chart Maker needs a numeric column to plot, and ";
  const named = header?.map((name) => name.trim().slice(0, 24)).filter((name) => name !== "");
  if (named?.length) {
    const shown = named.slice(0, 6);
    const rest = named.length - shown.length;
    const names = shown.join(", ") + (rest > 0 ? `, and ${rest} more` : "");
    const message = `${lead}none of these have numbers: ${names}.`;
    if (message.length <= 260) return message;
  }
  return `${lead}none of the ${width} columns in this file have numbers.`;
}

type Decimal = "." | ",";

const CURRENCY_SYMBOLS = "$€£¥₹₩₽₺฿₫₪₴₦";
/**
 * A number the way a spreadsheet displays it: optional "(" or sign, optional
 * currency symbol ("$", "R$", "US$"), digits with grouping, optional trailing
 * "%" or currency symbol, optional ")". The digits group is only a candidate;
 * readGrouped decides whether its separators make sense.
 */
const DECORATED = new RegExp(
  `^(\\()?\\s*([-+−])?\\s*(?:[A-Z]{0,2}[${CURRENCY_SYMBOLS}])?\\s*([-+−])?\\s*` +
    `([.,]?\\d(?:[\\d.,\\s']*\\d)?[.,]?)\\s*(?:%|[${CURRENCY_SYMBOLS}])?\\s*(\\))?$`,
);
const MAX_CELL_LENGTH = 64;
/** Spreadsheet exports write 1E+05; keep reading it the way Number() does. */
const SCIENTIFIC = /^[+-]?(?:\d+\.?\d*|\.\d+)[eE][+-]?\d+$/;
/** A space or apostrophe between digit groups ("1 200", "1'200") only ever groups thousands. */
const SPACE_GROUP = /(?<=(?<!\d)\d{1,3})[\s'](?=\d{3}(?!\d))/g;
const GROUPED_DOT_DECIMAL = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?$|^\.\d+$/;
const GROUPED_COMMA_DECIMAL = /^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d*)?$|^,\d+$/;
const YEAR_HEADER = /^(?:19\d{2}|20\d{2}|2100)$/;
const MISSING_VALUE_CELL =
  /^(?:n\/a|n\.a\.|nan|#n\/a|#value!|#ref!|#div\/0!|#name\?|#num!|#null!|[-–\u2014]+)$/i;
const MONTH_NAMES =
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi;
const WEEKDAY_NAMES =
  /\b(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/gi;

function isMinus(sign: string | undefined): boolean {
  return sign === "-" || sign === "−";
}

/** Strip the decoration off a cell, leaving digits and "." / "," separators. */
function undecorate(text: string): { core: string; negative: boolean } | null {
  // The pattern has adjacent optional whitespace runs, so a long run of spaces
  // that then fails to match backtracks quadratically. No displayed number is
  // this long, and Number() was linear.
  if (text.length > MAX_CELL_LENGTH) return null;
  const match = DECORATED.exec(text);
  if (!match) return null;
  const [, open, sign, signAfterSymbol, digits, close] = match;
  if (Boolean(open) !== Boolean(close)) return null;
  if (sign && signAfterSymbol) return null;
  return {
    core: digits.replace(SPACE_GROUP, ""),
    negative: Boolean(open) || isMinus(sign) || isMinus(signAfterSymbol),
  };
}

/**
 * Which separator is the decimal point, when this one cell says so on its own.
 * "1,234.5" and "1.234,5" do (the later one is the point), as do repeated
 * separators ("1,200,300") and anything that is not three digits after a lone
 * separator. "1,200" and "4.400" do not: they read both ways.
 */
function decimalEvidence(core: string): Decimal | null {
  const dots = core.split(".").length - 1;
  const commas = core.split(",").length - 1;
  if (dots > 0 && commas > 0) return core.lastIndexOf(".") > core.lastIndexOf(",") ? "." : ",";
  if (dots === 0 && commas === 0) return null;
  const sep: Decimal = dots > 0 ? "." : ",";
  if (dots + commas > 1) return sep === "." ? "," : ".";
  const [whole, fraction] = core.split(sep);
  const reads = fraction.length === 3 && whole.length >= 1 && whole.length <= 3 && whole !== "0";
  return reads ? null : sep;
}

/**
 * One reading of the separators for a whole column. The file carries no
 * locale, so deciding cell by cell would read "4.400" two ways in one column.
 * Cells that settle the question vote; a column with no such cell ("1,200",
 * "2,400") reads the en-US way, which is also what Number() always did.
 */
function columnDecimal(cells: unknown[]): Decimal {
  let dots = 0;
  let commas = 0;
  for (const cell of cells) {
    if (typeof cell !== "string") continue;
    const parts = undecorate(cell.trim());
    if (!parts) continue;
    const evidence = decimalEvidence(parts.core);
    if (evidence === ".") dots += 1;
    else if (evidence === ",") commas += 1;
  }
  return commas > dots ? "," : ".";
}

function readGrouped(core: string, decimal: Decimal): number | null {
  const grammar = decimal === "." ? GROUPED_DOT_DECIMAL : GROUPED_COMMA_DECIMAL;
  if (!grammar.test(core)) return null;
  const thousands = decimal === "." ? "," : ".";
  return Number(core.replaceAll(thousands, "").replace(decimal, "."));
}

/**
 * Read one cell as a chart value, or null when it holds no number.
 *
 * Numbers written the way a spreadsheet shows them are numbers: "1,200",
 * "$40", "85%", "(500)". `decimal` is the column's separator convention from
 * columnDecimal; a lone cell has no column to ask and defaults to ".".
 *
 * The null cases carry the weight here. Number("") and Number(" ") are both 0,
 * so without the blank guard an empty column would win the vote below and
 * render a chart of zeros. Number("Infinity") is Infinity, which renders as a
 * degenerate SVG that Sharp drops on the floor. Number("0x1F") is 31, which no
 * spreadsheet writes: only the grammar above gets through.
 */
function numericCell(cell: unknown, decimal: Decimal = "."): number | null {
  if (typeof cell === "number") return Number.isFinite(cell) ? cell : null;
  if (typeof cell !== "string") return null;
  const trimmed = cell.trim();
  if (trimmed === "") return null;
  if (SCIENTIFIC.test(trimmed)) {
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const parts = undecorate(trimmed);
  if (!parts) return null;
  const parsed = readGrouped(parts.core, decimal);
  if (parsed === null || !Number.isFinite(parsed)) return null;
  return parts.negative ? -parsed : parsed;
}

function toCell(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

/**
 * Rows a parse dropped because their value cell held text that isn't a number
 * (#2060). Blank cells don't count: spreadsheet exports trail them, and a
 * blank was never a value.
 */
export interface SkippedRows {
  unreadable: number;
}

/**
 * Work out which column holds the labels and which holds the numbers, then
 * read the points off.
 *
 * Spreadsheets put dimensions on the left and measures on the right, so the
 * value is the RIGHTMOST column that parses as a number in most rows and the
 * label is the LEFTMOST column that does not. Rightmost beats leftmost for the
 * value because a leading "id" or "year" column is numeric but is never the
 * measure anyone wants plotted. The tradeoff runs the other way for a file
 * ending in a numeric column nobody wants charted (name,score,year); that one
 * is genuinely ambiguous, and picking left would break the far more common
 * leading-id shape instead.
 */

interface ColumnLayout {
  decimals: Decimal[];
  labelCol: number;
  valueCol: number;
  width: number;
}

function detectColumns(rows: string[][], headerWidth = 0): ColumnLayout {
  // Counted in a loop, not Math.max(...spread): the row cap is applied after
  // parsing, so a large CSV reaches here and would blow the argument limit.
  let width = headerWidth;
  for (const row of rows) {
    if (row.length > width) width = row.length;
  }

  const decimals: Decimal[] = [];
  const numericShare: number[] = [];
  const hasNegative: boolean[] = [];
  for (let col = 0; col < width; col++) {
    const decimal = columnDecimal(rows.map((row) => row[col]));
    decimals.push(decimal);
    let numeric = 0;
    let negative = false;
    for (const row of rows) {
      const cell = numericCell(row[col], decimal);
      if (cell === null) continue;
      numeric += 1;
      if (cell < 0) negative = true;
    }
    numericShare.push(rows.length > 0 ? numeric / rows.length : 0);
    hasNegative.push(negative);
  }

  // Skip past a rightmost column that holds negatives: the renderers cannot
  // draw a negative bar or arc, so a growth or delta column on the right is
  // not a chartable column. Keep it as the fallback so a file whose only
  // numbers are negative still gets the specific message further down rather
  // than "no numeric column".
  let valueCol = -1;
  let negativeCol = -1;
  for (let col = width - 1; col >= 0; col--) {
    if (numericShare[col] <= NUMERIC_MAJORITY) continue;
    if (negativeCol < 0) negativeCol = col;
    if (!hasNegative[col]) {
      valueCol = col;
      break;
    }
  }
  if (valueCol < 0) valueCol = negativeCol;

  let labelCol = -1;
  for (let col = 0; col < width; col++) {
    if (col !== valueCol && numericShare[col] <= NUMERIC_MAJORITY) {
      labelCol = col;
      break;
    }
  }
  // Every other column is numeric too (a year/sales pair, say). Fall back to
  // the leftmost column that is not the value, and to row numbers when the
  // file has only the one column.
  if (labelCol < 0 && width > 1) labelCol = valueCol === 0 ? 1 : 0;

  return { decimals, labelCol, valueCol, width };
}

function tableToPoints({ header, rows }: Table, skipped?: SkippedRows): DataPoint[] {
  if (rows.length === 0) return [];

  const { decimals, labelCol, valueCol, width } = detectColumns(rows, header?.length ?? 0);
  if (valueCol < 0) throw chartDataError(noNumericColumnMessage(header, width));

  const points: DataPoint[] = [];
  for (const row of rows) {
    // A row with no number in the value column is not a data row. Blank cells
    // are the common case.
    const value = numericCell(row[valueCol], decimals[valueCol]);
    if (value === null) {
      if (skipped && toCell(row[valueCol]).trim() !== "") skipped.unreadable += 1;
      continue;
    }
    points.push({
      label: labelCol < 0 ? String(points.length + 1) : toCell(row[labelCol]).trim(),
      value,
    });
  }
  return points;
}

function labelShape(cell: string): string | null {
  const trimmed = cell.trim();
  if (trimmed === "") return null;
  const shaped = trimmed
    .toLowerCase()
    .replace(MONTH_NAMES, "\0month")
    .replace(WEEKDAY_NAMES, "\0weekday")
    .replace(/\d+/g, "\0num");
  return shaped.includes("\0") ? shaped : null;
}

/**
 * The first row is a header when nothing in it is a number (and it does not
 * look like a data row whose value cell is unreadable, #2260), or when a
 * leading label column (named or left blank in the top-left corner) is
 * followed by at least two bare four-digit year columns (`region,2023,2024,2025`,
 * #1199). Requiring two year columns keeps a headerless two-column row whose
 * value happens to fall in 1900..2100 (`EMEA,2025`) from being eaten as the
 * header.
 */
function isHeaderRow(rows: string[][]): boolean {
  if (rows.length <= 1) return false;
  const row = rows[0];
  const all = detectColumns(rows);
  if (row.every((cell, col) => numericCell(cell, all.decimals[col]) === null)) {
    const rest = rows.slice(1);
    const { labelCol, valueCol } = detectColumns(rest, row.length);
    if (valueCol < 0 || all.valueCol !== valueCol) return true;
    if (MISSING_VALUE_CELL.test(toCell(row[valueCol]).trim())) return false;
    if (labelCol < 0) return true;
    const firstShape = labelShape(toCell(row[labelCol]));
    if (firstShape === null) return true;
    let matching = 0;
    for (const r of rest) {
      if (labelShape(toCell(r[labelCol])) === firstShape) matching += 1;
    }
    return matching <= rest.length * NUMERIC_MAJORITY;
  }
  if (row.length < 3 || numericCell(row[0], all.decimals[0]) !== null) return false;
  let years = 0;
  for (let col = 0; col < row.length; col++) {
    const cell = row[col];
    if (numericCell(cell, all.decimals[col]) === null) continue;
    if (!YEAR_HEADER.test(cell.trim())) return false;
    years += 1;
  }
  return years >= 2;
}

function prefersSemicolon(
  text: string,
  parsed: Papa.ParseResult<string[]>,
): Papa.ParseResult<string[]> | null {
  if (parsed.meta.delimiter !== ",") return null;
  if (!parsed.data.some((row) => row.some((cell) => cell.includes(";")))) return null;
  const initialHasHeader = isHeaderRow(parsed.data);
  const initialDataRows = initialHasHeader ? parsed.data.slice(1) : parsed.data;
  const initialLayout = detectColumns(
    initialDataRows,
    initialHasHeader ? parsed.data[0].length : 0,
  );
  const initialLabelHasSemicolon =
    initialLayout.labelCol >= 0 &&
    initialDataRows.some((row) => toCell(row[initialLayout.labelCol]).includes(";"));
  if (initialLayout.valueCol >= 0 && !initialLabelHasSemicolon) return null;

  const semi = Papa.parse<string[]>(text, {
    delimiter: ";",
    header: false,
    skipEmptyLines: "greedy",
  });
  if (semi.errors.length > 0) return null;
  const hasHeader = isHeaderRow(semi.data);
  const dataRows = hasHeader ? semi.data.slice(1) : semi.data;
  const { decimals, labelCol, valueCol, width } = detectColumns(
    dataRows,
    hasHeader ? semi.data[0].length : 0,
  );
  if (width <= 1 || valueCol < 0 || !semi.data.every((row) => row.length === width)) return null;
  if (decimals[valueCol] !== "," && !dataRows.some((row) => toCell(row[valueCol]).includes(","))) {
    return null;
  }
  if (labelCol >= 0 && dataRows.some((row) => toCell(row[labelCol]).includes(";"))) return null;
  return semi;
}

function parseCsv(text: string): Table {
  // "greedy" also drops rows of bare commas, which every spreadsheet export
  // trails. Plain `true` keeps them as [""] cells that drag the numeric vote
  // below the majority and rejected the file.
  const initial = Papa.parse<string[]>(text, { header: false, skipEmptyLines: "greedy" });
  const parsed = prefersSemicolon(text, initial) ?? initial;
  const rows = parsed.data;

  // A one-column CSV always reports UndetectableDelimiter and Papa hands back
  // the rows anyway, so treating that as fatal rejected single-column files
  // outright. Forgive it only when the parse really did yield one column:
  // the same code fires when detection failed and the comma fallback split
  // the data, and "sales / 1,200 / 2,400" must stay an error rather than
  // become a chart of 200 and 400.
  const singleColumn = rows.every((row) => row.length === 1);
  const fatal = parsed.errors.filter(
    (err) => !(err.code === "UndetectableDelimiter" && singleColumn),
  );
  if (fatal.length > 0) {
    throw chartDataError(`CSV parse failed: ${fatal[0].message}`);
  }
  const hasHeader = isHeaderRow(rows);
  return hasHeader ? { header: rows[0], rows: rows.slice(1) } : { rows };
}

function pointsFromJsonArray(items: unknown[], skipped?: SkippedRows): DataPoint[] {
  if (items.length === 0) return [];

  const objects = items.filter(
    (item): item is Record<string, unknown> =>
      typeof item === "object" && item !== null && !Array.isArray(item),
  );
  if (objects.length !== items.length) throw chartDataError(JSON_SHAPES);

  // An explicit {label, value} shape wins: the file named its fields, so don't
  // second-guess it by sniffing the other keys.
  if (objects.every((item) => Object.hasOwn(item, "value"))) {
    return objects.map((item) => {
      const value = numericCell(item.value);
      if (value === null) {
        // Sliced: the value can be an arbitrarily large nested object, and a
        // message over 280 characters collapses to a generic one.
        const shown = JSON.stringify(item.value) ?? "undefined";
        throw chartDataError(
          `Chart Maker needs every "value" to be a number, and ${shown.slice(0, 60)} is not.`,
        );
      }
      return { label: toCell(Object.hasOwn(item, "label") ? item.label : undefined).trim(), value };
    });
  }

  // Union of every object's keys, not just the first one's: records that omit
  // an optional field would otherwise read as blank and be dropped.
  const keys = [...new Set(objects.flatMap((item) => Object.keys(item)))];
  if (keys.length === 0) throw chartDataError(JSON_SHAPES);
  return tableToPoints(
    {
      header: keys,
      rows: objects.map((item) =>
        keys.map((key) => toCell(Object.hasOwn(item, key) ? item[key] : undefined)),
      ),
    },
    skipped,
  );
}

function isNumericEntry(entry: { label: string; value: number | null }): entry is DataPoint {
  return entry.value !== null;
}

function pointsFromJson(raw: unknown, skipped?: SkippedRows): DataPoint[] {
  if (Array.isArray(raw)) return pointsFromJsonArray(raw, skipped);
  if (typeof raw !== "object" || raw === null) throw chartDataError(JSON_SHAPES);

  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0) throw chartDataError(JSON_SHAPES);

  const flat = entries.map(([label, value]) => ({ label, value: numericCell(value) }));
  if (flat.every(isNumericEntry)) return flat;

  // Exports wrap their rows: {"data": [...]}, {"results": [...]}, and friends.
  const wrapped = entries.filter(([, value]) => Array.isArray(value));
  if (wrapped.length === 1) return pointsFromJsonArray(wrapped[0][1] as unknown[], skipped);

  throw chartDataError(JSON_SHAPES);
}

export function parseInput(buf: Buffer, skipped?: SkippedRows): DataPoint[] {
  // Strip a UTF-8 BOM. JS counts U+FEFF as whitespace so the sniff below still
  // matches, but JSON.parse rejects it, which killed every BOM'd export.
  // Papa strips it from CSV on its own.
  const text = buf.toString("utf8").replace(/^﻿/, "");

  // Sniff the content instead of trusting the extension. Dispatching on the
  // filename sent every .json file holding CSV, and the reverse, into the
  // wrong parser, where it died on a syntax error about the wrong format.
  if (/^\s*[[{]/.test(text)) {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      throw chartDataError(
        `This file starts like JSON but does not parse: ${err instanceof Error ? err.message : "invalid JSON"}`,
      );
    }
    return pointsFromJson(raw, skipped);
  }

  return tableToPoints(parseCsv(text), skipped);
}

/** Largest plotted value, floored at 1 so an all-zero chart still has a scale. */
export function maxPointValue(data: DataPoint[]): number {
  // Counted in a loop, not Math.max(...data.map(...)): MAX_CHART_DATA_POINTS
  // lets a data set past V8's spread argument limit into this function.
  let max = 1;
  for (const point of data) {
    if (point.value > max) max = point.value;
  }
  return max;
}

function renderBarSvg(data: DataPoint[], w: number, h: number, title: string | undefined): string {
  const margin = { top: title ? 40 : 20, right: 20, bottom: 60, left: 50 };
  const plotW = w - margin.left - margin.right;
  const plotH = h - margin.top - margin.bottom;
  const maxVal = maxPointValue(data);
  const barW = plotW / data.length;
  const rotateLabels = data.length > 8;

  let bars = "";
  let labels = "";
  for (let i = 0; i < data.length; i++) {
    const barH = (data[i].value / maxVal) * plotH;
    const x = margin.left + i * barW + barW * 0.1;
    const y = margin.top + plotH - barH;
    const bw = barW * 0.8;
    bars += `<rect x="${x}" y="${y}" width="${bw}" height="${barH}" fill="${PALETTE[i % PALETTE.length]}"/>`;
    const lx = margin.left + i * barW + barW / 2;
    const ly = margin.top + plotH + 14;
    if (rotateLabels) {
      labels += `<text x="${lx}" y="${ly}" text-anchor="end" font-size="10" font-family="sans-serif" transform="rotate(-45,${lx},${ly})">${escapeXml(data[i].label)}</text>`;
    } else {
      labels += `<text x="${lx}" y="${ly}" text-anchor="middle" font-size="10" font-family="sans-serif">${escapeXml(data[i].label)}</text>`;
    }
  }

  // Axis line
  const axisLine = `<line x1="${margin.left}" y1="${margin.top + plotH}" x2="${margin.left + plotW}" y2="${margin.top + plotH}" stroke="#333" stroke-width="1"/>`;

  const titleSvg = title
    ? `<text x="${w / 2}" y="24" text-anchor="middle" font-size="14" font-weight="bold" font-family="sans-serif">${escapeXml(title)}</text>`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="white"/>${titleSvg}${axisLine}${bars}${labels}</svg>`;
}

function renderLineSvg(data: DataPoint[], w: number, h: number, title: string | undefined): string {
  const margin = { top: title ? 40 : 20, right: 20, bottom: 60, left: 50 };
  const plotW = w - margin.left - margin.right;
  const plotH = h - margin.top - margin.bottom;
  const maxVal = maxPointValue(data);

  const points: string[] = [];
  let dots = "";
  let labels = "";
  const rotateLabels = data.length > 8;

  for (let i = 0; i < data.length; i++) {
    const x = margin.left + (i / Math.max(data.length - 1, 1)) * plotW;
    const y = margin.top + plotH - (data[i].value / maxVal) * plotH;
    points.push(`${x},${y}`);
    dots += `<circle cx="${x}" cy="${y}" r="3" fill="${PALETTE[0]}"/>`;

    const ly = margin.top + plotH + 14;
    if (rotateLabels) {
      labels += `<text x="${x}" y="${ly}" text-anchor="end" font-size="10" font-family="sans-serif" transform="rotate(-45,${x},${ly})">${escapeXml(data[i].label)}</text>`;
    } else {
      labels += `<text x="${x}" y="${ly}" text-anchor="middle" font-size="10" font-family="sans-serif">${escapeXml(data[i].label)}</text>`;
    }
  }

  const polyline = `<polyline points="${points.join(" ")}" fill="none" stroke="${PALETTE[0]}" stroke-width="2"/>`;
  const axisLine = `<line x1="${margin.left}" y1="${margin.top + plotH}" x2="${margin.left + plotW}" y2="${margin.top + plotH}" stroke="#333" stroke-width="1"/>`;

  const titleSvg = title
    ? `<text x="${w / 2}" y="24" text-anchor="middle" font-size="14" font-weight="bold" font-family="sans-serif">${escapeXml(title)}</text>`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="white"/>${titleSvg}${axisLine}${polyline}${dots}${labels}</svg>`;
}

function renderPieSvg(data: DataPoint[], w: number, h: number, title: string | undefined): string {
  const cx = w / 2 - 60;
  const cy = h / 2 + (title ? 10 : 0);
  const r = Math.min(cx, cy) - 30;
  const total = data.reduce((s, d) => s + d.value, 0) || 1;

  let angle = -Math.PI / 2;
  let slices = "";
  let legend = "";
  const legendX = cx + r + 30;

  for (let i = 0; i < data.length; i++) {
    const fraction = data[i].value / total;
    const endAngle = angle + fraction * Math.PI * 2;

    const x1 = cx + r * Math.cos(angle);
    const y1 = cy + r * Math.sin(angle);
    const x2 = cx + r * Math.cos(endAngle);
    const y2 = cy + r * Math.sin(endAngle);
    const largeArc = fraction > 0.5 ? 1 : 0;

    slices += `<path d="M${cx},${cy} L${x1},${y1} A${r},${r} 0 ${largeArc} 1 ${x2},${y2} Z" fill="${PALETTE[i % PALETTE.length]}"/>`;

    const ly = 40 + i * 18;
    legend += `<rect x="${legendX}" y="${ly - 8}" width="10" height="10" fill="${PALETTE[i % PALETTE.length]}"/>`;
    legend += `<text x="${legendX + 14}" y="${ly}" font-size="10" font-family="sans-serif">${escapeXml(data[i].label)}</text>`;

    angle = endAngle;
  }

  const titleSvg = title
    ? `<text x="${w / 2}" y="24" text-anchor="middle" font-size="14" font-weight="bold" font-family="sans-serif">${escapeXml(title)}</text>`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="white"/>${titleSvg}${slices}${legend}</svg>`;
}

export function registerChartMaker(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "chart-maker",
    settingsSchema,
    process: async () => {
      throw new Error("chart-maker is v2-only");
    },
    processV2: withImageEncodeContextV2<z.infer<typeof settingsSchema>>(
      "Chart rendering failed",
      (s) => s?.kind ?? "bar",
      async (ctx) => {
        const settings = settingsSchema.parse(ctx.settings);
        const input = ctx.inputs[0];
        const base = input.filename.replace(/\.[^.]+$/, "");

        let data: DataPoint[];
        const skipped: SkippedRows = { unreadable: 0 };
        try {
          data = parseInput(input.buffer, skipped);
        } catch (err) {
          // Every throw inside parseInput is already a ToolInputError. Blanket
          // rewrapping anything else as one told the user their file was at
          // fault and, because worker.ts skips logger.error for input errors,
          // kept our own bugs out of Sentry entirely.
          if (isToolInputError(err)) throw err;
          if (err instanceof RangeError) {
            throw chartDataError("This file is too large for Chart Maker to read as text.");
          }
          throw err;
        }

        if (data.length === 0) {
          throw chartDataError("No data points found in input");
        }
        assertChartPointCount(data.length);

        // Every parse path above returns finite numbers or throws, so there is
        // no NaN left to screen for here.
        // Negative values render as invalid/degenerate SVG (negative bar heights,
        // backward pie arcs that Sharp silently drops); reject with a clear message.
        if (data.some((point) => point.value < 0)) {
          throw chartDataError("Chart values must be zero or greater");
        }

        let svg: string;
        switch (settings.kind) {
          case "bar":
            svg = renderBarSvg(data, settings.width, settings.height, settings.title);
            break;
          case "line":
            svg = renderLineSvg(data, settings.width, settings.height, settings.title);
            break;
          case "pie":
            svg = renderPieSvg(data, settings.width, settings.height, settings.title);
            break;
        }

        const pngBuffer = await sharp(Buffer.from(svg)).png().toBuffer();

        return {
          buffer: pngBuffer,
          filename: `${base}_chart.png`,
          contentType: "image/png",
          // Say how many rows were left out, so a chart missing rows doesn't
          // look complete (#2060).
          resultPayload:
            skipped.unreadable > 0
              ? { chartRows: { charted: data.length, skipped: skipped.unreadable } }
              : undefined,
        };
      },
    ),
  });
}
