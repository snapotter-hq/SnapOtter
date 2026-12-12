// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  processFiles: vi.fn(),
  processAllFiles: vi.fn(),
  files: [{ id: "f1", name: "budget.xlsx" }] as { id: string; name: string }[],
}));

vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => ({
    processFiles: hooks.processFiles,
    processAllFiles: hooks.processAllFiles,
    processing: false,
    error: null,
    progress: { phase: "idle", stage: undefined, percent: 0, elapsed: 0 },
  }),
}));

vi.mock("@/stores/file-store", () => ({
  useFileStore: () => ({ files: hooks.files }),
}));

import { UnlockOfficeSettings } from "@/components/tools/unlock-office-settings";
import { I18nProvider } from "@/contexts/i18n-context";

function renderPanel() {
  return render(
    <I18nProvider>
      <UnlockOfficeSettings />
    </I18nProvider>,
  );
}

beforeEach(() => {
  hooks.processFiles.mockClear();
  hooks.processAllFiles.mockClear();
  hooks.files = [{ id: "f1", name: "budget.xlsx" }];
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
    clear: () => stored.clear(),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("unlock-office settings", () => {
  it("submits an empty settings object when no password is entered", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("unlock-office-submit"));
    expect(hooks.processFiles).toHaveBeenCalledWith(hooks.files, {});
    expect(hooks.processAllFiles).not.toHaveBeenCalled();
  });

  it("submits the password only when one is entered", () => {
    renderPanel();
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "s3cret" },
    });
    fireEvent.click(screen.getByTestId("unlock-office-submit"));
    expect(hooks.processFiles).toHaveBeenCalledWith(hooks.files, { password: "s3cret" });
  });

  it("batch-processes every file when more than one is loaded", () => {
    hooks.files = [
      { id: "f1", name: "a.xlsx" },
      { id: "f2", name: "b.xlsx" },
    ];
    renderPanel();
    fireEvent.click(screen.getByTestId("unlock-office-submit"));
    expect(hooks.processAllFiles).toHaveBeenCalledWith(hooks.files, {});
  });

  it("disables the button when no file is loaded", () => {
    hooks.files = [];
    renderPanel();
    expect(screen.getByTestId("unlock-office-submit")).toBeDisabled();
  });
});
