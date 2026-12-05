/** Rate Limit node: highest allowed settings. */
export const RATE_LIMIT_MAX = 1000;
export const RATE_LIMIT_MAX_WINDOW_SECONDS = 86400;
/** Counters kept at most; beyond that the ones that went longest without a hit are dropped. */
export const RATE_LIMIT_MAX_KEYS = 10_000;

/**
 * Sliding-window counters for the Rate Limit flow node, in memory (a backend restart starts afresh).
 * Only runs that are let through are counted, so a client who keeps trying while blocked is let
 * through again once their earlier runs are older than the window.
 */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  /** `record` false (a test run): answers the same, counts nothing. */
  check(key: string, limit: number, windowMs: number, now: number, record = true): { allowed: boolean; count: number } {
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - windowMs);
    const allowed = recent.length < limit;
    if (record) {
      if (allowed) recent.push(now);
      this.hits.delete(key); // re-insert: the Map's order is then "least recently hit first"
      if (recent.length) this.hits.set(key, recent);
      if (this.hits.size > RATE_LIMIT_MAX_KEYS) this.hits.delete(this.hits.keys().next().value!);
    }
    return { allowed, count: recent.length };
  }

  get size(): number { return this.hits.size; }
}
