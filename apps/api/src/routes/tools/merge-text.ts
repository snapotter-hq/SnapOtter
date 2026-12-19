import { extname, posix } from "node:path";
import type { FastifyInstance } from "fastify";
import type PostalMimeClass from "postal-mime";
import type { Address, Email, Mailbox } from "postal-mime";
import { z } from "zod";
import { InputValidationError } from "../../modality/contract.js";
import { createToolRoute } from "../tool-factory.js";

export const MERGE_TEXT_SEPARATORS = ["blank-line", "rule", "filename-heading"] as const;
export type MergeTextSeparator = (typeof MERGE_TEXT_SEPARATORS)[number];

const settingsSchema = z.object({
  separator: z.enum(MERGE_TEXT_SEPARATORS).default("blank-line"),
});

// No ".csv" entry: joining CSVs as text repeats each header row, so the result
// is not a valid table and must not be served as text/csv. merge-csvs does that.
const OUTPUT_TYPES: Record<string, { ext: string; contentType: string }> = {
  ".md": { ext: ".md", contentType: "text/markdown" },
  ".markdown": { ext: ".md", contentType: "text/markdown" },
  ".log": { ext: ".log", contentType: "text/plain" },
  ".txt": { ext: ".txt", contentType: "text/plain" },
};
const PLAIN_TEXT = OUTPUT_TYPES[".txt"];

const utf8 = new TextDecoder("utf-8", { fatal: true });

interface TextInput {
  filename: string;
  buffer: Buffer;
}

function decodeText(input: TextInput): string {
  // A NUL byte is valid UTF-8 but never appears in a text file; it is the
  // cheapest tell for an image or archive renamed to .txt.
  if (input.buffer.includes(0)) {
    throw new InputValidationError(`${input.filename} is not a text file`);
  }
  let text: string;
  try {
    text = utf8.decode(input.buffer);
  } catch {
    throw new InputValidationError(`${input.filename} is not valid UTF-8 text`);
  }
  // TextDecoder drops a leading BOM by default. trimEnd, not /\s+$/: that
  // regex goes quadratic on a long whitespace run followed by text.
  return text.trimEnd();
}

const HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  hellip: "…",
  laquo: "«",
  ldquo: "“",
  lsquo: "‘",
  lt: "<",
  mdash: "\u2014",
  nbsp: " ",
  ndash: "\u2013",
  quot: '"',
  raquo: "»",
  rdquo: "”",
  rsquo: "’",
};

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const hex = entity[1].toLowerCase() === "x";
      const codePoint = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(codePoint) && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : match;
    }
    return HTML_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

/**
 * Minimal HTML-to-text for messages that carry no text/plain part. postal-mime
 * already decodes the MIME structure; this only turns the HTML alternative into
 * something readable, so it deliberately handles block tags and entities rather
 * than pretending to be a browser.
 */
function htmlToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\b[^>]*>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table)\b[^>]*>/gi, "\n")
      .replace(/<li\b[^>]*>/gi, "\n* ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// A display name or attachment filename is sender-controlled and may carry
// line breaks; keep one header on one line so it cannot forge another.
function oneLine(value: string): string {
  return value.replace(/\p{Cc}+/gu, " ").trim();
}

function formatMailbox(mailbox: Mailbox): string {
  const name = oneLine(mailbox.name);
  const address = oneLine(mailbox.address);
  if (name && address) return `${name} <${address}>`;
  return address || name;
}

function formatAddress(address: Address | undefined): string {
  if (!address) return "";
  if (address.group) {
    const name = oneLine(address.name);
    const members = address.group.map(formatMailbox).filter(Boolean).join(", ");
    return name ? `${name}: ${members}` : members;
  }
  return formatMailbox(address);
}

/**
 * Flatten an RFC 5322 message into the header block the tool shows before the
 * body. postal-mime picks the text/plain representation and decodes transfer
 * encodings and charsets; when the message only has an HTML part, htmlToText
 * turns it into readable text. Headers appear only when the message carries
 * them, so a bare message is just its body.
 */
let postalMimePromise: Promise<typeof PostalMimeClass> | null = null;

function loadPostalMime(): Promise<typeof PostalMimeClass> {
  if (!postalMimePromise) {
    postalMimePromise = import("postal-mime")
      .then((mod) => ("default" in mod ? mod.default : mod))
      .catch((err) => {
        postalMimePromise = null;
        throw err;
      });
  }
  return postalMimePromise;
}

async function decodeEmail(input: TextInput): Promise<string> {
  const PostalMime = await loadPostalMime();
  let email: Email;
  try {
    email = await PostalMime.parse(input.buffer);
  } catch {
    throw new InputValidationError(`${input.filename} is not a valid .eml message`);
  }
  const header: string[] = [];
  const from = formatAddress(email.from);
  if (from) header.push(`From: ${from}`);
  const to = (email.to ?? []).map(formatAddress).filter(Boolean).join(", ");
  if (to) header.push(`To: ${to}`);
  if (email.date) header.push(`Date: ${oneLine(email.date)}`);
  if (email.subject) header.push(`Subject: ${oneLine(email.subject)}`);
  const attachments = email.attachments
    .map((attachment) => oneLine(attachment.filename || attachment.mimeType))
    .filter(Boolean);
  if (attachments.length > 0) header.push(`Attachments: ${attachments.join(", ")}`);
  const body = (
    email.text?.trim() ? email.text : email.html ? htmlToText(email.html) : ""
  ).trimEnd();
  return header.length > 0 ? `${header.join("\n")}\n\n${body}` : body;
}

async function decodeInput(input: TextInput): Promise<string> {
  return extname(input.filename).toLowerCase() === ".eml" ? decodeEmail(input) : decodeText(input);
}

function outputType(inputs: TextInput[]) {
  const types = inputs.map((i) => OUTPUT_TYPES[extname(i.filename).toLowerCase()]);
  const first = types[0];
  return first && types.every((t) => t?.ext === first.ext) ? first : PLAIN_TEXT;
}

/**
 * Concatenate text and email files in the order given, with `separator`
 * between them. Email inputs are flattened to a header block plus body first.
 */
export async function mergeTexts(inputs: TextInput[], separator: MergeTextSeparator) {
  if (inputs.length < 2) {
    throw new InputValidationError("Merging needs at least two text files");
  }
  const type = outputType(inputs);
  const bodies = await Promise.all(inputs.map(decodeInput));
  // Keep Windows files Windows: when every file uses CRLF, so do the
  // separators, otherwise the output mixes line endings.
  const withLines = bodies.filter((b) => b.includes("\n"));
  const nl = withLines.length > 0 && withLines.every((b) => !/(^|[^\r])\n/.test(b)) ? "\r\n" : "\n";
  const sections = bodies.map((body, i) => {
    if (separator !== "filename-heading") return body;
    // The factory keeps client paths out of filenames, but a raw API caller's
    // "notes/one.md" should still head its section as "one.md".
    const name = posix.basename(inputs[i].filename.replaceAll("\\", "/"));
    const heading = type.ext === ".md" ? `# ${name}` : `==> ${name} <==`;
    return `${heading}${nl}${nl}${body}`;
  });
  const joiner = separator === "rule" ? `${nl}${nl}---${nl}${nl}` : `${nl}${nl}`;
  return {
    text: `${sections.join(joiner)}${nl}`,
    filename: `merged${type.ext}`,
    contentType: type.contentType,
  };
}

export function registerMergeText(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "merge-text",
    maxInputs: 50,
    minInputs: 2,
    settingsSchema,
    process: async () => {
      throw new Error("merge-text is v2-only");
    },
    processV2: async (ctx) => {
      const { separator } = settingsSchema.parse(ctx.settings);
      const merged = await mergeTexts(ctx.inputs, separator);
      return {
        buffer: Buffer.from(merged.text, "utf8"),
        filename: merged.filename,
        contentType: merged.contentType,
      };
    },
  });
}
