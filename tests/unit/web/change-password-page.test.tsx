// @vitest-environment jsdom

/**
 * Behaviour of the forced change-password page that isn't about the language
 * of its errors (#1569): a successful change is never reported as a failure,
 * the inputs don't hard-code a minimum length, and every broken rule is
 * listed at once.
 */

import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared/i18n/en.js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

// The jsdom env here has no working localStorage; the provider reads the
// stored locale choice from it (same stub as change-password-errors.test.tsx).
const storage = vi.hoisted(() => new Map<string, string>());
const storageFails = vi.hoisted(() => ({ set: false, remove: false }));
// The page shows and offers the signed-in name. The session is the source of
// truth; storage is only a fallback for a browser whose config has not loaded (#2317).
const auth = vi.hoisted(() => ({ username: null as string | null }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ username: auth.username }) }));

vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (storageFails.set) throw new Error("QuotaExceededError");
    storage.set(k, v);
  },
  removeItem: (k: string) => {
    if (storageFails.remove) throw new Error("SecurityError");
    storage.delete(k);
  },
  clear: () => storage.clear(),
});

import { I18nProvider } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { ChangePasswordPage } from "@/pages/change-password-page";

const originalLocation = window.location;
const fetchMock = vi.fn();
const submitSpy = vi.fn();

beforeEach(() => {
  storage.clear();
  auth.username = null;
  storageFails.set = false;
  storageFails.remove = false;
  storage.set("snapotter-locale", "en");
  vi.stubGlobal("fetch", fetchMock);
  // jsdom doesn't implement form submission; the page's post-success navigation is one.
  vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(submitSpy);
});

afterEach(() => {
  vi.stubGlobal("location", originalLocation);
  cleanup();
  fetchMock.mockReset();
  submitSpy.mockReset();
  vi.restoreAllMocks();
});

function answer(status: number, body: Record<string, unknown>) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

async function fillAndSubmit(newPassword = "new-Password1") {
  render(
    <I18nProvider>
      <ChangePasswordPage />
    </I18nProvider>,
  );
  fireEvent.change(await screen.findByLabelText(en.changePassword.currentPasswordLabel), {
    target: { value: "old-Password1" },
  });
  fireEvent.change(screen.getByLabelText(en.changePassword.newPasswordLabel), {
    target: { value: newPassword },
  });
  fireEvent.change(screen.getByLabelText(en.changePassword.confirmPasswordLabel), {
    target: { value: newPassword },
  });
  fireEvent.click(screen.getByRole("button", { name: en.changePassword.changeButton }));
}

describe("a successful change is never reported as a failure", () => {
  it("still goes on to the save-password navigation when storage is blocked", async () => {
    storageFails.set = true;
    answer(200, {});

    await fillAndSubmit();

    await waitFor(() => expect(submitSpy).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(en.changePassword.failedError)).toBeNull();
  });

  it("offers the browser the stored username even when the welcome flag cannot be written", async () => {
    storageFails.set = true;
    storage.set("snapotter-username", "alice");
    let offered = "";
    submitSpy.mockImplementation(function (this: HTMLFormElement) {
      offered = this.querySelector<HTMLInputElement>("input[name=username]")?.value ?? "";
    });
    answer(200, {});

    await fillAndSubmit();

    await waitFor(() => expect(submitSpy).toHaveBeenCalledTimes(1));
    expect(offered).toBe("alice");
  });

  it("submits a POST form to the app root, which the API answers with a redirect (#2088)", async () => {
    let method = "";
    let path = "";
    submitSpy.mockImplementation(function (this: HTMLFormElement) {
      method = this.method;
      path = new URL(this.action).pathname;
    });
    answer(200, {});

    await fillAndSubmit();

    await waitFor(() => expect(submitSpy).toHaveBeenCalledTimes(1));
    expect(method).toBe("post");
    expect(path).toBe("/");
  });

  it("keeps the button disabled once the change succeeded, so a second click cannot resend", async () => {
    answer(200, {});

    await fillAndSubmit();

    await waitFor(() => expect(submitSpy).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: en.changePassword.changingButton })).toBeDisabled();
  });

  it("falls back to a plain navigation when the save-password form cannot be submitted", async () => {
    answer(200, {});
    submitSpy.mockImplementation(() => {
      throw new Error("blocked");
    });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });

    await fillAndSubmit();

    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(en.changePassword.failedError)).toBeNull();
  });
});

describe("the password inputs", () => {
  it("leave the minimum length to the server's policy", async () => {
    render(
      <I18nProvider>
        <ChangePasswordPage />
      </I18nProvider>,
    );
    const newPassword = await screen.findByLabelText(en.changePassword.newPasswordLabel);

    expect(newPassword).not.toHaveAttribute("minlength");
    expect(screen.getByLabelText(en.changePassword.confirmPasswordLabel)).not.toHaveAttribute(
      "minlength",
    );
  });
});

