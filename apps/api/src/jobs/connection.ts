/**
 * Redis connection factory for BullMQ queues and pub/sub.
 *
 * Uses ioredis with settings compatible with BullMQ's requirements
 * (maxRetriesPerRequest: null for blocking commands).
 */

import { SafeError } from "@snapotter/shared";
import type { ConnectionOptions } from "bullmq";
import Redis from "ioredis";
import { env } from "../config.js";
import { logger } from "../lib/logger.js";

const RECONNECTING_PATCHED = Symbol.for("snapotter.ioredis.reconnectingDisconnectPatched");

/**
 * Work around redis/ioredis#2245: calling disconnect(false) (or quit() with an
 * empty offline queue) while the client is in "reconnecting" cancels
 * reconnectTimeout and calls connector.disconnect() on the already-closed
 * socket from the previous connection. Because a closed net.Socket never emits
 * "close" a second time, closeHandler never runs, status stays "reconnecting"
 * forever, pending commands in commandQueue/offlineQueue never reject, and
 * "end" never fires, deadlocking BullMQ's Worker.close() inside
 * blockingConnection.disconnect(true) (#3604).
 */
export function patchIoredisDisconnect(
  proto:
    | {
        disconnect?: (reconnect?: boolean) => void;
        [key: symbol]: unknown;
      }
    | undefined = Redis.prototype as unknown as {
    disconnect?: (reconnect?: boolean) => void;
    [key: symbol]: unknown;
  },
): void {
  if (!proto || typeof proto.disconnect !== "function" || proto[RECONNECTING_PATCHED]) {
    return;
  }
  const origDisconnect = proto.disconnect;
  proto.disconnect = function (
    this: {
      status?: string;
      reconnectTimeout?: ReturnType<typeof setTimeout> | null;
      manuallyClosing?: boolean;
      prevCommandQueue?: {
        shift: () => { command?: { reject: (err: Error) => void } } | undefined;
      } | null;
      setStatus?: (status: string) => void;
      flushQueue?: (err: Error) => void;
    },
    reconnect = false,
  ) {
    const drainPrevCommandQueue = (err: Error) => {
      if (!this.prevCommandQueue) return;
      for (let item = this.prevCommandQueue.shift(); item; item = this.prevCommandQueue.shift()) {
        item.command?.reject(err);
      }
      this.prevCommandQueue = null;
    };
    if (this.status === "reconnecting" && !reconnect) {
      if (this.reconnectTimeout) {
        clearTimeout(this.reconnectTimeout);
        this.reconnectTimeout = null;
      }
      this.manuallyClosing = false;
      this.setStatus?.("end");
      const closedErr = new Error("Connection is closed.");
      this.flushQueue?.(closedErr);
      drainPrevCommandQueue(closedErr);
      return;
    }
    const result = origDisconnect.call(this, reconnect);
    if (!reconnect) {
      drainPrevCommandQueue(new Error("Connection is closed."));
    }
    return result;
  };
  proto[RECONNECTING_PATCHED] = true;
}

patchIoredisDisconnect();

const SOCKET_TIMEOUT_PATCHED = Symbol.for("snapotter.ioredis.socketTimeoutPatched");
const SOCKET_TIMEOUT_STREAM = Symbol.for("snapotter.ioredis.socketTimeoutStream");
const SOCKET_TIMEOUT_TIMER_STREAM = Symbol.for("snapotter.ioredis.socketTimeoutTimerStream");

/**
 * Work around redis/ioredis#2147: the socketTimeout timer lives on the Redis
 * instance, its callback destroys whichever stream is current when it fires,
 * and the close path never clears it. Any reconnect that finishes before the old
 * deadline (BullMQ's Worker watchdog, a dropped socket, a Redis restart) loses
 * the new healthy socket when the old timer fires, showing up as an idle
 * "Worker error: Socket timeout" every socketTimeout period when the reconnect
 * repeats (#6560). Upstream fixed this by capturing the stream in the timer and
 * clearing it on close; ioredis 5.11.1 predates that fix, and BullMQ pins
 * 5.11.1, so patch the prototype until both move together.
 */
