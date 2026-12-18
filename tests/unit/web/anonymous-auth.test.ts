// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import type { Permission } from "@snapotter/shared";
import { en } from "@snapotter/shared";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

vi.mock("@/stores/connection-store", () => ({
  useConnectionStore: {
    subscribe: () => () => {},
  },
}));

vi.mock("@/lib/api", () => ({
  formatHeaders: () => new Headers(),
  clearToken: vi.fn(),
  apiGet: vi.fn(async () => ({ settings: {} })),
}));

describe("useAuth anonymous happy path", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.resetModules();
  });

  it("sets role to admin when authEnabled is false", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ authEnabled: false }),
    });

    const { renderHook, act } = await import("@testing-library/react");
    const { useAuth } = await import("@/hooks/use-auth");

    const { result } = renderHook(() => useAuth());

    await act(async () => {});

    expect(result.current.loading).toBe(false);
    expect(result.current.authEnabled).toBe(false);
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.role).toBe("admin");
  });

  it("includes settings:write in anonymous permissions", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ authEnabled: false }),
    });

    const { renderHook, act } = await import("@testing-library/react");
    const { useAuth } = await import("@/hooks/use-auth");

    const { result } = renderHook(() => useAuth());

    await act(async () => {});

    expect(result.current.hasPermission("settings:write")).toBe(true);
    expect(result.current.hasPermission("settings:read")).toBe(true);
  });

  it("includes all 17 admin permissions in anonymous mode", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ authEnabled: false }),
    });

    const { renderHook, act } = await import("@testing-library/react");
    const { useAuth } = await import("@/hooks/use-auth");

    const { result } = renderHook(() => useAuth());

    await act(async () => {});

    const allPermissions: Record<Permission, true> = {
      "tools:use": true,
      "files:own": true,
      "files:all": true,
      "apikeys:own": true,
      "apikeys:all": true,
      "pipelines:own": true,
      "pipelines:all": true,
      "settings:read": true,
      "settings:write": true,
      "users:manage": true,
      "teams:manage": true,
      "features:manage": true,
      "system:health": true,
      "audit:read": true,
      "compliance:manage": true,
      "webhooks:manage": true,
      "security:manage": true,
    };
    const expectedPerms = Object.keys(allPermissions);
    expect(expectedPerms).toHaveLength(17);
    expect(result.current.permissions).toEqual(expectedPerms);
    for (const perm of expectedPerms) {
      expect(result.current.hasPermission(perm)).toBe(true);
    }
  });

  it("renders Login Attempt Limit and Audit Log Retention in SystemSection when authEnabled is false", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ authEnabled: false }),
    });

    const { cleanup, render, screen } = await import("@testing-library/react");
    const { SystemSection } = await import("@/components/settings/settings-dialog");

    try {
      render(createElement(SystemSection));

      expect(await screen.findByText(en.settings.system.heading)).toBeInTheDocument();
      expect(
        await screen.findByRole("spinbutton", { name: en.settings.system.loginAttemptLimitLabel }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("spinbutton", { name: en.settings.dataRetention.auditRetentionDays }),
      ).toBeInTheDocument();
    } finally {
      cleanup();
    }
  });

  it("does not call session endpoint when auth is disabled", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ authEnabled: false }),
    });

    const { renderHook, act } = await import("@testing-library/react");
    const { useAuth } = await import("@/hooks/use-auth");

    renderHook(() => useAuth());

    await act(async () => {});

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/config/auth");
  });

  it("does NOT grant admin when authEnabled is true and session fails", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ authEnabled: true }),
      })
      .mockResolvedValueOnce({
        // A real "not signed in": 401 is what the server sends for an absent or
        // expired session, and it is the only kind of failure that signs out.
        ok: false,
        status: 401,
        json: async () => ({ error: "Not authenticated" }),
      });

    const { renderHook, act } = await import("@testing-library/react");
    const { useAuth } = await import("@/hooks/use-auth");

    const { result } = renderHook(() => useAuth());

    await act(async () => {});

    expect(result.current.loading).toBe(false);
    expect(result.current.authEnabled).toBe(true);
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.role).toBeNull();
    expect(result.current.permissions).toEqual([]);
  });
});

