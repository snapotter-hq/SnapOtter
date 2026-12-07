// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { MockURL, stubBlobUrls, stubNavigationGlobals } from "../../helpers/jsdom-globals.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("stubBlobUrls", () => {
  it("installs a URL that is still a constructor", () => {
    stubBlobUrls();

    const url = new URL("https://example.test/a?b=1");

    expect(url.pathname).toBe("/a");
    expect(url.searchParams.get("b")).toBe("1");
  });

  it("stubs createObjectURL and revokeObjectURL", () => {
    stubBlobUrls();

    expect(URL.createObjectURL(new Blob(["x"]))).toBe("blob:mock");
    URL.revokeObjectURL("blob:mock");

    expect(MockURL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(MockURL.revokeObjectURL).toHaveBeenCalledWith("blob:mock");
  });

  it("uses implementations the caller supplies", () => {
    stubBlobUrls({ createObjectURL: () => "blob:custom" });

    expect(URL.createObjectURL(new Blob(["x"]))).toBe("blob:custom");
  });

  it("stubs a fresh pair of mocks each call", () => {
    stubBlobUrls();
    URL.createObjectURL(new Blob(["x"]));

    stubBlobUrls();

    expect(MockURL.createObjectURL).not.toHaveBeenCalled();
  });

  it("leaves the real URL global untouched", () => {
    const RealURL = URL;
    const realCreateObjectURL = URL.createObjectURL;

    stubBlobUrls();
    vi.unstubAllGlobals();

    expect(URL).toBe(RealURL);
    expect(URL.createObjectURL).toBe(realCreateObjectURL);
  });
});

describe("stubNavigationGlobals", () => {
  it("installs a constructable URL and a Request that accepts jsdom's AbortSignal", () => {
    stubNavigationGlobals();

    expect(new URL("https://example.test/path").pathname).toBe("/path");

    const signal = new AbortController().signal;
    const request = new Request("https://example.test", { signal });

    expect(request.signal.aborted).toBe(false);
  });
});
