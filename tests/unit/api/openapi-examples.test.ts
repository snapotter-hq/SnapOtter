import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { addExamples, SPEC_PATH } from "../../../scripts/api-examples/generate.mjs";
import { checkValue } from "../../../scripts/api-examples/schema-check.mjs";

interface Node {
  schema?: unknown;
  example?: unknown;
  examples?: unknown;
  $ref?: string;
  content?: Record<string, Node>;
  headers?: Record<string, Node>;
}
interface Operation {
  operationId: string;
  requestBody?: { content?: Record<string, Node> };
  responses?: Record<string, Node>;
  parameters?: Array<Node & { name: string }>;
}

const text = readFileSync(SPEC_PATH, "utf8");
const spec = load(text) as { paths: Record<string, Record<string, Operation>> };
const METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];
const operations = Object.entries(spec.paths).flatMap(([path, item]) =>
  METHODS.filter((m) => item[m]).map((m) => ({ id: `${m.toUpperCase()} ${path}`, op: item[m] })),
);

const lookup = (pointer: string): Node => {
  let current: unknown = spec;
  for (const key of pointer.split("/")) current = (current as Record<string, unknown>)?.[key];
  return (current as Node | undefined) ?? {};
};
const resolve = (node: Node | undefined): Node => {
  let current = node;
  const seen = new Set<string>();
  while (current?.$ref) {
    if (seen.has(current.$ref)) return {};
    seen.add(current.$ref);
    current = lookup(current.$ref.slice(2));
  }
  return current ?? {};
};

const hasExample = (node: Node) => node.example !== undefined || node.examples !== undefined;
const successResponses = (op: Operation): Array<[string, Node]> =>
  Object.entries(op.responses ?? {})
    .filter(([code]) => /^[23]\d\d$/.test(code))
    .map(([code, response]) => [code, resolve(response)]);
const successMedia = (op: Operation): Node[] =>
  successResponses(op).flatMap(([code, response]) =>
    code.startsWith("2") ? Object.values(response.content ?? {}) : [],
  );
const redirectLocations = (op: Operation): Node[] =>
  successResponses(op).flatMap(([code, response]) =>
    code.startsWith("3") && response.headers?.Location ? [response.headers.Location] : [],
  );
// A 204 has no body, and an operation with no 2xx/3xx response (passport-photo's
// guidance route always answers 400 or 409) has no success response to
// exemplify. A 200/201 with no content is caught by the skipped-operations test.
const needsSuccessExample = (op: Operation) =>
  successMedia(op).length > 0 || redirectLocations(op).length > 0;

describe("openapi.yaml operation examples", () => {
  it.each(operations.filter(({ op }) => op.requestBody))("$id has a request example", ({ op }) => {
    const media = Object.values(op.requestBody?.content ?? {});
    expect(media.some(hasExample)).toBe(true);
  });

  it.each(operations.filter(({ op }) => needsSuccessExample(op)))(
    "$id has a success example",
    ({ op }) => {
      expect([...successMedia(op), ...redirectLocations(op)].some(hasExample)).toBe(true);
    },
  );

  it("every example matches its own schema", () => {
    const failures: string[] = [];
    for (const { id, op } of operations) {
      const nodes = [
        ...Object.values(op.requestBody?.content ?? {}),
        ...successMedia(op),
        ...redirectLocations(op),
        ...(op.parameters ?? []),
      ];
      for (const node of nodes) {
        if (node.example === undefined || node.schema === undefined) continue;
        const errors = checkValue(node.example, node.schema, spec);
        if (errors.length > 0) failures.push(`${id}: ${errors.join("; ")}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("the committed spec is fully generated, so the generator has nothing left to add", () => {
    expect(addExamples(text, spec).added).toBe(0);
  });

  it("no operation with a success response is skipped", () => {
    const plan = addExamples(text, spec);
    expect(plan.skipped).toEqual([]);
    expect(plan.unfilled).toEqual([]);
  });
});
