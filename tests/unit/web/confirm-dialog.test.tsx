// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared/i18n/en.js";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmDialog, type ConfirmDialogProps } from "@/components/common/confirm-dialog";

const TITLE = "Delete user";
const BODY = 'Deleting "alice" removes their files and signs them out of every session.';
const CONFIRM = "Delete user";

function renderDialog(props: Partial<ConfirmDialogProps> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const view = render(
    <ConfirmDialog
      title={TITLE}
      body={BODY}
      confirmLabel={CONFIRM}
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...props}
    />,
  );
  return { ...view, onConfirm, onCancel };
}

/** useFocusTrap focuses on the next frame. */
async function flushFocus(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
}

const cancelButton = () => screen.getByRole("button", { name: en.common.cancel });
const confirmButton = () => screen.getByRole("button", { name: CONFIRM });

afterEach(() => {
  cleanup();
});

describe("ConfirmDialog markup", () => {
  it("names itself and its consequence for assistive tech", () => {
    renderDialog();

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("aria-labelledby");
    expect(dialog).toHaveAttribute("aria-describedby");
    expect(
      document.getElementById(dialog.getAttribute("aria-labelledby") as string),
    ).toHaveTextContent(TITLE);
    expect(
      document.getElementById(dialog.getAttribute("aria-describedby") as string),
    ).toHaveTextContent(BODY);
  });

  it("renders Cancel first and the verb on the destructive button", () => {
    renderDialog();

    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      en.common.cancel,
      CONFIRM,
    ]);
  });
});

describe("ConfirmDialog keyboard", () => {
  it("puts the initial focus on Cancel, not on the destructive answer", async () => {
    renderDialog();
    await flushFocus();

    expect(document.activeElement).toBe(cancelButton());
  });

  it("treats Escape as cancelling", () => {
    const { onCancel, onConfirm } = renderDialog();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  // Settings closes itself on Escape from its own window listener. While this
  // dialog is open, Escape must answer only the dialog.
  it("stops Escape from reaching an enclosing dialog's window listener", () => {
    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    const { onCancel } = renderDialog();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    window.removeEventListener("keydown", outer);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });

  it("keeps Tab inside the dialog", async () => {
    renderDialog();
    await flushFocus();

    confirmButton().focus();
    fireEvent.keyDown(confirmButton(), { key: "Tab" });
    expect(document.activeElement).toBe(cancelButton());

    fireEvent.keyDown(cancelButton(), { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(confirmButton());
  });

  it("returns focus to the opener when the dialog closes", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open
          </button>
          {open && (
            <ConfirmDialog
              title={TITLE}
              body={BODY}
              confirmLabel={CONFIRM}
              onConfirm={() => setOpen(false)}
              onCancel={() => setOpen(false)}
            />
          )}
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open" });

    opener.focus();
    fireEvent.click(opener);
    await flushFocus();
    expect(document.activeElement).toBe(cancelButton());

    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe("ConfirmDialog actions", () => {
  it("cancels without confirming", () => {
    const { onCancel, onConfirm } = renderDialog();

    fireEvent.click(cancelButton());

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("confirms through the destructive button", () => {
    const { onConfirm } = renderDialog();

    fireEvent.click(confirmButton());

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("ignores a click on the backdrop", () => {
    const { onCancel, onConfirm } = renderDialog();

    fireEvent.click(document.querySelector("[aria-hidden='true']") as Element);

    expect(onCancel).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe("ConfirmDialog typed confirmation", () => {
  it("keeps the destructive button disabled until the exact text is typed", () => {
    const { onConfirm } = renderDialog({ requireText: "alice" });

    expect(confirmButton()).toBeDisabled();

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Alice" } });
    expect(confirmButton()).toBeDisabled();

    fireEvent.change(input, { target: { value: "alice" } });
    expect(confirmButton()).toBeEnabled();

    fireEvent.click(confirmButton());
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("submits the form only once the typed text matches", () => {
    const { onConfirm } = renderDialog({ requireText: "alice" });
    const form = screen.getByRole("dialog").querySelector("form") as HTMLFormElement;

    fireEvent.submit(form);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "alice" } });
    fireEvent.submit(form);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("disables the button again when the typed text is cleared", () => {
    renderDialog({ requireText: "alice" });
    const input = screen.getByRole("textbox");

    fireEvent.change(input, { target: { value: "alice" } });
    expect(confirmButton()).toBeEnabled();

    fireEvent.change(input, { target: { value: "" } });
    expect(confirmButton()).toBeDisabled();
  });
});
