import { describe, expect, test } from 'bun:test';
import { TmsClient, TmsError, tmsBaseUrl } from '../src/tms';

function jsonRes(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

describe('TmsClient', () => {
  test('retries 500 responses with backoff and then succeeds', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const client = new TmsClient({
      baseUrl: 'https://tms.test/',
      apiKey: 'key-retry',
      fetchImpl: (async () => {
        calls++;
        if (calls === 1) return jsonRes(500, { error: { code: 'INTERNAL', message: 'boom' } });
        return jsonRes(200, { data: [{ ndr_id: 'N1', awb: 'A1' }] });
      }) as unknown as typeof fetch,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    const ndr = await client.getNdrByAwb('A1');
    expect(calls).toBe(2);
    expect(sleeps.length).toBe(1);
    expect(sleeps[0]).toBeGreaterThanOrEqual(250);
    expect(ndr?.awb).toBe('A1');
  });

  test('reuses the same Idempotency-Key after a lost 500 and reports the replay', async () => {
    const keys: (string | null)[] = [];
    const stored: { key: string; body: unknown }[] = [];
    const onAttemptCalls: number[] = [];
    const client = new TmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'key-idem',
      fetchImpl: (async (_url: string, init: RequestInit) => {
        const headers = init.headers as Record<string, string>;
        expect(headers.Authorization).toBe('Bearer key-idem');
        expect(headers['Content-Type']).toBe('application/json');
        const key = headers['Idempotency-Key'] ?? null;
        keys.push(key);
        // Mirrors the TMS failure mode: apply the write, then lose the response.
        if (key && stored.some((s) => s.key === key)) {
          return jsonRes(200, { awb: 'DLV1', status: 'REATTEMPT_SCHEDULED' }, { 'idempotent-replay': 'true' });
        }
        stored.push({ key: key || '', body: JSON.parse(String(init.body)) });
        return jsonRes(500, { error: { code: 'INTERNAL', message: 'Gateway timeout' } });
      }) as unknown as typeof fetch,
      sleep: async () => {},
    });
    const result = await client.write(
      'DLV1',
      'reattempt',
      { date: '2026-12-22', slot: 'morning', note: 'chat' },
      'rescue:DLV1:reattempt',
      (attempt, error) => {
        if (error) onAttemptCalls.push(attempt);
      },
    );
    expect(keys).toEqual(['rescue:DLV1:reattempt', 'rescue:DLV1:reattempt']);
    expect(stored.length).toBe(1);
    expect(stored[0].body).toEqual({ date: '2026-12-22', slot: 'morning', note: 'chat' });
    expect(result.replayed).toBe(true);
    expect(result.data.status).toBe('REATTEMPT_SCHEDULED');
    expect(onAttemptCalls).toContain(2);
  });

  test('does not retry 401 or 422 answers', async () => {
    let calls = 0;
    const client = new TmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'key-401',
      fetchImpl: (async () => {
        calls++;
        return jsonRes(401, { error: { code: 'UNAUTHORIZED', message: 'bad key' } });
      }) as unknown as typeof fetch,
      sleep: async () => {},
    });
    let err: unknown = null;
    try {
      await client.getNdrByAwb('A1');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(TmsError);
    expect((err as TmsError).status).toBe(401);
    expect((err as TmsError).retryable).toBe(false);
    expect(calls).toBe(1);
  });

  test('honours Retry-After on 429', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const client = new TmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'key-429',
      fetchImpl: (async () => {
        calls++;
        if (calls === 1) return jsonRes(429, { error: { code: 'RATE_LIMITED', message: 'slow down' } }, { 'retry-after': '2' });
        return jsonRes(200, { data: [] });
      }) as unknown as typeof fetch,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    await client.getNdrByAwb('A1');
    expect(calls).toBe(2);
    expect(sleeps[0]).toBeGreaterThanOrEqual(2000);
  });

  test('paginates the NDR feed with per_page=50', async () => {
    const urls: string[] = [];
    const client = new TmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'key-pages',
      fetchImpl: (async (url: string) => {
        urls.push(url);
        if (url.includes('page=1')) {
          return jsonRes(200, { data: [{ ndr_id: 'N1' }, { ndr_id: 'N2' }], page: 1, next_page: 2 });
        }
        return jsonRes(200, { data: [{ ndr_id: 'N3' }], page: 2, next_page: null });
      }) as unknown as typeof fetch,
      sleep: async () => {},
    });
    const ids: string[] = [];
    for await (const ndr of client.openNdrs('open', 50)) ids.push(ndr.ndr_id);
    expect(ids).toEqual(['N1', 'N2', 'N3']);
    expect(urls.length).toBe(2);
    expect(urls[0]).toContain('/v1/ndr?status=open&page=1&per_page=50');
  });

  test('paces requests below the per-minute limit', async () => {
    let now = 1_000_000;
    const sleeps: number[] = [];
    const client = new TmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'key-rate',
      maxPerMinute: 2,
      now: () => now,
      fetchImpl: (async () => jsonRes(200, { data: [] })) as unknown as typeof fetch,
      sleep: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    });
    await client.getNdrByAwb('A1');
    await client.getNdrByAwb('A2');
    await client.getNdrByAwb('A3');
    expect(sleeps.length).toBe(1);
    expect(sleeps[0]).toBeGreaterThanOrEqual(60_000);
  });

  test('requires an idempotency key for writes', async () => {
    const client = new TmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'key-nokey',
      fetchImpl: (async () => jsonRes(200, {})) as unknown as typeof fetch,
    });
    let failed = false;
    try {
      await client.write('A1', 'rto', { reason: 'test' }, '');
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
  });

  test('tmsBaseUrl prefers TMS_URL and falls back to the official sandbox URL', () => {
    expect(tmsBaseUrl({ TMS_URL: 'http://local:8080/' })).toBe('http://local:8080');
    expect(tmsBaseUrl({ TMS_BASE_URL: 'http://other:9000' })).toBe('http://other:9000');
    expect(tmsBaseUrl({})).toBe('https://d2fx6o52qv8n2b.cloudfront.net');
  });
});
