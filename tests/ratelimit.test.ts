import { describe, expect, test } from 'bun:test';
import { checkChatRateLimit, MemoryRateLimitStore, type ChatRateConfig } from '../src/ratelimit';

const CONFIG: ChatRateConfig = {
  burstLimit: 6,
  burstWindowMs: 10_000,
  minuteLimit: 20,
  minuteWindowMs: 60_000,
  ipLimit: 120,
  ipWindowMs: 60_000,
};
const T0 = Date.parse('2026-12-22T10:00:00Z');

function hit(store: MemoryRateLimitStore, over: Partial<{ conversationId: string; ip: string; text: string; now: number; config: ChatRateConfig }> = {}) {
  return checkChatRateLimit(store, {
    conversationId: 'c_1',
    ip: '203.0.113.10',
    text: 'yes please',
    now: T0,
    config: CONFIG,
    ...over,
  });
}

describe('customer chat rate limiting', () => {
  test('normal conversation messages pass', async () => {
    const store = new MemoryRateLimitStore();
    for (let i = 0; i < 5; i++) {
      const d = await hit(store, { now: T0 + i * 1500 });
      expect(d.allowed).toBe(true);
      expect(d.retryAfterSec).toBe(0);
    }
  });

  test('a burst above the short window limit is rejected with Retry-After', async () => {
    const store = new MemoryRateLimitStore();
    for (let i = 0; i < 6; i++) {
      expect((await hit(store, { now: T0 + i * 100 })).allowed).toBe(true);
    }
    const blocked = await hit(store, { now: T0 + 700 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.layer).toBe('burst');
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    expect(blocked.retryAfterSec).toBeLessThanOrEqual(10);
  });

  test('limits are per conversation, not global', async () => {
    const store = new MemoryRateLimitStore();
    for (let i = 0; i < 6; i++) await hit(store, { now: T0 + i * 100 });
    expect((await hit(store, { now: T0 + 700 })).allowed).toBe(false);
    const other = await hit(store, { conversationId: 'c_2', now: T0 + 750 });
    expect(other.allowed).toBe(true);
  });

  test('cooldown expiry allows the customer to continue', async () => {
    const store = new MemoryRateLimitStore();
    for (let i = 0; i < 6; i++) await hit(store, { now: T0 + i * 100 });
    expect((await hit(store, { now: T0 + 5000 })).allowed).toBe(false);
    // Next 10-second window.
    expect((await hit(store, { now: T0 + 10_000 })).allowed).toBe(true);
  });

  test('the per-minute limit caps sustained traffic', async () => {
    const store = new MemoryRateLimitStore();
    let blocked = false;
    for (let i = 0; i < 30; i++) {
      // One message every 2s stays under 6 per 10s but crosses 20 per minute.
      const d = await hit(store, { now: T0 + i * 2000 });
      if (!d.allowed) {
        blocked = true;
        expect(d.layer).toBe('conversation');
        expect(d.retryAfterSec).toBeGreaterThan(0);
        expect(d.retryAfterSec).toBeLessThanOrEqual(60);
        break;
      }
    }
    expect(blocked).toBe(true);
  });

  test('concurrent requests cannot exceed the burst limit', async () => {
    const store = new MemoryRateLimitStore();
    const decisions = await Promise.all(Array.from({ length: 15 }, (_, i) => hit(store, { now: T0 + i })));
    expect(decisions.filter((d) => d.allowed).length).toBe(6);
    expect(decisions.filter((d) => !d.allowed).length).toBe(9);
  });

  test('the IP layer limits many conversations from one address', async () => {
    const store = new MemoryRateLimitStore();
    const cfg: ChatRateConfig = { ...CONFIG, ipLimit: 5 };
    let blocked: Awaited<ReturnType<typeof hit>> | null = null;
    for (let i = 0; i < 8; i++) {
      const d = await hit(store, { conversationId: `c_${i}`, ip: '198.51.100.7', now: T0 + i, config: cfg });
      if (!d.allowed) {
        blocked = d;
        break;
      }
    }
    expect(blocked?.layer).toBe('ip');
    expect(blocked?.retryAfterSec).toBeGreaterThan(0);
    // A different IP is not affected by the first IP's limit.
    expect((await hit(store, { conversationId: 'c_other', ip: '198.51.100.8', now: T0 + 10, config: cfg })).allowed).toBe(true);
  });

  test('STOP is never blocked by rate limiting', async () => {
    const store = new MemoryRateLimitStore();
    for (let i = 0; i < 6; i++) await hit(store, { now: T0 + i * 100 });
    const blocked = await hit(store, { text: 'still asking', now: T0 + 700 });
    expect(blocked.allowed).toBe(false);
    for (const stopText of ['STOP', 'Mujhe message mat bhejo', 'मुझे मैसेज मत भेजो', 'தொடர்பு கொள்ளாதீர்கள்']) {
      const d = await hit(store, { text: stopText, now: T0 + 800 });
      expect(d.allowed).toBe(true);
    }
  });
});