export function patchIoredisSocketTimeout(
  proto:
    | {
        setSocketTimeout?: () => void;
        [key: symbol]: unknown;
      }
    | undefined = Redis.prototype as unknown as {
    setSocketTimeout?: () => void;
    [key: symbol]: unknown;
  },
): void {
  if (!proto || typeof proto.setSocketTimeout !== "function" || proto[SOCKET_TIMEOUT_PATCHED]) {
    return;
  }
  const origSetSocketTimeout = proto.setSocketTimeout;
  // Leave an implementation that already captures the stream and clears the
  // timer upstream (ioredis >= 6.0.0) alone instead of overriding it.
  if (!origSetSocketTimeout.toString().includes("this.stream.destroy(")) {
    proto[SOCKET_TIMEOUT_PATCHED] = true;
    return;
  }
  proto.setSocketTimeout = function (this: {
    stream?: {
      once: (event: string, listener: () => void) => unknown;
      destroy: (err: Error) => void;
    };
    options?: { socketTimeout?: number };
    socketTimeoutTimer?: ReturnType<typeof setTimeout>;
    commandQueue?: { length: number };
    [key: symbol]: unknown;
  }) {
    const stream = this.stream;
    const timeoutMs = this.options?.socketTimeout;
    if (!stream || typeof timeoutMs !== "number" || this.commandQueue === undefined) {
      origSetSocketTimeout.call(this);
      return;
    }
    const commandQueue = this.commandQueue;
    if (this[SOCKET_TIMEOUT_STREAM] !== stream) {
      this[SOCKET_TIMEOUT_STREAM] = stream;
      stream.once("close", () => {
        if (this[SOCKET_TIMEOUT_STREAM] === stream) {
          this[SOCKET_TIMEOUT_STREAM] = undefined;
        }
        if (this[SOCKET_TIMEOUT_TIMER_STREAM] === stream) {
          clearTimeout(this.socketTimeoutTimer);
          this.socketTimeoutTimer = undefined;
          this[SOCKET_TIMEOUT_TIMER_STREAM] = undefined;
        }
      });
    }
    this[SOCKET_TIMEOUT_TIMER_STREAM] = stream;
    const timer = setTimeout(() => {
      if (this.socketTimeoutTimer !== timer) return;
      this.socketTimeoutTimer = undefined;
      this[SOCKET_TIMEOUT_TIMER_STREAM] = undefined;
      stream.destroy(
        new Error(`Socket timeout. Expecting data, but didn't receive any in ${timeoutMs}ms.`),
      );
    }, timeoutMs);
    this.socketTimeoutTimer = timer;
    // This handler must run after the "data" handler in DataHandler so that
    // commandQueue is updated before deciding whether to arm the next timer.
    stream.once("data", () => {
      if (this.socketTimeoutTimer !== timer) return;
      clearTimeout(timer);
      this.socketTimeoutTimer = undefined;
      this[SOCKET_TIMEOUT_TIMER_STREAM] = undefined;
      if (commandQueue.length === 0) return;
      if (this.stream === stream) {
        (this as { setSocketTimeout?: () => void }).setSocketTimeout?.();
      }
    });
  };
  proto[SOCKET_TIMEOUT_PATCHED] = true;
}

patchIoredisSocketTimeout();

