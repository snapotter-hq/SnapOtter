import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { csvParseFailure, parseCsvWithHeader } from "../../lib/csv-parse.js";
import { unparseCsv } from "../../lib/csv-write.js";
import { InputValidationError } from "../../modality/contract.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({});

export function registerMergeCsvs(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "merge-csvs",
    maxInputs: 20,
    minInputs: 2,
    settingsSchema,
    process: async () => {
      throw new Error("merge-csvs is v2-only");
    },
    processV2: async (ctx) => {
      if (ctx.inputs.length < 2) {
        throw new InputValidationError("Merging needs at least two CSV files");
      }

      // Parse the first file to establish column order and delimiter
      const firstText = ctx.inputs[0].buffer.toString("utf8");
      const firstResult = parseCsvWithHeader(firstText);
      const firstFailure = csvParseFailure(firstResult);
      if (firstFailure) {
        throw new InputValidationError(`CSV parse failed: ${firstFailure}`);
      }

      const fields = firstResult.meta.fields ?? [];
      const fieldSet = new Set(fields);
      const detectedDelimiter = firstResult.meta.delimiter || ",";
      const allRows: Record<string, unknown>[] = [];
      for (const row of firstResult.data) {
        allRows.push(row);
      }

      // Parse remaining files and validate headers match
      for (let i = 1; i < ctx.inputs.length; i++) {
        const input = ctx.inputs[i];
        const text = input.buffer.toString("utf8");
        const result = parseCsvWithHeader(text);
        const failure = csvParseFailure(result);
        if (failure) {
          throw new InputValidationError(`CSV parse failed in ${input.filename}: ${failure}`);
        }

        const otherFields = new Set(result.meta.fields ?? []);
        if (otherFields.size !== fieldSet.size || ![...otherFields].every((f) => fieldSet.has(f))) {
          throw new InputValidationError(`${input.filename} has different columns`);
        }

        for (const row of result.data) {
          allRows.push(row);
        }
      }

      // Unparse preserving the first file's field order and delimiter
      const merged =
        allRows.length === 0
          ? unparseCsv([fields], { delimiter: detectedDelimiter })
          : unparseCsv(allRows, {
              columns: fields,
              delimiter: detectedDelimiter,
            });

      return {
        buffer: Buffer.from(merged, "utf8"),
        filename: "merged.csv",
        contentType: "text/csv",
      };
    },
  });
}
