import { Hono } from 'hono';
import type { Context } from 'hono';
import { DemoTms, RescueAgent } from './agent';
import { getBrandConfig } from './config';
import { decryptSecretWithFallback, encryptSecret, isEncryptedSecret, safeEqual } from './crypto';
import { D1Store, ensureDemoSeed, ensureSchema } from './db';
import { checkChatRateLimit, d1RateLimitStore, DEFAULT_CHAT_RATE, type ChatRateConfig } from './ratelimit';
import { maskForLog } from './safety';
import { cronSecret, evalKey, isEvalEnabled, opsKey, tenantPreviousSecrets, tenantSecret, webhookSecret } from './security';
import { TmsClient, TmsError, tmsBaseUrl } from './tms';
import type { Conversation, Lang, Message, NdrEvent, TmsLike } from './types';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  TMS_URL?: string;
  TMS_BASE_URL?: string;
  TMS_API_KEY?: string;
  OPS_KEY?: string;
  TENANT_KEY_SECRET?: string;
  EVAL_MODE?: string;
  EVAL_KEY?: string;
  REMINDER_MINUTES?: string;
  MESSAGE_COST_INR?: string;
  BRAND_CONFIG?: string;
  TMS_MAX_ATTEMPTS?: string;
  CRON_SECRET?: string;
  WEBHOOK_SECRET?: string;
  POLL_MAX?: string;
  TENANT_KEY_SECRET_PREVIOUS?: string;
  CHAT_RATE_BURST?: string;
  CHAT_RATE_PER_MINUTE?: string;
  CHAT_IP_RATE_PER_MINUTE?: string;
}

type HonoEnv = { Bindings: Env };

const app = new Hono<HonoEnv>();
const demoTms = new DemoTms();

const KNOWN_REASONS = [
  'CUSTOMER_NOT_REACHABLE',
  'ADDRESS_ISSUE',
  'CUSTOMER_REFUSED',
  'FUTURE_DELIVERY_REQUESTED',
  'COD_NOT_READY',
];
const BRANDS = [
  'Bewakoof',
  'Mamaearth',
  'boAt',
  'Snitch',
  'The Souled Store',
  'Sugar Cosmetics',
  'Wakefit',
  'Bombay Shaving Co',
  'Plum',
  'Lenskart Lite',
];
const LANGS: Lang[] = ['en', 'hinglish', 'hi', 'ta'];
const LANG_LABEL: Record<Lang, string> = { en: 'English', hinglish: 'Hinglish', hi: 'हिंदी', ta: 'தமிழ்' };
const CITY_BY_LANG: Record<Lang, { city: string; pincode: string; pin: string }> = {
  en: { city: 'Bengaluru', pincode: '560038', pin: '5600' },
  hinglish: { city: 'Delhi', pincode: '110016', pin: '1100' },
  hi: { city: 'Lucknow', pincode: '226010', pin: '2260' },
  ta: { city: 'Chennai', pincode: '600020', pin: '6000' },
};
const LANG_BRAND: Record<Lang, string> = { en: 'Wakefit', hi: 'Mamaearth', hinglish: 'Bewakoof', ta: 'boAt' };
const FIRST_NAMES = ['Asha', 'Rohan', 'Meera', 'Karthik', 'Priya', 'Vikram', 'Fatima', 'Arjun', 'Divya', 'Suresh'];

async function createDemoConversation(env: Env, store: D1Store, opts: { reason?: string; language?: Lang; brand?: string }): Promise<Conversation> {
  const reason = opts.reason && KNOWN_REASONS.includes(opts.reason) ? opts.reason : 'CUSTOMER_NOT_REACHABLE';
  const language: Lang = opts.language && LANGS.includes(opts.language) ? opts.language : 'en';
  const brand = opts.brand && BRANDS.includes(opts.brand) ? opts.brand : LANG_BRAND[language];
  const geo = CITY_BY_LANG[language];
  const stamp = Date.now().toString(36).toUpperCase();
  const suffix = Math.floor(Math.random() * 900 + 100);
  const awb = `DLVDEMO${stamp}${suffix}`;
  const ndrId = `NDRDEMO-${stamp}-${suffix}`;
  const name = FIRST_NAMES[Math.floor(Math.random() * FIRST_NAMES.length)];
  const ndr: NdrEvent = {
    ndr_id: ndrId,
    awb,
    brand,
    reason_code: reason,
    courier_remark: 'Demo NDR created in the console',
    attempt_no: 1,
    attempted_at: new Date().toISOString(),
    payment_mode: 'COD',
    cod_amount: 499,
    customer: { name, phone: '9876543210', preferred_language: language },
    address: { line1: '12 Old Street', city: geo.city, pincode: geo.pincode },
    items: [{ sku: 'SKU-DEMO', name: 'Kurta', qty: 1 }],
  };
  const agent = newAgent(store, env);
  return agent.start(ndr, 'demo');
}

