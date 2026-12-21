// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-mobile", () => ({ useMobile: () => false }));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, apiGet: vi.fn(), apiPut: vi.fn() };
});

import { TopNav } from "@/components/layout/top-nav";

describe("top nav PDF editor item", () => {
  afterEach(cleanup);

  it("links to /pdf-editor with a Beta badge, after the image editor", () => {
    render(
      <MemoryRouter>
        <TopNav onHelpClick={() => {}} onSettingsClick={() => {}} />
      </MemoryRouter>,
    );
    const link = screen.getAllByRole("link").find((a) => a.getAttribute("href") === "/pdf-editor");
    expect(link).toBeDefined();
    expect(link).toHaveTextContent("PDF Editor");
    expect(link).toHaveTextContent("Beta");
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs.indexOf("/pdf-editor")).toBe(hrefs.indexOf("/editor") + 1);
  });
});