/**
 * How long a connection may hear nothing while it is waiting for a reply
 * before ioredis destroys the socket and reconnects.
 *
 * A Redis socket can die without either end noticing. If the server comes back
 * at a different address while a consumer is parked on a blocking read (BullMQ's
 * QueueEvents XREAD, or a pub/sub subscriber waiting for a push), that socket
 * has nothing left to send, so it never draws a reset, ioredis never sees a
 * disconnect, and no event is ever delivered again. Connections that keep
 * issuing commands heal themselves, because their next write draws the reset
 * from whatever holds the old address. Consumers are the ones that stay dead,
 * stranding both the sync-wait window and live SSE delivery until the process
 * is restarted (PERF-20260726-007).
 *
 * socketTimeout closes that hole: while a command is outstanding ioredis arms a
 * timer and destroys the socket if no byte arrives before it fires, which drops
 * the connection into the ordinary reconnect path (unfulfilled commands are
 * resent, subscriptions restored). It has to clear the longest legitimate
 * silence on any of these connections. BullMQ caps every blocking read at 10 s,
 * so 30 s leaves room for that plus a busy event loop.
 */
const SOCKET_TIMEOUT_MS = 30_000;

/**
 * How often a subscriber connection pings.
 *
 * Once SUBSCRIBE returns, a subscriber never writes again, so socketTimeout has
 * nothing to time: ioredis only arms it while a command is outstanding. PING is
 * the one probe RESP allows in subscriber mode, and it serves both recovery
 * paths. The write draws an immediate reset from whatever took the old address
 * over, and if nothing did, the unanswered PING is what socketTimeout kills the
 * socket for.
 */
const SUBSCRIBER_PING_INTERVAL_MS = 10_000;

/**
 * ioredis emits "error" on every failed connect attempt. An EventEmitter
 * "error" with no listener is escalated by Node to an uncaught exception,
 * so without this handler a Redis restart kills the whole API process
 * (Sentry NODE-30). Reconnecting is ioredis's job via its retryStrategy;
 * the listener only has to exist and say what happened.
 *
 * Every connection logs the same message, so `name` is what tells a stuck
 * cancel subscriber apart from a stuck SSE one in a support bundle (#4552).
 * Callers attach no listener of their own: it would log each reconnect twice.
 */
function swallowConnectionErrors(connection: Redis, name: string | undefined): Redis {
  connection.on("error", (err: Error) => {
    logger.error({ err, connection: name }, "[redis] connection error");
  });
  return connection;
}

/**
 * Create a new ioredis connection from REDIS_URL.
 * Each caller gets an independent connection (BullMQ requires separate
 * connections for Queue, Worker, and QueueEvents).
 */
export function createRedisConnection(name?: string): Redis {
  return swallowConnectionErrors(
    new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      socketTimeout: SOCKET_TIMEOUT_MS,
    }),
    name,
  );
}

/**
 * Create a Redis connection used only for pub/sub subscriptions.
 * Subscriber sockets cannot run regular commands once subscribed, so disable
 * ioredis ready checks that issue INFO during reconnects.
 */
export function createRedisSubscriberConnection(name?: string): Redis {
  const connection = swallowConnectionErrors(
    new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      socketTimeout: SOCKET_TIMEOUT_MS,
    }),
    name,
  );
  keepSubscriberSocketProbed(connection);
  return connection;
}

/**
 * Keep a command in flight on an otherwise silent subscriber socket.
 *
 * The interval is unref'd so it never holds the process open, and a rejected
 * ping needs no handling: it means ioredis is already tearing the connection
 * down, which is the outcome the ping was there to provoke. Nothing here can
 * wedge on a dead socket, because the detection is a timer rather than a reply.
 */
function keepSubscriberSocketProbed(connection: Redis): void {
  const timer = setInterval(() => {
    void connection.ping().catch(() => {});
  }, SUBSCRIBER_PING_INTERVAL_MS);
  timer.unref();
  connection.once("end", () => clearInterval(timer));
}

/**
 * Return plain ConnectionOptions so BullMQ constructs and owns its ioredis
 * instances (shared: false) and closes them on .close() (#3284).
 */
export function createBullMQConnection(): ConnectionOptions {
  return {
    url: env.REDIS_URL,
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    socketTimeout: SOCKET_TIMEOUT_MS,
  };
}

let _shared: Redis | null = null;