// ---------- small helpers ----------

function evalEnabled(env: Env): boolean {
  return isEvalEnabled(env);
}

function maxAttempts(env: Env): number {
  const n = Number(env.TMS_MAX_ATTEMPTS || 5);
  return Number.isFinite(n) && n >= 1 ? Math.min(10, Math.floor(n)) : 5;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function pubMsg(m: Message): { sender: Message['sender']; text: string; at: number } {
  return { sender: m.sender, text: m.text, at: m.at };
}

async function setup(env: Env): Promise<void> {
  await ensureSchema(env.DB);
  await ensureDemoSeed(env.DB);
}

async function readJson(c: Context<HonoEnv>): Promise<Record<string, unknown> | null> {
  try {
    const body = await c.req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}

function tmsErr(c: Context<HonoEnv>, e: TmsError) {
  console.error('tms request failed', e.status, e.code, maskForLog(e.message));
  if (e.status === 401 || e.status === 403) {
    return c.json({ error: 'TMS rejected the API key', code: e.code }, 401);
  }
  if (e.status === 404) {
    return c.json({ error: 'Not found in TMS', code: e.code }, 404);
  }
  return c.json({ error: 'TMS request failed', code: e.code, upstream_status: e.status }, 502);
}

// One conversation at a time per shipment. Customer turns are processed in order.
const locks = new Map<string, Promise<unknown>>();
function serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(id) || Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(id, next.catch(() => null));
  return next;
}

async function tenantIdFor(apiKey: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(apiKey));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return `t_${hex.slice(0, 16)}`;
}

async function tenantOf(env: Env, apiKey: string): Promise<string> {
  const id = await tenantIdFor(apiKey);
  const secret = tenantSecret(env);
  if (!secret) throw new Error('Tenant key encryption is not configured');
  const existing = (await env.DB.prepare('SELECT api_key FROM tenants WHERE id = ?').bind(id).first()) as
    | { api_key: string }
    | null;
  if (!existing) {
    const encrypted = await encryptSecret(apiKey, secret);
    await env.DB.prepare('INSERT INTO tenants (id, api_key, base_url, created_at) VALUES (?,?,?,?)')
      .bind(id, encrypted, tmsBaseUrl(env), Date.now())
      .run();
    return id;
  }
  // Migrate legacy plaintext rows to ciphertext on first use.
  if (!isEncryptedSecret(String(existing.api_key))) {
    const encrypted = await encryptSecret(apiKey, secret);
    await env.DB.prepare('UPDATE tenants SET api_key = ?, base_url = ? WHERE id = ?')
      .bind(encrypted, tmsBaseUrl(env), id)
      .run();
  } else {
    await env.DB.prepare('UPDATE tenants SET base_url = ? WHERE id = ?').bind(tmsBaseUrl(env), id).run();
  }
  return id;
}

async function tmsFor(env: Env, tenant: string): Promise<TmsClient | null> {
  if (tenant === 'demo') return null;
  const row = (await env.DB.prepare('SELECT api_key, base_url FROM tenants WHERE id = ?').bind(tenant).first()) as
    | { api_key: string; base_url: string }
    | null;
  if (!row) return null;
  const secret = tenantSecret(env);
  const decrypted = await decryptSecretWithFallback(String(row.api_key), secret, tenantPreviousSecrets(env));
  if (!decrypted) return null;
  const apiKey = decrypted.value;
  if (decrypted.source !== 'current' && secret) {
    try {
      // Re-encrypt plaintext or previous-key rows under the current key on first use.
      const encrypted = await encryptSecret(apiKey, secret);
      await env.DB.prepare('UPDATE tenants SET api_key = ? WHERE id = ?').bind(encrypted, tenant).run();
    } catch {
      // Keep using the working credential even if migration fails.
    }
  }
  return new TmsClient({
    baseUrl: row.base_url || tmsBaseUrl(env),
    apiKey,
    maxAttempts: maxAttempts(env),
  });
}

