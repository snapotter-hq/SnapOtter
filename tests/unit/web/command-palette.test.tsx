// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "@/components/common/command-palette";
import { TopNav } from "@/components/layout/top-nav";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { useCommandPaletteStore } from "@/stores/command-palette-store";
import { useSettingsStore } from "@/stores/settings-store";

vi.mock("@/hooks/use-theme", () => ({ useTheme: () => ({ toggleTheme: vi.fn() }) }));

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="pathname">{location.pathname}</output>;
}

function Harness({ inlineSearch = false }: { inlineSearch?: boolean }) {
  useKeyboardShortcuts();
  return (
    <>
      {inlineSearch && <input data-search-input aria-label="inline search" />}
      <button type="button">opener</button>
      <CommandPalette />
      <LocationProbe />
    </>
  );
}

function renderAt(pathname: string, inlineSearch = false) {
  return render(
    <MemoryRouter initialEntries={[pathname]}>
      <Harness inlineSearch={inlineSearch} />
    </MemoryRouter>,
  );
}

function pressModK() {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));
}

beforeEach(() => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  useCommandPaletteStore.setState({ open: false });
  useSettingsStore.setState({
    disabledTools: [],
    experimentalEnabled: true,
    loaded: true,
    fetch: async () => {},
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("command palette (#5442)", () => {
  it("opens on a non-home route without navigating", async () => {
    renderAt("/image/compress");
    expect(screen.getByTestId("pathname").textContent).toBe("/image/compress");

    pressModK();

    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByTestId("pathname").textContent).toBe("/image/compress");
  });

  it("keeps focusing the inline search box on home", () => {
    renderAt("/", true);
    pressModK();

    expect(document.activeElement).toBe(screen.getByLabelText("inline search"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("exposes combobox roles and filters results", async () => {
    renderAt("/image/compress");
    pressModK();

    const input = await screen.findByRole("combobox");
    expect(input.getAttribute("aria-expanded")).toBe("false");

    fireEvent.change(input, { target: { value: "compress pdf" } });

    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("listbox")).toBeTruthy();
    const option = screen.getByTestId("command-palette-option-compress-pdf");
    expect(option.getAttribute("aria-selected")).toBe("true");
    expect(input.getAttribute("aria-activedescendant")).toBe(option.id);
  });

  it("moves the active option with the arrow keys", async () => {
    renderAt("/image/compress");
    pressModK();

    const input = await screen.findByRole("combobox");
    fireEvent.change(input, { target: { value: "compress pdf" } });
    const first = screen.getAllByRole("option")[0];
    expect(input.getAttribute("aria-activedescendant")).toBe(first.id);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    const second = screen.getAllByRole("option")[1];
    expect(input.getAttribute("aria-activedescendant")).toBe(second.id);

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.getAttribute("aria-activedescendant")).toBe(first.id);
  });

  it("selects with the keyboard and navigates on Enter", async () => {
    renderAt("/image/compress");
    pressModK();

    const input = await screen.findByRole("combobox");
    fireEvent.change(input, { target: { value: "compress pdf" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(screen.getByTestId("pathname").textContent).toBe("/pdf/compress-pdf"),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes on Escape and restores focus to the opener", async () => {
    renderAt("/image/compress");
    const opener = screen.getByRole("button", { name: "opener" });
    opener.focus();
    pressModK();

    const input = await screen.findByRole("combobox");
    await waitFor(() => expect(document.activeElement).toBe(input));

    fireEvent.keyDown(input, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("does not pull focus to the inline search while the palette is open", async () => {
    renderAt("/", true);
    useCommandPaletteStore.getState().openPalette();

    const input = await screen.findByRole("combobox");
    await waitFor(() => expect(document.activeElement).toBe(input));

    pressModK();

    expect(document.activeElement).toBe(input);
  });

  it("opens from the top nav search button", async () => {
    render(
      <MemoryRouter initialEntries={["/image/compress"]}>
        <TopNav onHelpClick={() => {}} onSettingsClick={() => {}} />
        <CommandPalette />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId("top-nav-search"));

    expect(await screen.findByRole("dialog")).toBeTruthy();
  });
});
