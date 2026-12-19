import { Redis } from "ioredis";
import { afterEach, describe, expect, it, vi } from "vitest";
import { patchIoredisSocketTimeout } from "../../../../apps/api/src/jobs/connection.js";

type FakeStream = {
  destroy: ReturnType<typeof vi.fn>;
  once: (event: string, listener: () => void) => FakeStream;
  emit: (event: string) => void;
};

type FakeClient = {
  stream: FakeStream;
  options: { socketTimeout?: number };
  socketTimeoutTimer?: ReturnType<typeof setTimeout>;
  commandQueue: unknown[];
  setSocketTimeout: () => void;
};

function makeStream(): FakeStream {
  const listeners = new Map<string, (() => void)[]>();
  const stream: FakeStream = {
    destroy: vi.fn(),
    once(event, listener) {
      const current = listeners.get(event) ?? [];
      current.push(listener);
      listeners.set(event, current);
      return stream;
    },
    emit(event) {
      const current = listeners.get(event) ?? [];
      listeners.set(event, []);
      for (const listener of current) listener();
    },
  };
  return stream;
}

function makeClient(stream: FakeStream, socketTimeout = 1000): FakeClient {
  return Object.assign(Object.create(Redis.prototype), {
    stream,
    options: { socketTimeout },
    socketTimeoutTimer: undefined,
    commandQueue: [],
  }) as FakeClient;
}

/**
 * #6560: ioredis 5.11.1 keeps a socketTimeout timer from a closed connection.
 * The timer fires on its old deadline and destroys the replacement stream,
 * which BullMQ's Worker sees as an idle "Socket timeout. Expecting data..."
 * Worker error every 30 s after the blocking connection reconnects.
 */
describe("socketTimeout across reconnect (#6560)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is guarded, idempotent, and leaves a fixed implementation alone", () => {
    expect(() =>
      patchIoredisSocketTimeout(null as unknown as Parameters<typeof patchIoredisSocketTimeout>[0]),
    ).not.toThrow();
    expect(() => patchIoredisSocketTimeout({})).not.toThrow();

    const vulnerable = {
      setSocketTimeout(this: { stream: { destroy(err: Error): void } }) {
        this.stream.destroy(new Error("timeout"));
      },
    };
    const vulnerableOriginal = vulnerable.setSocketTimeout;
    patchIoredisSocketTimeout(
      vulnerable as unknown as Parameters<typeof patchIoredisSocketTimeout>[0],
    );
    const once = vulnerable.setSocketTimeout;
    expect(once).not.toBe(vulnerableOriginal);
    patchIoredisSocketTimeout(
      vulnerable as unknown as Parameters<typeof patchIoredisSocketTimeout>[0],
    );
    expect(vulnerable.setSocketTimeout).toBe(once);

    const fixed = {
      setSocketTimeout() {
        return "upstream";
      },
    };
    const fixedFn = fixed.setSocketTimeout;
    patchIoredisSocketTimeout(fixed as unknown as Parameters<typeof patchIoredisSocketTimeout>[0]);
    expect(fixed.setSocketTimeout).toBe(fixedFn);
  });

  it("destroys only the stream that owned the timer after a reconnect", () => {
    vi.useFakeTimers();
    const oldStream = makeStream();
    const newStream = makeStream();
    const client = makeClient(oldStream, 1000);

    client.setSocketTimeout();
    client.stream = newStream;
    vi.advanceTimersByTime(1000);

    expect(oldStream.destroy).toHaveBeenCalledTimes(1);
    expect((oldStream.destroy.mock.calls[0][0] as Error).message).toContain("1000ms");
    expect(newStream.destroy).not.toHaveBeenCalled();
  });

  it("clears the timer when its stream closes so a replacement does not inherit it", () => {
    vi.useFakeTimers();
    const oldStream = makeStream();
    const newStream = makeStream();
    const client = makeClient(oldStream, 1000);

    client.setSocketTimeout();
    client.stream = newStream;
    oldStream.emit("close");
    vi.advanceTimersByTime(2000);

    expect(oldStream.destroy).not.toHaveBeenCalled();
    expect(newStream.destroy).not.toHaveBeenCalled();
    expect(client.socketTimeoutTimer).toBeUndefined();
  });

  it("still times out a silent socket and re-arms while commands remain queued", () => {
    vi.useFakeTimers();
    const stream = makeStream();
    const client = makeClient(stream, 1000);
    client.commandQueue = [{}, {}];

    client.setSocketTimeout();
    vi.advanceTimersByTime(500);
    client.commandQueue.shift();
    stream.emit("data");
    vi.advanceTimersByTime(999);
    expect(stream.destroy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(stream.destroy).toHaveBeenCalledTimes(1);
    expect(stream.destroy.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(client.socketTimeoutTimer).toBeUndefined();
  });
});
