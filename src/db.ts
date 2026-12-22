import type { Conversation, Message, TimelineEvent } from './types';
import type { ListFilters, Store } from './store';
import demoSeed from './demo-seed.json';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY, api_key TEXT NOT NULL, base_url TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  tenant TEXT NOT NULL,
  ndr_id TEXT NOT NULL,
  awb TEXT NOT NULL,
  brand TEXT NOT NULL,
  reason TEXT NOT NULL,
  city TEXT NOT NULL,
  language TEXT NOT NULL,
  status TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT '{}',
  pending TEXT,
  outcome TEXT,
  takeover INTEGER NOT NULL DEFAULT 0,
  reminders INTEGER NOT NULL DEFAULT 0,
  llm_inr REAL NOT NULL DEFAULT 0,
  last_intent TEXT,
  created_at INTEGER NOT NULL,
  last_agent_at INTEGER,
  last_customer_at INTEGER,
  resolved_at INTEGER,
  demo INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tenant, ndr_id)
);
CREATE INDEX IF NOT EXISTS idx_conv_last ON conversations (coalesce(last_customer_at, created_at) DESC);
CREATE INDEX IF NOT EXISTS idx_conv_status ON conversations (status);
CREATE INDEX IF NOT EXISTS idx_conv_ndr ON conversations (tenant, ndr_id);
CREATE INDEX IF NOT EXISTS idx_conv_awb ON conversations (awb);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  sender TEXT NOT NULL,
  text TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msg_conv ON messages (conversation_id, id);
