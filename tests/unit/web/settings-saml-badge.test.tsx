// @vitest-environment jsdom

/**
 * Settings > Users shows a badge for the sign-in method. OIDC accounts have
 * had one since the section existed; SAML accounts looked identical to local
 * ones even though `/api/auth/users` reports `authProvider: "saml"` for them
 * (#1614). A SAML account gets the SAML badge, or "Local + SAML" when it also
 * has a password, mirroring the OIDC pair.
 */

import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared/i18n/en.js";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => new Map<string, string>());
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
});

const apiGet = vi.hoisted(() => vi.fn());
const useAuth = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, apiGet };
});

vi.mock("@/hooks/use-auth", () => ({ useAuth }));

import { PeopleSection } from "@/components/settings/settings-dialog";
import { I18nProvider } from "@/contexts/i18n-context";

const USERS = [
  {
    id: "u-saml",
    username: "saml-only",
    role: "user",
    team: "Default",
    authProvider: "saml",
    hasLocalPassword: false,
    createdAt: "",
  },
  {
    id: "u-saml-local",
    username: "saml-with-password",
    role: "user",
    team: "Default",
    authProvider: "saml",
    hasLocalPassword: true,
    createdAt: "",
  },
  {
    id: "u-oidc",
    username: "oidc-only",
    role: "user",
    team: "Default",
    authProvider: "oidc",
    hasOidcLink: true,
    hasLocalPassword: false,
    createdAt: "",
  },
  {
    id: "u-local",
    username: "local-user",
    role: "user",
    team: "Default",
    authProvider: "local",
    hasLocalPassword: true,
    createdAt: "",
  },
];

/** The username is the anchor; the row is its nearest layout container. */
function rowFor(username: string): HTMLElement {
  return screen.getByText(username).closest("div.items-center") as HTMLElement;
}

async function renderPeople() {
  render(
    <I18nProvider>
      <PeopleSection />
    </I18nProvider>,
  );
  await screen.findByText("saml-only");
}

beforeEach(() => {
  storage.clear();
  storage.set("snapotter-locale", "en");
  useAuth.mockReturnValue({
    permissions: [],
    hasPermission: () => true,
    authEnabled: true,
    role: "admin",
    totpEnabled: false,
  });
  apiGet.mockImplementation(async (path: string) => {
    if (path.startsWith("/auth/users")) return { users: USERS, maxUsers: 10 };
    if (path.startsWith("/v1/teams")) return { teams: [] };
    if (path.startsWith("/v1/roles")) return { roles: [] };
    if (path.startsWith("/v1/settings")) return { settings: {} };
    throw new Error(`unexpected GET ${path}`);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const mock of [apiGet, useAuth]) mock.mockReset();
});

describe.each([
  ["desktop", false],
  ["mobile", true],
])("SAML badge (%s layout)", (_layout, mobile) => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    if (!mobile) return;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("labels a SAML-only account SAML", async () => {
    await renderPeople();
    const row = rowFor("saml-only");
    await waitFor(() => expect(within(row).getByText(en.auth.methodSaml)).toBeInTheDocument());
    expect(within(row).queryByText(en.auth.methodSamlLocal)).toBeNull();
  });

  it("labels a SAML account with a password Local + SAML", async () => {
    await renderPeople();
    const row = rowFor("saml-with-password");
    await waitFor(() => expect(within(row).getByText(en.auth.methodSamlLocal)).toBeInTheDocument());
    expect(within(row).queryByText(en.auth.methodSaml)).toBeNull();
    // The SAML pair must not borrow the OIDC labels.
    expect(within(row).queryByText(en.auth.methodBoth)).toBeNull();
    expect(within(row).queryByText(en.auth.methodOidc)).toBeNull();
  });

  it("still labels OIDC accounts and leaves local accounts unbadged", async () => {
    await renderPeople();
    expect(within(rowFor("oidc-only")).getByText(en.auth.methodOidc)).toBeInTheDocument();

    const local = rowFor("local-user");
    expect(within(local).queryByText(en.auth.methodSaml)).toBeNull();
    expect(within(local).queryByText(en.auth.methodSamlLocal)).toBeNull();
    expect(within(local).queryByText(en.auth.methodOidc)).toBeNull();
    expect(within(local).queryByText(en.auth.methodBoth)).toBeNull();
  });
});
