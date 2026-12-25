export interface RateLimitDecision {
  allowed: boolean;
  retryAfterMs: number;
  remaining: number;
}

/**
 * Per-actor sliding window limiter. It is intentionally in-memory: the bridge
 * runs as one process/one replica because a Baileys session must stay on one
 * instance. A shared store would be required if the bridge were ever scaled out.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  check(key: string): RateLimitDecision {
    const now = Date.now();
    const windowStart = now - this.windowMs;
    const previous = this.hits.get(key) ?? [];
    const recent = previous.filter((timestamp) => timestamp > windowStart);

    if (recent.length >= this.max) {
      const oldest = recent[0] ?? now;
      this.hits.set(key, recent);
      return {
        allowed: false,
        retryAfterMs: Math.max(250, oldest + this.windowMs - now),
        remaining: 0,
      };
    }

    recent.push(now);
    this.hits.set(key, recent);

    // Opportunistic cleanup so idle actors do not grow the map forever.
    if (this.hits.size > 5000) {
      for (const [id, timestamps] of this.hits) {
        if (!timestamps.some((timestamp) => timestamp > windowStart)) this.hits.delete(id);
      }
    }

    return { allowed: true, retryAfterMs: 0, remaining: this.max - recent.length };
  }
}