CREATE TABLE IF NOT EXISTS timeline (
  id INTEGER PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  awb TEXT NOT NULL,
  event TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tl_conv ON timeline (conversation_id, id);
CREATE INDEX IF NOT EXISTS idx_tl_awb ON timeline (awb, id);
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_updated ON rate_limits (updated_at);
`;

const SCHEMA_STATEMENTS = SCHEMA.split(';').map((s) => s.trim()).filter(Boolean);

let schemaReady = false;
let seedReady = false;

export async function ensureSchema(db: D1Database): Promise<void> {
  if (schemaReady) return;
  for (const stmt of SCHEMA_STATEMENTS) {
    await db.prepare(stmt).run();
  }
  schemaReady = true;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToConv(r: Record<string, any>): Conversation {
  return {
    id: String(r.id),
    token: String(r.token),
    tenant: String(r.tenant),
    ndr_id: String(r.ndr_id),
    awb: String(r.awb),
    brand: String(r.brand),
    reason: String(r.reason),
    city: String(r.city),
    language: r.language,
    status: r.status,
    state: parseJson(r.state, {}),
    pending: parseJson(r.pending, null),
    outcome: parseJson(r.outcome, null),
    takeover: Number(r.takeover || 0),
    reminders: Number(r.reminders || 0),
    llm_inr: Number(r.llm_inr || 0),
    last_intent: r.last_intent ?? null,
    created_at: Number(r.created_at),
    last_agent_at: r.last_agent_at === null || r.last_agent_at === undefined ? null : Number(r.last_agent_at),
    last_customer_at: r.last_customer_at === null || r.last_customer_at === undefined ? null : Number(r.last_customer_at),
    resolved_at: r.resolved_at === null || r.resolved_at === undefined ? null : Number(r.resolved_at),
    demo: Number(r.demo || 0),
  };
}

const PATCH_COLUMNS: Record<string, string> = {
  language: 'language',
  status: 'status',
  state: 'state',
  pending: 'pending',
  outcome: 'outcome',
  takeover: 'takeover',
  reminders: 'reminders',
  llm_inr: 'llm_inr',
  last_intent: 'last_intent',
  last_agent_at: 'last_agent_at',
  last_customer_at: 'last_customer_at',
  resolved_at: 'resolved_at',
};

function bindValue(value: unknown): unknown {
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
}

export class D1Store implements Store {
  db: D1Database;

  constructor(db: D1Database) {
    this.db = db;
  }

  async getConversation(id: string): Promise<Conversation | null> {
    const row = await this.db.prepare('SELECT * FROM conversations WHERE id = ?').bind(id).first();
    return row ? rowToConv(row) : null;
  }

  async getConversationByToken(token: string): Promise<Conversation | null> {
    const row = await this.db.prepare('SELECT * FROM conversations WHERE token = ?').bind(token).first();
    return row ? rowToConv(row) : null;
  }

  async getConversationByNdr(tenant: string, ndrId: string): Promise<Conversation | null> {
    const row = await this.db
      .prepare('SELECT * FROM conversations WHERE tenant = ? AND ndr_id = ?')
      .bind(tenant, ndrId)
      .first();
    return row ? rowToConv(row) : null;
  }

  async createConversation(c: Conversation): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO conversations
        (id, token, tenant, ndr_id, awb, brand, reason, city, language, status, state, pending, outcome, takeover, reminders, llm_inr, last_intent, created_at, last_agent_at, last_customer_at, resolved_at, demo)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        c.id,
        c.token,
        c.tenant,
        c.ndr_id,
        c.awb,
        c.brand,
        c.reason,
        c.city,
        c.language,
        c.status,
        JSON.stringify(c.state || {}),
        c.pending ? JSON.stringify(c.pending) : null,
        c.outcome ? JSON.stringify(c.outcome) : null,
        c.takeover ? 1 : 0,
        c.reminders || 0,
        c.llm_inr || 0,
        c.last_intent,
        c.created_at,
        c.last_agent_at,
        c.last_customer_at,
        c.resolved_at,
        c.demo ? 1 : 0,
      )
      .run();
  }

  async updateConversation(id: string, patch: Partial<Conversation>): Promise<void> {
    const keys = Object.keys(patch).filter((k) => k in PATCH_COLUMNS && (patch as Record<string, unknown>)[k] !== undefined);
    if (!keys.length) return;
    const sql = `UPDATE conversations SET ${keys.map((k) => `${PATCH_COLUMNS[k]} = ?`).join(', ')} WHERE id = ?`;
    const values = keys.map((k) => bindValue((patch as Record<string, unknown>)[k]));
    await this.db.prepare(sql).bind(...values, id).run();
  }

  async addMessage(conversationId: string, sender: Message['sender'], text: string, at: number): Promise<Message> {
    const res = await this.db
      .prepare('INSERT INTO messages (conversation_id, sender, text, at) VALUES (?,?,?,?)')
      .bind(conversationId, sender, text, at)
      .run();
    const id = Number((res.meta as { last_row_id?: number } | undefined)?.last_row_id || 0);
    return { id, conversation_id: conversationId, sender, text, at };
  }

  async getMessages(conversationId: string): Promise<Message[]> {
    const r = await this.db
      .prepare('SELECT id, conversation_id, sender, text, at FROM messages WHERE conversation_id = ? ORDER BY id ASC')
      .bind(conversationId)
      .all();
    return (r.results || []).map((m: Record<string, any>) => ({
      id: Number(m.id),
      conversation_id: String(m.conversation_id),
      sender: m.sender,
      text: String(m.text),
      at: Number(m.at),
    }));
  }

  async addEvent(conversationId: string, awb: string, event: string, detail: string, at: number): Promise<void> {
    await this.db
      .prepare('INSERT INTO timeline (conversation_id, awb, event, detail, at) VALUES (?,?,?,?,?)')
      .bind(conversationId, awb, event, detail, at)
      .run();
  }

  async getTimeline(conversationId: string): Promise<TimelineEvent[]> {
    const r = await this.db
      .prepare('SELECT id, conversation_id, awb, event, detail, at FROM timeline WHERE conversation_id = ? ORDER BY id ASC')
      .bind(conversationId)
      .all();
    return (r.results || []).map((e: Record<string, any>) => ({
      id: Number(e.id),
      conversation_id: String(e.conversation_id),
      awb: String(e.awb),
      event: String(e.event),
      detail: String(e.detail || ''),
      at: Number(e.at),
    }));
  }

  async listConversations(filters: ListFilters = {}): Promise<Conversation[]> {
    const where: string[] = [];
    const args: unknown[] = [];
    for (const key of ['status', 'reason', 'language', 'brand'] as const) {
      if (filters[key]) {
        where.push(`${key} = ?`);
        args.push(filters[key]);
      }
    }
    if (filters.q) {
      const like = `%${filters.q}%`;
      where.push('(awb LIKE ? OR brand LIKE ? OR ndr_id LIKE ? OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = conversations.id AND m.text LIKE ?))');
      args.push(like, like, like, like);
    }
    const limit = Math.min(500, Math.max(1, filters.limit || 200));
    const sql = `SELECT * FROM conversations ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY coalesce(last_customer_at, created_at) DESC LIMIT ?`;
    const r = await this.db.prepare(sql).bind(...args, limit).all();
    return (r.results || []).map((row: Record<string, any>) => rowToConv(row));
  }

  async listReminderCandidates(cutoff: number): Promise<Conversation[]> {
    const r = await this.db
      .prepare(
        `SELECT * FROM conversations
         WHERE status = 'awaiting_customer' AND takeover = 0
           AND last_agent_at IS NOT NULL AND last_agent_at <= ?
           AND (last_customer_at IS NULL OR last_customer_at < last_agent_at)
         ORDER BY last_agent_at ASC LIMIT 500`,
      )
      .bind(cutoff)
      .all();
    return (r.results || []).map((row: Record<string, any>) => rowToConv(row));
  }
}

export interface DemoSeed {
  conversations: Conversation[];
  messages: (Message & { id: number })[];
  timeline: (TimelineEvent & { id: number })[];
}

export async function ensureDemoSeed(db: D1Database): Promise<void> {
  if (seedReady) return;
  const existing = await db.prepare("SELECT value FROM meta WHERE key = 'demo_seed_v1'").first();
  if (existing) {
    seedReady = true;
    return;
  }
  const seed = demoSeed as unknown as DemoSeed;
  const convStmt =
    'INSERT OR IGNORE INTO conversations (id, token, tenant, ndr_id, awb, brand, reason, city, language, status, state, pending, outcome, takeover, reminders, llm_inr, last_intent, created_at, last_agent_at, last_customer_at, resolved_at, demo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)';
  for (let i = 0; i < seed.conversations.length; i += 30) {
    const chunk = seed.conversations.slice(i, i + 30);
    const stmts = chunk.map((c) =>
      db
        .prepare(convStmt)
        .bind(
          c.id,
          c.token,
          c.tenant,
          c.ndr_id,
          c.awb,
          c.brand,
          c.reason,
          c.city,
          c.language,
          c.status,
          JSON.stringify(c.state || {}),
          c.pending ? JSON.stringify(c.pending) : null,
          c.outcome ? JSON.stringify(c.outcome) : null,
          c.takeover ? 1 : 0,
          c.reminders || 0,
          c.llm_inr || 0,
          c.last_intent,
          c.created_at,
          c.last_agent_at,
          c.last_customer_at,
          c.resolved_at,
          c.demo ? 1 : 0,
        ),
    );
    await db.batch(stmts);
  }
  for (let i = 0; i < seed.messages.length; i += 50) {
    const chunk = seed.messages.slice(i, i + 50);
    await db.batch(
      chunk.map((m) =>
        db
          .prepare('INSERT OR IGNORE INTO messages (id, conversation_id, sender, text, at) VALUES (?,?,?,?,?)')
          .bind(m.id, m.conversation_id, m.sender, m.text, m.at),
      ),
    );
  }
  for (let i = 0; i < seed.timeline.length; i += 50) {
    const chunk = seed.timeline.slice(i, i + 50);
    await db.batch(
      chunk.map((e) =>
        db
          .prepare('INSERT OR IGNORE INTO timeline (id, conversation_id, awb, event, detail, at) VALUES (?,?,?,?,?,?)')
          .bind(e.id, e.conversation_id, e.awb, e.event, e.detail, e.at),
      ),
    );
  }
  await db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('demo_seed_v1', ?)").bind(String(Date.now())).run();
  seedReady = true;
}
