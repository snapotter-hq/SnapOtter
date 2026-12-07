// @vitest-environment jsdom

/**
 * Settings screens fade their "saved" / "copied" / action messages out on a
 * 2 to 3 second timer. Closing Settings before it fires must cancel it: a
 * timer left behind fires into an unmounted tree, and in the unit run it fired
 * after jsdom was torn down, failing the job with "window is not defined"
 * after every test had passed (#1619).
 *
 * setTimeout is faked (advancing with real time so findBy* still polls), so a
 * leaked timer shows up in vi.getTimerCount() and never outlives this file.
 */

import "@testing-library/jest-dom/vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { de } from "@snapotter/shared/i18n/de.js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// No working localStorage in this jsdom env (same stub as settings-api-errors).
const storage = vi.hoisted(() => new Map<string, string>());
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
});

const apiGet = vi.hoisted(() => vi.fn());
const apiPost = vi.hoisted(() => vi.fn());
const apiPut = vi.hoisted(() => vi.fn());
const apiDelete = vi.hoisted(() => vi.fn());
const useAuth = vi.hoisted(() => vi.fn());
const copyToClipboard = vi.hoisted(() => vi.fn(async () => true));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, apiGet, apiPost, apiPut, apiDelete };
});

vi.mock("@/lib/utils", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, copyToClipboard };
});

vi.mock("@/hooks/use-auth", () => ({ useAuth }));

import {
  AdminSecuritySettings,
  ApiKeysSection,
  PeopleSection,
  RolesSection,
  SettingsDialog,
  SystemSection,
  TeamsSection,
} from "@/components/settings/settings-dialog";
import { TwoFactorSettings } from "@/components/settings/two-factor-settings";
import { I18nProvider, localeLoaders } from "@/contexts/i18n-context";
import { format } from "@/lib/format";

const s = de.settings;

const user = {
  id: "u1",
  username: "ada",
  role: "user",
  team: "Default",
  createdAt: "2026-01-01T00:00:00Z",
};
const team = {
  id: "t1",
  name: "Design",
  memberCount: 0,
  storageQuota: null,
  retentionHours: null,
  createdAt: "2026-01-01T00:00:00Z",
};
const role = {
  id: "r1",
  name: "auditor",
  description: "Reads the audit log",
  permissions: ["audit:read"],
  isBuiltin: false,
  userCount: 0,
};

function renderDe(ui: ReactElement) {
  return render(<I18nProvider>{ui}</I18nProvider>);
}

