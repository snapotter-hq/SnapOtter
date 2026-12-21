// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, matchRoutes, type RouteObject, RouterProvider } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { routes } from "../../../apps/web/src/routes.js";

// The page routes sit under the RootLayout route, which pulls in auth and the
// navigation guard. Resolution is checked against the real table; rendering
// uses just the two entries under test.
const pageRoutes = routes.flatMap((route) => route.children ?? []);

function matchedPath(url: string): string | undefined {
  return matchRoutes(routes, url)?.at(-1)?.route.path;
}

describe("/pdf-editor routing", () => {
  afterEach(cleanup);

  it("resolves /pdf-editor to its own route, not /:section/:toolId", () => {
    expect(matchedPath("/pdf-editor")).toBe("/pdf-editor");
  });

  it("resolves the edit-pdf tool URL to the redirect, not the tool page", () => {
    expect(matchedPath("/pdf/edit-pdf")).toBe("/pdf/edit-pdf");
    expect(matchedPath("/pdf/merge-pdf")).toBe("/:section/:toolId");
  });

  it("renders the editor page at /pdf-editor", async () => {
    const own: RouteObject[] = pageRoutes.filter((r) => r.path === "/pdf-editor");
    const router = createMemoryRouter(own, { initialEntries: ["/pdf-editor"] });
    render(<RouterProvider router={router} />);
    expect(await screen.findByTestId("pdf-editor-page")).toBeInTheDocument();
  });

  it("redirects the edit-pdf tool URL to the editor", async () => {
    const own: RouteObject[] = pageRoutes.filter(
      (r) => r.path === "/pdf-editor" || r.path === "/pdf/edit-pdf",
    );
    const router = createMemoryRouter(own, { initialEntries: ["/pdf/edit-pdf"] });
    render(<RouterProvider router={router} />);
    expect(await screen.findByTestId("pdf-editor-page")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/pdf-editor");
  });
});
