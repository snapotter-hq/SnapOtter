import { readFileSync } from "node:fs";
import { SUPPORTED_LOCALES } from "@snapotter/shared";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadEnv,
  resolveConcurrency,
  resolveWorkerThreads,
  warnIfDefaultLocaleUnsupported,
  warnIfDisabledToolsUnknown,
} from "../../../../apps/api/src/lib/env.js";

const originalEnv = { ...process.env };

function restoreEnv(): void {
  for (const key of Object.keys(process.env)) {
    delete process.env[key];
  }
  Object.assign(process.env, originalEnv);
}

function expectLoadEnvError(
  overrides: Record<string, string | undefined>,
  message: string,
  expectedPath?: string[],
): void {
  restoreEnv();
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  let caught: unknown;
  try {
    loadEnv();
  } catch (err) {
    caught = err;
  }
  expect(() => {
    if (caught) throw caught;
  }).toThrow(message);
  if (expectedPath) {
    const issues = (caught as { issues?: Array<{ message: string; path: PropertyKey[] }> })?.issues;
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: expect.stringContaining(message),
          path: expectedPath,
        }),
      ]),
    );
  }
}

afterEach(() => {
  restoreEnv();
});

describe("loadEnv edge validation", () => {
  it("rejects S3 storage mode when required credentials are absent", () => {
    expectLoadEnvError(
      {
        STORAGE_MODE: "s3",
        S3_BUCKET: "",
        S3_ACCESS_KEY_ID: "",
        S3_SECRET_ACCESS_KEY: "",
      },
      "S3_BUCKET is required when STORAGE_MODE=s3",
    );
  });

  it("rejects enabled OIDC without issuer, client credentials, and external URL", () => {
    expectLoadEnvError(
      {
        OIDC_ENABLED: "true",
        OIDC_ISSUER_URL: "",
        OIDC_CLIENT_ID: "",
        OIDC_CLIENT_SECRET: "",
        EXTERNAL_URL: "",
      },
      "OIDC_ISSUER_URL is required when OIDC_ENABLED=true",
    );
  });

  it.each(["", "   ", "\t\n "])(
    "rejects enabled OIDC when OIDC_ISSUER_URL is blank %j (#3302)",
    (issuerUrl) => {
      expectLoadEnvError(
        {
          OIDC_ENABLED: "true",
          OIDC_ISSUER_URL: issuerUrl,
          OIDC_CLIENT_ID: "client",
          OIDC_CLIENT_SECRET: "secret",
          EXTERNAL_URL: "http://snapotter.lan:1349",
        },
        "OIDC_ISSUER_URL is required when OIDC_ENABLED=true",
        ["OIDC_ISSUER_URL"],
      );
    },
  );

  it.each([
    "keycloak.lan:8080/realms/x",
    "localhost:8080/realms/x",
    "keycloak.lan/realms/x",
    "ftp://idp/x",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "http://",
    "https://",
  ])("rejects enabled OIDC when OIDC_ISSUER_URL is %j (#1912)", (issuerUrl) => {
    expectLoadEnvError(
      {
        OIDC_ENABLED: "true",
        OIDC_ISSUER_URL: issuerUrl,
        OIDC_CLIENT_ID: "client",
        OIDC_CLIENT_SECRET: "secret",
        EXTERNAL_URL: "http://snapotter.lan:1349",
      },
      "OIDC_ISSUER_URL must be an http(s) URL such as https://auth.example.com/realms/myrealm",
      ["OIDC_ISSUER_URL"],
    );
  });

  it.each([
    ["https://auth.example.com/realms/myrealm", "https://auth.example.com/realms/myrealm"],
    ["http://keycloak.lan:8080/realms/x", "http://keycloak.lan:8080/realms/x"],
    ["HTTP://Keycloak.lan:8080/realms/x", "HTTP://Keycloak.lan:8080/realms/x"],
    [" https://auth.example.com/realms/myrealm\n", "https://auth.example.com/realms/myrealm"],
    ["\thttps://auth.example.com/realms/myrealm ", "https://auth.example.com/realms/myrealm"],
  ])(
    "accepts and trims OIDC_ISSUER_URL %j to %j when OIDC is enabled (#1912, #3302)",
    (issuerUrl, expected) => {
      restoreEnv();
      const env = loadEnv({
        ...process.env,
        OIDC_ENABLED: "true",
        OIDC_ISSUER_URL: issuerUrl,
        OIDC_CLIENT_ID: "client",
        OIDC_CLIENT_SECRET: "secret",
        EXTERNAL_URL: "http://snapotter.lan:1349",
      });
      expect(env.OIDC_ISSUER_URL).toBe(expected);
    },
  );

  it("leaves OIDC_ISSUER_URL unchecked when OIDC_ENABLED is false (#1912, #3302)", () => {
    restoreEnv();
    const env = loadEnv({
      ...process.env,
      OIDC_ENABLED: "false",
      OIDC_ISSUER_URL: " keycloak.lan:8080/realms/x\n",
    });
    expect(env.OIDC_ISSUER_URL).toBe("keycloak.lan:8080/realms/x");
  });

  it("defaults OIDC_RP_LOGOUT to true and OIDC_POST_LOGOUT_URL to the login page (#1057)", () => {
    restoreEnv();
    const rawEnv: NodeJS.ProcessEnv = { ...process.env };
    delete rawEnv.OIDC_RP_LOGOUT;
    delete rawEnv.OIDC_POST_LOGOUT_URL;
    const env = loadEnv({
      ...rawEnv,
      OIDC_ENABLED: "true",
      OIDC_ISSUER_URL: "https://auth.example.com/realms/myrealm",
      OIDC_CLIENT_ID: "client",
      OIDC_CLIENT_SECRET: "secret",
      EXTERNAL_URL: "https://photos.example.com",
    });
    expect(env.OIDC_RP_LOGOUT).toBe(true);
    expect(env.OIDC_POST_LOGOUT_URL).toBe("");
  });

  it.each([
    ["true", true],
    ["false", false],
  ])("parses OIDC_RP_LOGOUT=%j as %j (#1057)", (value, expected) => {
    restoreEnv();
    const env = loadEnv({ ...process.env, OIDC_RP_LOGOUT: value });
    expect(env.OIDC_RP_LOGOUT).toBe(expected);
  });

  it("rejects an OIDC_RP_LOGOUT value that is not true or false (#1057)", () => {
    expectLoadEnvError({ OIDC_RP_LOGOUT: "yes" }, "Invalid enum value");
  });

  it.each([
    ["https://photos.example.com/signed-out", "https://photos.example.com/signed-out"],
    [" http://snapotter.lan:1349/login\n", "http://snapotter.lan:1349/login"],
  ])("accepts and trims OIDC_POST_LOGOUT_URL %j to %j (#1057)", (url, expected) => {
    restoreEnv();
    const env = loadEnv({
      ...process.env,
      OIDC_ENABLED: "true",
      OIDC_ISSUER_URL: "https://auth.example.com/realms/myrealm",
      OIDC_CLIENT_ID: "client",
      OIDC_CLIENT_SECRET: "secret",
      EXTERNAL_URL: "http://snapotter.lan:1349",
      OIDC_POST_LOGOUT_URL: url,
    });
    expect(env.OIDC_POST_LOGOUT_URL).toBe(expected);
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,bye",
    "snapotter.lan/login",
    "ftp://photos.example.com/login",
    "https://",
  ])("rejects OIDC_POST_LOGOUT_URL %j when OIDC is enabled (#1057)", (url) => {
    expectLoadEnvError(
      {
        OIDC_ENABLED: "true",
        OIDC_ISSUER_URL: "https://auth.example.com/realms/myrealm",
        OIDC_CLIENT_ID: "client",
        OIDC_CLIENT_SECRET: "secret",
        EXTERNAL_URL: "http://snapotter.lan:1349",
        OIDC_POST_LOGOUT_URL: url,
      },
      "OIDC_POST_LOGOUT_URL must be an http(s) URL such as https://example.com/login",
      ["OIDC_POST_LOGOUT_URL"],
    );
  });

  it.each(["", "   ", "\t\n "])(
    "rejects enabled OIDC when OIDC_CLIENT_ID is blank %j (#3302)",
    (clientId) => {
      expectLoadEnvError(
        {
          OIDC_ENABLED: "true",
          OIDC_ISSUER_URL: "https://auth.example.com/realms/myrealm",
          OIDC_CLIENT_ID: clientId,
          OIDC_CLIENT_SECRET: "secret",
          EXTERNAL_URL: "http://snapotter.lan:1349",
        },
        "OIDC_CLIENT_ID is required when OIDC_ENABLED=true",
        ["OIDC_CLIENT_ID"],
      );
    },
  );

  it.each(["", "   ", "\t\n "])(
    "rejects enabled OIDC when OIDC_CLIENT_SECRET is blank %j (#3302)",
    (clientSecret) => {
      expectLoadEnvError(
        {
          OIDC_ENABLED: "true",
          OIDC_ISSUER_URL: "https://auth.example.com/realms/myrealm",
          OIDC_CLIENT_ID: "client",
          OIDC_CLIENT_SECRET: clientSecret,
          EXTERNAL_URL: "http://snapotter.lan:1349",
        },
        "OIDC_CLIENT_SECRET is required when OIDC_ENABLED=true",
        ["OIDC_CLIENT_SECRET"],
      );
    },
  );

  it.each([
    [" snapotter-client \n", "snapotter-client", " secret-from-file\n", "secret-from-file"],
    ["\tclient-id ", "client-id", "\tclient-secret\r\n", "client-secret"],
  ])(
    "trims OIDC_CLIENT_ID %j to %j and OIDC_CLIENT_SECRET %j to %j (#3302)",
    (clientId, expectedId, clientSecret, expectedSecret) => {
      restoreEnv();
      const env = loadEnv({
        ...process.env,
        OIDC_ENABLED: "true",
        OIDC_ISSUER_URL: "https://auth.example.com/realms/myrealm",
        OIDC_CLIENT_ID: clientId,
        OIDC_CLIENT_SECRET: clientSecret,
        EXTERNAL_URL: "http://snapotter.lan:1349",
      });
      expect(env.OIDC_CLIENT_ID).toBe(expectedId);
      expect(env.OIDC_CLIENT_SECRET).toBe(expectedSecret);
    },
  );

  it.each([
    [undefined, "openid profile email"],
    ["", "openid profile email"],
    ["   ", "openid profile email"],
    ["\t\n ", "openid profile email"],
    [" openid email \n", "openid email"],
    ["\topenid profile email offline_access ", "openid profile email offline_access"],
  ])("trims OIDC_SCOPES %j and falls back to %j when blank (#3302)", (scopes, expected) => {
    restoreEnv();
    const rawEnv: NodeJS.ProcessEnv = { ...process.env };
    if (scopes === undefined) {
      delete rawEnv.OIDC_SCOPES;
    } else {
      rawEnv.OIDC_SCOPES = scopes;
    }
    const env = loadEnv(rawEnv);
    expect(env.OIDC_SCOPES).toBe(expected);
  });

  it.each([
    ["", ""],
    ["   ", ""],
    ["\t\n ", ""],
    [" Keycloak \n", "Keycloak"],
    ["\tOkta SSO ", "Okta SSO"],
  ])("trims OIDC_PROVIDER_NAME %j to %j (#3302)", (providerName, expected) => {
    restoreEnv();
    const env = loadEnv({
      ...process.env,
      OIDC_PROVIDER_NAME: providerName,
    });
    expect(env.OIDC_PROVIDER_NAME).toBe(expected);
  });

  it.each([
    [undefined, "preferred_username"],
    ["", "preferred_username"],
    ["   ", "preferred_username"],
    ["\t\n ", "preferred_username"],
    [" uid \n", "uid"],
    ["\tcustom_login ", "custom_login"],
  ])(
    "trims OIDC_USERNAME_CLAIM %j and falls back to %j when blank (#3302)",
    (usernameClaim, expected) => {
      restoreEnv();
      const rawEnv: NodeJS.ProcessEnv = { ...process.env };
      if (usernameClaim === undefined) {
        delete rawEnv.OIDC_USERNAME_CLAIM;
      } else {
        rawEnv.OIDC_USERNAME_CLAIM = usernameClaim;
      }
      const env = loadEnv(rawEnv);
      expect(env.OIDC_USERNAME_CLAIM).toBe(expected);
    },
  );

  it.each([
    [undefined, "user"],
    ["", "user"],
    ["   ", "user"],
    ["\t\n ", "user"],
    [" editor \n", "editor"],
    ["\tadmin ", "admin"],
    [" disabled \n", "disabled"],
    [" custom-role \r\n", "custom-role"],
  ])(
    "trims OIDC_DEFAULT_ROLE %j and falls back to %j when blank (#3301)",
    (defaultRole, expected) => {
      restoreEnv();
      const rawEnv: NodeJS.ProcessEnv = { ...process.env };
      if (defaultRole === undefined) {
        delete rawEnv.OIDC_DEFAULT_ROLE;
      } else {
        rawEnv.OIDC_DEFAULT_ROLE = defaultRole;
      }
      const env = loadEnv(rawEnv);
      expect(env.OIDC_DEFAULT_ROLE).toBe(expected);
    },
  );

  it("rejects enabled SAML without IdP settings and external URL", () => {
    expectLoadEnvError(
      {
        SAML_ENABLED: "true",
        SAML_IDP_SSO_URL: "",
        SAML_IDP_CERTIFICATE: "",
        EXTERNAL_URL: "",
      },
      "SAML_IDP_SSO_URL is required when SAML_ENABLED=true",
    );
  });

  it.each(["", "   ", "\t\n "])(
    "rejects enabled SAML when SAML_IDP_SSO_URL is blank %j (#2876)",
    (ssoUrl) => {
      expectLoadEnvError(
        {
          SAML_ENABLED: "true",
          SAML_IDP_SSO_URL: ssoUrl,
          SAML_IDP_CERTIFICATE: "MIIC",
          EXTERNAL_URL: "http://snapotter.lan:1349",
        },
        "SAML_IDP_SSO_URL is required when SAML_ENABLED=true",
        ["SAML_IDP_SSO_URL"],
      );
    },
  );

  it.each([
    "keycloak.lan:8080/realms/x/protocol/saml",
    "localhost:8080/sso",
    "keycloak.lan/sso",
    "//idp.example.com/sso",
    "ftp://idp/sso",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "http://",
    "https://",
  ])("rejects enabled SAML when SAML_IDP_SSO_URL is %j (#2869)", (ssoUrl) => {
    expectLoadEnvError(
      {
        SAML_ENABLED: "true",
        SAML_IDP_SSO_URL: ssoUrl,
        SAML_IDP_CERTIFICATE: "MIIC",
        EXTERNAL_URL: "http://snapotter.lan:1349",
      },
      "SAML_IDP_SSO_URL must be an http(s) URL such as https://idp.example.com/sso",
      ["SAML_IDP_SSO_URL"],
    );
  });

  it.each([
    ["https://idp.example.com/sso", "https://idp.example.com/sso"],
    [
      "http://keycloak.lan:8080/realms/x/protocol/saml",
      "http://keycloak.lan:8080/realms/x/protocol/saml",
    ],
    [
      "HTTP://Keycloak.lan:8080/realms/x/protocol/saml",
      "HTTP://Keycloak.lan:8080/realms/x/protocol/saml",
    ],
    [" https://idp.example.com/sso\n", "https://idp.example.com/sso"],
    ["\thttps://idp.example.com/sso ", "https://idp.example.com/sso"],
  ])(
    "accepts and trims SAML_IDP_SSO_URL %j to %j when SAML is enabled (#2869, #2876)",
    (ssoUrl, expected) => {
      restoreEnv();
      const env = loadEnv({
        ...process.env,
        SAML_ENABLED: "true",
        SAML_IDP_SSO_URL: ssoUrl,
        SAML_IDP_CERTIFICATE: "MIIC",
        EXTERNAL_URL: "http://snapotter.lan:1349",
      });
      expect(env.SAML_IDP_SSO_URL).toBe(expected);
    },
  );

  it.each([
    "snapotter.lan:1349/api/auth/saml/callback",
    "localhost:1349/api/auth/saml/callback",
    "snapotter.lan/api/auth/saml/callback",
    "/api/auth/saml/callback",
    "//snapotter.lan/api/auth/saml/callback",
    "ftp://snapotter.lan/api/auth/saml/callback",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "http://",
    "https://",
  ])("rejects enabled SAML when SAML_CALLBACK_URL is %j (#2869)", (callbackUrl) => {
    expectLoadEnvError(
      {
        SAML_ENABLED: "true",
        SAML_IDP_SSO_URL: "https://idp.example.com/sso",
        SAML_IDP_CERTIFICATE: "MIIC",
        SAML_CALLBACK_URL: callbackUrl,
        EXTERNAL_URL: "http://snapotter.lan:1349",
      },
      "SAML_CALLBACK_URL must be an http(s) URL such as https://example.com/api/auth/saml/callback",
      ["SAML_CALLBACK_URL"],
    );
  });

  it.each([
    ["", ""],
    ["   ", ""],
    ["\t\n ", ""],
    ["https://example.com/api/auth/saml/callback", "https://example.com/api/auth/saml/callback"],
    [
      "http://snapotter.lan:1349/api/auth/saml/callback",
      "http://snapotter.lan:1349/api/auth/saml/callback",
    ],
    [
      "HTTP://Snapotter.lan:1349/api/auth/saml/callback",
      "HTTP://Snapotter.lan:1349/api/auth/saml/callback",
    ],
    [" https://example.com/api/auth/saml/callback\n", "https://example.com/api/auth/saml/callback"],
  ])(
    "accepts and trims SAML_CALLBACK_URL %j to %j when SAML is enabled (#2869, #2876)",
    (callbackUrl, expected) => {
      restoreEnv();
      const env = loadEnv({
        ...process.env,
        SAML_ENABLED: "true",
        SAML_IDP_SSO_URL: "https://idp.example.com/sso",
        SAML_IDP_CERTIFICATE: "MIIC",
        SAML_CALLBACK_URL: callbackUrl,
        EXTERNAL_URL: "http://snapotter.lan:1349",
      });
      expect(env.SAML_CALLBACK_URL).toBe(expected);
    },
  );

  it.each([
    ["", ""],
    ["   ", ""],
    ["\t\n ", ""],
    [
      "https://sp.example.com/api/auth/saml/metadata",
      "https://sp.example.com/api/auth/saml/metadata",
    ],
    [
      " https://sp.example.com/api/auth/saml/metadata\n",
      "https://sp.example.com/api/auth/saml/metadata",
    ],
    ["\turn:snapotter:sp ", "urn:snapotter:sp"],
  ])("trims SAML_ENTITY_ID %j to %j (#2876)", (entityId, expected) => {
    restoreEnv();
    const env = loadEnv({
      ...process.env,
      SAML_ENABLED: "true",
      SAML_IDP_SSO_URL: "https://idp.example.com/sso",
      SAML_IDP_CERTIFICATE: "MIIC",
      SAML_ENTITY_ID: entityId,
      EXTERNAL_URL: "http://snapotter.lan:1349",
    });
    expect(env.SAML_ENTITY_ID).toBe(expected);
  });

  it("leaves SAML_IDP_SSO_URL and SAML_CALLBACK_URL unchecked when SAML_ENABLED is false (#2869)", () => {
    restoreEnv();
    const env = loadEnv({
      ...process.env,
      SAML_ENABLED: "false",
      SAML_IDP_SSO_URL: " keycloak.lan:8080/realms/x/protocol/saml\n",
      SAML_CALLBACK_URL: " snapotter.lan:1349/api/auth/saml/callback\n",
      SAML_ENTITY_ID: " urn:snapotter:sp\n",
    });
    expect(env.SAML_IDP_SSO_URL).toBe("keycloak.lan:8080/realms/x/protocol/saml");
    expect(env.SAML_CALLBACK_URL).toBe("snapotter.lan:1349/api/auth/saml/callback");
    expect(env.SAML_ENTITY_ID).toBe("urn:snapotter:sp");
  });

  it.each(["", "   ", "\t\n "])(
    "rejects enabled SAML when SAML_IDP_CERTIFICATE is blank %j (#3295)",
    (certificate) => {
      expectLoadEnvError(
        {
          SAML_ENABLED: "true",
          SAML_IDP_SSO_URL: "https://idp.example.com/sso",
          SAML_IDP_CERTIFICATE: certificate,
          EXTERNAL_URL: "http://snapotter.lan:1349",
        },
        "SAML_IDP_CERTIFICATE is required when SAML_ENABLED=true",
        ["SAML_IDP_CERTIFICATE"],
      );
    },
  );

  it.each([
    [
      "MIICpDCCAYwCCQDU+pQ4pHgSpDANBgkqhkiG9w0BAQsFADAUMRIw==\n",
      "MIICpDCCAYwCCQDU+pQ4pHgSpDANBgkqhkiG9w0BAQsFADAUMRIw==",
    ],
    [
      "  MIICpDCCAYwCCQDU+pQ4pHgSpDANBgkqhkiG9w0BAQsFADAUMRIw= \r\n",
      "MIICpDCCAYwCCQDU+pQ4pHgSpDANBgkqhkiG9w0BAQsFADAUMRIw=",
    ],
    [
      "\n-----BEGIN CERTIFICATE-----\nMIICpDCCAYwCCQDU+pQ4pHgSpDANBgkqhkiG9w0BAQsFADAUMRIw==\n-----END CERTIFICATE-----\n\n",
      "-----BEGIN CERTIFICATE-----\nMIICpDCCAYwCCQDU+pQ4pHgSpDANBgkqhkiG9w0BAQsFADAUMRIw==\n-----END CERTIFICATE-----",
    ],
  ])(
    "trims SAML_IDP_CERTIFICATE %j to %j so @node-saml keyInfoToPem accepts it (#3295)",
    (certificate, expected) => {
      restoreEnv();
      const env = loadEnv({
        ...process.env,
        SAML_ENABLED: "true",
        SAML_IDP_SSO_URL: "https://idp.example.com/sso",
        SAML_IDP_CERTIFICATE: certificate,
        EXTERNAL_URL: "http://snapotter.lan:1349",
      });
      expect(env.SAML_IDP_CERTIFICATE).toBe(expected);
    },
  );

  it.each([
    ["", ""],
    ["   ", ""],
    ["\t\n ", ""],
    [" Okta \n", "Okta"],
    ["\tAzure AD ", "Azure AD"],
  ])("trims SAML_PROVIDER_NAME %j to %j (#3295)", (providerName, expected) => {
    restoreEnv();
    const env = loadEnv({
      ...process.env,
      SAML_PROVIDER_NAME: providerName,
    });
    expect(env.SAML_PROVIDER_NAME).toBe(expected);
  });

  it.each([
    ["", ""],
    ["   ", ""],
    ["\t\n ", ""],
    [" uid \n", "uid"],
    ["\tpreferred_username ", "preferred_username"],
  ])("trims SAML_USERNAME_ATTRIBUTE %j to %j (#3295)", (usernameAttr, expected) => {
    restoreEnv();
    const env = loadEnv({
      ...process.env,
      SAML_USERNAME_ATTRIBUTE: usernameAttr,
    });
    expect(env.SAML_USERNAME_ATTRIBUTE).toBe(expected);
  });

  it.each([
    [undefined, "email"],
    ["", "email"],
    ["   ", "email"],
    ["\t\n ", "email"],
    [" mail \n", "mail"],
    [
      "\thttp://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress ",
      "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress",
    ],
  ])(
    "trims SAML_EMAIL_ATTRIBUTE %j and falls back to %j when blank (#3295)",
    (emailAttr, expected) => {
      restoreEnv();
      const rawEnv: NodeJS.ProcessEnv = { ...process.env };
      if (emailAttr === undefined) {
        delete rawEnv.SAML_EMAIL_ATTRIBUTE;
      } else {
        rawEnv.SAML_EMAIL_ATTRIBUTE = emailAttr;
      }
      const env = loadEnv(rawEnv);
      expect(env.SAML_EMAIL_ATTRIBUTE).toBe(expected);
    },
  );

  it.each([
    [undefined, "user"],
    ["", "user"],
    ["   ", "user"],
    ["\t\n ", "user"],
    [" editor \n", "editor"],
    ["\tadmin ", "admin"],
    [" disabled \n", "disabled"],
    [" custom-role \r\n", "custom-role"],
  ])(
    "trims SAML_DEFAULT_ROLE %j and falls back to %j when blank (#3301)",
    (defaultRole, expected) => {
      restoreEnv();
      const rawEnv: NodeJS.ProcessEnv = { ...process.env };
      if (defaultRole === undefined) {
        delete rawEnv.SAML_DEFAULT_ROLE;
      } else {
        rawEnv.SAML_DEFAULT_ROLE = defaultRole;
      }
      const env = loadEnv(rawEnv);
      expect(env.SAML_DEFAULT_ROLE).toBe(expected);
    },
  );

  it("rejects malformed encryption keys before settings encryption is used", () => {
    expectLoadEnvError(
      {
        DATA_ENCRYPTION_KEY: "not-hex",
      },
      "DATA_ENCRYPTION_KEY must be a 64-character hex string",
    );
  });

  it("accepts valid encryption key material", () => {
    restoreEnv();
    process.env.DATA_ENCRYPTION_KEY = "a".repeat(64);
    process.env.DATA_ENCRYPTION_KEY_PREVIOUS = "b".repeat(64);

    const env = loadEnv();

    expect(env.DATA_ENCRYPTION_KEY).toBe("a".repeat(64));
    expect(env.DATA_ENCRYPTION_KEY_PREVIOUS).toBe("b".repeat(64));
  });
});

