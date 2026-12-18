// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * AUTH_ENABLED=optional (#132): the top nav offers a sign-in entry while the
 * visitor is anonymous, the dialog upgrades the session in place, and logging
 * out returns to the anonymous session without a page reload.
 *
 * The real useAuth hook and both components run here, so the test covers the
 * whole chain: config + session fetch -> hook -> nav -> dialog -> refreshAuth.
 */

const storageMap = vi.hoisted(() => new Map<string, string>());
const localStorageMock = vi.hoisted(() => ({
  getItem: vi.fn((key: string) => storageMap.get(key) ?? null),
  setItem: vi.fn((key: string, value: string) => storageMap.set(key, value)),
  removeItem: vi.fn((key: string) => storageMap.delete(key)),
  clear: vi.fn(() => storageMap.clear()),
  key: vi.fn((_index: number) => null),
  get length() {
    return storageMap.size;
  },
}));

const fetchMock = vi.hoisted(() => vi.fn());

const json = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

const CONFIG = {
  authEnabled: true,
  authOptional: true,
  anonymousRole: "user",
  anonymousPermissions: ["tools:use", "files:own", "settings:read"],
  libraryEnabled: false,
};

let signedIn = false;

beforeEach(() => {
  signedIn = false;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/v1/config/auth")) return json(CONFIG);
    if (url.includes("/api/auth/session")) {
      if (!signedIn) return json({ error: "No session" }, 401);
      return json({
        user: {
          id: "user-admin",
          username: "admin",
          role: "admin",
          mustChangePassword: false,
          permissions: ["tools:use", "files:own", "settings:read", "settings:write"],
        },
        expiresAt: null,
      });
    }
    if (url.includes("/api/auth/login")) {
      signedIn = true;
      return json({
        token: "session-token",
        user: { username: "admin", mustChangePassword: false },
      });
    }
    if (url.includes("/api/auth/logout")) {
      signedIn = false;
      return json({ ok: true });
    }
    throw new Error(`unexpected fetch in optional-auth test: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("localStorage", localStorageMock);
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("optional auth in the top nav", () => {
  it("shows a sign-in entry, upgrades the session in place, and logs back out to anonymous", async () => {
    const { AvatarDropdown } = await import("@/components/layout/avatar-dropdown");
    const { SignInDialog } = await import("@/components/layout/sign-in-dialog");

    render(
      createElement(
        "div",
        null,
        createElement(AvatarDropdown, { onSettingsClick: () => {} }),
        createElement(SignInDialog),
      ),
    );

    const menu = screen.getByTestId("user-menu");
    await waitFor(() => expect(menu).toHaveAttribute("aria-label", "anonymous"));

    fireEvent.click(menu);
    const signInEntry = await screen.findByTestId("open-sign-in");
    expect(screen.queryByText("Log out")).not.toBeInTheDocument();

    fireEvent.click(signInEntry);
    expect(await screen.findByTestId("sign-in-dialog")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "admin" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Adminpass1" } });
    fireEvent.click(screen.getByRole("button", { name: "Login" }));

    // The dialog closes and the nav settles on the real account, with no
    // navigation away from the page.
    await waitFor(() => expect(screen.queryByTestId("sign-in-dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(menu).toHaveAttribute("aria-label", "admin"));

    // The post-login config refresh must carry the bearer token, because the
    // shared-surface flags depend on the caller's identity (#6416).
    const configCalls = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes("/api/v1/config/auth"),
    );
    const lastConfigInit = configCalls.at(-1)?.[1] as RequestInit | undefined;
    expect(new Headers(lastConfigInit?.headers).get("Authorization")).toBe("Bearer session-token");

    fireEvent.click(menu);
    expect(await screen.findByText("Log out")).toBeInTheDocument();
    expect(screen.queryByTestId("open-sign-in")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Log out"));
    await waitFor(() => expect(menu).toHaveAttribute("aria-label", "anonymous"));

    fireEvent.click(menu);
    expect(await screen.findByTestId("open-sign-in")).toBeInTheDocument();
  });
});
