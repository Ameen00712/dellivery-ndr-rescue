import type { Conversation, Message, TimelineEvent } from './types';

export interface ListFilters {
  status?: string;
  reason?: string;
  language?: string;
  brand?: string;
  q?: string;
  limit?: number;
}

export interface Store {
  getConversation(id: string): Promise<Conversation | null>;
  getConversationByToken(token: string): Promise<Conversation | null>;
  getConversationByNdr(tenant: string, ndrId: string): Promise<Conversation | null>;
  createConversation(conv: Conversation): Promise<void>;
  updateConversation(id: string, patch: Partial<Conversation>): Promise<void>;
  addMessage(conversationId: string, sender: Message['sender'], text: string, at: number): Promise<Message>;
  getMessages(conversationId: string): Promise<Message[]>;
  addEvent(conversationId: string, awb: string, event: string, detail: string, at: number): Promise<void>;
  getTimeline(conversationId: string): Promise<TimelineEvent[]>;
  listConversations(filters?: ListFilters): Promise<Conversation[]>;
  listReminderCandidates(cutoff: number): Promise<Conversation[]>;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export class MemoryStore implements Store {
  conversations = new Map<string, Conversation>();
  messages: (Message & { id: number })[] = [];
  timeline: (TimelineEvent & { id: number })[] = [];
  private msgId = 0;
  private eventId = 0;

  async getConversation(id: string): Promise<Conversation | null> {
    const c = this.conversations.get(id);
    return c ? clone(c) : null;
  }

  async getConversationByToken(token: string): Promise<Conversation | null> {
    for (const c of this.conversations.values()) if (c.token === token) return clone(c);
    return null;
  }

  async getConversationByNdr(tenant: string, ndrId: string): Promise<Conversation | null> {
    for (const c of this.conversations.values()) if (c.tenant === tenant && c.ndr_id === ndrId) return clone(c);
    return null;
  }

  async createConversation(conv: Conversation): Promise<void> {
    if (this.conversations.has(conv.id)) throw new Error('Conversation already exists');
    this.conversations.set(conv.id, clone(conv));
  }

  async updateConversation(id: string, patch: Partial<Conversation>): Promise<void> {
    const c = this.conversations.get(id);
    if (!c) throw new Error('Conversation not found');
    Object.assign(c, clone(patch));
  }

  async addMessage(conversationId: string, sender: Message['sender'], text: string, at: number): Promise<Message> {
    const msg = { id: ++this.msgId, conversation_id: conversationId, sender, text, at };
    this.messages.push(msg);
    return clone(msg);
  }

  async getMessages(conversationId: string): Promise<Message[]> {
    return clone(this.messages.filter((m) => m.conversation_id === conversationId));
  }

  async addEvent(conversationId: string, awb: string, event: string, detail: string, at: number): Promise<void> {
    this.timeline.push({ id: ++this.eventId, conversation_id: conversationId, awb, event, detail, at });
  }

  async getTimeline(conversationId: string): Promise<TimelineEvent[]> {
    return clone(this.timeline.filter((e) => e.conversation_id === conversationId));
  }

  async listConversations(filters: ListFilters = {}): Promise<Conversation[]> {
    const q = (filters.q || '').toLowerCase();
    const list = [...this.conversations.values()]
      .filter((c) => !filters.status || c.status === filters.status)
      .filter((c) => !filters.reason || c.reason === filters.reason)
      .filter((c) => !filters.language || c.language === filters.language)
      .filter((c) => !filters.brand || c.brand === filters.brand)
      .filter((c) => {
        if (!q) return true;
        if (`${c.awb} ${c.brand} ${c.ndr_id} ${c.state.name || ''}`.toLowerCase().includes(q)) return true;
        return this.messages.some((m) => m.conversation_id === c.id && m.text.toLowerCase().includes(q));
      })
      .sort((a, b) => Math.max(b.last_customer_at || 0, b.created_at) - Math.max(a.last_customer_at || 0, a.created_at))
      .slice(0, Math.min(500, filters.limit || 200));
    return clone(list);
  }

  async listReminderCandidates(cutoff: number): Promise<Conversation[]> {
    return clone(
      [...this.conversations.values()]
        .filter((c) => c.status === 'awaiting_customer' && c.takeover === 0)
        .filter((c) => c.last_agent_at !== null && c.last_agent_at <= cutoff)
        .filter((c) => c.last_customer_at === null || c.last_customer_at < (c.last_agent_at || 0))
        .sort((a, b) => (a.last_agent_at || 0) - (b.last_agent_at || 0)),
    );
  }
}