describe("every broken rule is listed at once", () => {
  it("shows one line per rule the server names", async () => {
    answer(400, {
      code: "VALIDATION_ERROR",
      rule: "minLength",
      rules: ["minLength", "uppercase", "special"],
      minLength: 12,
    });

    await fillAndSubmit("short");

    const alert = await screen.findByRole("alert");
    // The list sits inside the alert region, not on it, so the items keep list semantics.
    const lines = within(within(alert).getByRole("list"))
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(lines).toEqual([
      format(en.errors.passwordTooShort, { minLength: 12 }),
      en.errors.passwordNeedsUppercase,
      en.errors.passwordNeedsSpecial,
    ]);
  });

  it("shows a single rule as a plain message, as before", async () => {
    answer(400, { code: "VALIDATION_ERROR", rule: "digit", rules: ["digit"] });

    await fillAndSubmit("NoDigitsHere");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(en.errors.passwordNeedsDigit);
    expect(alert.querySelector("li")).toBeNull();
  });

  it("still words a response that only carries `rule`", async () => {
    answer(400, { code: "VALIDATION_ERROR", rule: "lowercase" });

    await fillAndSubmit("ALLUPPER1");

    expect(await screen.findByText(en.errors.passwordNeedsLowercase)).toBeVisible();
  });
});

describe("a refused change stays on the page", () => {
  it("does not navigate and re-enables the button when the server refuses the password", async () => {
    answer(400, { code: "VALIDATION_ERROR", rule: "digit", rules: ["digit"] });

    await fillAndSubmit("NoDigitsHere");

    expect(await screen.findByText(en.errors.passwordNeedsDigit)).toBeVisible();
    expect(submitSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: en.changePassword.changeButton })).toBeEnabled();
  });

  it("does not navigate and re-enables the button when the request itself fails", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    await fillAndSubmit();

    expect(await screen.findByText(en.changePassword.failedError)).toBeVisible();
    expect(submitSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: en.changePassword.changeButton })).toBeEnabled();
  });

  it("clears the sign-in link when a later attempt fails for another reason", async () => {
    answer(409, { code: "PASSWORD_CHANGED" });

    await fillAndSubmit();

    expect(await screen.findByRole("link", { name: en.auth.loginButton })).toBeVisible();

    answer(400, { code: "VALIDATION_ERROR", rule: "digit", rules: ["digit"] });
    fireEvent.click(screen.getByRole("button", { name: en.changePassword.changeButton }));

    expect(await screen.findByText(en.errors.passwordNeedsDigit)).toBeVisible();
    expect(screen.queryByRole("link", { name: en.auth.loginButton })).toBeNull();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("still shows the sign-in link when storage refuses removeItem on PASSWORD_CHANGED", async () => {
    storageFails.remove = true;
    answer(409, { code: "PASSWORD_CHANGED" });

    await fillAndSubmit();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(en.settings.security.passwordChangedElsewhere);
    expect(screen.getByRole("link", { name: en.auth.loginButton })).toHaveAttribute(
      "href",
      "/login",
    );
    expect(screen.queryByText(en.changePassword.failedError)).toBeNull();
  });
});

// The page can't read passwordMinLength before the user has a usable password,
// so Generate starts at the default length and learns the minimum from the
// server's 400 (#2027).
describe("Generate sizes the password to the policy", () => {
  const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

  async function renderWithCurrentPassword() {
    render(
      <I18nProvider>
        <ChangePasswordPage />
      </I18nProvider>,
    );
    fireEvent.change(await screen.findByLabelText(en.changePassword.currentPasswordLabel), {
      target: { value: "old-Password1" },
    });
  }

  it("starts at the default, then meets the minimum the server named", async () => {
    answer(400, {
      code: "VALIDATION_ERROR",
      rule: "minLength",
      rules: ["minLength"],
      minLength: 48,
    });
    await renderWithCurrentPassword();

    fireEvent.click(screen.getByRole("button", { name: en.changePassword.generateForMeButton }));
    expect(field(en.changePassword.newPasswordLabel).value.split("-")).toHaveLength(5);

    fireEvent.click(screen.getByRole("checkbox", { name: en.changePassword.savedConfirm }));
    fireEvent.click(screen.getByRole("button", { name: en.changePassword.changeButton }));
    expect(
      await screen.findByText(format(en.errors.passwordTooShort, { minLength: 48 })),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: en.changePassword.regenerateButton }));
    const generated = field(en.changePassword.newPasswordLabel).value;
    expect(generated.length).toBeGreaterThanOrEqual(48);
    expect(field(en.changePassword.confirmPasswordLabel).value).toBe(generated);
  });

  it("stays at the default when the refusal names no minimum", async () => {
    answer(400, { code: "VALIDATION_ERROR", rule: "digit", rules: ["digit"] });
    await renderWithCurrentPassword();
    fireEvent.click(screen.getByRole("button", { name: en.changePassword.generateForMeButton }));
    fireEvent.click(screen.getByRole("checkbox", { name: en.changePassword.savedConfirm }));
    fireEvent.click(screen.getByRole("button", { name: en.changePassword.changeButton }));
    expect(await screen.findByText(en.errors.passwordNeedsDigit)).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: en.changePassword.regenerateButton }));
    expect(field(en.changePassword.newPasswordLabel).value.split("-")).toHaveLength(5);
  });
});