async function runtimeFor(env: Env, tenant: string): Promise<TmsLike | null> {
  if (tenant === 'demo') return demoTms;
  return tmsFor(env, tenant);
}

function newAgent(store: D1Store, env: Env): RescueAgent {
  return new RescueAgent(store, { brandConfigRaw: env.BRAND_CONFIG });
}

function countBy<T>(items: T[], fn: (item: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) {
    const key = fn(item);
    out[key] = (out[key] || 0) + 1;
  }
  return out;
}

// Latest message per conversation for the ops list. Chunked to stay well inside D1 limits.
async function previews(env: Env, ids: string[]): Promise<Record<string, { sender: string; text: string; at: number }>> {
  const out: Record<string, { sender: string; text: string; at: number }> = {};
  for (let i = 0; i < ids.length; i += 40) {
    const chunk = ids.slice(i, i + 40);
    const placeholders = chunk.map(() => '?').join(',');
    const r = await env.DB.prepare(
      `SELECT m.conversation_id, m.sender, m.text, m.at
       FROM messages m
       JOIN (SELECT conversation_id, MAX(id) AS mid FROM messages WHERE conversation_id IN (${placeholders}) GROUP BY conversation_id) x
         ON m.id = x.mid`,
    )
      .bind(...chunk)
      .all();
    for (const row of r.results || []) {
      const convId = String((row as Record<string, unknown>).conversation_id);
      out[convId] = {
        sender: String((row as Record<string, unknown>).sender),
        text: String((row as Record<string, unknown>).text),
        at: Number((row as Record<string, unknown>).at),
      };
    }
  }
  return out;
}

function summary(c: Conversation) {
  return {
    id: c.id,
    awb: c.awb,
    ndr_id: c.ndr_id,
    brand: c.brand,
    reason: c.reason,
    city: c.city,
    language: c.language,
    status: c.status,
    takeover: c.takeover,
    outcome: c.outcome,
    last_intent: c.last_intent,
    reminders: c.reminders,
    name: c.state.name || null,
    demo: c.demo,
    created_at: c.created_at,
    last_agent_at: c.last_agent_at,
    last_customer_at: c.last_customer_at,
    resolved_at: c.resolved_at,
  };
}

async function chatPayload(store: D1Store, conv: Conversation) {
  const messages = await store.getMessages(conv.id);
  return {
    brand: conv.brand,
    awb: conv.awb,
    status: conv.status,
    language: conv.language,
    outcome: conv.outcome ? { action: conv.outcome.action } : null,
    messages: messages.map(pubMsg),
  };
}

async function buildMetrics(env: Env) {
  const store = new D1Store(env.DB);
  const all = await store.listConversations({ limit: 500 });
  const replied = all.filter((c) => c.last_customer_at !== null);
  const rescued = all.filter((c) => c.outcome && ['reattempt', 'address_update', 'prepaid'].includes(c.outcome.action));
  const rto = all.filter((c) => c.outcome?.action === 'rto');
  const times = all
    .filter((c) => c.resolved_at !== null)
    .map((c) => (c.resolved_at! - c.created_at) / 60_000)
    .sort((a, b) => a - b);

  const evRows = await env.DB.prepare('SELECT event, COUNT(*) AS n FROM timeline GROUP BY event').all();
  const events: Record<string, number> = {};
  for (const row of evRows.results || []) {
    const r = row as Record<string, unknown>;
    events[String(r.event)] = Number(r.n || 0);
  }
  const msgRows = await env.DB.prepare('SELECT sender, COUNT(*) AS n FROM messages GROUP BY sender').all();
  let outbound = 0;
  for (const row of msgRows.results || []) {
    const r = row as Record<string, unknown>;
    if (r.sender === 'agent' || r.sender === 'ops') outbound += Number(r.n || 0);
  }
  const costPerMessage = Number(env.MESSAGE_COST_INR ?? 0.1);
  const messageCost = Number.isFinite(costPerMessage) && costPerMessage >= 0 ? costPerMessage : 0.1;
  const estimated = outbound * messageCost;

  return {
    contacted: all.length,
    replied: replied.length,
    reply_rate: all.length ? round2(replied.length / all.length) : 0,
    rescued: rescued.length,
    rescued_pct_of_replied: replied.length ? round2(rescued.length / replied.length) : 0,
    rto: rto.length,
    opted_out: all.filter((c) => c.status === 'opted_out').length,
    needs_human: all.filter((c) => c.status === 'needs_human').length,
    human: all.filter((c) => c.status === 'human').length,
    median_minutes_to_resolve: times.length ? Math.round(times[Math.floor(times.length / 2)]) : null,
    reminders_sent: events['REMINDER_SENT'] || 0,
    handoffs: events['HANDED_TO_OPS'] || 0,
    human_takeovers: events['HUMAN_TOOK_OVER'] || 0,
    tms_writes_ok: events['TMS_WRITE_OK'] || 0,
    tms_writes_replayed: events['TMS_WRITE_REPLAY'] || 0,
    tms_write_retries: events['TMS_WRITE_RETRY'] || 0,
    tms_write_failed: events['TMS_WRITE_FAILED'] || 0,
    pincode_rejected: events['PINCODE_REJECTED'] || 0,
    by_reason: countBy(all, (c) => c.reason),
    by_language: countBy(all, (c) => c.language),
    by_status: countBy(all, (c) => c.status),
    by_brand: countBy(all, (c) => c.brand),
    outbound_messages: outbound,
    llm_inr: 0,
    message_cost_inr: messageCost,
    estimated_cost_inr: round2(estimated),
    inr_per_rescued: rescued.length ? round2(estimated / rescued.length) : null,
  };
}

