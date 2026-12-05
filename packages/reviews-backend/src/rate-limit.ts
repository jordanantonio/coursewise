import type { RateLimiter, RateLimitResult } from "./types.ts";

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Fixed-window in-memory rate limiter for tests and single-instance development.
 * Production deployments should plug in a shared store (e.g., Cloudflare KV or Durable Objects).
 */
export class InMemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly maxEntries: number;

  constructor(options: { maxEntries?: number } = {}) {
    this.maxEntries = options.maxEntries ?? 10_000;
  }

  async consume(
    key: string,
    limit: number,
    windowMs: number,
    now: number = Date.now(),
  ): Promise<RateLimitResult> {
    this.pruneExpired(now);

    const existing = this.buckets.get(key);
    if (!existing || now >= existing.resetAt) {
      const resetAt = now + windowMs;
      const allowed = limit > 0;
      if (allowed) {
        this.buckets.set(key, { count: 1, resetAt });
      }
      return {
        allowed,
        remaining: Math.max(0, limit - (allowed ? 1 : 0)),
        resetAt,
        retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(windowMs / 1000)),
      };
    }

    if (existing.count >= limit) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: existing.resetAt,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, limit - existing.count),
      resetAt: existing.resetAt,
      retryAfterSeconds: 0,
    };
  }

  private pruneExpired(now: number): void {
    if (this.buckets.size < this.maxEntries) return;
    for (const [key, bucket] of this.buckets) {
      if (now >= bucket.resetAt) {
        this.buckets.delete(key);
      }
    }
  }
}