/**
 * Module-level singleton connection for lightweight commands
 * (publish, setex, get). NOT suitable for BullMQ Queue/Worker
 * constructors which need their own connections.
 */
export function sharedRedis(): Redis {
  if (!_shared) {
    _shared = createRedisConnection("shared");
  }
  return _shared;
}

/** Verify Redis is reachable. Resolves true or throws. */
export async function pingRedis(): Promise<boolean> {
  const result = await sharedRedis().ping();
  return result === "PONG";
}

/** Gracefully close the shared connection. */
export async function closeRedis(): Promise<void> {
  if (_shared) {
    await _shared.quit();
    _shared = null;
  }
}

type ChannelHandler = (message: string) => void;
let _sharedSubscriber: Redis | null = null;
const _channelHandlers = new Map<string, Set<ChannelHandler>>();

function getSharedSubscriber(): Redis {
  if (!_sharedSubscriber) {
    const sub = createRedisSubscriberConnection("pubsub");
    sub.on("message", (channel: string, message: string) => {
      const handlers = _channelHandlers.get(channel);
      if (!handlers) return;
      for (const handler of handlers) {
        handler(message);
      }
    });
    _sharedSubscriber = sub;
  }
  return _sharedSubscriber;
}

/**
 * Subscribe a handler to a Redis pub/sub channel over a single shared
 * subscriber connection (#2707), dispatching messages by channel name.
 */
export async function subscribeChannel(channel: string, handler: ChannelHandler): Promise<void> {
  let handlers = _channelHandlers.get(channel);
  const isFirstForChannel = !handlers;
  if (!handlers) {
    handlers = new Set();
    _channelHandlers.set(channel, handlers);
  }
  handlers.add(handler);
  if (isFirstForChannel) {
    try {
      await getSharedSubscriber().subscribe(channel);
    } catch (err) {
      handlers.delete(handler);
      if (handlers.size === 0) _channelHandlers.delete(channel);
      throw err;
    }
  }
}

/** Unsubscribe a handler from the shared pub/sub subscriber connection. */
export async function unsubscribeChannel(channel: string, handler: ChannelHandler): Promise<void> {
  const handlers = _channelHandlers.get(channel);
  if (!handlers) return;
  handlers.delete(handler);
  if (handlers.size > 0) return;
  _channelHandlers.delete(channel);
  if (_sharedSubscriber) {
    await _sharedSubscriber.unsubscribe(channel);
    if (_channelHandlers.size === 0) {
      const sub = _sharedSubscriber;
      _sharedSubscriber = null;
      await sub.quit();
    }
  }
}

/** Gracefully close the shared pub/sub subscriber connection. */
export async function closeSharedSubscriber(): Promise<void> {
  _channelHandlers.clear();
  if (_sharedSubscriber) {
    const sub = _sharedSubscriber;
    _sharedSubscriber = null;
    await sub.quit();
  }
}

/** Pure check: returns a SafeError for known-incompatible versions, else null. */
export function checkRedisInfoCompatible(info: string): SafeError | null {
  const m = info.match(/redis_version:(\d+)\.(\d+)/);
  if (!m) return null; // managed Redis may hide INFO details; do not block boot
  const major = Number(m[1]);
  const minor = Number(m[2]);
  if (major > 6 || (major === 6 && minor >= 2)) return null;
  return new SafeError("Redis 6.2 or newer is required. Point REDIS_URL at Redis 8.", {
    kind: "operational",
    code: `redis-${major}.${minor}`,
  });
}

/** Boot preflight: BullMQ v5 needs Redis >= 6.2. Fails fast with a clear message. */
export async function assertRedisCompatible(): Promise<void> {
  let info: string;
  try {
    info = await sharedRedis().info("server");
  } catch {
    logger.warn("[redis] INFO not permitted; skipping version preflight");
    return;
  }
  const err = checkRedisInfoCompatible(info);
  if (err) throw err;
}