// Generate swaps itself for a panel holding the password's next steps, so the
// user can keep a copy even when the browser never offers to save it.
describe("the generated-password panel", () => {
  const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

  it("takes focus on Copy, copies the password, and goes away once the user types", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const originalNavigator = navigator;
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    onTestFinished(() => {
      vi.stubGlobal("navigator", originalNavigator);
    });
    render(
      <I18nProvider>
        <ChangePasswordPage />
      </I18nProvider>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: en.changePassword.generateForMeButton }),
    );
    const copy = screen.getByRole("button", { name: en.common.copy });
    expect(copy).toHaveFocus();

    fireEvent.click(copy);
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(field(en.changePassword.newPasswordLabel).value),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(en.common.copied);

    fireEvent.change(field(en.changePassword.newPasswordLabel), { target: { value: "mine" } });
    expect(screen.queryByText(en.changePassword.generatedTitle)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: en.changePassword.generateForMeButton }),
    ).toBeInTheDocument();
  });

  it("keeps Change password off until the user says the generated one is saved", async () => {
    render(
      <I18nProvider>
        <ChangePasswordPage />
      </I18nProvider>,
    );
    fireEvent.change(await screen.findByLabelText(en.changePassword.currentPasswordLabel), {
      target: { value: "old-Password1" },
    });
    const change = screen.getByRole("button", { name: en.changePassword.changeButton });

    fireEvent.click(screen.getByRole("button", { name: en.changePassword.generateForMeButton }));
    expect(change).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: en.changePassword.savedConfirm }));
    expect(change).toBeEnabled();

    // A new password is a new thing to save.
    fireEvent.click(screen.getByRole("button", { name: en.changePassword.regenerateButton }));
    expect(
      screen.getByRole("checkbox", { name: en.changePassword.savedConfirm }),
    ).not.toBeChecked();
    expect(change).toBeDisabled();
  });
});

describe("the username shown and offered (#2317)", () => {
  it("comes from the session, not from a name an earlier account left in storage", async () => {
    storage.set("snapotter-username", "someone-else");
    auth.username = "real-user";
    let offered = "";
    submitSpy.mockImplementation(function (this: HTMLFormElement) {
      offered = this.querySelector<HTMLInputElement>("input[name=username]")?.value ?? "";
    });
    answer(200, {});

    await fillAndSubmit();

    expect(screen.getByLabelText(en.changePassword.usernameLabel)).toHaveValue("real-user");
    await waitFor(() => expect(submitSpy).toHaveBeenCalledTimes(1));
    expect(offered).toBe("real-user");
  });

  it("falls back to the stored name while the session is still loading", async () => {
    storage.set("snapotter-username", "alice");
    auth.username = null;
    answer(200, {});

    await fillAndSubmit();

    expect(screen.getByLabelText(en.changePassword.usernameLabel)).toHaveValue("alice");
  });

  it("falls back to admin when neither the session nor storage has a name", async () => {
    auth.username = null;
    answer(200, {});

    await fillAndSubmit();

    expect(screen.getByLabelText(en.changePassword.usernameLabel)).toHaveValue("admin");
  });

  it("does not throw when storage is blocked and the session has no name yet", async () => {
    auth.username = null;
    storageFails.set = true;
    answer(200, {});

    await fillAndSubmit();

    expect(screen.getByLabelText(en.changePassword.usernameLabel)).toHaveValue("admin");
  });
});

describe("a repeated copy restarts the message timer (#5492)", () => {
  const originalClipboard = navigator.clipboard;
  const writeText = vi.fn(async () => {});

  beforeEach(() => {
    Object.assign(navigator, { clipboard: { writeText } });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.assign(navigator, { clipboard: originalClipboard });
    writeText.mockClear();
  });

  it("keeps the message up past the first click's reset", async () => {
    render(
      <I18nProvider>
        <ChangePasswordPage />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: en.changePassword.generateForMeButton }));
    const copyButton = screen.getByRole("button", { name: en.common.copy });
    await act(async () => {
      fireEvent.click(copyButton);
    });
    expect(copyButton).toHaveTextContent(en.common.copied);

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    await act(async () => {
      fireEvent.click(copyButton);
    });

    // The first click's 2 s timer is due 500 ms after the repeat click.
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    expect(copyButton).toHaveTextContent(en.common.copied);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });
});
