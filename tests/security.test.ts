import { describe, expect, test } from 'bun:test';
import { DemoTms, RescueAgent } from '../src/agent';
import { decryptSecret, decryptSecretWithFallback, encryptSecret, isEncryptedSecret, safeEqual } from '../src/crypto';
import { maskForLog, maskSecrets } from '../src/safety';
import { cronSecret, evalKey, isEvalEnabled, opsKey, tenantPreviousSecrets, tenantSecret, webhookSecret } from '../src/security';
import { MemoryStore } from '../src/store';
import type { NdrEvent } from '../src/types';

describe('tenant credential encryption', () => {
  test('round-trips an API key and never stores the plaintext', async () => {
    const plain = 'tms_live_secret_value_123456';
    const enc = await encryptSecret(plain, 'dedicated-secret');
    expect(isEncryptedSecret(enc)).toBe(true);
    expect(enc).not.toContain(plain);
    expect(await decryptSecret(enc, 'dedicated-secret')).toBe(plain);
  });

  test('uses a fresh IV so the same key encrypts differently each time', async () => {
    const a = await encryptSecret('same-key', 'dedicated-secret');
    const b = await encryptSecret('same-key', 'dedicated-secret');
    expect(a).not.toBe(b);
    expect(await decryptSecret(a, 'dedicated-secret')).toBe('same-key');
    expect(await decryptSecret(b, 'dedicated-secret')).toBe('same-key');
  });

  test('returns null for a wrong secret or missing secret', async () => {
    const enc = await encryptSecret('same-key', 'right-secret');
    expect(await decryptSecret(enc, 'wrong-secret')).toBeNull();
    expect(await decryptSecret(enc, '')).toBeNull();
  });

  test('keeps legacy plaintext rows readable', async () => {
    expect(await decryptSecret('legacy-plain-key', 'dedicated-secret')).toBe('legacy-plain-key');
  });

  test('decrypts with the current key, then previous keys during rotation', async () => {
    const rowCurrent = await encryptSecret('key-one', 'new-secret');
    const rowOld = await encryptSecret('key-two', 'old-secret');
    const current = await decryptSecretWithFallback(rowCurrent, 'new-secret', ['old-secret']);
    expect(current).toEqual({ value: 'key-one', source: 'current' });
    const old = await decryptSecretWithFallback(rowOld, 'new-secret', ['old-secret']);
    expect(old).toEqual({ value: 'key-two', source: 'previous' });
    const plain = await decryptSecretWithFallback('plain-key', 'new-secret', ['old-secret']);
    expect(plain).toEqual({ value: 'plain-key', source: 'plaintext' });
    expect(await decryptSecretWithFallback(rowOld, 'new-secret', [])).toBeNull();
  });

  test('previous rotation keys are parsed from a comma-separated list', () => {
    expect(tenantPreviousSecrets({})).toEqual([]);
    expect(tenantPreviousSecrets({ TENANT_KEY_SECRET_PREVIOUS: ' old-one , old-two ' })).toEqual(['old-one', 'old-two']);
  });

  test('safeEqual compares credentials without length shortcuts', async () => {
    expect(await safeEqual('abc123', 'abc123')).toBe(true);
    expect(await safeEqual('abc123', 'abc124')).toBe(false);
    expect(await safeEqual('abc', 'abc123')).toBe(false);
    expect(await safeEqual('', '')).toBe(false);
  });
});

describe('environment auth policy', () => {
  test('eval hooks are off unless explicitly enabled', () => {
    expect(isEvalEnabled({})).toBe(false);
    expect(isEvalEnabled({ EVAL_MODE: '' })).toBe(false);
    expect(isEvalEnabled({ EVAL_MODE: 'false' })).toBe(false);
    expect(isEvalEnabled({ EVAL_MODE: 'off' })).toBe(false);
    expect(isEvalEnabled({ EVAL_MODE: 'true' })).toBe(true);
    expect(isEvalEnabled({ EVAL_MODE: '1' })).toBe(true);
    expect(isEvalEnabled({ EVAL_MODE: 'YES' })).toBe(true);
  });

  test('no default ops key or secrets', () => {
    expect(opsKey({})).toBe('');
    expect(evalKey({})).toBe('');
    expect(cronSecret({})).toBe('');
    expect(webhookSecret({})).toBe('');
    expect(tenantSecret({})).toBe('');
    expect(tenantSecret({ OPS_KEY: 'ops-secret' })).toBe('ops-secret');
    expect(tenantSecret({ OPS_KEY: 'ops-secret', TENANT_KEY_SECRET: 'dedicated' })).toBe('dedicated');
    expect(webhookSecret({ CRON_SECRET: 'cron' })).toBe('cron');
    expect(webhookSecret({ CRON_SECRET: 'cron', WEBHOOK_SECRET: 'hook' })).toBe('hook');
  });
});

describe('secret masking', () => {
  test('maskSecrets removes bearer tokens, keys and secrets', () => {
    const out = maskSecrets(
      'Authorization: Bearer tms_abcdefgh12345678 x-ops-key: supersecret api_key=tms_zzzzzzzzzzzz {"tms_api_key":"tms_qqqqqqqqqqqq"} token=abc123',
    );
    expect(out).not.toContain('tms_abcdefgh12345678');
    expect(out).not.toContain('supersecret');
    expect(out).not.toContain('tms_zzzzzzzzzzzz');
    expect(out).not.toContain('tms_qqqqqqqqqqqq');
    expect(out).not.toContain('abc123');
  });

  test('maskForLog combines PII and credential masking', () => {
    const out = maskForLog(new Error('call 9876543210 line1=12 Main Street api_key=tms_abcdefgh12345678'));
    expect(out).not.toContain('9876543210');
    expect(out).not.toContain('12 Main Street');
    expect(out).not.toContain('tms_abcdefgh12345678');
  });
});

describe('STOP opt-out cannot be bypassed', () => {
  test('desk send and takeover are refused after STOP', async () => {
    const store = new MemoryStore();
    const agent = new RescueAgent(store, { now: () => Date.parse('2026-12-21T06:00:00Z') });
    const ndr: NdrEvent = {
      ndr_id: 'NDRSEC1',
      awb: 'DLVSEC1',
      brand: 'boAt',
      reason_code: 'CUSTOMER_NOT_REACHABLE',
      courier_remark: 'test',
      attempt_no: 1,
      attempted_at: new Date().toISOString(),
      payment_mode: 'COD',
      cod_amount: 499,
      customer: { name: 'Asha Rao', phone: '9876543210', preferred_language: 'en' },
      address: { line1: '12 Old Street', city: 'Bengaluru', pincode: '560038' },
      items: [{ sku: 'SKU1', name: 'Kurta', qty: 1 }],
    };
    const conv = await agent.start(ndr, 'test');
    const tms = new DemoTms();
    await agent.handle(conv.id, 'STOP', tms);
    expect((await store.getConversation(conv.id))?.status).toBe('opted_out');
    expect(await agent.opsSend(conv.id, 'Desk message')).toBeNull();
    expect(await agent.setTakeover(conv.id, true)).toBeNull();
    const messages = await store.getMessages(conv.id);
    expect(messages.some((m) => m.sender === 'ops')).toBe(false);
  });
});
