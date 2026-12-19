// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { processFiles } = vi.hoisted(() => ({ processFiles: vi.fn() }));

vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => ({
    processFiles,
    processAllFiles: vi.fn(),
    processing: false,
    error: null,
    progress: { phase: "idle", percent: 0, stage: "", elapsed: 0 },
  }),
}));

import { CsvJsonSettings } from "@/components/tools/csv-json-settings";
import { I18nProvider } from "@/contexts/i18n-context";
import { useFileStore } from "@/stores/file-store";

const csv = () => new File(["name,age\nAda,36\n"], "data.csv", { type: "text/csv" });

beforeEach(() => {
  processFiles.mockClear();
  useFileStore.getState().setFiles([csv()]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useFileStore.getState().setFiles([]);
});

describe("csv-json typed setting (#4384)", () => {
  it("sends typed: false by default", () => {
    render(
      <I18nProvider>
        <CsvJsonSettings />
      </I18nProvider>,
    );

    expect(screen.getByTestId("csv-json-typed")).not.toBeChecked();
    fireEvent.click(screen.getByTestId("csv-json-submit"));

    expect(processFiles).toHaveBeenCalledWith(expect.any(Array), {
      pretty: true,
      typed: false,
    });
  });

  it("sends typed: true once the checkbox is ticked", () => {
    render(
      <I18nProvider>
        <CsvJsonSettings />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("csv-json-typed"));
    expect(screen.getByTestId("csv-json-typed")).toBeChecked();
    fireEvent.click(screen.getByTestId("csv-json-submit"));

    expect(processFiles).toHaveBeenCalledWith(expect.any(Array), {
      pretty: true,
      typed: true,
    });
  });
});
