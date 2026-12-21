import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/web/src/lib/pdf-editor/draft-storage.js", () => ({
  clearDraftStorage: vi.fn(async () => {}),
}));

import { logout } from "../../../apps/web/src/lib/logout.js";
import { clearDraftStorage } from "../../../apps/web/src/lib/pdf-editor/draft-storage.js";

function stubFetch(body: unknown, ok = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok, status: ok ? 200 : 500, json: async () => body })),
  );
}

describe("logout and PDF editor drafts", () => {
  beforeEach(() => {
    vi.mocked(clearDraftStorage).mockClear();
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("wipes the draft database once the server confirms the logout", async () => {
    stubFetch({ ok: true });

    await logout();

    expect(clearDraftStorage).toHaveBeenCalledTimes(1);
  });

  it("keeps drafts when the logout did not happen", async () => {
    stubFetch({ error: "boom" }, false);

    expect(await logout()).toBeNull();

    expect(clearDraftStorage).not.toHaveBeenCalled();
  });
});
