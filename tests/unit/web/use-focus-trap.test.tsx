// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useRef } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { useFocusTrap } from "@/hooks/use-focus-trap";

function Trap({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true);
  return <div ref={ref}>{children}</div>;
}

/** useFocusTrap focuses on the next frame. */
async function flushFocus(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
}

afterEach(() => {
  cleanup();
});

describe("useFocusTrap with one container", () => {
  it("focuses the first control on open, but not over a control already focused", async () => {
    const { unmount } = render(
      <Trap>
        <button type="button">first</button>
        <input aria-label="typed" />
      </Trap>,
    );
    await flushFocus();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "first" }));
    unmount();

    render(
      <Trap>
        <button type="button">first</button>
        <input aria-label="typed" />
      </Trap>,
    );
    const typed = screen.getByRole("textbox", { name: "typed" });
    typed.focus();
    await flushFocus();
    expect(document.activeElement).toBe(typed);
  });

  it("wraps Shift+Tab from the first control to the last", () => {
    render(
      <Trap>
        <button type="button">one</button>
        <button type="button">two</button>
        <button type="button">three</button>
      </Trap>,
    );
    const one = screen.getByRole("button", { name: "one" });
    const three = screen.getByRole("button", { name: "three" });

    one.focus();
    fireEvent.keyDown(one, { key: "Tab", shiftKey: true });

    expect(document.activeElement).toBe(three);
  });

  it("wraps Tab from the last control to the first", () => {
    render(
      <Trap>
        <button type="button">one</button>
        <button type="button">two</button>
        <button type="button">three</button>
      </Trap>,
    );
    const one = screen.getByRole("button", { name: "one" });
    const three = screen.getByRole("button", { name: "three" });

    three.focus();
    fireEvent.keyDown(three, { key: "Tab" });

    expect(document.activeElement).toBe(one);
  });

  // WebKit's own Shift+Tab default can leave the dialog from the last control,
  // so the trap has to walk back itself instead of falling through (#5686).
  it("handles Shift+Tab from the last control itself", () => {
    render(
      <Trap>
        <button type="button">one</button>
        <button type="button">two</button>
        <button type="button">three</button>
      </Trap>,
    );
    const two = screen.getByRole("button", { name: "two" });
    const three = screen.getByRole("button", { name: "three" });

    three.focus();
    const event = createEvent.keyDown(three, { key: "Tab", shiftKey: true, cancelable: true });
    three.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(two);
  });

  it("moves Shift+Tab from a middle control to the one before it", () => {
    render(
      <Trap>
        <button type="button">one</button>
        <button type="button">two</button>
        <button type="button">three</button>
      </Trap>,
    );
    const one = screen.getByRole("button", { name: "one" });
    const two = screen.getByRole("button", { name: "two" });

    two.focus();
    const event = createEvent.keyDown(two, { key: "Tab", shiftKey: true, cancelable: true });
    two.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(one);
  });

  it("moves Tab from a middle control to the one after it", () => {
    render(
      <Trap>
        <button type="button">one</button>
        <button type="button">two</button>
        <button type="button">three</button>
      </Trap>,
    );
    const two = screen.getByRole("button", { name: "two" });
    const three = screen.getByRole("button", { name: "three" });

    two.focus();
    fireEvent.keyDown(two, { key: "Tab" });

    expect(document.activeElement).toBe(three);
  });

  it("stops once per radio group, on the checked radio", () => {
    render(
      <Trap>
        <button type="button">before</button>
        <input type="radio" name="mode" value="a" defaultChecked aria-label="mode a" />
        <input type="radio" name="mode" value="b" aria-label="mode b" />
        <button type="button">after</button>
      </Trap>,
    );
    const modeA = screen.getByRole("radio", { name: "mode a" });
    const after = screen.getByRole("button", { name: "after" });

    modeA.focus();
    fireEvent.keyDown(modeA, { key: "Tab" });

    expect(document.activeElement).toBe(after);
  });
});

describe("useFocusTrap with nested containers", () => {
  // A confirm renders inside the trap that already owns the layout. Both used
  // to answer the same Tab, and the outer one jumped focus to its own controls
  // behind the confirm (#5686).
  it("keeps Shift+Tab on the inner trap's only control", async () => {
    render(
      <Trap>
        <Trap>
          <button type="button">inner-only</button>
        </Trap>
        <button type="button">outer-tail</button>
      </Trap>,
    );
    await flushFocus();
    const inner = screen.getByRole("button", { name: "inner-only" });

    inner.focus();
    fireEvent.keyDown(inner, { key: "Tab", shiftKey: true });

    expect(document.activeElement).toBe(inner);
  });

  it("keeps Tab on the inner trap's only control", async () => {
    render(
      <Trap>
        <button type="button">outer-first</button>
        <Trap>
          <button type="button">inner-only</button>
        </Trap>
      </Trap>,
    );
    await flushFocus();
    const inner = screen.getByRole("button", { name: "inner-only" });

    inner.focus();
    fireEvent.keyDown(inner, { key: "Tab" });

    expect(document.activeElement).toBe(inner);
  });

  it("leaves the outer trap answering Tab once the inner one is gone", async () => {
    const { rerender } = render(
      <Trap>
        <Trap>
          <button type="button">inner-only</button>
        </Trap>
        <button type="button">outer-tail</button>
      </Trap>,
    );
    await flushFocus();

    // Unmount the inner trap by rendering the outer alone.
    rerender(
      <Trap>
        <button type="button">outer-tail</button>
      </Trap>,
    );
    await flushFocus();
    const tail = screen.getByRole("button", { name: "outer-tail" });

    tail.focus();
    fireEvent.keyDown(tail, { key: "Tab" });

    // Tab wraps inside the outer container, which is now the only trap.
    expect(document.activeElement).toBe(tail);
  });
});
