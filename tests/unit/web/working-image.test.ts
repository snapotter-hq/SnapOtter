// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { canCarryWorkingImage } from "@/lib/working-image";
import type { FileEntry } from "@/stores/file-store";

function entry(name: string, status: FileEntry["status"] = "pending"): FileEntry {
  return {
    id: `entry-${name}`,
    file: new File(["x"], name, { type: "image/png" }),
    status,
  } as unknown as FileEntry;
}

function decide(files: FileEntry[], promoted: string[], toolId: string | undefined): boolean {
  return canCarryWorkingImage({ entries: files, promotedEntryIds: promoted, toolId });
}

describe("working image carry decision (issue #784)", () => {
  it("carries one promoted result into a tool that accepts its format", () => {
    const photo = entry("photo.png");
    expect(decide([photo], [photo.id], "compress")).toBe(true);
  });

  it("does not carry a plain upload, because nobody committed it as the working image", () => {
    const photo = entry("photo.png");
    expect(decide([photo], [], "compress")).toBe(false);
  });

  it("does not carry a batch", () => {
    const first = entry("a.png");
    const second = entry("b.png");
    expect(decide([first, second], [first.id], "compress")).toBe(false);
  });

  it("does not carry a result whose format the next tool cannot read", () => {
    const photo = entry("photo.png");
    expect(decide([photo], [photo.id], "compress-pdf")).toBe(false);
  });

  it("does not carry into an unknown tool", () => {
    const photo = entry("photo.png");
    expect(decide([photo], [photo.id], "not-a-tool")).toBe(false);
  });

  it("treats a tool with no accepted-inputs list as accepting anything", () => {
    const photo = entry("photo.png");
    expect(decide([photo], [photo.id], "base64")).toBe(true);
  });

  it("does not carry a file whose name has no extension", () => {
    const blob = entry("photo");
    expect(decide([blob], [blob.id], "compress")).toBe(false);
  });

  it("does not carry an entry with a run in flight", () => {
    const photo = entry("photo.png", "processing");
    expect(decide([photo], [photo.id], "compress")).toBe(false);
  });
});
