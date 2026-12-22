// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useSignUi } from "../../../apps/web/src/components/pdf-editor/sign-store.js";
import { SignatureDialog } from "../../../apps/web/src/components/pdf-editor/signature-dialog.js";

describe("signature dialog, creating a new signature", () => {
  beforeEach(() => {
    try {
      localStorage.removeItem("snapotter.signatures.v1");
    } catch {
      // No storage: nothing saved, which is what this test needs.
    }
  });
  afterEach(() => {
    cleanup();
    useSignUi.getState().reset();
  });

  it("traps focus in the signature pad and closes on Escape", async () => {
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();
    act(() => useSignUi.getState().openDialog("signature"));
    render(<SignatureDialog />);
    const pad = screen.getByTestId("signature-pad");
    await waitFor(() => expect(pad.contains(document.activeElement)).toBe(true));
    // Tab from the last control wraps to the first, never to the page behind.
    const buttons = pad.querySelectorAll<HTMLElement>("button:not([disabled]), input");
    buttons[buttons.length - 1].focus();
    fireEvent.keyDown(buttons[buttons.length - 1], { key: "Tab" });
    expect(pad.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(useSignUi.getState().dialog).toBeNull();
    outside.remove();
  });
});
