// @vitest-environment jsdom

/**
 * Settings keeps a section's draft in local state, so closing the dialog or
 * switching sections unmounts it. Escape, the backdrop, the close button and
 * the nav all warned nobody and threw the draft away (#5440). This pins the
 * guard: dirty sections prompt, clean ones leave, and the prompt's answers
 * behave.
 */

import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared/i18n/en.js";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => new Map<string, string>());
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
});

const apiGet = vi.hoisted(() => vi.fn());
const apiPut = vi.hoisted(() => vi.fn());
const useAuth = vi.hoisted(() => vi.fn());
const mobile = vi.hoisted(() => ({ value: false }));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, apiGet, apiPut };
});

vi.mock("@/hooks/use-auth", () => ({ useAuth }));
vi.mock("@/hooks/use-mobile", () => ({ useMobile: () => mobile.value }));

import { SettingsDialog } from "@/components/settings/settings-dialog";
import { I18nProvider } from "@/contexts/i18n-context";

const s = en.settings;

function renderDialog() {
  const onClose = vi.fn();
  render(
    <I18nProvider>
      <SettingsDialog open onClose={onClose} />
    </I18nProvider>,
  );
  return onClose;
}

/** Escape as the browser sends it: at the focused element, bubbling to window. */
function pressEscape() {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
}

/** Waits until the General tab's preference load has landed. */
async function waitForGeneral() {
  await screen.findByText("ada");
  await waitFor(() => expect(apiGet).toHaveBeenCalledWith("/v1/preferences"));
  await act(async () => {});
}

function changeDefaultView(value: string) {
  fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value } });
}

function prompt() {
  return screen.queryByTestId("confirm-dialog");
}

beforeEach(() => {
  storage.clear();
  mobile.value = false;
  useAuth.mockReturnValue({
    authEnabled: true,
    loading: false,
    username: "ada",
    role: "admin",
    permissions: ["settings:read", "settings:write", "security:manage"],
    hasPermission: () => true,
    totpEnabled: false,
    hasLocalPassword: true,
  });
  apiGet.mockImplementation(async (path: string) => {
    if (path.startsWith("/auth/session")) {
      return { user: { id: 1, username: "ada", role: "admin" } };
    }
    if (path.startsWith("/v1/preferences")) {
      return { preferences: { defaultToolView: "sidebar" } };
    }
    if (path.startsWith("/v1/settings")) {
      return {
        settings: {
          fileUploadLimitMb: "100",
          loginAttemptLimit: "5",
          tempFileMaxAgeHours: "24",
          disabledTools: "[]",
        },
      };
    }
    throw new Error(`unexpected GET ${path}`);
  });
  apiPut.mockResolvedValue({});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const mock of [apiGet, apiPut, useAuth]) mock.mockReset();
});

