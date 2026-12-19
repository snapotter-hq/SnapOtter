// GET /api/v1/config/auth is a public endpoint the login page reads before
// anyone signs in. Its response carries the OIDC, SAML and SSO keys alongside
// authEnabled (#2296), so pin the OpenAPI schema to the handler: a new key the
// handler starts returning must be documented here, and the keys that appear
// only under a feature flag must stay optional.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "../../..");
const spec = load(readFileSync(join(root, "apps/api/src/openapi.yaml"), "utf8")) as {
  paths: Record<
    string,
    {
      get?: {
        responses: Record<
          string,
          {
            content: {
              "application/json": {
                schema: {
                  required?: string[];
                  properties: Record<string, { type?: string | string[] }>;
                };
              };
            };
          }
        >;
      };
    }
  >;
};
const handlerSource = readFileSync(join(root, "apps/api/src/routes/config.ts"), "utf8");
const restDoc = readFileSync(join(root, "apps/docs/api/rest.md"), "utf8");

/** Every key the handler can put on the config object. */
function handlerKeys(): string[] {
  const route = handlerSource.slice(handlerSource.indexOf('"/api/v1/config/auth"'));
  const literalStart = route.indexOf("const config");
  const literalEnd = route.indexOf("};", literalStart);
  const literal = route.slice(literalStart, literalEnd);
  const keys = new Set(
    [...literal.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*):/gm)].map((match) => match[1]),
  );
  for (const match of route.matchAll(/config\.([A-Za-z_][A-Za-z0-9_]*)\s*=/g)) {
    keys.add(match[1]);
  }
  return [...keys].sort();
}

const CONDITIONAL_KEYS = [
  "anonymousPermissions",
  "anonymousRole",
  "oidcEnabled",
  "oidcProviderName",
  "oidcLoginUrl",
  "samlEnabled",
  "samlProviderName",
  "samlLoginUrl",
  "defaultCredentialsActive",
];

const responseSchema = () =>
  spec.paths["/api/v1/config/auth"]?.get?.responses["200"].content["application/json"].schema;

function schema() {
  const value = responseSchema();
  if (!value) throw new Error("openapi.yaml has no /api/v1/config/auth 200 schema");
  return value;
}

describe("GET /api/v1/config/auth documents its full response (#2296)", () => {
  it("documents every key the handler returns", () => {
    const documented = Object.keys(schema().properties).sort();
    expect(documented).toEqual(handlerKeys());
  });

  it("keeps the unconditional keys required and the conditional keys optional", () => {
    const required = schema().required ?? [];
    expect(required).toContain("authEnabled");
    expect(required).toContain("ssoEnforced");
    for (const key of CONDITIONAL_KEYS) {
      expect(required, `${key} is conditional`).not.toContain(key);
    }
  });

  it("types oidcProviderName as a nullable string without the 3.1-removed nullable keyword", () => {
    const providerName = schema().properties.oidcProviderName;
    expect(providerName.type).toEqual(["string", "null"]);
    expect(providerName).not.toHaveProperty("nullable");
  });

  it("names every handler key in the REST guide", () => {
    const missing = handlerKeys().filter((key) => !restDoc.includes(`\`${key}\``));
    expect(missing).toEqual([]);
  });
});