describe("worker sizing helpers", () => {
  it("honors explicit concurrency and thread overrides", () => {
    const env = loadEnv();

    expect(resolveConcurrency({ ...env, CONCURRENT_JOBS: 7 })).toBe(7);
    expect(resolveConcurrency({ ...env, CONCURRENT_JOBS: 1 })).toBe(1);
    expect(resolveConcurrency({ ...env, CONCURRENT_JOBS: 2.7 })).toBe(2);
    expect(resolveWorkerThreads({ ...env, MAX_WORKER_THREADS: 9 })).toBe(9);
    expect(resolveWorkerThreads({ ...env, MAX_WORKER_THREADS: 1 })).toBe(1);
    expect(resolveWorkerThreads({ ...env, MAX_WORKER_THREADS: 2.7 })).toBe(2);
  });

  it("falls back to at least two workers when overrides are zero, below 1, or non-finite", () => {
    const env = loadEnv();
    const autoConcurrency = resolveConcurrency({ ...env, CONCURRENT_JOBS: 0 });
    const autoThreads = resolveWorkerThreads({ ...env, MAX_WORKER_THREADS: 0 });

    expect(autoConcurrency).toBeGreaterThanOrEqual(2);
    expect(resolveConcurrency({ ...env, CONCURRENT_JOBS: -3 })).toBe(autoConcurrency);
    expect(resolveConcurrency({ ...env, CONCURRENT_JOBS: 0.5 })).toBe(autoConcurrency);
    expect(resolveConcurrency({ ...env, CONCURRENT_JOBS: Number.POSITIVE_INFINITY })).toBe(
      autoConcurrency,
    );
    expect(resolveConcurrency({ ...env, CONCURRENT_JOBS: Number.NaN })).toBe(autoConcurrency);
    expect(autoThreads).toBeGreaterThanOrEqual(2);
    expect(resolveWorkerThreads({ ...env, MAX_WORKER_THREADS: -3 })).toBe(autoThreads);
    expect(resolveWorkerThreads({ ...env, MAX_WORKER_THREADS: 0.5 })).toBe(autoThreads);
    expect(resolveWorkerThreads({ ...env, MAX_WORKER_THREADS: Number.POSITIVE_INFINITY })).toBe(
      autoThreads,
    );
    expect(resolveWorkerThreads({ ...env, MAX_WORKER_THREADS: Number.NaN })).toBe(autoThreads);
  });
});