async function runPoll(env: Env, store: D1Store, agent: RescueAgent) {
  const key = String(env.TMS_API_KEY || '').trim();
  if (!key) throw new Error('TMS_API_KEY is not set');
  const tenant = await tenantOf(env, key);
  const tms = new TmsClient({ baseUrl: tmsBaseUrl(env), apiKey: key, maxAttempts: maxAttempts(env) });
  const max = Math.max(1, Number(env.POLL_MAX || 50) || 50);
  let fetched = 0;
  let started = 0;
  let skipped = 0;
  for await (const ndr of tms.openNdrs('open', 50)) {
    if (fetched >= max) break;
    fetched++;
    const existing = await store.getConversationByNdr(tenant, ndr.ndr_id);
    if (existing) {
      skipped++;
      continue;
    }
    try {
      await agent.start(ndr, tenant);
      started++;
    } catch (e) {
      console.error('poll start failed', maskForLog(e));
    }
  }
  return { tenant, fetched, started, skipped };
}

function chatRateConfig(env: Env): ChatRateConfig {
  const num = (raw: string | undefined, fallback: number) => {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
  };
  return {
    ...DEFAULT_CHAT_RATE,
    burstLimit: num(env.CHAT_RATE_BURST, DEFAULT_CHAT_RATE.burstLimit),
    minuteLimit: num(env.CHAT_RATE_PER_MINUTE, DEFAULT_CHAT_RATE.minuteLimit),
    ipLimit: num(env.CHAT_IP_RATE_PER_MINUTE, DEFAULT_CHAT_RATE.ipLimit),
  };
}

async function tick(env: Env) {
  await setup(env);
  try {
    // Drop limiter rows from previous days; user data is never touched here.
    await env.DB.prepare('DELETE FROM rate_limits WHERE updated_at < ?').bind(Date.now() - 86_400_000).run();
  } catch {
    // The limiter table is created on first use; cleanup is best effort.
  }
  const store = new D1Store(env.DB);
  const agent = newAgent(store, env);
  const minutes = Math.max(1, Number(env.REMINDER_MINUTES || 120) || 120);
  const reminders = await agent.runReminders(Date.now() - minutes * 60_000);
  let poll: unknown = { skipped: true, reason: 'TMS_API_KEY is not set' };
  if (env.TMS_API_KEY) {
    try {
      poll = await runPoll(env, store, agent);
    } catch (e) {
      poll = { error: 'poll_failed' };
      console.error('poll failed', maskForLog(e));
    }
  }
  return { reminders, poll };
}

// ---------- public ----------

app.get('/health', async (c) => {
  await setup(c.env);
  const row = (await c.env.DB.prepare('SELECT COUNT(*) AS n FROM conversations').first()) as { n?: number } | null;
  return c.json({
    ok: true,
    service: 'dellivery-ndr-rescue',
    eval_mode: evalEnabled(c.env),
    tms_url: tmsBaseUrl(c.env),
    conversations: Number(row?.n || 0),
    now: new Date().toISOString(),
  });
});

