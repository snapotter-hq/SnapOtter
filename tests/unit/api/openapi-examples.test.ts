import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { addExamples, SPEC_PATH, specFiles } from "../../../scripts/api-examples/generate.mjs";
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
// A request example lives on a body media type or on a parameter. A path or
// query parameter is the whole request for an operation without a body.
const requestNodes = (op: Operation): Node[] => [
  ...Object.values(op.requestBody?.content ?? {}),
  ...(op.parameters ?? []),
];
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
const successExampleNodes = (op: Operation): Node[] => [
  ...successMedia(op),
  ...redirectLocations(op),
];

/**
 * Operations the spec documents with no request input at all: no requestBody
 * and no parameters. There is nothing to exemplify until one is added, so
 * these are the only operations excused from a request example.
 */
const NO_REQUEST_INPUT = new Set([
  "GET /api/v1/health",
  "GET /api/v1/meme-templates",
  "GET /api/v1/pipeline/list",
  "GET /api/v1/pipeline/tools",
  "GET /api/v1/schedules",
  "GET /api/v1/config/locale",
  "GET /api/v1/config/limits",
  "POST /api/auth/logout",
  "GET /api/auth/session",
  "GET /api/auth/users",
  "GET /api/v1/api-keys",
  "GET /api/v1/settings",
  "GET /api/v1/teams",
  "GET /api/v1/config/auth",
  "GET /api/v1/admin/health",
  "GET /api/v1/config/analytics",
  "GET /api/v1/features",
  "GET /api/v1/admin/latest-release",
  "POST /api/v1/admin/features/reset",
  "GET /api/v1/admin/features/disk-usage",
  "GET /api/v1/roles",
  "POST /api/v1/tools/image/passport-photo",
  "GET /api/v1/readyz",
  "GET /api/v1/preferences",
  "POST /api/auth/mfa/enroll",
  "GET /api/auth/oidc/login",
  "GET /api/auth/oidc/callback",
  "GET /api/auth/saml/metadata",
  "GET /api/auth/saml/login",
  "GET /api/v1/admin/log-level",
  "GET /api/v1/metrics",
  "GET /api/v1/admin/support-bundle",
  "GET /api/v1/admin/backup-status",
  "POST /api/v1/enterprise/scim/token",
  "DELETE /api/v1/enterprise/scim/token",
  "GET /api/v1/scim/v2/ServiceProviderConfig",
  "GET /api/v1/scim/v2/Schemas",
  "GET /api/v1/scim/v2/ResourceTypes",
  "GET /api/v1/scim/v2/Users",
  "GET /api/v1/scim/v2/Groups",
  "GET /api/v1/enterprise/audit/export",
  "GET /api/v1/enterprise/config/export",
  "GET /api/v1/enterprise/ip-allowlist",
  "PUT /api/v1/enterprise/ip-allowlist",
  "GET /api/v1/enterprise/legal-hold",
  "PUT /api/v1/enterprise/legal-hold",
  "GET /api/v1/enterprise/siem/config",
  "PUT /api/v1/enterprise/siem/config",
  "GET /api/v1/enterprise/webhooks",
  "GET /api/v1/admin/version",
  "GET /api/v1/admin/migrations/pending",
  "GET /api/v1/admin/upgrade-check",
  "GET /llms.txt",
  "GET /llms-full.txt",
  "GET /api/v1/openapi.yaml",
  "GET /api/v1/openapi.json",
  "GET /api/v1/tools/popular",
  "GET /api/v1/remote-sources",
]);

/**
 * Success responses that cannot carry an example. A 204 has no body, and
 * passport-photo's guidance route only answers 400, 401, or 409. A 200, 201, or
 * 202 with no content is a spec bug caught by the skipped-operations test below.
 */
const NO_SUCCESS_EXAMPLE = new Set([
  "POST /api/v1/tools/image/passport-photo",
  "DELETE /api/v1/enterprise/scim/token",
  "DELETE /api/v1/scim/v2/Users/{id}",
  "DELETE /api/v1/scim/v2/Groups/{id}",
]);

describe("openapi.yaml operation examples", () => {
  it("the request allowlist is exactly the operations with no request input", () => {
    const missing = operations
      .filter(({ op }) => requestNodes(op).length === 0)
      .map(({ id }) => id);
    expect(new Set(missing)).toEqual(NO_REQUEST_INPUT);
  });

  it.each(operations.filter(({ op }) => requestNodes(op).length > 0))(
    "$id has a request example",
    ({ op }) => {
      expect(requestNodes(op).some(hasExample)).toBe(true);
    },
  );

  it.each(operations.filter(({ op }) => (op.parameters ?? []).length > 0))(
    "$id has an example on every parameter",
    ({ op }) => {
      expect((op.parameters ?? []).filter((parameter) => !hasExample(parameter))).toEqual([]);
    },
  );

  it("the success allowlist is exactly the operations with no example slot", () => {
    const missing = operations
      .filter(({ op }) => successExampleNodes(op).length === 0)
      .map(({ id }) => id);
    expect(new Set(missing)).toEqual(NO_SUCCESS_EXAMPLE);
  });

  it.each(operations.filter(({ op }) => successExampleNodes(op).length > 0))(
    "$id has a success example",
    ({ op }) => {
      expect(successExampleNodes(op).some(hasExample)).toBe(true);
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

  it("every tool settings example is a JSON object the API can parse", () => {
    const failures: string[] = [];
    for (const { id, op } of operations) {
      for (const media of Object.values(op.requestBody?.content ?? {})) {
        const example = media.example;
        if (typeof example !== "object" || example === null || Array.isArray(example)) continue;
        const settings = (example as Record<string, unknown>).settings;
        if (typeof settings !== "string") continue;
        try {
          const parsed = JSON.parse(settings);
          if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
            failures.push(`${id}: settings is not a JSON object`);
        } catch {
          failures.push(`${id}: settings is not valid JSON`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("every committed spec is fully generated, so the generator has nothing left to add", () => {
    const files: string[] = specFiles();
    const stale = files.flatMap((file) => {
      const fileText = readFileSync(file, "utf8");
      const plan = addExamples(fileText, load(fileText) as typeof spec);
      const relative = file.split("/").pop();
      return plan.added === 0 && plan.updated === 0
        ? []
        : [`${relative}: ${plan.added} added, ${plan.updated} updated`];
    });
    expect(stale).toEqual([]);
  });

  it("no operation with a success response is skipped", () => {
    const plan = addExamples(text, spec);
    expect(plan.skipped).toEqual([]);
    expect(plan.unfilled).toEqual([]);
  });
});
