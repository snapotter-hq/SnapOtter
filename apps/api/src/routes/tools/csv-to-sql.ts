import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { csvToSql } from "../../lib/csv-to-sql.js";
import { xlsxToCsv } from "../../lib/xlsx-to-csv.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  tableName: z.string().trim().min(1).max(128).default("data"),
  dialect: z.enum(["postgres", "mysql", "sqlite"]).default("postgres"),
  createTable: z.boolean().default(true),
  rowsPerInsert: z.number().int().min(1).max(1000).default(100),
  sheet: z.number().int().min(1).default(1),
});

export function registerCsvToSql(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "csv-to-sql",
    settingsSchema,
    process: async () => {
      throw new Error("csv-to-sql is v2-only");
    },
    processV2: async (ctx) => {
      const settings = settingsSchema.parse(ctx.settings);
      const input = ctx.inputs[0];
      const base = input.filename.replace(/\.[^.]+$/, "");
      const lower = input.filename.toLowerCase();

      const text = lower.endsWith(".xlsx")
        ? (await xlsxToCsv(input.buffer, settings.sheet)).toString("utf8")
        : input.buffer.toString("utf8");

      const sql = csvToSql(text, settings);
      return {
        buffer: Buffer.from(sql, "utf8"),
        filename: `${base}.sql`,
        contentType: "application/sql",
      };
    },
  });
}