app.get('/api/demo/links', async (c) => {
  await setup(c.env);
  const store = new D1Store(c.env.DB);
  const all = await store.listConversations({ limit: 500 });
  const demo = all.filter((conv) => conv.tenant === 'demo');
  const links: { language: Lang; label: string; brand: string; awb: string; status: string; token: string; url: string }[] = [];
  for (const lang of LANGS) {
    let pick = demo.find((conv) => conv.language === lang && conv.status === 'awaiting_customer');
    if (!pick) {
      // Demo links must always open an active chat, so create a fresh waiting one.
      try {
        pick = await createDemoConversation(c.env, store, { language: lang });
      } catch (e) {
        console.error('demo link create failed', maskForLog(e));
        pick = demo.find((conv) => conv.language === lang);
      }
    }
    if (!pick) continue;
    links.push({
      language: lang,
      label: LANG_LABEL[lang],
      brand: pick.brand,
      awb: pick.awb,
      status: pick.status,
      token: pick.token,
      url: `/c/${pick.token}`,
    });
  }
  return c.json({ links });
});

app.get('/api/config', (c) => c.json(getBrandConfig(c.req.query('brand') || '', c.env.BRAND_CONFIG)));

// ---------- customer web chat ----------

app.get('/api/chat/:token', async (c) => {
  c.header('Cache-Control', 'no-store');
  await setup(c.env);
  const store = new D1Store(c.env.DB);
  const conv = await store.getConversationByToken(c.req.param('token'));
  if (!conv) return c.json({ error: 'Chat not found' }, 404);
  return c.json(await chatPayload(store, conv));
});

app.post('/api/chat/:token', async (c) => {
  c.header('Cache-Control', 'no-store');
  await setup(c.env);
  const store = new D1Store(c.env.DB);
  const conv = await store.getConversationByToken(c.req.param('token'));
  if (!conv) return c.json({ error: 'Chat not found' }, 404);
  const body = await readJson(c);
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text) return c.json({ error: 'Empty message' }, 400);
  const ip = c.req.header('cf-connecting-ip') || c.req.header('x-real-ip') || 'unknown';
  const limit = await checkChatRateLimit(d1RateLimitStore(c.env.DB), {
    conversationId: conv.id,
    ip,
    text,
    now: Date.now(),
    config: chatRateConfig(c.env),
  });
  if (!limit.allowed) {
    c.header('Retry-After', String(limit.retryAfterSec));
    return c.json(
      {
        error: `Too many messages. Please wait ${limit.retryAfterSec} seconds and try again.`,
        retry_after: limit.retryAfterSec,
      },
      429,
    );
  }
  try {
    await serial(conv.id, async () => {
      const agent = newAgent(store, c.env);
      const tms = await runtimeFor(c.env, conv.tenant);
      await agent.handle(conv.id, text, tms);
    });
  } catch (e) {
    if (e instanceof TmsError) return tmsErr(c, e);
    console.error('chat failed', maskForLog(e));
    return c.json({ error: 'Could not process the message' }, 500);
  }
  const after = (await store.getConversation(conv.id))!;
  return c.json(await chatPayload(store, after));
});

// ---------- eval hooks (EVAL_MODE, local or protected eval only) ----------

app.use('/api/eval/*', async (c, next) => {
  // Off by default and always off in production. Hide the routes when disabled.
  if (!evalEnabled(c.env)) return c.json({ error: 'Not found' }, 404);
  const required = evalKey(c.env);
  if (required) {
    const provided = c.req.header('x-eval-key') || '';
    if (!(await safeEqual(provided, required))) return c.json({ error: 'Eval key required' }, 401);
  }
  await setup(c.env);
  await next();
  c.header('Cache-Control', 'no-store');
});