function confirmDeletion(username?: string) {
  const dialog = screen.getByTestId("confirm-dialog");
  if (username !== undefined) {
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: username } });
  }
  fireEvent.click(within(dialog).getByRole("button", { name: /löschen/i }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  storage.clear();
  storage.set("snapotter-locale", "de");
  // The real de chunk import can outlast findBy's 1 s budget on a slow host (#5202).
  vi.spyOn(localeLoaders, "de").mockResolvedValue({ de });
  useAuth.mockReturnValue({
    permissions: ["security:manage"],
    hasPermission: (p: string) => p === "security:manage",
    authEnabled: true,
    role: "admin",
    totpEnabled: false,
  });
  apiGet.mockImplementation(async (path: string) => {
    if (path.startsWith("/auth/session"))
      return { user: { id: 1, username: "ada", role: "admin" } };
    if (path.startsWith("/v1/preferences")) return { preferences: {} };
    if (path.startsWith("/auth/users")) return { users: [user], maxUsers: 5 };
    if (path.startsWith("/v1/teams")) return { teams: [team] };
    if (path.startsWith("/v1/roles")) return { roles: [role] };
    if (path.startsWith("/v1/settings")) return { settings: {} };
    if (path.startsWith("/v1/api-keys")) return { apiKeys: [] };
    throw new Error(`unexpected GET ${path}`);
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const mock of [apiGet, apiPost, apiPut, apiDelete, useAuth]) mock.mockReset();
  copyToClipboard.mockClear();
});

type Flow = [name: string, run: () => Promise<void>];

const flows: Flow[] = [
  [
    "General: saving preferences (via the dialog)",
    async () => {
      apiPut.mockResolvedValueOnce({});
      renderDe(<SettingsDialog open onClose={() => {}} />);
      fireEvent.click(await screen.findByRole("button", { name: s.general.saveButton }));
      await screen.findByText(s.general.saveSuccess);
    },
  ],
  [
    "System: saving settings",
    async () => {
      apiPut.mockResolvedValueOnce({});
      renderDe(<SystemSection />);
      fireEvent.click(await screen.findByRole("button", { name: s.system.saveButton }));
      await screen.findByText(s.system.saveSuccess);
    },
  ],
  [
    "Admin security: saving settings",
    async () => {
      apiPut.mockResolvedValueOnce({});
      renderDe(<AdminSecuritySettings />);
      fireEvent.click(await screen.findByRole("button", { name: s.system.saveButton }));
      await screen.findByText(s.security.securitySettingsSaved);
    },
  ],
  [
    "People: adding a user",
    async () => {
      apiPost.mockResolvedValueOnce({});
      renderDe(<PeopleSection />);
      fireEvent.click(await screen.findByRole("button", { name: s.people.addMembersButton }));
      fireEvent.change(screen.getByPlaceholderText(s.people.usernamePlaceholder), {
        target: { value: "grace" },
      });
      fireEvent.change(screen.getByPlaceholderText(de.auth.password), {
        target: { value: "ValidPass1" },
      });
      fireEvent.click(screen.getByRole("button", { name: de.common.create }));
      await screen.findByText(s.people.createSuccess);
    },
  ],
  [
    "People: deleting a user",
    async () => {
      apiDelete.mockResolvedValueOnce({});
      renderDe(<PeopleSection />);
      fireEvent.click(await screen.findByRole("button", { name: de.common.actions }));
      fireEvent.click(screen.getByText(s.people.deleteUserAction));
      confirmDeletion("ada");
      await screen.findByText(format(s.people.deleteSuccess, { username: "ada" }));
    },
  ],
  [
    "People: copying a generated password",
    async () => {
      renderDe(<PeopleSection />);
      fireEvent.click(await screen.findByRole("button", { name: s.people.addMembersButton }));
      fireEvent.click(screen.getByRole("button", { name: de.changePassword.generateButton }));
      const copy = screen.getByPlaceholderText(de.auth.password).parentElement as HTMLElement;
      const before = vi.getTimerCount();
      await act(async () => {
        fireEvent.click(within(copy).getByRole("button"));
      });
      expect(copyToClipboard).toHaveBeenCalled();
      expect(vi.getTimerCount()).toBeGreaterThan(before);
    },
  ],
  [
    "API keys: copying a new key",
    async () => {
      apiPost.mockResolvedValueOnce({ key: "si_secret" });
      renderDe(<ApiKeysSection />);
      fireEvent.click(await screen.findByRole("button", { name: s.apiKeys.generateButton }));
      await screen.findByText("si_secret");
      const before = vi.getTimerCount();
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: de.common.copy }));
      });
      expect(copyToClipboard).toHaveBeenCalledWith("si_secret");
      expect(vi.getTimerCount()).toBeGreaterThan(before);
    },
  ],
  [
    "Teams: deleting a team",
    async () => {
      apiDelete.mockResolvedValueOnce({});
      renderDe(<TeamsSection />);
      fireEvent.click(await screen.findByRole("button", { name: de.common.actions }));
      fireEvent.click(within(screen.getByRole("menu")).getByText(s.teams.deleteAction));
      confirmDeletion();
      await screen.findByText(format(s.teams.deleteSuccess, { name: "Design" }));
    },
  ],
  [
    "Roles: deleting a role",
    async () => {
      apiDelete.mockResolvedValueOnce({});
      renderDe(<RolesSection />);
      fireEvent.click(await screen.findByRole("button", { name: de.a11y.deleteRole }));
      confirmDeletion();
      await screen.findByText(format(s.roles.deleteSuccess, { name: "auditor" }));
    },
  ],
  [
    "Two-factor: copying recovery codes",
    async () => {
      apiPost.mockResolvedValueOnce({ uri: "otpauth://totp/x?secret=ABC", recoveryCodes: ["a"] });
      renderDe(<TwoFactorSettings />);
      fireEvent.click(
        await screen.findByRole("button", { name: s.security.enableTwoFactorButton }),
      );
      fireEvent.click(
        await screen.findByRole("button", { name: s.security.twoFactorCopyRecoveryCodes }),
      );
      await screen.findByText(s.security.twoFactorCodesCopied);
    },
  ],
];

