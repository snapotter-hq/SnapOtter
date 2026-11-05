import { describe, expect, it } from "vitest";
import {
  DESKTOP_SESSION_PATH,
  desktopTokenMatches,
  isAllowedDesktopHost,
  isDesktopMode,
  isTokenExemptRequest,
} from "../../../apps/api/src/lib/desktop-mode.js";

describe("isDesktopMode", () => {
  it("is on only when SNAPOTTER_DESKTOP is exactly 1", () => {
    expect(isDesktopMode({ SNAPOTTER_DESKTOP: "1" })).toBe(true);
    expect(isDesktopMode({ SNAPOTTER_DESKTOP: "0" })).toBe(false);
    expect(isDesktopMode({ SNAPOTTER_DESKTOP: "true" })).toBe(false);
    expect(isDesktopMode({})).toBe(false);
  });
});

describe("isAllowedDesktopHost", () => {
  it("accepts the window's own origin in both loopback spellings", () => {
    expect(isAllowedDesktopHost("127.0.0.1:1349", 1349)).toBe(true);
    expect(isAllowedDesktopHost("localhost:1349", 1349)).toBe(true);
    expect(isAllowedDesktopHost("LOCALHOST:1349", 1349)).toBe(true);
  });

  it("rejects rebinding hostnames, other ports and a missing port", () => {
    expect(isAllowedDesktopHost("evil.example:1349", 1349)).toBe(false);
    expect(isAllowedDesktopHost("127.0.0.1:1350", 1349)).toBe(false);
    expect(isAllowedDesktopHost("127.0.0.1", 1349)).toBe(false);
    expect(isAllowedDesktopHost("[::1]:1349", 1349)).toBe(false);
    expect(isAllowedDesktopHost(undefined, 1349)).toBe(false);
  });

  it("rejects the near-misses a browser can be pointed at", () => {
    // Both reach loopback from a browser, but the window never uses either.
    expect(isAllowedDesktopHost("0.0.0.0:1349", 1349)).toBe(false);
    expect(isAllowedDesktopHost("localhost.:1349", 1349)).toBe(false);
    expect(isAllowedDesktopHost("", 1349)).toBe(false);
  });
});

describe("desktopTokenMatches", () => {
  const token = "a".repeat(64);

  it("matches only the exact token", () => {
    expect(desktopTokenMatches(token, token)).toBe(true);
    expect(desktopTokenMatches(`${"a".repeat(63)}b`, token)).toBe(false);
    expect(desktopTokenMatches("a".repeat(63), token)).toBe(false);
  });

  it("never matches an empty value on either side", () => {
    expect(desktopTokenMatches(undefined, token)).toBe(false);
    expect(desktopTokenMatches("", token)).toBe(false);
    expect(desktopTokenMatches("", "")).toBe(false);
  });

  it("compares only strings, so a repeated query parameter can't match", () => {
    // Buffer.from(["97", ...]) is the bytes 0x61..., the same bytes as "a".repeat(64).
    expect(
      desktopTokenMatches(
        Array.from({ length: 64 }, () => "97"),
        token,
      ),
    ).toBe(false);
    expect(desktopTokenMatches([token], token)).toBe(false);
  });

  it("returns false instead of throwing when the byte lengths differ", () => {
    // 64 characters but 65 bytes: timingSafeEqual would throw on it.
    expect(desktopTokenMatches(`${"a".repeat(63)}é`, token)).toBe(false);
  });
});

describe("isTokenExemptRequest", () => {
  it("lets health, readiness and the session exchange through", () => {
    expect(isTokenExemptRequest("GET", "/api/v1/health")).toBe(true);
    expect(isTokenExemptRequest("HEAD", "/api/v1/readyz")).toBe(true);
    expect(isTokenExemptRequest("GET", "/api/v1/health?probe=1")).toBe(true);
    expect(isTokenExemptRequest("GET", `${DESKTOP_SESSION_PATH}?t=x`)).toBe(true);
  });

  it("covers nothing else", () => {
    expect(isTokenExemptRequest("POST", "/api/v1/health")).toBe(false);
    expect(isTokenExemptRequest("OPTIONS", "/api/v1/health")).toBe(false);
    expect(isTokenExemptRequest("GET", "/api/v1/healthz")).toBe(false);
    expect(isTokenExemptRequest("GET", "/api/v1/admin/health")).toBe(false);
    expect(isTokenExemptRequest("GET", "/")).toBe(false);
  });

  it("matches the exact path, so path tricks can't widen it", () => {
    expect(isTokenExemptRequest("GET", "/api/v1/health/")).toBe(false);
    expect(isTokenExemptRequest("GET", "/api/v1/%68ealth")).toBe(false);
    expect(isTokenExemptRequest("GET", "/api/v1/../v1/health")).toBe(false);
    expect(isTokenExemptRequest("GET", "/api/v1/health#x")).toBe(false);
    expect(isTokenExemptRequest("GET", "/api/v1/settings?/api/v1/health")).toBe(false);
    expect(isTokenExemptRequest("GET", `${DESKTOP_SESSION_PATH}/`)).toBe(false);
  });
});