app.post('/api/eval/conversations', async (c) => {
  const body = await readJson(c);
  const awb = typeof body?.awb === 'string' ? body.awb.trim() : '';
  const key = typeof body?.tms_api_key === 'string' ? body.tms_api_key.trim() : '';
  if (!awb || !key) return c.json({ error: 'awb and tms_api_key are required' }, 400);
  try {
    const tenant = await tenantOf(c.env, key);
    const tms = await tmsFor(c.env, tenant);
    if (!tms) return c.json({ error: 'No TMS client for that key' }, 400);
    const ndr = await tms.getNdrByAwb(awb);
    if (!ndr) return c.json({ error: 'No NDR for that AWB' }, 404);
    const store = new D1Store(c.env.DB);
    const agent = newAgent(store, c.env);
    const conv = await agent.start(ndr, tenant);
    const messages = await store.getMessages(conv.id);
    return c.json(
      {
        conversation_id: conv.id,
        language: conv.language,
        status: conv.status,
        messages: messages.map(pubMsg),
      },
      201,
    );
  } catch (e) {
    if (e instanceof TmsError) return tmsErr(c, e);
    console.error('eval start failed', maskForLog(e));
    return c.json({ error: 'Could not start the conversation' }, 500);
  }
});

app.post('/api/eval/conversations/:id/messages', async (c) => {
  const id = c.req.param('id');
  const store = new D1Store(c.env.DB);
  const conv = await store.getConversation(id);
  if (!conv) return c.json({ error: 'No such conversation' }, 404);
  const body = await readJson(c);
  if (!body || typeof body.text !== 'string') return c.json({ error: 'text is required' }, 400);
  try {
    const out = await serial(id, async () => {
      const agent = newAgent(store, c.env);
      const tms = await runtimeFor(c.env, conv.tenant);
      return agent.handle(id, body.text as string, tms);
    });
    const after = (await store.getConversation(id))!;
    return c.json({
      messages: out.map(pubMsg),
      status: after.status,
      outcome: after.outcome,
      last_intent: after.last_intent,
      language: after.language,
    });
  } catch (e) {
    if (e instanceof TmsError) return tmsErr(c, e);
    console.error('eval message failed', maskForLog(e));
    return c.json({ error: 'Could not process the message' }, 500);
  }
});

// ---------- TMS webhook ----------

app.post('/webhooks/tms', async (c) => {
  const secret = webhookSecret(c.env);
  if (!secret) return c.json({ error: 'Webhook is not configured' }, 403);
  const provided = c.req.header('x-webhook-secret') || c.req.header('x-tms-secret') || '';
  if (!(await safeEqual(provided, secret))) return c.json({ error: 'Forbidden' }, 403);
  await setup(c.env);
  const body = await readJson(c);
  const event = String(body?.event || '');
  const data = body?.data as NdrEvent | undefined;
  if (event === 'ndr.created' && data && data.awb && data.ndr_id && c.env.TMS_API_KEY) {
    try {
      const tenant = await tenantOf(c.env, c.env.TMS_API_KEY);
      const store = new D1Store(c.env.DB);
      const agent = newAgent(store, c.env);
      await serial(`ndr:${data.awb}`, () => agent.start(data, tenant));
      return c.json({ ok: true, started: true });
    } catch (e) {
      console.error('webhook failed', maskForLog(e));
      return c.json({ ok: false }, 500);
    }
  }
  return c.json({ ok: true, ignored: true });
});

// ---------- ops API ----------

app.use('/api/ops/*', async (c, next) => {
  const expected = opsKey(c.env);
  if (!expected) return c.json({ error: 'Ops access is not configured' }, 503);
  const provided = c.req.header('x-ops-key') || '';
  if (!provided || !(await safeEqual(provided, expected))) return c.json({ error: 'Ops key required' }, 401);
  await setup(c.env);
  await next();
  c.header('Cache-Control', 'no-store');
});

app.get('/api/ops/metrics', async (c) => c.json(await buildMetrics(c.env)));

app.get('/api/ops/conversations', async (c) => {
  const store = new D1Store(c.env.DB);
  const limitRaw = Number(c.req.query('limit') || 100);
  const filters = {
    status: c.req.query('status') || undefined,
    reason: c.req.query('reason') || undefined,
    language: c.req.query('language') || undefined,
    brand: c.req.query('brand') || undefined,
    q: c.req.query('q') || undefined,
    limit: Math.min(200, Math.max(1, Number.isFinite(limitRaw) ? limitRaw : 100)),
  };
  const list = await store.listConversations(filters);
  const prev = await previews(c.env, list.map((conv) => conv.id));
  return c.json({
    conversations: list.map((conv) => ({ ...summary(conv), preview: prev[conv.id] || null })),
    count: list.length,
  });
});

