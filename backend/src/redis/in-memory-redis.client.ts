export class InMemoryRedisClient {
  private strings = new Map<string, string>();
  private hashes = new Map<string, Record<string, string>>();
  private lists = new Map<string, string[]>();
  private ttls = new Map<string, number>();

  async ping(): Promise<string> {
    return 'PONG';
  }

  async get(key: string): Promise<string | null> {
    return this.strings.get(key) ?? null;
  }

  async set(
    key: string,
    value: string,
    _mode?: string,
    ttl?: number,
  ): Promise<'OK'> {
    this.strings.set(key, value);
    if (typeof ttl === 'number') this.ttls.set(key, ttl);
    return 'OK';
  }

  async setEx(key: string, value: string, ttl: number): Promise<void> {
    this.strings.set(key, value);
    this.ttls.set(key, ttl);
  }

  async expire(key: string, ttl: number): Promise<void> {
    this.ttls.set(key, ttl);
  }

  async exists(key: string): Promise<number> {
    return this.hashes.has(key) || this.strings.has(key) || this.lists.has(key)
      ? 1
      : 0;
  }

  async hset(key: string, data: Record<string, string>): Promise<void> {
    this.hashes.set(key, { ...(this.hashes.get(key) ?? {}), ...data });
  }

  async hgetall(key: string): Promise<Record<string, string>> {
    return this.hashes.get(key) ?? {};
  }

  async rpush(key: string, ...values: string[]): Promise<number> {
    const list = this.lists.get(key) ?? [];
    list.push(...values);
    this.lists.set(key, list);
    return list.length;
  }

  async lrange(key: string, start: number, stop: number): Promise<string[]> {
    const list = this.lists.get(key) ?? [];
    const len = list.length;
    const s = start < 0 ? Math.max(len + start, 0) : start;
    const e = stop < 0 ? len + stop : stop;
    return list.slice(s, e + 1);
  }

  async del(key: string): Promise<number> {
    const removed =
      Number(this.strings.delete(key)) +
      Number(this.hashes.delete(key)) +
      Number(this.lists.delete(key));
    this.ttls.delete(key);
    return removed;
  }

  disconnect(): void {
    /* noop */
  }

  async quit(): Promise<void> {
    /* noop */
  }
}
