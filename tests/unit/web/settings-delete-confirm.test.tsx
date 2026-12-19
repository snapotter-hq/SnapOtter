// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared/i18n/en.js";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => new Map<string, string>());
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
});

const apiGet = vi.hoisted(() => vi.fn());
const apiDelete = vi.hoisted(() => vi.fn());
const useAuth = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, apiGet, apiDelete };
});

vi.mock("@/hooks/use-auth", () => ({ useAuth }));

import {
  ApiKeysSection,
  PeopleSection,
  RolesSection,
  TeamsSection,
} from "@/components/settings/settings-dialog";
import { I18nProvider } from "@/contexts/i18n-context";
import { format } from "@/lib/format";

function renderSection(section: React.ReactNode) {
  return render(<I18nProvider>{section}</I18nProvider>);
}

const confirmDialog = () => screen.getByTestId("confirm-dialog");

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
    if (path.startsWith("/auth/users")) {
      return {
        users: [{ id: "u1", username: "alice", role: "user", team: "Default", createdAt: "" }],
        maxUsers: 5,
      };
    }
    if (path.startsWith("/v1/teams")) {
      return { teams: [{ id: "t1", name: "Design", memberCount: 2, createdAt: "" }] };
    }
    if (path.startsWith("/v1/roles")) {
      return {
        roles: [
          {
            id: "r1",
            name: "Reviewer",
            description: "",
            permissions: ["tools:use"],
            isBuiltin: false,
            userCount: 2,
          },
        ],
      };
    }
    if (path.startsWith("/v1/api-keys")) {
      return {
        apiKeys: [{ id: 1, name: "ci-key", prefix: "abc", createdAt: "", permissions: [] }],
      };
    }
    if (path.startsWith("/v1/settings")) return { settings: {} };
    throw new Error(`unexpected GET ${path}`);
  });
  apiDelete.mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const mock of [apiGet, apiDelete, useAuth]) mock.mockReset();
});

describe("Settings delete confirmations use a dialog, not window.confirm", () => {
  it("asks to type the username before deleting a user", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    renderSection(<PeopleSection />);

    fireEvent.click(await screen.findByTitle(en.common.actions));
    const deleteItem = screen.getByRole("button", { name: en.settings.people.deleteUserAction });
    deleteItem.focus();
    fireEvent.click(deleteItem);

    expect(confirmSpy).not.toHaveBeenCalled();
    const dialog = confirmDialog();
    expect(
      within(dialog).getByRole("heading", { name: en.settings.people.deleteTitle }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(format(en.settings.people.deleteBody, { username: "alice" })),
    ).toBeInTheDocument();

    const confirm = within(dialog).getByRole("button", {
      name: en.settings.people.deleteConfirmLabel,
    });
    expect(confirm).toBeDisabled();

    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "alice" } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    await waitFor(() => expect(apiDelete).toHaveBeenCalledWith("/auth/users/u1"));
    expect(screen.queryByTestId("confirm-dialog")).toBeNull();
  });

  it("gives focus back to the delete item when the user cancels", async () => {
    renderSection(<PeopleSection />);

    fireEvent.click(await screen.findByTitle(en.common.actions));
    const deleteItem = screen.getByRole("button", { name: en.settings.people.deleteUserAction });
    deleteItem.focus();
    fireEvent.click(deleteItem);

    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.queryByTestId("confirm-dialog")).toBeNull();
    expect(document.activeElement).toBe(deleteItem);
    expect(apiDelete).not.toHaveBeenCalled();
  });

  // The item lives in a menu that closes on any window click. The dialog must
  // swallow its own clicks so the item is still mounted for focus to return.
  it("returns focus after Cancel is clicked, not just after Escape", async () => {
    renderSection(<PeopleSection />);

    fireEvent.click(await screen.findByTitle(en.common.actions));
    const deleteItem = screen.getByRole("button", { name: en.settings.people.deleteUserAction });
    deleteItem.focus();
    fireEvent.click(deleteItem);

    fireEvent.click(within(confirmDialog()).getByRole("button", { name: en.common.cancel }));

    expect(screen.queryByTestId("confirm-dialog")).toBeNull();
    expect(document.activeElement).toBe(deleteItem);
    expect(apiDelete).not.toHaveBeenCalled();
  });

  it("confirms team deletion from its menu", async () => {
    renderSection(<TeamsSection />);

    fireEvent.click(await screen.findByTitle(en.common.actions));
    fireEvent.click(screen.getByRole("button", { name: en.settings.teams.deleteAction }));

    const dialog = confirmDialog();
    expect(
      within(dialog).getByText(format(en.settings.teams.deleteBody, { name: "Design" })),
    ).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: en.settings.teams.deleteConfirmLabel }),
    );

    await waitFor(() => expect(apiDelete).toHaveBeenCalledWith("/v1/teams/t1"));
  });

  it("confirms API key deletion without a typed check", async () => {
    renderSection(<ApiKeysSection />);

    fireEvent.click(await screen.findByRole("button", { name: en.a11y.deleteKey }));

    const dialog = confirmDialog();
    expect(
      within(dialog).getByRole("heading", { name: en.settings.apiKeys.deleteTitle }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    fireEvent.click(
      within(dialog).getByRole("button", { name: en.settings.apiKeys.deleteConfirmLabel }),
    );

    await waitFor(() => expect(apiDelete).toHaveBeenCalledWith("/v1/api-keys/1"));
  });

  it("names how many users a role deletion moves", async () => {
    renderSection(<RolesSection />);

    fireEvent.click(await screen.findByRole("button", { name: en.a11y.deleteRole }));

    const dialog = confirmDialog();
    expect(
      within(dialog).getByText(
        format(en.settings.roles.deleteBody, { name: "Reviewer", count: 2 }),
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: en.settings.roles.deleteConfirmLabel }),
    );

    await waitFor(() => expect(apiDelete).toHaveBeenCalledWith("/v1/roles/r1"));
  });
});