app.get('/api/ops/conversations/:id', async (c) => {
  const store = new D1Store(c.env.DB);
  const id = c.req.param('id');
  const conv = await store.getConversation(id);
  if (!conv) return c.json({ error: 'Not found' }, 404);
  const [messages, timeline] = await Promise.all([store.getMessages(id), store.getTimeline(id)]);
  let shipment: unknown = null;
  if (c.req.query('live') === '1') {
    try {
      const tms = await runtimeFor(c.env, conv.tenant);
      shipment = tms?.getShipment ? await tms.getShipment(conv.awb) : { note: 'Demo tenant uses the local TMS stand-in' };
    } catch (e) {
      shipment = { error: e instanceof TmsError ? `${e.status}/${e.code}` : 'TMS unavailable' };
    }
  }
  // Never return the customer chat token from the ops API; the console does not need it.
  const { token: _token, ...safeConversation } = conv;
  return c.json({
    conversation: safeConversation,
    messages: messages.map(pubMsg),
    timeline,
    brand_config: getBrandConfig(conv.brand, c.env.BRAND_CONFIG),
    shipment,
  });
});

app.get('/api/ops/conversations/:id/timeline', async (c) => {
  const store = new D1Store(c.env.DB);
  const conv = await store.getConversation(c.req.param('id'));
  if (!conv) return c.json({ error: 'Not found' }, 404);
  return c.json({ awb: conv.awb, events: await store.getTimeline(conv.id) });
});

app.post('/api/ops/conversations/:id/takeover', async (c) => {
  const store = new D1Store(c.env.DB);
  const id = c.req.param('id');
  const body = await readJson(c);
  const on = Boolean(body?.on);
  const res = await serial(id, async () => {
    const conv = await store.getConversation(id);
    if (!conv) return { code: 404 as const };
    if (on && (conv.status === 'opted_out' || conv.status === 'closed')) return { code: 409 as const };
    const agent = newAgent(store, c.env);
    const after = await agent.setTakeover(id, on);
    if (!after) return { code: 404 as const };
    return { after };
  });
  if (res.code === 404) return c.json({ error: 'Not found' }, 404);
  if (res.code === 409) return c.json({ error: 'Conversation is closed; no messages can be sent' }, 409);
  const after = res.after!;
  return c.json({ takeover: Boolean(after.takeover), status: after.status, id });
});

app.post('/api/ops/conversations/:id/send', async (c) => {
  const store = new D1Store(c.env.DB);
  const id = c.req.param('id');
  const body = await readJson(c);
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  const res = await serial(id, async () => {
    const conv = await store.getConversation(id);
    if (!conv) return { error: 'Not found' as const, code: 404 as const };
    if (conv.status === 'opted_out' || conv.status === 'closed') {
      return { error: 'Conversation is closed; no messages can be sent' as const, code: 409 as const };
    }
    if (!text) return { error: 'text is required' as const, code: 400 as const };
    const agent = newAgent(store, c.env);
    const msg = await agent.opsSend(id, text);
    if (!msg) return { error: 'text is required' as const, code: 400 as const };
    return { msg };
  });
  if ('error' in res) return c.json({ error: res.error }, res.code);
  return c.json({ sent: true, message: pubMsg(res.msg) });
});

app.post('/api/ops/conversations/:id/remind', async (c) => {
  const store = new D1Store(c.env.DB);
  const id = c.req.param('id');
  const agent = newAgent(store, c.env);
  const res = await serial(id, () => agent.remindOne(id));
  if (res.status === null) return c.json({ error: 'Not found' }, 404);
  return c.json(res);
});

app.post('/api/ops/reminders/run', async (c) => {
  const store = new D1Store(c.env.DB);
  const agent = newAgent(store, c.env);
  const minutesRaw = Number(c.req.query('minutes') || c.env.REMINDER_MINUTES || 120);
  const minutes = Number.isFinite(minutesRaw) && minutesRaw >= 1 ? minutesRaw : 120;
  const cutoff = Date.now() - minutes * 60_000;
  const res = await agent.runReminders(cutoff);
  return c.json({ ...res, minutes, cutoff });
});

app.post('/api/ops/poll', async (c) => {
  if (!String(c.env.TMS_API_KEY || '').trim()) return c.json({ error: 'TMS_API_KEY is not set' }, 400);
  const store = new D1Store(c.env.DB);
  const agent = newAgent(store, c.env);
  try {
    const res = await runPoll(c.env, store, agent);
    return c.json(res);
  } catch (e) {
    if (e instanceof TmsError) return tmsErr(c, e);
    console.error('poll failed', maskForLog(e));
    return c.json({ error: 'Poll failed' }, 500);
  }
});

