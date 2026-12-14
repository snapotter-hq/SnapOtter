import type { z } from "zod";

interface ZodCheck {
  kind: string;
  value?: number;
  inclusive?: boolean;
  regex?: RegExp;
}

interface ZodDefShape {
  typeName?: string;
  description?: string;
  schema?: ZodLike;
  innerType?: ZodLike;
  in?: ZodLike;
  type?: ZodLike;
  valueType?: ZodLike;
  left?: ZodLike;
  right?: ZodLike;
  shape?: (() => Record<string, ZodLike>) | Record<string, ZodLike>;
  unknownKeys?: "passthrough" | "strict" | "strip";
  catchall?: ZodLike;
  values?: readonly string[] | Record<string, string | number>;
  value?: unknown;
  options?: readonly ZodLike[] | Map<unknown, ZodLike>;
  items?: readonly ZodLike[];
  rest?: ZodLike | null;
  checks?: readonly ZodCheck[];
  defaultValue?: () => unknown;
  minLength?: { value: number } | null;
  maxLength?: { value: number } | null;
  exactLength?: { value: number } | null;
}

interface ZodLike {
  _def?: ZodDefShape;
  safeParse?: (input: unknown) => { success: boolean };
}

function isFieldOptional(field: ZodLike): boolean {
  let current: ZodLike | undefined = field;
  for (let depth = 0; depth < 12 && current?._def; depth++) {
    const t = current._def.typeName;
    if (
      t === "ZodOptional" ||
      t === "ZodDefault" ||
      t === "ZodAny" ||
      t === "ZodUnknown" ||
      t === "ZodCatch"
    ) {
      return true;
    }
    if (t === "ZodEffects") {
      current = current._def.schema;
      continue;
    }
    if (t === "ZodPipeline") {
      current = current._def.in;
      continue;
    }
    break;
  }
  if (typeof field.safeParse === "function") {
    try {
      return field.safeParse(undefined).success;
    } catch {
      return false;
    }
  }
  return false;
}

function nativeEnumValues(valuesObj: Record<string, string | number>): Array<string | number> {
  const numericReverseKeys = new Set<string>();
  for (const [key, val] of Object.entries(valuesObj)) {
    if (typeof val === "number" && valuesObj[String(val)] === key) {
      numericReverseKeys.add(String(val));
    }
  }
  const out: Array<string | number> = [];
  for (const [key, val] of Object.entries(valuesObj)) {
    if (numericReverseKeys.has(key)) continue;
    if ((typeof val === "string" || typeof val === "number") && !out.includes(val)) {
      out.push(val);
    }
  }
  return out;
}

