import type { Context, MiddlewareHandler } from 'hono';
import { ApiError } from './errors';

/**
 * Counts requests per client in fixed one-minute windows, in memory: one API
 * process, and a restart just resets the counters.
 */
export class RateLimiter {
  private readonly counters = new Map<string, { count: number; resetAt: number }>();
  private lastSweep = 0;

  constructor(private readonly windowMs = 60_000) {}

  /** Counts one hit; the seconds to wait when the limit is passed, else 0. */
  hit(key: string, limit: number, now = Date.now()): number {
    if (now - this.lastSweep > this.windowMs) {
      this.lastSweep = now;
      for (const [k, v] of this.counters) if (v.resetAt <= now) this.counters.delete(k);
    }
    const entry = this.counters.get(key);
    if (!entry || entry.resetAt <= now) {
      this.counters.set(key, { count: 1, resetAt: now + this.windowMs });
      return 0;
    }
    entry.count += 1;
    return entry.count > limit ? Math.ceil((entry.resetAt - now) / 1000) : 0;
  }

  reset() {
    this.counters.clear();
  }
}

/** The client's address as the reverse proxy (Caddy) reports it. */
export function clientIp(c: Context): string {
  const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || c.req.header('x-real-ip') || 'local';
}

/** Limits a group of routes to `limit` requests a minute per client address. */
export function limitPerIp(limiter: RateLimiter, name: string, limit: number): MiddlewareHandler {
  return async (c, next) => {
    const wait = limiter.hit(`${name}:${clientIp(c)}`, limit);
    if (wait > 0) {
      c.header('retry-after', String(wait));
      throw ApiError.tooMany(wait);
    }
    await next();
  };
}
