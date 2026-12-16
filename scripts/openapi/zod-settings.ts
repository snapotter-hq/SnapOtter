import type { z } from "zod";

interface ZodDefLike {
  typeName?: string;
  shape?: () => Record<string, z.ZodTypeAny>;
  schema?: z.ZodTypeAny;
  innerType?: z.ZodTypeAny;
  in?: z.ZodTypeAny;
  left?: z.ZodTypeAny;
  right?: z.ZodTypeAny;
  options?: z.ZodTypeAny[];
  values?: Record<string, string | number> | readonly string[];
  value?: unknown;
  type?: z.ZodTypeAny;
  checks?: Array<{ kind: string; value?: number; inclusive?: boolean }>;
  defaultValue?: () => unknown;
  description?: string;
}

function defOf(schema: unknown): ZodDefLike {
  if (!schema || typeof schema !== "object") return {};
  return ((schema as { _def?: ZodDefLike })._def ?? {}) as ZodDefLike;
}

/**
 * Unwrap transparent Zod wrappers (`ZodEffects`, `ZodDefault`, `ZodOptional`,
 * `ZodNullable`, `ZodPipeline`, `ZodReadonly`, `ZodBranded`) and return the
 * underlying `ZodObject` shape when the schema represents an object.
 */
export function extractZodObjectShape(schema: unknown): Record<string, z.ZodTypeAny> | null {
  const def = defOf(schema);
  switch (def.typeName) {
    case "ZodObject":
      return typeof def.shape === "function" ? def.shape() : null;
    case "ZodEffects":
      return extractZodObjectShape(def.schema);
    case "ZodDefault":
    case "ZodOptional":
    case "ZodNullable":
    case "ZodReadonly":
    case "ZodBranded":
      return extractZodObjectShape(def.innerType);
    case "ZodPipeline":
      return extractZodObjectShape(def.in);
    case "ZodIntersection": {
      const left = extractZodObjectShape(def.left);
      const right = extractZodObjectShape(def.right);
      if (!left && !right) return null;
      return { ...(left ?? {}), ...(right ?? {}) };
    }
    case "ZodUnion":
    case "ZodDiscriminatedUnion": {
      const merged: Record<string, z.ZodTypeAny> = {};
      let foundObject = false;
      for (const option of def.options ?? []) {
        const sub = extractZodObjectShape(option);
        if (sub) {
          foundObject = true;
          Object.assign(merged, sub);
        }
      }
      return foundObject ? merged : null;
    }
    default:
      return null;
  }
}

interface UnwrappedField {
  core: z.ZodTypeAny;
  isOptional: boolean;
  hasDefault: boolean;
  defaultVal: unknown;
  description?: string;
}

function unwrapField(field: z.ZodTypeAny): UnwrappedField {
  let current: z.ZodTypeAny = field;
  let isOptional = false;
  let hasDefault = false;
  let defaultVal: unknown;
  let description = defOf(current).description;

  while (current) {
    const def = defOf(current);
    if (!description && def.description) description = def.description;
    if (def.typeName === "ZodDefault") {
      hasDefault = true;
      isOptional = true;
      defaultVal = typeof def.defaultValue === "function" ? def.defaultValue() : undefined;
      if (!def.innerType) break;
      current = def.innerType;
      continue;
    }
    if (def.typeName === "ZodOptional" || def.typeName === "ZodNullable") {
      isOptional = true;
      if (!def.innerType) break;
      current = def.innerType;
      continue;
    }
    if (def.typeName === "ZodEffects" && def.schema) {
      current = def.schema;
      continue;
    }
    if (def.typeName === "ZodPipeline" && def.in) {
      current = def.in;
      continue;
    }
    if ((def.typeName === "ZodReadonly" || def.typeName === "ZodBranded") && def.innerType) {
      current = def.innerType;
      continue;
    }
    break;
  }

  return { core: current, isOptional, hasDefault, defaultVal, description };
}

