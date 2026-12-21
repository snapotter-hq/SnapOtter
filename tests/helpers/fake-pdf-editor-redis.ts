/**
 * In-memory stand-in for the slice of ioredis the PDF editor session store
 * uses. TTLs are recorded as absolute deadlines and exposed via `ttlOf` so
 * tests can assert an extension without sleeping.
 */
export class FakeRedis {
  private strings = new Map<string, string>();
  private hashes = new Map<string, Map<string, string>>();
  private zsets = new Map<string, Map<string, number>>();
  readonly deadlines = new Map<string, number>();

  ttlOf(key: string): number | undefined {
    return this.deadlines.get(key);
  }

  async get(key: string): Promise<string | null> {
    return this.strings.get(key) ?? null;
  }

  set(key: string, value: string, _mode?: "PX", ms?: number) {
    this.strings.set(key, value);
    if (ms !== undefined) this.deadlines.set(key, Date.now() + ms);
    return "OK";
  }

  pexpire(key: string, ms: number) {
    if (this.hashes.has(key) || this.strings.has(key)) this.deadlines.set(key, Date.now() + ms);
    return 1;
  }

  hset(key: string, field: string, value: string) {
    const h = this.hashes.get(key) ?? new Map<string, string>();
    h.set(field, value);
    this.hashes.set(key, h);
    return 1;
  }

  async hgetall(key: string): Promise<Record<string, string>> {
    return Object.fromEntries(this.hashes.get(key) ?? []);
  }

  hdel(key: string, field: string) {
    return this.hashes.get(key)?.delete(field) ? 1 : 0;
  }

  del(...keys: string[]) {
    for (const k of keys) {
      this.strings.delete(k);
      this.hashes.delete(k);
      this.deadlines.delete(k);
    }
    return keys.length;
  }

  zadd(key: string, score: number, member: string) {
    const z = this.zsets.get(key) ?? new Map<string, number>();
    z.set(member, score);
    this.zsets.set(key, z);
    return 1;
  }

  zrem(key: string, member: string) {
    return this.zsets.get(key)?.delete(member) ? 1 : 0;
  }

  async zrangebyscore(key: string, _min: "-inf", max: number): Promise<string[]> {
    return [...(this.zsets.get(key) ?? [])]
      .filter(([, score]) => score <= max)
      .sort((a, b) => a[1] - b[1])
      .map(([member]) => member);
  }

  async hlen(key: string): Promise<number> {
    return this.hashes.get(key)?.size ?? 0;
  }

  zremrangebyscore(key: string, _min: "-inf", max: number) {
    const z = this.zsets.get(key);
    if (!z) return 0;
    let removed = 0;
    for (const [member, score] of z) {
      if (score <= max) {
        z.delete(member);
        removed++;
      }
    }
    return removed;
  }

  zcard(key: string) {
    return this.zsets.get(key)?.size ?? 0;
  }

  zscoreOf(key: string, member: string): number | undefined {
    return this.zsets.get(key)?.get(member);
  }

  multi() {
    const ops: Array<() => unknown> = [];
    const chain = new Proxy(
      {},
      {
        get: (_t, prop: string) => {
          if (prop === "exec") return async () => ops.map((op) => [null, op()]);
          return (...args: unknown[]) => {
            ops.push(() =>
              (this as never as Record<string, (...a: unknown[]) => unknown>)[prop](...args),
            );
            return chain;
          };
        },
      },
    );
    return chain;
  }
}
