import type { ActionType, NdrEvent, TmsLike, TmsWriteResult } from './types';

export class TmsError extends Error {
  status: number;
  code: string;
  retryable: boolean;
  retryAfterMs: number;
  constructor(status: number, code: string, message: string, retryable = false, retryAfterMs = 0) {
    super(message);
    this.name = 'TmsError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface TmsOptions {
  baseUrl: string;
  apiKey: string;
  maxAttempts?: number;
  maxPerMinute?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  onRetry?: (info: { method: string; path: string; attempt: number; status: number; code: string; waitMs: number }) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Per-key sliding window. This keeps us below the TMS limit of 30/minute even when the
// network fails and retries add extra calls.
const windows = new Map<string, number[]>();
let limiterTail: Promise<void> = Promise.resolve();

function jitter(max = 80): number {
  return Math.floor(Math.random() * max);
}

function retryAfterMs(headers: Headers): number {
  const raw = headers.get('retry-after');
  if (!raw) return 0;
  const secs = Number(raw);
  if (Number.isFinite(secs)) return Math.max(0, Math.min(60_000, Math.ceil(secs * 1000)));
  const date = Date.parse(raw);
  if (!Number.isNaN(date)) return Math.max(0, Math.min(60_000, date - Date.now()));
  return 0;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

export class TmsClient implements TmsLike {
  private baseUrl: string;
  private apiKey: string;
  private maxAttempts: number;
  private maxPerMinute: number;
  private timeoutMs: number;
  private fetchImpl: typeof fetch;
  private sleep: (ms: number) => Promise<void>;
  private now: () => number;
  private onRetry?: TmsOptions['onRetry'];

  constructor(opts: TmsOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.apiKey = opts.apiKey;
    this.maxAttempts = Math.max(1, opts.maxAttempts ?? 5);
    this.maxPerMinute = Math.max(1, Math.min(25, opts.maxPerMinute ?? 25));
    this.timeoutMs = opts.timeoutMs ?? 8000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? defaultSleep;
    this.now = opts.now ?? Date.now;
    this.onRetry = opts.onRetry;
  }

  private limiterKey(): string {
    // The key is hashed by the caller when used as a tenant id; never log this value.
    return `${this.baseUrl}|${this.apiKey.slice(-8)}`;
  }

  private async acquire(): Promise<void> {
    const key = this.limiterKey();
    let release!: () => void;
    const previous = limiterTail;
    limiterTail = new Promise<void>((resolve) => (release = resolve));
    await previous;
    try {
      for (;;) {
        const now = this.now();
        const recent = (windows.get(key) || []).filter((at) => now - at < 60_000);
        if (recent.length < this.maxPerMinute) {
          recent.push(now);
          windows.set(key, recent);
          return;
        }
        const wait = Math.max(25, recent[0] + 60_000 - now + 10);
        windows.set(key, recent);
        await this.sleep(wait);
      }
    } finally {
      release();
    }
  }

  private async requestOnce(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: 'application/json',
      'User-Agent': 'dellivery-ndr-rescue/1.0',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    // Call fetch as a plain function. Workers throws "Illegal invocation" if a native
    // fetch is called as an object method.
    const fetchFn = this.fetchImpl;
    return fetchFn(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  async request<T = Record<string, unknown>>(
    method: 'GET' | 'POST',
    path: string,
    opts: { body?: unknown; idempotencyKey?: string } = {},
  ): Promise<{ data: T; headers: Headers; status: number }> {
    let lastError: TmsError | null = null;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      await this.acquire();
      let waitMs: number;
      try {
        const res = await this.requestOnce(method, path, opts.body, opts.idempotencyKey);
        const text = await res.text();
        let parsed: unknown = null;
        try {
          parsed = text ? JSON.parse(text) : null;
        } catch {
          parsed = null;
        }
        if (res.ok) {
          return { data: parsed as T, headers: res.headers, status: res.status };
        }
        const errObj = (parsed as { error?: { code?: string; message?: string } } | null)?.error;
        const code = String(errObj?.code || `HTTP_${res.status}`);
        const message = String(errObj?.message || text || `TMS returned ${res.status}`).slice(0, 300);
        const retryable = isRetryableStatus(res.status);
        lastError = new TmsError(res.status, code, message, retryable, retryAfterMs(res.headers));
        if (!retryable) throw lastError;
        const backoff = Math.min(2000, 250 * 2 ** (attempt - 1)) + jitter();
        waitMs = lastError.retryAfterMs > 0 ? lastError.retryAfterMs : backoff;
      } catch (e) {
        if (e instanceof TmsError && !e.retryable) throw e;
        if (!(e instanceof TmsError)) {
          const msg = e instanceof Error ? e.message : String(e);
          lastError = new TmsError(0, 'NETWORK', msg.slice(0, 200), true);
        }
        waitMs = Math.min(2000, 250 * 2 ** (attempt - 1)) + jitter();
      }

      if (attempt >= this.maxAttempts) break;
      this.onRetry?.({
        method,
        path,
        attempt,
        status: lastError?.status ?? 0,
        code: lastError?.code ?? 'NETWORK',
        waitMs,
      });
      await this.sleep(waitMs);
    }
    throw lastError || new TmsError(0, 'NETWORK', 'TMS request failed', true);
  }

  async getNdrByAwb(awb: string): Promise<NdrEvent | null> {
    const r = await this.request<{ data: NdrEvent[] }>('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`);
    return Array.isArray(r.data?.data) && r.data.data.length ? r.data.data[0] : null;
  }

  async getShipment(awb: string): Promise<Record<string, unknown> | null> {
    try {
      const r = await this.request<Record<string, unknown>>('GET', `/v1/shipments/${encodeURIComponent(awb)}`);
      return r.data;
    } catch (e) {
      if (e instanceof TmsError && e.status === 404) return null;
      throw e;
    }
  }

  async checkPincode(pin: string): Promise<{ valid: boolean; serviceable: boolean; pincode: string }> {
    const r = await this.request<{ valid?: boolean; serviceable?: boolean; pincode?: string }>(
      'GET',
      `/v1/pincodes/${encodeURIComponent(pin)}`,
    );
    return {
      pincode: String(r.data?.pincode ?? pin),
      valid: Boolean(r.data?.valid),
      serviceable: Boolean(r.data?.serviceable),
    };
  }

  async write(
    awb: string,
    action: ActionType,
    body: Record<string, unknown>,
    idemKey: string,
    onAttempt?: (attempt: number, error?: unknown) => void,
  ): Promise<TmsWriteResult> {
    if (!idemKey) throw new Error('Idempotency-Key is required for every TMS write');
    const path = `/v1/shipments/${encodeURIComponent(awb)}/${action}`;
    let attemptNo = 0;
    const previousOnRetry = this.onRetry;
    this.onRetry = (info) => {
      attemptNo = info.attempt + 1;
      onAttempt?.(info.attempt + 1, info);
      previousOnRetry?.(info);
    };
    try {
      const r = await this.request<Record<string, unknown>>('POST', path, { body, idempotencyKey: idemKey });
      onAttempt?.(attemptNo || 1);
      return { data: r.data || {}, replayed: r.headers.get('idempotent-replay') === 'true' };
    } finally {
      this.onRetry = previousOnRetry;
    }
  }

  // Paginated NDR feed. Webhooks can drop events, so polling walks every page.
  async *openNdrs(status: 'open' | 'closed' = 'open', perPage = 50): AsyncGenerator<NdrEvent, void, void> {
    let page: number | null = 1;
    const per = Math.min(50, Math.max(1, perPage));
    let guard = 0;
    while (page !== null && guard++ < 5000) {
      const r: { data: { data?: NdrEvent[]; next_page?: number | null } } = await this.request('GET', `/v1/ndr?status=${status}&page=${page}&per_page=${per}`);
      const rows = Array.isArray(r.data?.data) ? r.data.data : [];
      for (const row of rows) yield row;
      const next = r.data?.next_page;
      page = typeof next === 'number' && next > page ? next : null;
    }
  }
}

export function tmsBaseUrl(env: { TMS_URL?: string; TMS_BASE_URL?: string }): string {
  return String(env.TMS_URL || env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/+$/, '');
}