describe("useAuth with a restricted anonymous role (#778)", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.resetModules();
  });

  it("adopts the server's role, permissions, and library flag", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        authEnabled: false,
        anonymousRole: "user",
        anonymousPermissions: ["tools:use", "files:own", "settings:read"],
        libraryEnabled: false,
        pipelinesEnabled: false,
        apiKeysEnabled: false,
        jobHistoryEnabled: false,
        toolPresetsEnabled: false,
      }),
    });

    const { renderHook, act } = await import("@testing-library/react");
    const { useAuth } = await import("@/hooks/use-auth");

    const { result } = renderHook(() => useAuth());
    await act(async () => {});

    expect(result.current.role).toBe("user");
    expect(result.current.hasPermission("tools:use")).toBe(true);
    expect(result.current.hasPermission("settings:read")).toBe(true);
    expect(result.current.hasPermission("settings:write")).toBe(false);
    expect(result.current.hasPermission("users:manage")).toBe(false);
    expect(result.current.libraryEnabled).toBe(false);
    expect(result.current.pipelinesEnabled).toBe(false);
    expect(result.current.apiKeysEnabled).toBe(false);
    expect(result.current.jobHistoryEnabled).toBe(false);
    expect(result.current.toolPresetsEnabled).toBe(false);
  });

  it("keeps the library flag on when the server omits it, matching older behavior", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ authEnabled: false }),
    });

    const { renderHook, act } = await import("@testing-library/react");
    const { useAuth } = await import("@/hooks/use-auth");

    const { result } = renderHook(() => useAuth());
    await act(async () => {});

    expect(result.current.libraryEnabled).toBe(true);
    expect(result.current.pipelinesEnabled).toBe(true);
    expect(result.current.apiKeysEnabled).toBe(true);
    expect(result.current.jobHistoryEnabled).toBe(true);
    expect(result.current.toolPresetsEnabled).toBe(true);
  });

  it("withholds tool presets for an optional-auth anonymous visitor", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          authEnabled: true,
          authOptional: true,
          anonymousRole: "user",
          anonymousPermissions: ["tools:use", "files:own", "settings:read"],
          toolPresetsEnabled: false,
        }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ error: "Not authenticated" }),
      });

    const { renderHook, act } = await import("@testing-library/react");
    const { useAuth } = await import("@/hooks/use-auth");

    const { result } = renderHook(() => useAuth());
    await act(async () => {});

    expect(result.current.authOptional).toBe(true);
    expect(result.current.isAnonymous).toBe(true);
    expect(result.current.toolPresetsEnabled).toBe(false);
  });

  it("keeps tool presets for a signed-in session on an optional-auth instance", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          authEnabled: true,
          authOptional: true,
          anonymousRole: "user",
          anonymousPermissions: ["tools:use", "files:own", "settings:read"],
          toolPresetsEnabled: true,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          user: {
            id: "user-1",
            username: "user",
            role: "user",
            permissions: ["tools:use", "files:own"],
          },
        }),
      });

    const { renderHook, act } = await import("@testing-library/react");
    const { useAuth } = await import("@/hooks/use-auth");

    const { result } = renderHook(() => useAuth());
    await act(async () => {});

    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.toolPresetsEnabled).toBe(true);
  });

  it("hides the Settings entry when the role has no settings:read", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        authEnabled: false,
        anonymousRole: "guest",
        anonymousPermissions: ["tools:use", "files:own"],
        libraryEnabled: false,
      }),
    });

    const { act, cleanup, fireEvent, render, screen } = await import("@testing-library/react");
    const { AvatarDropdown } = await import("@/components/layout/avatar-dropdown");

    try {
      await act(async () => {
        render(createElement(AvatarDropdown, { onSettingsClick: () => {} }));
      });
      fireEvent.click(screen.getByTestId("user-menu"));
      expect(screen.queryByTestId("open-settings")).toBeNull();
    } finally {
      cleanup();
    }
  });
});

describe("useAuth totpEnabled", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.resetModules();
  });

  it("reflects session.user.totpEnabled when authenticated", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ authEnabled: true }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          user: { role: "admin", permissions: [], totpEnabled: true },
        }),
      });

    const { renderHook, act } = await import("@testing-library/react");
    const { useAuth } = await import("@/hooks/use-auth");

    const { result } = renderHook(() => useAuth());

    await act(async () => {});

    expect(result.current.totpEnabled).toBe(true);
  });

  it("defaults to false when the session omits totpEnabled", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ authEnabled: true }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ user: { role: "admin", permissions: [] } }),
      });

    const { renderHook, act } = await import("@testing-library/react");
    const { useAuth } = await import("@/hooks/use-auth");

    const { result } = renderHook(() => useAuth());

    await act(async () => {});

    expect(result.current.totpEnabled).toBe(false);
  });
});

describe("useAuth hasPermission", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.resetModules();
  });

  it("returns false for permissions not in the list", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ authEnabled: false }),
    });

    const { renderHook, act } = await import("@testing-library/react");
    const { useAuth } = await import("@/hooks/use-auth");

    const { result } = renderHook(() => useAuth());

    await act(async () => {});

    expect(result.current.hasPermission("nonexistent:permission")).toBe(false);
  });
});