function describeFieldType(core: z.ZodTypeAny): {
  typeLabel: string;
  boundsLabel?: string;
  enumValues?: string[];
} {
  const def = defOf(core);
  switch (def.typeName) {
    case "ZodNumber": {
      const checks = def.checks ?? [];
      const isInt = checks.some((c) => c.kind === "int");
      const minCheck = checks.find((c) => c.kind === "min");
      const maxCheck = checks.find((c) => c.kind === "max");
      const base = isInt ? "integer" : "number";
      if (minCheck?.value !== undefined && maxCheck?.value !== undefined) {
        return { typeLabel: `${base} ${minCheck.value}-${maxCheck.value}` };
      }
      if (minCheck?.value !== undefined) {
        return { typeLabel: base, boundsLabel: `min ${minCheck.value}` };
      }
      if (maxCheck?.value !== undefined) {
        return { typeLabel: base, boundsLabel: `max ${maxCheck.value}` };
      }
      return { typeLabel: base };
    }
    case "ZodString": {
      const checks = def.checks ?? [];
      const maxCheck = checks.find((c) => c.kind === "max");
      return {
        typeLabel: "string",
        ...(maxCheck?.value !== undefined ? { boundsLabel: `max ${maxCheck.value}` } : {}),
      };
    }
    case "ZodBoolean":
      return { typeLabel: "boolean" };
    case "ZodArray":
      return { typeLabel: "array" };
    case "ZodObject":
    case "ZodRecord":
      return { typeLabel: "object" };
    case "ZodEnum": {
      const values = Array.isArray(def.values) ? def.values.map(String) : [];
      return { typeLabel: "string", enumValues: values };
    }
    case "ZodNativeEnum": {
      const values =
        def.values && !Array.isArray(def.values)
          ? [...new Set(Object.values(def.values))].map(String)
          : [];
      return { typeLabel: "string", enumValues: values };
    }
    case "ZodLiteral":
      return {
        typeLabel: typeof def.value === "number" ? "number" : "string",
        enumValues: def.value !== undefined ? [String(def.value)] : undefined,
      };
    case "ZodUnion": {
      const literals: string[] = [];
      for (const opt of def.options ?? []) {
        const optDef = defOf(opt);
        if (optDef.typeName === "ZodLiteral" && optDef.value !== undefined) {
          literals.push(String(optDef.value));
        }
      }
      if (literals.length > 0 && literals.length === (def.options ?? []).length) {
        return { typeLabel: "string", enumValues: literals };
      }
      return { typeLabel: "value" };
    }
    default:
      return { typeLabel: "value" };
  }
}

/**
 * Render an OpenAPI `settings.description` Markdown block directly from a
 * tool's Zod `settingsSchema`. Returns `null` when the schema is an empty
 * `z.object({})` (no configurable fields).
 */
export function describeZodSettingsSchema(schema: unknown): string | null {
  const shape = extractZodObjectShape(schema);
  if (!shape) return "JSON string with tool options.";
  const keys = Object.keys(shape);
  if (keys.length === 0) return null;

  const lines = ["JSON string with options:"];
  for (const key of keys) {
    const { core, isOptional, hasDefault, defaultVal, description } = unwrapField(shape[key]);
    const { typeLabel, boundsLabel, enumValues } = describeFieldType(core);
    const metaParts = [typeLabel];
    if (boundsLabel) metaParts.push(boundsLabel);
    if (hasDefault && defaultVal !== undefined) {
      metaParts.push(`default ${JSON.stringify(defaultVal)}`);
    } else if (isOptional) {
      metaParts.push("optional");
    } else {
      metaParts.push("required");
    }

    const detailParts: string[] = [];
    if (description) detailParts.push(description);
    if (enumValues && enumValues.length > 0) {
      detailParts.push(`One of: ${enumValues.join(", ")}`);
    }
    const suffix = detailParts.length > 0 ? ` - ${detailParts.join(". ")}` : "";
    lines.push(`- \`${key}\` (${metaParts.join(", ")})${suffix}`);
  }

  return `${lines.join("\n")}\n`;
}