describe("loadEnv TRUST_PROXY validation", () => {
  it("rejects a hop count at env-parse time, before anything connects", () => {
    // fastify 5.12 fails closed on a numeric trustProxy (GHSA-3m5p-2c4r-xxw2),
    // so the value is refused here rather than thrown out of Fastify() after
    // migrations and Redis are already up. The message carries the fix.
    expectLoadEnvError({ TRUST_PROXY: "2" }, "TRUST_PROXY=2: a hop count is no longer supported");
  });

  it("still accepts the boolean and list forms", () => {
    restoreEnv();
    for (const value of ["true", "false", "loopback,linklocal,uniquelocal", "10.0.0.0/8"]) {
      process.env.TRUST_PROXY = value;
      expect(loadEnv().TRUST_PROXY, value).toBe(value);
    }
  });
});

describe("loadEnv GDPR_EXPORT_TIMEOUT_MS (#1497)", () => {
  it("defaults GDPR_EXPORT_TIMEOUT_MS to 15 minutes and accepts 0 for unlimited", () => {
    const { GDPR_EXPORT_TIMEOUT_MS: _omitted, ...withoutTimeout } = originalEnv;
    expect(loadEnv(withoutTimeout).GDPR_EXPORT_TIMEOUT_MS).toBe(900_000);
    expect(loadEnv({ ...withoutTimeout, GDPR_EXPORT_TIMEOUT_MS: "0" }).GDPR_EXPORT_TIMEOUT_MS).toBe(
      0,
    );
    expect(
      loadEnv({ ...withoutTimeout, GDPR_EXPORT_TIMEOUT_MS: "45000" }).GDPR_EXPORT_TIMEOUT_MS,
    ).toBe(45_000);
  });
});

