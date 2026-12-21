import type { InspectPage } from "@snapotter/shared";

export const INSPECT_BATCH_SIZE = 10;

/**
 * The next contiguous range to inspect: from the first wanted page not yet
 * known, through the last wanted page within `batchSize` of it.
 */
export function planInspectBatch(
  wanted: Iterable<number>,
  known: ReadonlySet<number>,
  pageCount: number,
  batchSize: number = INSPECT_BATCH_SIZE,
): { from: number; to: number } | null {
  const missing = [...new Set(wanted)]
    .filter((i) => Number.isInteger(i) && i >= 0 && i < pageCount && !known.has(i))
    .sort((a, b) => a - b);
  if (missing.length === 0) return null;
  const from = missing[0];
  const limit = from + batchSize - 1;
  let to = from;
  for (const index of missing) if (index <= limit) to = index;
  return { from, to };
}

export interface InspectLoaderOptions {
  pageCount: number;
  fetchRange: (from: number, to: number, signal: AbortSignal) => Promise<InspectPage[]>;
  onPages: (pages: InspectPage[]) => void;
  onError?: (err: unknown) => void;
  batchSize?: number;
}

/**
 * Inspects pages lazily as they scroll into view. Read jobs count toward the
 * user's AI job cap, so one request at a time, and only the latest visible set
 * is wanted: fast scrolling does not queue every page passed on the way.
 */
export class InspectLoader {
  private readonly known = new Set<number>();
  private readonly failed = new Set<number>();
  private wanted: number[] = [];
  private inflight: AbortController | null = null;
  private disposed = false;

  constructor(private readonly options: InspectLoaderOptions) {}

  markKnown(indexes: Iterable<number>): void {
    for (const index of indexes) this.known.add(index);
  }

  /** Replace the wanted set (usually the rendered window) and start work if idle. */
  request(indexes: Iterable<number>): void {
    if (this.disposed) return;
    this.wanted = [...indexes];
    this.pump();
  }

  /** Let pages whose inspect failed be asked for again. */
  retryFailed(): void {
    this.failed.clear();
    this.pump();
  }

  dispose(): void {
    this.disposed = true;
    this.inflight?.abort();
    this.inflight = null;
  }

  private pump(): void {
    if (this.disposed || this.inflight) return;
    const skip = new Set([...this.known, ...this.failed]);
    const batch = planInspectBatch(
      this.wanted,
      skip,
      this.options.pageCount,
      this.options.batchSize ?? INSPECT_BATCH_SIZE,
    );
    if (!batch) return;
    const controller = new AbortController();
    this.inflight = controller;
    this.options.fetchRange(batch.from, batch.to, controller.signal).then(
      (pages) => {
        if (this.disposed || controller.signal.aborted) return;
        for (let i = batch.from; i <= batch.to; i++) this.known.add(i);
        this.inflight = null;
        this.options.onPages(pages);
        this.pump();
      },
      (err: unknown) => {
        if (this.disposed || controller.signal.aborted) return;
        for (let i = batch.from; i <= batch.to; i++) this.failed.add(i);
        this.inflight = null;
        this.options.onError?.(err);
        this.pump();
      },
    );
  }
}
