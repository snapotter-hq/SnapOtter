// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignPdfSettings } from "@/components/tools/sign-pdf-settings";
import { isLoopbackHost } from "@/lib/loopback";
import { useFileStore } from "@/stores/file-store";
import { stubBlobUrls } from "../../helpers/jsdom-globals.js";

const copy = en.toolSettings["sign-pdf"];

function renderAt(hostname: string) {
  vi.stubGlobal("location", { ...window.location, hostname });
  render(<SignPdfSettings />);
}

beforeEach(() => {
  stubBlobUrls();
  useFileStore.getState().reset();
  useFileStore
    .getState()
    .setFiles([new File(["%PDF-1.4"], "contract.pdf", { type: "application/pdf" })]);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useFileStore.getState().reset();
});

describe("Sign PDF phone button (#6709)", () => {
  it.each(["localhost", "127.0.0.1"])("isn't offered on %s, which a phone can't reach", (host) => {
    renderAt(host);

    expect(screen.queryByRole("button", { name: copy.handoff.open })).toBeNull();
    // Signing on this computer is unaffected.
    expect(screen.getByRole("button", { name: `+ ${copy.newSignature}` })).toBeInTheDocument();
  });

  it("is offered on an address the phone can open", () => {
    renderAt("192.168.1.20");

    expect(screen.getByRole("button", { name: copy.handoff.open })).toBeInTheDocument();
  });
});

describe("isLoopbackHost", () => {
  it.each(["localhost", "LOCALHOST", "app.localhost", "127.0.0.1", "127.8.9.10", "[::1]"])(
    "accepts %s",
    (host) => expect(isLoopbackHost(host)).toBe(true),
  );

  it.each([
    "192.168.1.20",
    "10.0.0.127",
    "snapotter.lan",
    "localhost.example.com",
    "127.example.com",
    "[fd00::1]",
  ])("rejects %s", (host) => expect(isLoopbackHost(host)).toBe(false));
});