describe("loadEnv DEFAULT_LOCALE fallback (#4265)", () => {
  it("defaults DEFAULT_LOCALE to en when unset", () => {
    const { DEFAULT_LOCALE: _omitted, ...withoutDefaultLocale } = originalEnv;
    expect(loadEnv(withoutDefaultLocale).DEFAULT_LOCALE).toBe("en");
  });

  it("keeps every locale code in SUPPORTED_LOCALES unchanged", () => {
    for (const { code } of SUPPORTED_LOCALES) {
      expect(loadEnv({ ...originalEnv, DEFAULT_LOCALE: code }).DEFAULT_LOCALE).toBe(code);
    }
  });

  it.each([
    ["ZH-CN", "zh-CN"],
    [" zh_cn ", "zh-CN"],
    ["PT-br", "pt-BR"],
    [" de ", "de"],
  ])("normalises the supported DEFAULT_LOCALE %j to %j", (value, expected) => {
    expect(loadEnv({ ...originalEnv, DEFAULT_LOCALE: value }).DEFAULT_LOCALE).toBe(expected);
  });

  it.each(["", "   ", "xx", "french", "xx-invalid", "en-US", "en-GB", "fr-FR", "de_DE"])(
    "falls back to en without failing the boot for DEFAULT_LOCALE %j (#4265)",
    (locale) => {
      expect(() => loadEnv({ ...originalEnv, DEFAULT_LOCALE: locale })).not.toThrow();
      expect(loadEnv({ ...originalEnv, DEFAULT_LOCALE: locale }).DEFAULT_LOCALE).toBe("en");
    },
  );
});

