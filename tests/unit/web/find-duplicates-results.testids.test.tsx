// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { FindDuplicatesResults } from "@/components/tools/find-duplicates-results";
import { type DuplicateFileInfo, useDuplicateStore } from "@/stores/duplicate-store";

function duplicateFile(name: string, isBest: boolean): DuplicateFileInfo {
  return {
    filename: name,
    similarity: 100,
    width: 100,
    height: 100,
    fileSize: 500,
    format: "png",
    isBest,
    thumbnail: null,
  };
}

describe("FindDuplicatesResults summary testids", () => {
  beforeEach(() => {
    useDuplicateStore.getState().reset();
  });

  afterEach(() => {
    cleanup();
    useDuplicateStore.getState().reset();
  });

  it("exposes the duplicate group and unique counts by stable testid", () => {
    useDuplicateStore.getState().setResults({
      totalImages: 3,
      uniqueImages: 2,
      spaceSaveable: 0,
      duplicateGroups: [
        {
          groupId: 1,
          files: [duplicateFile("one.png", true), duplicateFile("two.png", false)],
        },
      ],
    });

    render(<FindDuplicatesResults />);

    expect(screen.getByTestId("find-duplicates-group-count")).toHaveTextContent("1");
    expect(screen.getByTestId("find-duplicates-unique-count")).toHaveTextContent("2");
  });
});