describe("useAuth when /api/v1/config/auth fails (#2297)", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.resetModules();
  });

  it.each([
    [429, { error: "Rate limit exceeded, retry in 1 minute" }],
    [500, { error: "Internal server error" }],
    [503, { error: "Service unavailable" }],
  ])("does not treat a %i response as 'auth disabled'", async (status, body) => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce({ ok: false, status, json: async () => body });

    const { renderHook, act } = await import("@testing-library/react");
    const { useAuth } = await import("@/hooks/use-auth");

    const { result } = renderHook(() => useAuth());
    await act(async () => {});

    // The same outcome as an unreachable server: keep loading, never anonymous admin.
    expect(result.current.loading).toBe(true);
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.role).toBeNull();
    vi.useRealTimers();
  });

  it("treats a 200 whose body is not an auth config as a failure too", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ oops: true }),
      });

      const { renderHook, act } = await import("@testing-library/react");
      const { useAuth } = await import("@/hooks/use-auth");

      const { result } = renderHook(() => useAuth());
      await act(async () => {});

      expect(result.current.loading).toBe(true);
      expect(result.current.role).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps growing the delay when the failure is the session check, not the config", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      fetchMock.mockImplementation(async (url: string) => {
        if (url.endsWith("/api/v1/config/auth")) {
          return { ok: true, status: 200, json: async () => ({ authEnabled: true }) };
        }
        throw new TypeError("network error on the session call");
      });

      const { renderHook, act } = await import("@testing-library/react");
      const { useAuth } = await import("@/hooks/use-auth");

      renderHook(() => useAuth());
      await act(async () => {});
      await act(async () => {
        await vi.advanceTimersByTimeAsync(31_000);
      });

      const sessionCalls = fetchMock.mock.calls.filter(([url]) =>
        String(url).endsWith("/api/auth/session"),
      );
      // Attempts at 0, 1, 3, 7, 15 and 31 seconds, not one a second.
      expect(sessionCalls).toHaveLength(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries on its own, with a growing delay, and recovers the same consumer", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      fetchMock
        .mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({}) })
        .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ authEnabled: false }),
        });

      const { renderHook, act } = await import("@testing-library/react");
      const { useAuth } = await import("@/hooks/use-auth");

      const { result } = renderHook(() => useAuth());
      await act(async () => {});
      expect(result.current.loading).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // First retry after 1s, second after 2s.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(result.current.loading).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(result.current.loading).toBe(false);
      expect(result.current.authEnabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("logs the failure instead of swallowing it, and stops retrying when unmounted", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      fetchMock.mockResolvedValue({ ok: false, status: 503, json: async () => ({}) });

      const { renderHook, act } = await import("@testing-library/react");
      const { useAuth } = await import("@/hooks/use-auth");

      const { unmount } = renderHook(() => useAuth());
      await act(async () => {});
      expect(warn).toHaveBeenCalledWith(
        expect.stringMatching(/Auth check failed/),
        expect.any(Error),
      );

      unmount();
      const calls = fetchMock.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });
      expect(fetchMock.mock.calls.length).toBe(calls);
    } finally {
      vi.useRealTimers();
    }
  });

  it("caps the retry delay", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      fetchMock.mockResolvedValue({ ok: false, status: 503, json: async () => ({}) });

      const { renderHook, act } = await import("@testing-library/react");
      const { useAuth } = await import("@/hooks/use-auth");

      renderHook(() => useAuth());
      await act(async () => {});
      // 1 + 2 + 4 + 8 + 16 s of waiting reaches the 30s cap on the next attempt.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(31_000);
      });
      const before = fetchMock.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });

      expect(fetchMock.mock.calls.length - before).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("useAuth when the session check fails (#2355)", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.resetModules();
  });

  async function renderWithSession(status: number, body: unknown = {}) {
    fetchMock
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ authEnabled: true }) })
      .mockResolvedValueOnce({ ok: false, status, json: async () => body });

    const { renderHook, act } = await import("@testing-library/react");
    const { clearToken } = await import("@/lib/api");
    const { useAuth } = await import("@/hooks/use-auth");
    vi.mocked(clearToken).mockClear();

    const { result } = renderHook(() => useAuth());
    await act(async () => {});
    return { result, clearToken: vi.mocked(clearToken) };
  }

  it.each([[429], [500], [503]])(
    "keeps the session and retries on a %i instead of signing the user out",
    async (status) => {
      vi.useFakeTimers();
      vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const { result, clearToken } = await renderWithSession(status);

        expect(clearToken).not.toHaveBeenCalled();
        expect(result.current.loading).toBe(true);
        expect(result.current.isAuthenticated).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([
    [401, "not signed in"],
    [403, "the account is disabled"],
  ])("signs the user out on a %i, which is what %s means", async (status) => {
    const { result, clearToken } = await renderWithSession(status);

    expect(clearToken).toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
    expect(result.current.authEnabled).toBe(true);
    expect(result.current.isAuthenticated).toBe(false);
  });
});