describe("warnIfDefaultLocaleUnsupported (#4265)", () => {
  it.each(["xx", "en-US", "french", " de_DE "])(
    "warns and names the fallback when DEFAULT_LOCALE is %j",
    (configured) => {
      const warn = vi.fn();
      warnIfDefaultLocaleUnsupported({ warn }, { ...originalEnv, DEFAULT_LOCALE: configured });
      expect(warn).toHaveBeenCalledTimes(1);
      const [fields, message] = warn.mock.calls[0] as [Record<string, unknown>, string];
      expect(fields).toEqual({ configuredDefaultLocale: configured, fallbackLocale: "en" });
      expect(message).toContain(JSON.stringify(configured));
      expect(message).toContain('using "en"');
    },
  );

  it.each([undefined, "", "   ", "en", "de", "ZH-CN", "zh_cn"])(
    "stays quiet for DEFAULT_LOCALE %j",
    (configured) => {
      const warn = vi.fn();
      const env: NodeJS.ProcessEnv = { ...originalEnv };
      if (configured === undefined) delete env.DEFAULT_LOCALE;
      else env.DEFAULT_LOCALE = configured;
      warnIfDefaultLocaleUnsupported({ warn }, env);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it("wires the warning at server boot", () => {
    const source = readFileSync(
      new URL("../../../../apps/api/src/index.ts", import.meta.url),
      "utf8",
    );
    expect(source).toContain("warnIfDefaultLocaleUnsupported(app.log, process.env)");
  });
});

describe("DISABLED_TOOLS (#123)", () => {
  it.each([undefined, "", "   ", ","])(
    "defaults to nothing disabled when DISABLED_TOOLS is %j",
    (configured) => {
      const env: NodeJS.ProcessEnv = { ...originalEnv };
      if (configured === undefined) delete env.DISABLED_TOOLS;
      else env.DISABLED_TOOLS = configured;
      expect(loadEnv(env).DISABLED_TOOLS).toEqual([]);
    },
  );

  it("keeps registry ids, trims whitespace, and drops blanks and repeats", () => {
    expect(
      loadEnv({ ...originalEnv, DISABLED_TOOLS: " resize ,, crop,resize " }).DISABLED_TOOLS,
    ).toEqual(["resize", "crop"]);
  });

  it("drops an id that is not in the tool registry without failing the boot", () => {
    expect(loadEnv({ ...originalEnv, DISABLED_TOOLS: "resize,not-a-tool" }).DISABLED_TOOLS).toEqual(
      ["resize"],
    );
  });

  it("accepts a generated preset id, since TOOLS includes the presets", () => {
    expect(loadEnv({ ...originalEnv, DISABLED_TOOLS: "heic-to-jpg" }).DISABLED_TOOLS).toEqual([
      "heic-to-jpg",
    ]);
  });
});

describe("DISABLE_AI_TOOLS", () => {
  it.each([
    [undefined, false],
    ["false", false],
    ["true", true],
  ])("parses %j as %s", (configured, expected) => {
    const env: NodeJS.ProcessEnv = { ...originalEnv };
    if (configured === undefined) delete env.DISABLE_AI_TOOLS;
    else env.DISABLE_AI_TOOLS = configured;
    expect(loadEnv(env).DISABLE_AI_TOOLS).toBe(expected);
  });
});

describe("warnIfDisabledToolsUnknown (#123)", () => {
  it("warns with the ids it dropped", () => {
    const warn = vi.fn();
    warnIfDisabledToolsUnknown(
      { warn },
      { ...originalEnv, DISABLED_TOOLS: "resize,not-a-tool,also-missing" },
    );
    expect(warn).toHaveBeenCalledTimes(1);
    const [fields, message] = warn.mock.calls[0] as [Record<string, unknown>, string];
    expect(fields).toEqual({ unknownDisabledTools: ["not-a-tool", "also-missing"] });
    expect(message).toContain("not-a-tool, also-missing");
  });

  it.each([undefined, "", "   ", "resize", "resize, crop"])(
    "stays quiet for DISABLED_TOOLS %j",
    (configured) => {
      const warn = vi.fn();
      const env: NodeJS.ProcessEnv = { ...originalEnv };
      if (configured === undefined) delete env.DISABLED_TOOLS;
      else env.DISABLED_TOOLS = configured;
      warnIfDisabledToolsUnknown({ warn }, env);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it("wires the warning at server boot", () => {
    const source = readFileSync(
      new URL("../../../../apps/api/src/index.ts", import.meta.url),
      "utf8",
    );
    expect(source).toContain("warnIfDisabledToolsUnknown(app.log, process.env)");
  });
});

describe("configRoutes GET /api/v1/config/locale (#3958)", () => {
  async function injectConfigLocale(
    storedValue?: string,
    envDefaultLocale = "en",
  ): Promise<{
    statusCode: number;
    body: { defaultLocale: string };
    whereCalls: unknown[];
    warnCalls: unknown[][];
  }> {
    vi.resetModules();
    const whereCalls: unknown[] = [];
    const warnCalls: unknown[][] = [];

    vi.doMock("drizzle-orm", () => ({
      eq: (col: unknown, val: unknown) => ({ op: "eq", col, val }),
    }));
    vi.doMock("../../../../apps/api/src/config.js", () => ({
      env: {
        AUTH_ENABLED: true,
        DEFAULT_LOCALE: envDefaultLocale,
        OIDC_ENABLED: false,
        SAML_ENABLED: false,
      },
    }));
    vi.doMock("../../../../apps/api/src/db/index.js", () => ({
      db: {
        select: () => ({
          from: () => ({
            where: (predicate: unknown) => {
              whereCalls.push(predicate);
              return Promise.resolve(
                storedValue === undefined ? [] : [{ key: "defaultLocale", value: storedValue }],
              );
            },
          }),
        }),
      },
      schema: { settings: { key: "settings.key", value: "settings.value" } },
    }));

    const { configRoutes } = await import("../../../../apps/api/src/routes/config.js");
    const app = Fastify();
    await configRoutes(app);
    await app.ready();
    vi.spyOn(app.log, "warn").mockImplementation((...args: unknown[]) => {
      warnCalls.push(args);
    });
    try {
      const res = await app.inject({ method: "GET", url: "/api/v1/config/locale" });
      return { statusCode: res.statusCode, body: res.json(), whereCalls, warnCalls };
    } finally {
      await app.close();
      vi.doUnmock("drizzle-orm");
      vi.doUnmock("../../../../apps/api/src/config.js");
      vi.doUnmock("../../../../apps/api/src/db/index.js");
      vi.restoreAllMocks();
    }
  }

  it("returns en (or env.DEFAULT_LOCALE) without logging a warning when no defaultLocale row is stored", async () => {
    const res = await injectConfigLocale(undefined);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ defaultLocale: "en" });
    expect(res.whereCalls).toEqual([{ op: "eq", col: "settings.key", val: "defaultLocale" }]);
    expect(res.warnCalls).toEqual([]);

    const customEnvRes = await injectConfigLocale(undefined, "de");
    expect(customEnvRes.statusCode).toBe(200);
    expect(customEnvRes.body).toEqual({ defaultLocale: "de" });
    expect(customEnvRes.warnCalls).toEqual([]);
  });

  it("returns every stored locale code in SUPPORTED_LOCALES without warning", async () => {
    for (const { code } of SUPPORTED_LOCALES) {
      const res = await injectConfigLocale(code);
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ defaultLocale: code });
      expect(res.whereCalls).toEqual([{ op: "eq", col: "settings.key", val: "defaultLocale" }]);
      expect(res.warnCalls).toEqual([]);
    }
  });

  it.each(["", "   ", " de ", "de_DE", "french", "xx-invalid", "ZH-CN", "en-US"])(
    "logs a warning and falls back to env.DEFAULT_LOCALE when a legacy defaultLocale row holds unsupported value %j",
    async (legacyValue) => {
      const res = await injectConfigLocale(legacyValue, "fr");
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ defaultLocale: "fr" });
      expect(res.whereCalls).toEqual([{ op: "eq", col: "settings.key", val: "defaultLocale" }]);
      expect(res.warnCalls).toEqual([
        [
          { value: legacyValue, fallbackLocale: "fr" },
          "defaultLocale setting holds an unsupported value; using fallback",
        ],
      ]);
    },
  );
});

