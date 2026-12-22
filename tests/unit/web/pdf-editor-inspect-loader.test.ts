import type { InspectPage } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  InspectLoader,
  planInspectBatch,
} from "../../../apps/web/src/lib/pdf-editor/inspect-loader.js";

function fakePage(index: number): InspectPage {
  return { index } as InspectPage;
}

interface Call {
  from: number;
  to: number;
  resolve: () => void;
  reject: (err: Error) => void;
  signal: AbortSignal;
}

function harness(pageCount = 100) {
  const calls: Call[] = [];
  const merged: number[][] = [];
  const failures: unknown[] = [];
  const loader = new InspectLoader({
    pageCount,
    fetchRange: (from, to, signal) =>
      new Promise<InspectPage[]>((resolve, reject) => {
        calls.push({
          from,
          to,
          signal,
          resolve: () => {
            const pages: InspectPage[] = [];
            for (let i = from; i <= to; i++) pages.push(fakePage(i));
            resolve(pages);
          },
          reject,
        });
      }),
    onPages: (pages) => merged.push(pages.map((p) => p.index)),
    onError: (err) => failures.push(err),
  });
  return { loader, calls, merged, failures };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("planInspectBatch", () => {
  it("starts at the first missing wanted page and covers at most ten pages", () => {
    const known = new Set([0, 1, 2]);
    expect(planInspectBatch([0, 1, 2, 3, 4, 20], known, 100, 10)).toEqual({ from: 3, to: 4 });
    expect(planInspectBatch([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], new Set(), 100, 10)).toEqual({
      from: 5,
      to: 14,
    });
  });

  it("ignores out-of-range indexes and returns null when nothing is missing", () => {
    expect(planInspectBatch([-1, 100, 200], new Set(), 100, 10)).toBeNull();
    expect(planInspectBatch([1, 2], new Set([1, 2]), 100, 10)).toBeNull();
  });
});

describe("InspectLoader", () => {
  it("keeps one request in flight and batches by ten", async () => {
    const { loader, calls, merged } = harness();
    loader.request([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(calls).toHaveLength(1);
    expect([calls[0].from, calls[0].to]).toEqual([0, 9]);
    calls[0].resolve();
    await flush();
    expect(merged).toEqual([[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]]);
    expect(calls).toHaveLength(2);
    expect([calls[1].from, calls[1].to]).toEqual([10, 12]);
  });

  it("does not ask again for pages already known or in flight", async () => {
    const { loader, calls } = harness();
    loader.markKnown([0, 1]);
    loader.request([0, 1, 2]);
    loader.request([0, 1, 2]);
    expect(calls).toHaveLength(1);
    expect([calls[0].from, calls[0].to]).toEqual([2, 2]);
    calls[0].resolve();
    await flush();
    loader.request([2]);
    expect(calls).toHaveLength(1);
  });

  it("follows the latest visible set rather than queueing every page scrolled past", async () => {
    const { loader, calls } = harness();
    loader.request([0, 1]);
    loader.request([40, 41]);
    loader.request([80, 81]);
    calls[0].resolve();
    await flush();
    expect(calls).toHaveLength(2);
    expect([calls[1].from, calls[1].to]).toEqual([80, 81]);
  });

  it("reports a failed batch once and does not retry it in a loop", async () => {
    const { loader, calls, failures } = harness();
    loader.request([3, 4]);
    calls[0].reject(new Error("boom"));
    await flush();
    expect(failures).toHaveLength(1);
    loader.request([3, 4]);
    expect(calls).toHaveLength(1);
    loader.retryFailed();
    expect(calls).toHaveLength(2);
  });

  it("aborts the request in flight on dispose and ignores its answer", async () => {
    const { loader, calls, merged } = harness();
    loader.request([0]);
    loader.dispose();
    expect(calls[0].signal.aborted).toBe(true);
    calls[0].resolve();
    await flush();
    expect(merged).toEqual([]);
    loader.request([5]);
    expect(calls).toHaveLength(1);
  });
});
