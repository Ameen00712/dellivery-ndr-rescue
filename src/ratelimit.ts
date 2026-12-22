// Shared customer-chat rate limiting. Counters live in D1 so limits hold across Worker isolates.
// Each hit is one D1 transaction (upsert + read), so concurrent requests cannot slip past a limit.
import { isStop } from './nlu';

export interface RateLimitStore {
  // Increment the bucket for one fixed window and return the new count.
  hit(bucket: string, windowStart: number, now: number): Promise<{ count: number; windowStart: number }>;
}

export interface ChatRateConfig {
  burstLimit: number;
  burstWindowMs: number;
  minuteLimit: number;
  minuteWindowMs: number;
  ipLimit: number;
  ipWindowMs: number;
}

export const DEFAULT_CHAT_RATE: ChatRateConfig = {
  burstLimit: 6,
  burstWindowMs: 10_000,
  minuteLimit: 20,
  minuteWindowMs: 60_000,
  ipLimit: 120,
  ipWindowMs: 60_000,
};

export interface RateDecision {
  allowed: boolean;
  retryAfterSec: number;
  layer: 'burst' | 'conversation' | 'ip' | null;
  limit: number;
}

export async function hashIp(ip: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`dellivery-chat-ip-v1:${ip}`));
  return Array.from(new Uint8Array(digest).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function consume(store: RateLimitStore, bucket: string, limit: number, windowMs: number, now: number): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const windowStart = Math.floor(now / windowMs) * windowMs;
  if (limit <= 0) return { allowed: true, retryAfterSec: 0 };
  const row = await store.hit(bucket, windowStart, now);
  if (row.count <= limit) return { allowed: true, retryAfterSec: 0 };
  const retryAfterSec = Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000));
  return { allowed: false, retryAfterSec };
}

export interface ChatRateInput {
  conversationId: string;
  ip: string;
  text: string;
  now?: number;
  config?: ChatRateConfig;
}

// Per-conversation burst and per-minute limits, plus a per-IP minute limit as a second layer.
// STOP is always allowed through so an opt-out can never be blocked by rate limiting.
export async function checkChatRateLimit(store: RateLimitStore, input: ChatRateInput): Promise<RateDecision> {
  if (isStop(input.text)) return { allowed: true, retryAfterSec: 0, layer: null, limit: 0 };
  const cfg = input.config ?? DEFAULT_CHAT_RATE;
  const now = input.now ?? Date.now();

  const burst = await consume(store, `chat:conv:${input.conversationId}:burst`, cfg.burstLimit, cfg.burstWindowMs, now);
  if (!burst.allowed) return { allowed: false, retryAfterSec: burst.retryAfterSec, layer: 'burst', limit: cfg.burstLimit };

  const minute = await consume(store, `chat:conv:${input.conversationId}:minute`, cfg.minuteLimit, cfg.minuteWindowMs, now);
  if (!minute.allowed) return { allowed: false, retryAfterSec: minute.retryAfterSec, layer: 'conversation', limit: cfg.minuteLimit };

  if (input.ip && input.ip !== 'unknown') {
    const ipKey = await hashIp(input.ip);
    const ip = await consume(store, `chat:ip:${ipKey}:minute`, cfg.ipLimit, cfg.ipWindowMs, now);
    if (!ip.allowed) return { allowed: false, retryAfterSec: ip.retryAfterSec, layer: 'ip', limit: cfg.ipLimit };
  }

  return { allowed: true, retryAfterSec: 0, layer: null, limit: 0 };
}

export function d1RateLimitStore(db: D1Database): RateLimitStore {
  return {
    async hit(bucket: string, windowStart: number, now: number) {
      // D1 runs a batch as one transaction, so the upsert and the read stay consistent.
      // This avoids RETURNING, which remote D1 can answer differently from local D1.
      const upsert = db
        .prepare(
          `INSERT INTO rate_limits (bucket, window_start, count, updated_at)
           VALUES (?, ?, 1, ?)
           ON CONFLICT(bucket) DO UPDATE SET
             count = CASE WHEN rate_limits.window_start = ? THEN rate_limits.count + 1 ELSE 1 END,
             window_start = ?,
             updated_at = ?`,
        )
        .bind(bucket, windowStart, now, windowStart, windowStart, now);
      const read = db.prepare('SELECT count, window_start FROM rate_limits WHERE bucket = ?').bind(bucket);
      const results = await db.batch([upsert, read]);
      const row = (results[1]?.results?.[0] || null) as { count?: number; window_start?: number } | null;
      return {
        count: Number(row?.count || 1),
        windowStart: Number(row?.window_start ?? windowStart),
      };
    },
  };
}

// In-memory store with the same fixed-window behavior. Used by unit tests.
export class MemoryRateLimitStore implements RateLimitStore {
  private rows = new Map<string, { windowStart: number; count: number }>();
  private tail: Promise<unknown> = Promise.resolve();

  hit(bucket: string, windowStart: number, now: number): Promise<{ count: number; windowStart: number }> {
    void now;
    const run = this.tail.then(() => {
      const current = this.rows.get(bucket);
      const count = current && current.windowStart === windowStart ? current.count + 1 : 1;
      this.rows.set(bucket, { windowStart, count });
      return { count, windowStart };
    });
    this.tail = run.catch(() => null);
    return run;
  }
}