describe("loadEnv HOST", () => {
  it("defaults to 0.0.0.0 so the container's published port keeps working", () => {
    restoreEnv();
    expect(loadEnv({ ...process.env, HOST: undefined }).HOST).toBe("0.0.0.0");
  });

  it.each(["127.0.0.1", "0.0.0.0", "::1", "::"])("accepts the IP address %j", (host) => {
    restoreEnv();
    expect(loadEnv({ ...process.env, HOST: host }).HOST).toBe(host);
  });

  // An empty HOST must not fall back to 0.0.0.0, which would put the API on
  // the network. A hostname is what a stray HOST usually holds.
  it.each(["localhost", "MacBook-Pro.local", "", " 127.0.0.1"])(
    "rejects %j, because the API binds an address",
    (host) => {
      expectLoadEnvError(
        { HOST: host },
        "HOST must be an IP address such as 0.0.0.0 or 127.0.0.1",
        ["HOST"],
      );
    },
  );

  it("names the rejected value, so a HOST set by something else is easy to spot", () => {
    expectLoadEnvError({ HOST: "MacBook-Pro.local" }, "not 'MacBook-Pro.local'", ["HOST"]);
  });
});

describe("loadEnv instance and analytics seeds", () => {
  const SEED_ID = "3f2c1a9e-8b7d-4c6e-9a5f-1e2d3c4b5a69";

  it("accepts a lowercase v4 instance id and defaults analytics to on", () => {
    restoreEnv();
    const parsed = loadEnv({
      ...process.env,
      SNAPOTTER_INSTANCE_ID: SEED_ID,
      SNAPOTTER_ANALYTICS_DEFAULT: undefined,
    });
    expect(parsed.SNAPOTTER_INSTANCE_ID).toBe(SEED_ID);
    expect(parsed.SNAPOTTER_ANALYTICS_DEFAULT).toBe("on");
  });

  it("defaults the instance id to empty, which tells ensureInstanceId to generate one", () => {
    restoreEnv();
    const parsed = loadEnv({ ...process.env, SNAPOTTER_INSTANCE_ID: undefined });
    expect(parsed.SNAPOTTER_INSTANCE_ID).toBe("");
  });

  // Each case breaks one rule a loose UUID check would let through.
  it.each([
    ["a hostname", "alice-laptop"],
    ["uppercase hex", SEED_ID.toUpperCase()],
    ["version 1", "3f2c1a9e-8b7d-1c6e-9a5f-1e2d3c4b5a69"],
    ["a variant nibble outside 8 to b", "3f2c1a9e-8b7d-4c6e-7a5f-1e2d3c4b5a69"],
    ["the nil UUID", "00000000-0000-0000-0000-000000000000"],
    ["a trailing space", `${SEED_ID} `],
    ["braces", `{${SEED_ID}}`],
    ["no hyphens", SEED_ID.replaceAll("-", "")],
  ])("rejects an instance id with %s", (_rule, id) => {
    expectLoadEnvError(
      { SNAPOTTER_INSTANCE_ID: id },
      "SNAPOTTER_INSTANCE_ID must be a lowercase UUIDv4",
      ["SNAPOTTER_INSTANCE_ID"],
    );
  });

  it.each(["false", "OFF", "0"])("rejects the analytics default %j", (value) => {
    expectLoadEnvError({ SNAPOTTER_ANALYTICS_DEFAULT: value }, "Invalid enum value", [
      "SNAPOTTER_ANALYTICS_DEFAULT",
    ]);
  });
});