// Tenant encryption-key rotation helpers. These routes never return key values.
async function tenantKeyReport(env: Env, apply: boolean) {
  const secret = tenantSecret(env);
  if (!secret) return { error: 'Tenant key encryption is not configured' as const };
  const previous = tenantPreviousSecrets(env);
  const rows = await env.DB.prepare('SELECT id, api_key FROM tenants').all();
  const counts = {
    total: 0,
    current: 0,
    legacyPlaintext: 0,
    needsPrevious: 0,
    undecryptable: 0,
    migrated: 0,
  };
  for (const row of rows.results || []) {
    const r = row as Record<string, unknown>;
    counts.total++;
    const dec = await decryptSecretWithFallback(String(r.api_key || ''), secret, previous);
    if (!dec) {
      counts.undecryptable++;
      continue;
    }
    if (dec.source === 'current') {
      counts.current++;
      continue;
    }
    if (dec.source === 'plaintext') counts.legacyPlaintext++;
    else counts.needsPrevious++;
    if (apply) {
      const encrypted = await encryptSecret(dec.value, secret);
      await env.DB.prepare('UPDATE tenants SET api_key = ? WHERE id = ?').bind(encrypted, String(r.id)).run();
      counts.migrated++;
    }
  }
  return { ...counts, previous_keys_configured: previous.length };
}

app.get('/api/ops/tenants/key-status', async (c) => {
  const report = await tenantKeyReport(c.env, false);
  if ('error' in report) return c.json({ error: report.error }, 503);
  return c.json(report);
});

app.post('/api/ops/tenants/rotate-keys', async (c) => {
  const report = await tenantKeyReport(c.env, true);
  if ('error' in report) return c.json({ error: report.error }, 503);
  return c.json(report, report.undecryptable > 0 ? 409 : 200);
});

app.post('/api/ops/demo/conversations', async (c) => {
  const body = await readJson(c);
  const store = new D1Store(c.env.DB);
  try {
    const conv = await createDemoConversation(c.env, store, {
      reason: String(body?.reason_code || ''),
      language: body?.language as Lang,
      brand: String(body?.brand || ''),
    });
    const messages = await store.getMessages(conv.id);
    return c.json(
      {
        conversation_id: conv.id,
        token: conv.token,
        chat_url: `/c/${conv.token}`,
        awb: conv.awb,
        language: conv.language,
        messages: messages.map(pubMsg),
      },
      201,
    );
  } catch (e) {
    console.error('demo create failed', maskForLog(e));
    return c.json({ error: 'Could not create the demo conversation' }, 500);
  }
});

app.post('/api/cron/tick', async (c) => {
  const secret = cronSecret(c.env);
  if (!secret) return c.json({ error: 'Forbidden' }, 403);
  const provided = c.req.header('x-cron-secret') || '';
  if (!(await safeEqual(provided, secret))) return c.json({ error: 'Forbidden' }, 403);
  await setup(c.env);
  const res = await tick(c.env);
  return c.json({ ok: true, ...res });
});

// Unknown API routes stay JSON.
app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

// ---------- pages ----------

function serveAsset(c: Context<HonoEnv>, path: string) {
  if (!c.env.ASSETS) return c.json({ error: 'Static assets are not available' }, 404);
  return c.env.ASSETS.fetch(new Request(new URL(path, c.req.url).toString()));
}

app.get('/', (c) => serveAsset(c, '/index.html'));
app.get('/ops', (c) => serveAsset(c, '/ops.html'));
app.get('/c/:token', (c) => serveAsset(c, '/chat.html'));
app.get('*', (c) => {
  if (!c.env.ASSETS) return c.json({ error: 'Not found' }, 404);
  return c.env.ASSETS.fetch(c.req.raw);
});

app.onError((err, c) => {
  console.error('unhandled error', maskForLog(err));
  return c.json({ error: 'Internal error' }, 500);
});

app.notFound((c) => c.json({ error: 'Not found' }, 404));

export default {
  fetch: app.fetch,
  scheduled: async (_event: ScheduledController, env: Env, ctx: ExecutionContext) => {
    ctx.waitUntil(
      tick(env).catch((e) => {
        console.error('cron failed', maskForLog(e));
      }),
    );
  },
};