describe("Settings timers are cancelled when Settings closes", () => {
  it.each(flows)("%s", async (_name, run) => {
    await run();
    // The fade-out timer is pending while the screen is up...
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    // ...and closing Settings leaves nothing scheduled to fire later.
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("schedules nothing when a save settles after Settings has closed", async () => {
    let settle: (value: unknown) => void = () => {};
    apiPut.mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    renderDe(<AdminSecuritySettings />);
    fireEvent.click(await screen.findByRole("button", { name: s.system.saveButton }));
    expect(apiPut).toHaveBeenCalled();

    cleanup();
    settle({});
    await act(async () => {});
    expect(vi.getTimerCount()).toBe(0);
  });

  it("still clears the success message after 3 seconds while Settings stays open", async () => {
    apiPut.mockResolvedValueOnce({});
    renderDe(<AdminSecuritySettings />);
    fireEvent.click(await screen.findByRole("button", { name: s.system.saveButton }));
    await screen.findByText(s.security.securitySettingsSaved);

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.queryByText(s.security.securitySettingsSaved)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not clear error messages on a timer while Settings stays open (#1583)", async () => {
    apiPut.mockRejectedValueOnce(new Error("down"));
    renderDe(<AdminSecuritySettings />);
    fireEvent.click(await screen.findByRole("button", { name: s.system.saveButton }));
    await screen.findByText(s.security.securitySettingsFailed);

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByText(s.security.securitySettingsFailed)).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
  });
});

/** Clicks a copy control and waits until the copy has resolved into state. */
async function copyAgain(button: HTMLElement) {
  const calls = copyToClipboard.mock.calls.length;
  await act(async () => {
    fireEvent.click(button);
  });
  await waitFor(() => expect(copyToClipboard.mock.calls.length).toBe(calls + 1));
  await act(async () => {});
}

/** Opens a row's actions menu in People or Teams and picks an entry. */
async function pickRowAction(label: string, username?: string) {
  fireEvent.click(await screen.findByRole("button", { name: de.common.actions }));
  fireEvent.click(within(screen.getByRole("menu")).getByText(label));
  confirmDeletion(username);
}

type Race = {
  name: string;
  /** How long the slot's message stays up. */
  ms: number;
  /** Renders the screen and runs the first action, whose message is up on return. */
  first: () => Promise<void>;
  /** Runs the second action, whose message is up on return. */
  second: () => Promise<void>;
  /** Whether the second action's message is still on screen. */
  shown: () => boolean;
};

const has = (text: string) => () => screen.queryByText(text) !== null;

const races: Race[] = [
  {
    name: "General: saveMsg",
    ms: 3000,
    first: async () => {
      apiPut.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({});
      renderDe(<SettingsDialog open onClose={() => {}} />);
      fireEvent.click(await screen.findByRole("button", { name: s.general.saveButton }));
      await screen.findByText(s.general.saveFailed);
    },
    second: async () => {
      fireEvent.click(screen.getByRole("button", { name: s.general.saveButton }));
      await screen.findByText(s.general.saveSuccess);
    },
    shown: has(s.general.saveSuccess),
  },
  {
    name: "System: saveMsg",
    ms: 3000,
    first: async () => {
      apiPut.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({});
      renderDe(<SystemSection />);
      fireEvent.click(await screen.findByRole("button", { name: s.system.saveButton }));
      await screen.findByText(s.system.saveFailed);
    },
    second: async () => {
      fireEvent.click(screen.getByRole("button", { name: s.system.saveButton }));
      await screen.findByText(s.system.saveSuccess);
    },
    shown: has(s.system.saveSuccess),
  },
  {
    name: "Admin security: saveMsg",
    ms: 3000,
    first: async () => {
      apiPut.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({});
      renderDe(<AdminSecuritySettings />);
      fireEvent.click(await screen.findByRole("button", { name: s.system.saveButton }));
      await screen.findByText(s.security.securitySettingsFailed);
    },
    second: async () => {
      fireEvent.click(screen.getByRole("button", { name: s.system.saveButton }));
      await screen.findByText(s.security.securitySettingsSaved);
    },
    shown: has(s.security.securitySettingsSaved),
  },
  {
    name: "People: actionMsg",
    ms: 3000,
    first: async () => {
      apiDelete.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({});
      renderDe(<PeopleSection />);
      await pickRowAction(s.people.deleteUserAction, "ada");
      await screen.findByText(s.people.deleteFailed);
    },
    second: async () => {
      await pickRowAction(s.people.deleteUserAction, "ada");
      await screen.findByText(format(s.people.deleteSuccess, { username: "ada" }));
    },
    shown: has(format(s.people.deleteSuccess, { username: "ada" })),
  },
  (() => {
    let copy: HTMLElement;
    return {
      name: "People: pwCopy",
      ms: 2000,
      first: async () => {
        renderDe(<PeopleSection />);
        fireEvent.click(await screen.findByRole("button", { name: s.people.addMembersButton }));
        fireEvent.click(screen.getByRole("button", { name: de.changePassword.generateButton }));
        const row = screen.getByPlaceholderText(de.auth.password).parentElement as HTMLElement;
        copy = within(row).getByRole("button");
        await copyAgain(copy);
        expect(copy.title).toBe(s.people.passwordCopied);
      },
      second: () => copyAgain(copy),
      shown: () => copy.title === s.people.passwordCopied,
    };
  })(),
  (() => {
    let copy: HTMLElement;
    return {
      name: "API keys: copyStatus",
      ms: 2000,
      first: async () => {
        apiPost.mockResolvedValueOnce({ key: "si_secret" });
        renderDe(<ApiKeysSection />);
        fireEvent.click(await screen.findByRole("button", { name: s.apiKeys.generateButton }));
        await screen.findByText("si_secret");
        copy = screen.getByRole("button", { name: de.common.copy });
        await copyAgain(copy);
        expect(copy.querySelector(".text-success-ink")).not.toBeNull();
      },
      second: () => copyAgain(copy),
      shown: () => copy.querySelector(".text-success-ink") !== null,
    };
  })(),
  {
    name: "Teams: actionMsg",
    ms: 3000,
    first: async () => {
      apiDelete.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({});
      renderDe(<TeamsSection />);
      await pickRowAction(s.teams.deleteAction);
      await screen.findByText(s.teams.deleteFailed);
    },
    second: async () => {
      await pickRowAction(s.teams.deleteAction);
      await screen.findByText(format(s.teams.deleteSuccess, { name: "Design" }));
    },
    shown: has(format(s.teams.deleteSuccess, { name: "Design" })),
  },
  {
    name: "Roles: actionMsg",
    ms: 3000,
    first: async () => {
      apiDelete.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({});
      renderDe(<RolesSection />);
      fireEvent.click(await screen.findByRole("button", { name: de.a11y.deleteRole }));
      confirmDeletion();
      await screen.findByText(s.roles.deleteFailed);
    },
    second: async () => {
      fireEvent.click(screen.getByRole("button", { name: de.a11y.deleteRole }));
      confirmDeletion();
      await screen.findByText(format(s.roles.deleteSuccess, { name: "auditor" }));
    },
    shown: has(format(s.roles.deleteSuccess, { name: "auditor" })),
  },
  (() => {
    let copy: HTMLElement;
    return {
      name: "Two-factor: codesCopied",
      ms: 2000,
      first: async () => {
        apiPost.mockResolvedValueOnce({ uri: "otpauth://totp/x?secret=ABC", recoveryCodes: ["a"] });
        renderDe(<TwoFactorSettings />);
        fireEvent.click(
          await screen.findByRole("button", { name: s.security.enableTwoFactorButton }),
        );
        copy = await screen.findByRole("button", {
          name: s.security.twoFactorCopyRecoveryCodes,
        });
        await copyAgain(copy);
        expect(copy).toHaveTextContent(s.security.twoFactorCodesCopied);
      },
      second: () => copyAgain(copy),
      shown: () => copy.textContent?.includes(s.security.twoFactorCodesCopied) ?? false,
    };
  })(),
];

describe("A second message inside the fade window gets its full time (#1798)", () => {
  // Action A, then action B one second before A's message is due to clear.
  // A's reset timer must not take B's message down with it.
  it.each(races.map((race) => [race.name, race] as const))("%s", async (_name, race) => {
    await race.first();
    await act(async () => {
      vi.advanceTimersByTime(race.ms - 500);
    });
    await race.second();
    expect(race.shown()).toBe(true);

    // A's timer is due now. On its own it would clear the slot B just filled.
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(race.shown()).toBe(true);

    // B's own timer still clears it.
    await act(async () => {
      vi.advanceTimersByTime(race.ms);
    });
    expect(race.shown()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("A failed copy says so, and a good copy after it still gets its time (#1827)", () => {
  type Failing = {
    name: string;
    ms: number;
    /** Renders the screen and returns its copy control. */
    mount: () => Promise<HTMLElement>;
    lit: (button: HTMLElement) => boolean;
    failed: (button: HTMLElement) => boolean;
  };

  const crossed = (button: HTMLElement) => button.querySelector(".text-destructive") !== null;

  const failing: Failing[] = [
    {
      name: "People: generated password",
      ms: 2000,
      mount: async () => {
        renderDe(<PeopleSection />);
        fireEvent.click(await screen.findByRole("button", { name: s.people.addMembersButton }));
        fireEvent.click(screen.getByRole("button", { name: de.changePassword.generateButton }));
        const row = screen.getByPlaceholderText(de.auth.password).parentElement as HTMLElement;
        return within(row).getByRole("button");
      },
      lit: (copy) => copy.title === s.people.passwordCopied,
      failed: (copy) => crossed(copy) && copy.title === de.common.copyFailed,
    },
    {
      name: "API keys: new key",
      ms: 2000,
      mount: async () => {
        apiPost.mockResolvedValueOnce({ key: "si_secret" });
        renderDe(<ApiKeysSection />);
        fireEvent.click(await screen.findByRole("button", { name: s.apiKeys.generateButton }));
        await screen.findByText("si_secret");
        return screen.getByRole("button", { name: de.common.copy });
      },
      lit: (copy) => copy.querySelector(".text-success-ink") !== null,
      failed: (copy) =>
        crossed(copy) &&
        copy.title === de.common.copyFailed &&
        copy.getAttribute("aria-label") === de.common.copyFailed,
    },
  ];

  it.each(failing.map((c) => [c.name, c] as const))("%s", async (_name, c) => {
    const copy = await c.mount();
    copyToClipboard.mockResolvedValueOnce(false);
    await copyAgain(copy);
    expect(c.failed(copy)).toBe(true);
    expect(c.lit(copy)).toBe(false);
    expect(screen.getByRole("status")).toHaveTextContent(de.common.copyFailed);

    await act(async () => {
      vi.advanceTimersByTime(c.ms - 500);
    });
    await copyAgain(copy);
    expect(c.lit(copy)).toBe(true);
    expect(c.failed(copy)).toBe(false);
    expect(screen.getByRole("status")).toHaveTextContent(de.common.copied);

    // The failure's reset is due now and must leave the good copy up.
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(c.lit(copy)).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent(de.common.copied);

    await act(async () => {
      vi.advanceTimersByTime(c.ms);
    });
    expect(c.lit(copy)).toBe(false);
    expect(c.failed(copy)).toBe(false);
    expect(screen.queryByRole("status")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(failing.map((c) => [c.name, c] as const))(
    "%s: a failure left alone clears on its own",
    async (_name, c) => {
      const copy = await c.mount();
      copyToClipboard.mockResolvedValueOnce(false);
      await copyAgain(copy);
      expect(c.failed(copy)).toBe(true);
      expect(screen.getByRole("status")).toHaveTextContent(de.common.copyFailed);

      await act(async () => {
        vi.advanceTimersByTime(c.ms);
      });
      expect(c.failed(copy)).toBe(false);
      expect(screen.queryByRole("status")).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("People: the copy-this-password warning stays up after a failed copy", async () => {
    const copy = await failing[0].mount();
    expect(screen.getByText(s.people.copyPasswordWarning)).toBeInTheDocument();
    copyToClipboard.mockResolvedValueOnce(false);
    await copyAgain(copy);
    expect(screen.getByText(s.people.copyPasswordWarning)).toBeInTheDocument();

    await copyAgain(copy);
    expect(screen.queryByText(s.people.copyPasswordWarning)).toBeNull();
  });

  it("API keys: a new key does not inherit the last key's failure", async () => {
    const copy = await failing[1].mount();
    copyToClipboard.mockResolvedValueOnce(false);
    await copyAgain(copy);
    expect(failing[1].failed(copy)).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent(de.common.copyFailed);

    apiPost.mockResolvedValueOnce({ key: "si_second" });
    fireEvent.click(screen.getByRole("button", { name: s.apiKeys.generateButton }));
    await screen.findByText("si_second");
    const fresh = screen.getByRole("button", { name: de.common.copy });
    expect(fresh.querySelector(".text-destructive")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("Settings components schedule no raw timers", () => {
  // A bare setTimeout in a component outlives an unmount. Use the
  // useTimeouts() hook, which clears pending timers when the component goes.
  const dir = join(__dirname, "../../../apps/web/src/components/settings");
  const files = readdirSync(dir).filter((f) => f.endsWith(".tsx"));

  it.each(files)("%s", (file) => {
    const offenders = readFileSync(join(dir, file), "utf8")
      .split("\n")
      .flatMap((line, i) => (/\bsetTimeout\s*\(/.test(line) ? [`${i + 1}: ${line.trim()}`] : []));
    expect(offenders).toEqual([]);
  });
});