describe("clean settings close without a prompt", () => {
  it("closes on Escape", async () => {
    const onClose = renderDialog();
    await waitForGeneral();

    pressEscape();

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(prompt()).toBeNull();
  });

  it("closes on the close button", async () => {
    const onClose = renderDialog();
    await waitForGeneral();

    fireEvent.click(screen.getByRole("button", { name: en.a11y.closeSettings }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(prompt()).toBeNull();
  });

  it("closes on a backdrop click", async () => {
    const onClose = renderDialog();
    await waitForGeneral();

    const backdrop = document.querySelector(".backdrop-blur-sm");
    expect(backdrop).not.toBeNull();
    fireEvent.click(backdrop as Element);

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(prompt()).toBeNull();
  });
});

describe("a dirty section prompts before it is thrown away", () => {
  it("asks on Escape and keeps editing focused", async () => {
    const onClose = renderDialog();
    await waitForGeneral();
    changeDefaultView("fullscreen");

    pressEscape();

    expect(onClose).not.toHaveBeenCalled();
    const dialog = prompt();
    expect(dialog).not.toBeNull();
    await waitFor(() =>
      expect(
        within(dialog as HTMLElement).getByRole("button", { name: s.discardKeepEditing }),
      ).toHaveFocus(),
    );
  });

  it("keeps the dialog open when the user picks Keep editing", async () => {
    const onClose = renderDialog();
    await waitForGeneral();
    changeDefaultView("fullscreen");
    pressEscape();

    fireEvent.click(screen.getByRole("button", { name: s.discardKeepEditing }));

    expect(prompt()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("closes when the user discards", async () => {
    const onClose = renderDialog();
    await waitForGeneral();
    changeDefaultView("fullscreen");
    pressEscape();

    fireEvent.click(screen.getByRole("button", { name: s.discardConfirm }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Escape answers the prompt, not the settings dialog behind it", async () => {
    const onClose = renderDialog();
    await waitForGeneral();
    changeDefaultView("fullscreen");
    pressEscape();
    expect(prompt()).not.toBeNull();

    pressEscape();

    expect(prompt()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("prompts before a section switch and switches on discard", async () => {
    renderDialog();
    await waitForGeneral();
    changeDefaultView("fullscreen");

    fireEvent.click(screen.getByRole("button", { name: s.nav.systemSettings }));

    expect(prompt()).not.toBeNull();
    expect(screen.getByRole("heading", { name: s.general.heading })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: s.discardConfirm }));

    await screen.findByRole("heading", { name: s.system.heading });
    expect(prompt()).toBeNull();
  });

  it("routes the backdrop through the prompt too", async () => {
    const onClose = renderDialog();
    await waitForGeneral();
    changeDefaultView("fullscreen");

    fireEvent.click(document.querySelector(".backdrop-blur-sm") as Element);

    expect(onClose).not.toHaveBeenCalled();
    expect(prompt()).not.toBeNull();
  });
});

describe("Save from the prompt", () => {
  it("persists the draft and then closes", async () => {
    const onClose = renderDialog();
    await waitForGeneral();
    changeDefaultView("fullscreen");
    pressEscape();

    fireEvent.click(screen.getByRole("button", { name: s.discardSave }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(apiPut).toHaveBeenCalledWith("/v1/preferences", { defaultToolView: "fullscreen" });
  });

  it("stays open with the section's error when the save fails", async () => {
    const onClose = renderDialog();
    await waitForGeneral();
    changeDefaultView("fullscreen");
    apiPut.mockRejectedValueOnce(new Error("down"));
    pressEscape();

    fireEvent.click(screen.getByRole("button", { name: s.discardSave }));

    await waitFor(() => expect(prompt()).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(s.general.saveFailed);
  });

  it("leaves a saved section clean, so the next Escape closes", async () => {
    const onClose = renderDialog();
    await waitForGeneral();
    changeDefaultView("fullscreen");
    fireEvent.click(screen.getByRole("button", { name: s.general.saveButton }));
    await screen.findByRole("status");
    // The section reports clean in a passive effect, which can land a tick
    // after the banner's DOM mutation.
    await act(async () => {});

    pressEscape();

    expect(prompt()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("the other Save-backed sections report their draft", () => {
  it("System: an edited number prompts", async () => {
    const onClose = renderDialog();
    await waitForGeneral();
    fireEvent.click(screen.getByRole("button", { name: s.nav.systemSettings }));
    await screen.findByRole("heading", { name: s.system.heading });

    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "101" } });
    pressEscape();

    expect(onClose).not.toHaveBeenCalled();
    expect(prompt()).not.toBeNull();
  });

  it("Security: an edited admin setting prompts", async () => {
    const onClose = renderDialog();
    await waitForGeneral();
    fireEvent.click(screen.getByRole("button", { name: s.nav.security }));
    await screen.findByText(s.security.adminHeading);

    fireEvent.click(screen.getByRole("switch", { name: s.security.passwordRequireUppercase }));
    pressEscape();

    expect(onClose).not.toHaveBeenCalled();
    expect(prompt()).not.toBeNull();
  });

  it("Tools: a toggled tool prompts", async () => {
    const onClose = renderDialog();
    await waitForGeneral();
    fireEvent.click(screen.getByRole("button", { name: s.nav.tools }));
    await screen.findByRole("heading", { name: s.tools.heading });

    fireEvent.click(screen.getAllByRole("switch")[0]);
    pressEscape();

    expect(onClose).not.toHaveBeenCalled();
    expect(prompt()).not.toBeNull();
  });

  it("Tools: disabling a tool and enabling it again is clean", async () => {
    const onClose = renderDialog();
    await waitForGeneral();
    fireEvent.click(screen.getByRole("button", { name: s.nav.tools }));
    await screen.findByRole("heading", { name: s.tools.heading });

    const toggle = screen.getAllByRole("switch")[0];
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    pressEscape();

    expect(prompt()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("the mobile layout is guarded too", () => {
  it("prompts from the mobile close button and discards", async () => {
    mobile.value = true;
    const onClose = renderDialog();
    await waitForGeneral();
    changeDefaultView("fullscreen");

    fireEvent.click(screen.getByRole("button", { name: en.a11y.closeSettings }));
    expect(onClose).not.toHaveBeenCalled();
    expect(prompt()).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: s.discardConfirm }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // The mobile root traps focus on the whole layout, and the confirm traps its
  // own dialog inside it. Both used to answer the same Shift+Tab, so focus left
  // the prompt through the Settings chrome behind it (#5686).
  it("wraps Shift+Tab inside the nested confirm instead of leaving for the Settings chrome", async () => {
    mobile.value = true;
    renderDialog();
    await waitForGeneral();
    changeDefaultView("fullscreen");
    pressEscape();

    const dialog = prompt() as HTMLElement;
    const keepEditing = within(dialog).getByRole("button", { name: s.discardKeepEditing });
    const save = within(dialog).getByRole("button", { name: s.discardSave });
    await waitFor(() => expect(keepEditing).toHaveFocus());

    fireEvent.keyDown(keepEditing, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(save);

    fireEvent.keyDown(save, { key: "Tab" });
    expect(document.activeElement).toBe(keepEditing);
  });

  // WebKit's own Shift+Tab default can leave the prompt from its last answer.
  // The trap has to walk back itself, and the outer mobile trap must not then
  // jump focus to the close button behind the prompt.
  it("handles Shift+Tab from the prompt's last answer itself", async () => {
    mobile.value = true;
    renderDialog();
    await waitForGeneral();
    changeDefaultView("fullscreen");
    pressEscape();

    const dialog = prompt() as HTMLElement;
    const discard = within(dialog).getByRole("button", { name: s.discardConfirm });
    const save = within(dialog).getByRole("button", { name: s.discardSave });

    save.focus();
    const event = createEvent.keyDown(save, { key: "Tab", shiftKey: true, cancelable: true });
    save.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(discard);
  });
});
