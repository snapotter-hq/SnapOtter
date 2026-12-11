import { type Mock, vi } from "vitest";

type CreateObjectUrl = (blob: Blob | MediaSource) => string;
type RevokeObjectUrl = (url: string) => void;

/**
 * The file store mints blob URLs on intake and revokes them on reset, and a
 * test needs a deterministic, spy-able pair so it can say WHICH url was
 * revoked and WHEN. A subclass, not a plain-object stub: spreading the real
 * constructor copies its statics and produces an object, so any `new URL(...)`
 * in code under test throws `TypeError: URL is not a constructor` from
 * somewhere that never names URL. react-router builds one per navigation, so a
 * unit test that navigates is the first thing to break.
 */
export class MockURL extends URL {
  static createObjectURL: Mock<CreateObjectUrl> = vi.fn<CreateObjectUrl>(() => "blob:mock");
  static revokeObjectURL: Mock<RevokeObjectUrl> = vi.fn<RevokeObjectUrl>();
}

export interface BlobUrlStubOptions {
  createObjectURL?: CreateObjectUrl;
  revokeObjectURL?: RevokeObjectUrl;
}

/**
 * Install a constructable URL global with spy-able blob methods. Fresh mocks on
 * every call, so assertions about one test's minted and revoked URLs can't see
 * another test's. Pair with `vi.unstubAllGlobals()` in `afterEach`.
 */
export function stubBlobUrls(options: BlobUrlStubOptions = {}): typeof MockURL {
  MockURL.createObjectURL = vi.fn<CreateObjectUrl>(options.createObjectURL ?? (() => "blob:mock"));
  MockURL.revokeObjectURL = vi.fn<RevokeObjectUrl>(options.revokeObjectURL ?? (() => {}));
  vi.stubGlobal("URL", MockURL);
  return MockURL;
}

const NodeRequest = globalThis.Request;

/**
 * jsdom implements no fetch, so the `Request` in scope is Node's, and undici
 * rejects jsdom's `AbortSignal` on a brand check. react-router builds one
 * `Request` per navigation in `createClientSideRequest`, so a navigation in a
 * unit test fails with `RequestInit: Expected signal ("AbortSignal {}") to be
 * an instance of AbortSignal`. Node's Request does everything else; only the
 * signal is redefined as an own property past the check.
 */
export class MockRequest extends NodeRequest {
  constructor(input: RequestInfo | URL, init: RequestInit = {}) {
    const { signal, ...rest } = init;
    super(input, rest);
    Object.defineProperty(this, "signal", {
      value: signal ?? new AbortController().signal,
    });
  }
}

/**
 * Install both globals a react-router data-router navigation needs under
 * jsdom: a constructable URL with blob methods, and a Request that accepts
 * jsdom's AbortSignal. Pair with `vi.unstubAllGlobals()` in `afterEach`.
 */
export function stubNavigationGlobals(options: BlobUrlStubOptions = {}): typeof MockURL {
  const urlStub = stubBlobUrls(options);
  vi.stubGlobal("Request", MockRequest);
  return urlStub;
}