function convertNode(schema: ZodLike | undefined, seen: Set<object>): Record<string, unknown> {
  if (!schema || typeof schema !== "object" || !schema._def) {
    return {};
  }
  if (seen.has(schema)) {
    return {};
  }

  const def = schema._def;
  const nextSeen = new Set(seen);
  nextSeen.add(schema);

  let result: Record<string, unknown>;

  switch (def.typeName) {
    case "ZodEffects":
      result = { ...convertNode(def.schema, nextSeen) };
      break;

    case "ZodPipeline":
      result = { ...convertNode(def.in, nextSeen) };
      break;

    case "ZodOptional":
    case "ZodCatch":
    case "ZodReadonly":
    case "ZodBranded":
      result = { ...convertNode(def.innerType ?? def.type, nextSeen) };
      break;

    case "ZodDefault": {
      result = { ...convertNode(def.innerType, nextSeen) };
      if (typeof def.defaultValue === "function") {
        try {
          const defaultVal = def.defaultValue();
          if (defaultVal !== undefined) {
            result.default = defaultVal;
          }
        } catch {
          // Ignore non-evaluatable default factories.
        }
      }
      break;
    }

    case "ZodNullable": {
      const inner = convertNode(def.innerType, nextSeen);
      if (typeof inner.type === "string" && !("enum" in inner) && !("const" in inner)) {
        result = { ...inner, type: [inner.type, "null"] };
      } else {
        result = { anyOf: [inner, { type: "null" }] };
      }
      break;
    }

    case "ZodObject": {
      const rawShape = typeof def.shape === "function" ? def.shape() : (def.shape ?? {});
      const properties: Record<string, unknown> = {};
      const required: string[] = [];

      for (const [key, fieldSchema] of Object.entries(rawShape)) {
        properties[key] = convertNode(fieldSchema, nextSeen);
        if (!isFieldOptional(fieldSchema)) {
          required.push(key);
        }
      }

      result = {
        type: "object",
        properties,
        ...(required.length > 0 ? { required } : {}),
      };

      if (def.unknownKeys === "passthrough") {
        result.additionalProperties = true;
      } else if (def.catchall && def.catchall._def?.typeName !== "ZodNever") {
        result.additionalProperties = convertNode(def.catchall, nextSeen);
      } else if (def.unknownKeys === "strict") {
        result.additionalProperties = false;
      }
      break;
    }

    case "ZodString": {
      result = { type: "string" };
      for (const check of def.checks ?? []) {
        if (check.kind === "min" && typeof check.value === "number") {
          result.minLength = check.value;
        } else if (check.kind === "max" && typeof check.value === "number") {
          result.maxLength = check.value;
        } else if (check.kind === "length" && typeof check.value === "number") {
          result.minLength = check.value;
          result.maxLength = check.value;
        } else if (check.kind === "regex" && check.regex instanceof RegExp) {
          result.pattern = check.regex.source;
        } else if (check.kind === "email") {
          result.format = "email";
        } else if (check.kind === "url") {
          result.format = "uri";
        } else if (check.kind === "uuid") {
          result.format = "uuid";
        } else if (check.kind === "datetime") {
          result.format = "date-time";
        }
      }
      break;
    }

    case "ZodNumber": {
      let isInt = false;
      const bounds: Record<string, number> = {};
      for (const check of def.checks ?? []) {
        if (check.kind === "int") {
          isInt = true;
        } else if (check.kind === "min" && typeof check.value === "number") {
          if (check.inclusive === false) bounds.exclusiveMinimum = check.value;
          else bounds.minimum = check.value;
        } else if (check.kind === "max" && typeof check.value === "number") {
          if (check.inclusive === false) bounds.exclusiveMaximum = check.value;
          else bounds.maximum = check.value;
        } else if (check.kind === "multipleOf" && typeof check.value === "number") {
          bounds.multipleOf = check.value;
        }
      }
      result = { type: isInt ? "integer" : "number", ...bounds };
      break;
    }

    case "ZodBoolean":
      result = { type: "boolean" };
      break;

    case "ZodEnum":
      result = {
        type: "string",
        enum: Array.isArray(def.values) ? [...def.values] : [],
      };
      break;

    case "ZodNativeEnum": {
      const vals =
        def.values && !Array.isArray(def.values)
          ? nativeEnumValues(def.values as Record<string, string | number>)
          : [];
      const allStrings = vals.length > 0 && vals.every((v) => typeof v === "string");
      const allNumbers = vals.length > 0 && vals.every((v) => typeof v === "number");
      result = {
        ...(allStrings ? { type: "string" } : allNumbers ? { type: "number" } : {}),
        enum: vals,
      };
      break;
    }

    case "ZodLiteral": {
      const litType = typeof def.value;
      result = {
        ...(litType === "string" || litType === "number" || litType === "boolean"
          ? { type: litType }
          : def.value === null
            ? { type: "null" }
            : {}),
        const: def.value,
      };
      break;
    }

    case "ZodArray": {
      result = {
        type: "array",
        items: convertNode(def.type, nextSeen),
        ...(def.minLength ? { minItems: def.minLength.value } : {}),
        ...(def.maxLength ? { maxItems: def.maxLength.value } : {}),
        ...(def.exactLength
          ? { minItems: def.exactLength.value, maxItems: def.exactLength.value }
          : {}),
      };
      break;
    }

    case "ZodTuple": {
      const items = (def.items ?? []).map((item) => convertNode(item, nextSeen));
      result = {
        type: "array",
        prefixItems: items,
        minItems: items.length,
        ...(def.rest ? { items: convertNode(def.rest, nextSeen) } : { maxItems: items.length }),
      };
      break;
    }

    case "ZodRecord":
      result = {
        type: "object",
        additionalProperties: def.valueType ? convertNode(def.valueType, nextSeen) : true,
      };
      break;

    case "ZodUnion":
    case "ZodDiscriminatedUnion": {
      const rawOptions = Array.isArray(def.options)
        ? def.options
        : def.options instanceof Map
          ? [...def.options.values()]
          : [];
      result = {
        anyOf: rawOptions.map((opt) => convertNode(opt, nextSeen)),
      };
      break;
    }

    case "ZodIntersection":
      result = {
        allOf: [convertNode(def.left, nextSeen), convertNode(def.right, nextSeen)],
      };
      break;

    default:
      result = {};
      break;
  }

  if (def.description && result.description === undefined) {
    result.description = def.description;
  }

  return result;
}

/**
 * Convert a Zod v3 settings schema into a JSON Schema object suitable for MCP
 * tool introspection without pulling in third-party schema converters.
 */
export function zodToJsonSchema(
  schema: z.ZodType<unknown, z.ZodTypeDef, unknown>,
): Record<string, unknown> {
  const converted = convertNode(schema as unknown as ZodLike, new Set());
  if (converted.type === "object") {
    return converted;
  }
  // Top-level unions or intersections of objects still parse JSON settings objects.
  return {
    type: "object",
    ...converted,
  };
}
