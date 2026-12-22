// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileBottomNav } from "@/components/layout/mobile-bottom-nav";
import { useSignInDialogStore } from "@/stores/sign-in-dialog-store";

const authState = vi.hoisted(() => ({
  permissions: ["settings:read"] as string[],
  libraryEnabled: true,
  authOptional: false,
  isAnonymous: false,
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    hasPermission: (permission: string) => authState.permissions.includes(permission),
    libraryEnabled: authState.libraryEnabled,
    authOptional: authState.authOptional,
    isAnonymous: authState.isAnonymous,
  }),
}));

beforeEach(() => {
  authState.permissions = ["settings:read"];
  authState.libraryEnabled = true;
  authState.authOptional = false;
  authState.isAnonymous = false;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderNav(onSettingsClick?: () => void) {
  return render(
    <MemoryRouter>
      <MobileBottomNav onSettingsClick={onSettingsClick} />
    </MemoryRouter>,
  );
}

describe("MobileBottomNav", () => {
  it("renders all navigation items", () => {
    renderNav(() => {});

    // Navigation links (i18n keys render their English values)
    expect(screen.getByText("Tools")).toBeDefined();
    expect(screen.getByText("Automate")).toBeDefined();
    expect(screen.getByText("Files")).toBeDefined();
    expect(screen.getByText("Settings")).toBeDefined();
  });

  it("omits the desktop-only editor link (#6309)", () => {
    renderNav(() => {});

    const links = document.querySelectorAll("a");
    const hrefs = Array.from(links).map((a) => a.getAttribute("href"));

    expect(screen.queryByText("Editor")).toBeNull();
    expect(hrefs).not.toContain("/editor");
  });

  it("renders as a nav element with fixed positioning", () => {
    renderNav(() => {});

    const nav = document.querySelector("nav");
    expect(nav).not.toBeNull();
    if (!nav) throw new Error("the bottom nav should render");
    expect(nav.className).toContain("fixed");
    expect(nav.className).toContain("bottom-0");
  });

  it("navigation links have correct href targets", () => {
    renderNav(() => {});

    const links = document.querySelectorAll("a");
    const hrefs = Array.from(links).map((a) => a.getAttribute("href"));

    expect(hrefs).toContain("/");
    expect(hrefs).toContain("/automate");
    expect(hrefs).toContain("/files");
    expect(hrefs).not.toContain("/editor");
  });

  it("links to the PDF editor, which has its own mobile layout", () => {
    renderNav(() => {});

    const hrefs = Array.from(document.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/pdf-editor");
    expect(screen.getByText("PDF")).toBeDefined();
  });

  it("settings button calls onSettingsClick when clicked", () => {
    const onClick = vi.fn();
    renderNav(onClick);

    const settingsBtn = screen.getByTestId("open-settings");
    fireEvent.click(settingsBtn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("settings button is hidden when onSettingsClick is not provided", () => {
    renderNav();

    // Without onSettingsClick, the settings button should not render
    expect(screen.queryByText("Settings")).toBeNull();
  });

  it("renders an svg icon for each navigation item", () => {
    renderNav(() => {});
    // All five items (Tools, Automate, PDF, Files, Settings) render inline SVG icons.
    const svgs = document.querySelectorAll("nav svg");
    expect(svgs.length).toBe(5);
  });

  it("hides Files and Settings on a restricted no-login role (#778)", () => {
    authState.permissions = ["tools:use", "files:own"];
    authState.libraryEnabled = false;
    renderNav(() => {});

    expect(screen.queryByText("Files")).toBeNull();
    expect(screen.queryByText("Settings")).toBeNull();
    expect(screen.getByText("Tools")).toBeDefined();
  });

  it("offers a sign-in entry to an anonymous optional-auth visitor (#132)", () => {
    authState.authOptional = true;
    authState.isAnonymous = true;
    authState.permissions = ["tools:use", "files:own"];
    authState.libraryEnabled = false;
    renderNav(() => {});

    fireEvent.click(screen.getByTestId("open-sign-in"));
    expect(useSignInDialogStore.getState().open).toBe(true);
    useSignInDialogStore.setState({ open: false });
  });

  it("nav has backdrop blur and border-top styling", () => {
    renderNav(() => {});

    const nav = document.querySelector("nav") as HTMLElement;
    expect(nav).not.toBeNull();
    // The component applies bg-background/95 backdrop-blur-sm border-t
    expect(nav.className).toContain("backdrop-blur");
    expect(nav.className).toContain("border-t");
    expect(nav.className).toContain("z-30");
  });
});