describe("loadEnv desktop mode", () => {
  afterEach(() => {
    restoreEnv();
  });

  it("needs no token outside desktop mode", () => {
    restoreEnv();
    delete process.env.SNAPOTTER_DESKTOP;
    delete process.env.SNAPOTTER_DESKTOP_TOKEN;
    expect(loadEnv().SNAPOTTER_DESKTOP).toBe("0");
  });

  it.each([
    ["no", undefined],
    ["a short", "short"],
    ["a non-URL-safe", `${"a".repeat(42)}=`],
    ["a newline-terminated", `${"a".repeat(64)}\n`],
    ["a 129-character", "a".repeat(129)],
  ])("refuses desktop mode with %s token", (_label, token) => {
    expectLoadEnvError(
      { SNAPOTTER_DESKTOP: "1", SNAPOTTER_DESKTOP_TOKEN: token },
      "SNAPOTTER_DESKTOP_TOKEN must be 43 to 128 URL-safe characters",
      ["SNAPOTTER_DESKTOP_TOKEN"],
    );
  });

  it.each([43, 64, 128])("accepts a %i-character token", (length) => {
    restoreEnv();
    process.env.SNAPOTTER_DESKTOP = "1";
    process.env.SNAPOTTER_DESKTOP_TOKEN = "ab".repeat(64).slice(0, length);
    expect(loadEnv().SNAPOTTER_DESKTOP_TOKEN).toHaveLength(length);
  });

  it("fails boot on a typo rather than starting without the guard", () => {
    expectLoadEnvError({ SNAPOTTER_DESKTOP: "true" }, "Invalid enum value", ["SNAPOTTER_DESKTOP"]);
  });

  it("keeps a rejected token out of the boot error", () => {
    const canary = "canary-value-that-must-not-leak";
    let caught: unknown;
    try {
      loadEnv({ ...process.env, SNAPOTTER_DESKTOP: "1", SNAPOTTER_DESKTOP_TOKEN: canary });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    const { message, issues } = caught as Error & { issues?: unknown };
    // Not vacuous: this is the token's own error.
    expect(JSON.stringify(issues)).toContain("SNAPOTTER_DESKTOP_TOKEN");
    expect(JSON.stringify(issues)).not.toContain(canary);
    expect(message).not.toContain(canary);
  });

  it("ignores a stray token outside desktop mode", () => {
    const parsed = loadEnv({
      ...process.env,
      SNAPOTTER_DESKTOP: "0",
      SNAPOTTER_DESKTOP_TOKEN: "short",
    });
    expect(parsed.SNAPOTTER_DESKTOP).toBe("0");
  });
});
