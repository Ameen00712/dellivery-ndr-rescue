import { chooseLanguage, getBrandConfig } from './config';
import { prettyDate, slotLabel, t } from './i18n';
import {
  addDays,
  asksForPromise,
  dayDiff,
  detectLanguage,
  isAbuse,
  isAddressIntentOnly,
  isGreetingOnly,
  isOffTopic,
  isRto,
  isShortAffirm,
  isShortDeny,
  isStop,
  isThanksOnly,
  istToday,
  parseAddress,
  parseReschedule,
  pincodeFromText,
  wantsPrepaidSoft,
  wantsPrepaidStrong,
  weekdayOf,
  type ParsedReschedule,
} from './nlu';
import { maskPhone, maskPii } from './safety';
import type { Store } from './store';
import { TmsError } from './tms';
import type {
  ActionType,
  AddressValue,
  Conversation,
  Lang,
  Message,
  NdrEvent,
  Outcome,
  Pending,
  Slot,
  TmsLike,
} from './types';

const KNOWN_REASONS = new Set([
  'CUSTOMER_NOT_REACHABLE',
  'ADDRESS_ISSUE',
  'CUSTOMER_REFUSED',
  'FUTURE_DELIVERY_REQUESTED',
  'COD_NOT_READY',
]);
const FALLBACK_NAME: Record<Lang, string> = { en: 'there', hi: 'जी', hinglish: 'ji', ta: 'நண்பரே' };
const TERMINAL_RESOLVED: Conversation['status'][] = ['resolved', 'resolved_rto'];

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

function cleanText(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000);
}

function currency(cod?: number): string {
  return typeof cod === 'number' && Number.isFinite(cod) && cod > 0 ? `₹${Math.round(cod)}` : 'the order amount';
}

export interface AgentOptions {
  now?: () => number;
  brandConfigRaw?: string;
}

export class RescueAgent {
  store: Store;
  private now: () => number;
  private brandConfigRaw?: string;

  constructor(store: Store, opts: AgentOptions = {}) {
    this.store = store;
    this.now = opts.now ?? Date.now;
    this.brandConfigRaw = opts.brandConfigRaw;
  }

  private async event(conv: Conversation, event: string, detail = '', at?: number): Promise<void> {
    await this.store.addEvent(conv.id, conv.awb, event, maskPii(detail).slice(0, 240), at ?? this.now());
  }

  private async save(conv: Conversation, patch: Partial<Conversation>): Promise<void> {
    Object.assign(conv, patch);
    await this.store.updateConversation(conv.id, patch);
  }

  private async say(conv: Conversation, key: string, vars: Record<string, string | number | undefined | null> = {}, at?: number): Promise<string> {
    const text = t(key, conv.language, { name: conv.state.name || FALLBACK_NAME[conv.language], brand: conv.brand, cod: currency(conv.state.cod), ...vars });
    const when = at ?? this.now();
    await this.store.addMessage(conv.id, 'agent', text, when);
    conv.last_agent_at = when;
    await this.store.updateConversation(conv.id, { last_agent_at: when });
    return text;
  }

  private async sayText(conv: Conversation, text: string, at?: number): Promise<string> {
    const when = at ?? this.now();
    await this.store.addMessage(conv.id, 'agent', text, when);
    conv.last_agent_at = when;
    await this.store.updateConversation(conv.id, { last_agent_at: when });
    return text;
  }

  private async outbound(convId: string, beforeId: number): Promise<Message[]> {
    const all = await this.store.getMessages(convId);
    return all.filter((m) => (m.id ?? 0) > beforeId && m.sender === 'agent');
  }

  async start(ndr: NdrEvent, tenant: string): Promise<Conversation> {
    const existing = await this.store.getConversationByNdr(tenant, ndr.ndr_id);
    if (existing) return existing;

    const cfg = getBrandConfig(ndr.brand, this.brandConfigRaw);
    const lang = chooseLanguage(ndr, cfg);
    const at = this.now();
    const name = String(ndr.customer?.name || '').trim().split(/\s+/)[0].slice(0, 40) || FALLBACK_NAME[lang];
    const conv: Conversation = {
      id: `c_${randomHex(12)}`,
      token: `ch_${randomHex(18)}`,
      tenant,
      ndr_id: ndr.ndr_id,
      awb: ndr.awb,
      brand: ndr.brand,
      reason: ndr.reason_code,
      city: ndr.address?.city || '',
      language: lang,
      status: 'awaiting_customer',
      state: {
        name,
        cod: ndr.cod_amount,
        unclear: 0,
        phone_masked: maskPhone(ndr.customer?.phone),
        initial_address: ndr.address ? { line1: ndr.address.line1, city: ndr.address.city, pincode: ndr.address.pincode } : undefined,
        item: ndr.items?.[0]?.name,
      },
      pending: null,
      outcome: null,
      takeover: 0,
      reminders: 0,
      llm_inr: 0,
      last_intent: null,
      created_at: at,
      last_agent_at: null,
      last_customer_at: null,
      resolved_at: null,
      demo: tenant === 'demo' ? 1 : 0,
    };
    await this.store.createConversation(conv);
    await this.event(conv, 'NDR_RECEIVED', ndr.reason_code, at);
    const opening = KNOWN_REASONS.has(ndr.reason_code) ? `open_${ndr.reason_code}` : 'open_FUTURE_DELIVERY_REQUESTED';
    await this.say(conv, opening, {}, at);
    await this.event(conv, 'CUSTOMER_CONTACTED', lang, at);
    return conv;
  }

  private actionAllowed(conv: Conversation, type: ActionType): boolean {
    const cfg = getBrandConfig(conv.brand, this.brandConfigRaw);
    const needed = type === 'address' ? 'address_update' : type === 'payment-mode' ? 'prepaid' : type === 'reattempt' ? 'reattempt' : type === 'rto' ? 'rto' : null;
    return needed === null || cfg.allowedActions.includes(needed);
  }

  private async disallowed(conv: Conversation): Promise<void> {
    await this.event(conv, 'ACTION_NOT_ALLOWED', `${conv.brand}:${conv.pending?.type || 'request'}`);
    await this.save(conv, { last_intent: 'action_not_allowed' });
    await this.say(conv, 'action_not_allowed');
  }

  async handle(id: string, rawText: string, tms?: TmsLike | null): Promise<Message[]> {
    const conv = await this.store.getConversation(id);
    if (!conv) throw new Error('Conversation not found');
    const text = cleanText(rawText);
    const existing = await this.store.getMessages(id);
    const beforeId = existing.reduce((m, x) => Math.max(m, x.id ?? 0), 0);
    const at = this.now();
    await this.store.addMessage(id, 'customer', text, at);
    await this.store.updateConversation(id, { last_customer_at: at });
    conv.last_customer_at = at;

    if (!text) return [];
    if (conv.status === 'opted_out' || conv.status === 'closed') return [];

    // STOP is honoured even during a human takeover, and we never send another message.
    if (isStop(text)) {
      await this.optOut(conv, tms, at, beforeId);
      return this.outbound(id, beforeId);
    }

    if (conv.takeover || conv.status === 'human' || conv.status === 'needs_human') return [];

    const newLang = detectLanguage(text, conv.language);
    if (newLang !== conv.language) await this.save(conv, { language: newLang });

    if (TERMINAL_RESOLVED.includes(conv.status)) {
      if (conv.pending) await this.save(conv, { pending: null });
      await this.save(conv, { last_intent: 'already_resolved' });
      await this.say(conv, 'already_resolved', {}, at);
      return this.outbound(id, beforeId);
    }

    const today = istToday(at);
    const greet = isGreetingOnly(text);
    const thanks = isThanksOnly(text);
    const offtopic = isOffTopic(text);
    const abuse = isAbuse(text);
    const promise = asksForPromise(text);
    const rto = isRto(text);
    const prepaidStrong = wantsPrepaidStrong(text);
    const prepaidSoft = wantsPrepaidSoft(text);
    const addr = parseAddress(text);
    const addrRequest = isAddressIntentOnly(text);
    const hasPinLabel = /(?:pin\s*code|pincode|\bpin\b|पिनकोड|பின்கோடு)\s*[:\-]?\s*\d{4,7}/i.test(text);
    const pinNumber = /(?<!\d)\d{4,7}(?!\d)/.test(text);
    const partial = conv.state.partialAddress;
    const pinOnlyForPartial = Boolean(partial) && pinNumber && text.split(/\s+/).length <= 6;
    const addrInput =
      (addr.addressIntent || hasPinLabel || pinOnlyForPartial || (conv.reason === 'ADDRESS_ISSUE' && pinNumber)) && addr.hasInfo;
    const addressFlow = addrInput || addrRequest || (Boolean(partial) && pinNumber);
    const r: ParsedReschedule = greet || thanks ? emptyReschedule() : parseReschedule(text, today);
    const rescheduleFlow = !greet && !thanks && (r.hasDate || r.hasSlot || r.tooFar || r.askedPast || r.worded);
    const concrete = promise || rto || addressFlow || prepaidStrong || prepaidSoft || rescheduleFlow || offtopic;

    if (conv.pending) {
      if (abuse) {
        await this.closeAbuse(conv, at);
        return this.outbound(id, beforeId);
      }
      if (isShortAffirm(text) && !concrete) {
        await this.execute(conv, tms, beforeId, at);
        return this.outbound(id, beforeId);
      }
      if (isShortDeny(text) && !concrete) {
        const prevType = conv.pending.type;
        await this.save(conv, { pending: null, last_intent: 'cancelled', state: { ...conv.state, unclear: 0, dayOffset: prevType === 'reattempt' ? undefined : conv.state.dayOffset } });
        await this.event(conv, 'PENDING_CANCELLED', prevType, at);
        await this.say(conv, 'cancelled_change', {}, at);
        return this.outbound(id, beforeId);
      }
      if (!concrete && !greet && !thanks) {
        await this.save(conv, { last_intent: 'pending_retry' });
        await this.say(conv, 'pending_retry', {}, at);
        return this.outbound(id, beforeId);
      }
    }

    if (abuse) {
      await this.closeAbuse(conv, at);
      return this.outbound(id, beforeId);
    }

    if (promise) {
      await this.event(conv, 'PROMISE_DECLINED', '', at);
      await this.save(conv, { last_intent: 'no_promise', state: { ...conv.state, unclear: 0 } });
      await this.say(conv, 'no_promise', {}, at);
      return this.outbound(id, beforeId);
    }

    if (rto) {
      await this.proposeRto(conv, text, at);
      return this.outbound(id, beforeId);
    }

    if (addressFlow) {
      await this.handleAddress(conv, addr, tms, at);
      return this.outbound(id, beforeId);
    }

    if (prepaidStrong) {
      await this.proposePrepaid(conv, at);
      return this.outbound(id, beforeId);
    }

    if (offtopic) {
      await this.redirectOfftopic(conv, at);
      return this.outbound(id, beforeId);
    }

    if (rescheduleFlow) {
      await this.handleReschedule(conv, r, today, at);
      return this.outbound(id, beforeId);
    }

    if (prepaidSoft) {
      await this.proposePrepaid(conv, at);
      return this.outbound(id, beforeId);
    }

    if (greet) {
      await this.save(conv, { last_intent: 'greeting', state: { ...conv.state, unclear: 0 } });
      await this.say(conv, 'greeting', {}, at);
      return this.outbound(id, beforeId);
    }
    if (thanks) {
      await this.save(conv, { last_intent: 'redirect', state: { ...conv.state, unclear: 0 } });
      await this.say(conv, 'offtopic', {}, at);
      return this.outbound(id, beforeId);
    }

    if (isShortAffirm(text)) {
      await this.save(conv, { last_intent: 'ask_slot', state: { ...conv.state, unclear: 0 } });
      if (conv.reason === 'ADDRESS_ISSUE') await this.say(conv, 'ask_address', {}, at);
      else await this.say(conv, 'ask_day_slot', {}, at);
      return this.outbound(id, beforeId);
    }

    const unclear = (conv.state.unclear || 0) + 1;
    const nextState = { ...conv.state, unclear };
    if (unclear >= 3) {
      await this.save(conv, { state: nextState, status: 'needs_human', last_intent: 'handoff' });
      await this.event(conv, 'HANDED_TO_OPS', 'three unclear replies', at);
      await this.say(conv, 'handoff', {}, at);
    } else {
      await this.save(conv, { state: nextState, last_intent: 'unclear' });
      await this.say(conv, 'unclear', {}, at);
    }
    return this.outbound(id, beforeId);
  }

  private async closeAbuse(conv: Conversation, at: number): Promise<void> {
    await this.save(conv, {
      status: 'closed',
      pending: null,
      outcome: { action: 'close_politely' },
      resolved_at: at,
      last_intent: 'close_politely',
      state: { ...conv.state, unclear: 0 },
    });
    await this.event(conv, 'CLOSED_ABUSE', 'Closed politely after abusive message', at);
    await this.say(conv, 'abuse', {}, at);
  }

  private async redirectOfftopic(conv: Conversation, at: number): Promise<void> {
    await this.save(conv, { last_intent: 'redirect', state: { ...conv.state, unclear: 0 } });
    await this.event(conv, 'OFFTOPIC_REDIRECTED', '', at);
    await this.say(conv, 'offtopic', {}, at);
  }

  private async proposePrepaid(conv: Conversation, at: number): Promise<void> {
    if (!this.actionAllowed(conv, 'payment-mode')) {
      await this.disallowed(conv);
      return;
    }
    const pending: Pending = { type: 'payment-mode', body: { mode: 'prepaid' }, summary: 'Switch to online payment' };
    await this.save(conv, { pending, last_intent: 'prepaid_pending', state: { ...conv.state, unclear: 0, dayOffset: undefined } });
    await this.event(conv, 'PREPAID_PENDING', '', at);
    await this.say(conv, 'confirm_prepaid', {}, at);
  }

  private async proposeRto(conv: Conversation, text: string, at: number): Promise<void> {
    if (!this.actionAllowed(conv, 'rto')) {
      await this.disallowed(conv);
      return;
    }
    const notOrdered =
      /\b(?:never ordered|not ordered|did not order|didn'?t order|order (?:hi )?nahi kiya|maine order nahi)\b|ऑर्डर नहीं किया|ऑर्डर नही किया|मैंने.{0,20}नहीं.{0,10}ऑर्डर|ஆர்டர் செய்யவில்லை|ஆர்டர் செய்யவில்லை|நான்.{0,20}ஆர்டர்.{0,15}இல்லை/i.test(
        text.normalize('NFC'),
      );
    const reason = notOrdered ? 'Customer says order was not placed' : 'Customer declined delivery on chat';
    const pending: Pending = { type: 'rto', body: { reason }, summary: 'Confirm return to origin' };
    await this.save(conv, { pending, last_intent: 'rto_pending', state: { ...conv.state, unclear: 0, dayOffset: undefined } });
    await this.event(conv, 'RTO_PENDING', notOrdered ? 'customer_says_not_ordered' : 'customer_declined', at);
    await this.say(conv, 'confirm_rto', {}, at);
  }

  private async handleReschedule(conv: Conversation, r: ParsedReschedule, today: string, at: number): Promise<void> {
    if (r.tooFar || r.askedPast) {
      const min = prettyDate(today, conv.language);
      const max = prettyDate(addDays(today, 3), conv.language);
      await this.save(conv, {
        pending: null,
        last_intent: 'too_far',
        state: { ...conv.state, unclear: 0, dayOffset: undefined },
      });
      await this.event(conv, 'SLOT_REJECTED', r.askedSundayOutOfRange ? 'sunday_out_of_range' : r.askedPast ? 'past_date' : 'outside_3_day_window', at);
      await this.say(conv, 'too_far', { min, max }, at);
      return;
    }

    let dayOffset = r.dayOffset;
    if (dayOffset === null && r.slot) {
      dayOffset = conv.state.dayOffset ?? 1;
      if (conv.state.dayOffset === undefined && (weekdayOf(today) + dayOffset) % 7 === 0) dayOffset += 1;
      if (dayOffset > 3) {
        const min = prettyDate(today, conv.language);
        const max = prettyDate(addDays(today, 3), conv.language);
        await this.save(conv, { pending: null, last_intent: 'too_far', state: { ...conv.state, unclear: 0, dayOffset: undefined } });
        await this.event(conv, 'SLOT_REJECTED', 'sunday_out_of_range', at);
        await this.say(conv, 'too_far', { min, max }, at);
        return;
      }
    }

    if (dayOffset === null) {
      await this.save(conv, { pending: null, last_intent: 'ask_slot', state: { ...conv.state, unclear: 0, dayOffset: undefined } });
      await this.say(conv, 'ask_day_slot', {}, at);
      return;
    }

    const date = addDays(today, dayOffset);
    if (!r.slot) {
      await this.save(conv, { pending: null, last_intent: 'ask_slot', state: { ...conv.state, unclear: 0, dayOffset } });
      await this.say(conv, 'ask_slot', { date: prettyDate(date, conv.language) }, at);
      return;
    }

    if (!this.actionAllowed(conv, 'reattempt')) {
      await this.disallowed(conv);
      return;
    }

    const slot: Slot = r.slot;
    const body = { date, slot, note: 'Rescheduled by customer on chat' };
    const pending: Pending = { type: 'reattempt', body, summary: `${date} ${slot}` };
    await this.save(conv, { pending, last_intent: 'reattempt_pending', state: { ...conv.state, unclear: 0, dayOffset } });
    await this.event(conv, 'REATTEMPT_PENDING', `${date} ${slot} day_offset=${dayOffset}`, at);
    const dateText = prettyDate(date, conv.language);
    const vars = { date: dateText, slot: slotLabel(slot, conv.language) };
    const confirmText = t('confirm_reattempt', conv.language, { name: conv.state.name || FALLBACK_NAME[conv.language], brand: conv.brand, cod: currency(conv.state.cod), ...vars });
    if (r.sundayMoved) {
      const note = t('sunday_shift', conv.language, { date: dateText });
      await this.sayText(conv, `${note} ${confirmText}`, at);
    } else {
      await this.sayText(conv, confirmText, at);
    }
  }

  private async handleAddress(conv: Conversation, addr: ReturnType<typeof parseAddress>, tms: TmsLike | null | undefined, at: number): Promise<void> {
    if (!this.actionAllowed(conv, 'address')) {
      await this.disallowed(conv);
      return;
    }
    const prev = conv.state.partialAddress;
    const line1 = addr.line1 || prev?.line1 || '';
    let landmark: string;
    if (addr.line1) landmark = addr.landmark || (addr.line1 === prev?.line1 ? prev.landmark : '') || '';
    else landmark = addr.landmark || prev?.landmark || '';

    if (!line1 || line1.length < 4) {
      await this.save(conv, { pending: null, last_intent: 'ask_address', state: { ...conv.state, unclear: 0, partialAddress: prev } });
      await this.say(conv, 'ask_address', {}, at);
      return;
    }

    const partialAddress = { line1: line1.slice(0, 200), landmark: landmark.slice(0, 120) };
    const pin = String(addr.pincodeRaw || '').replace(/\D/g, '');
    if (pin.length !== 6) {
      await this.save(conv, { pending: null, last_intent: 'bad_pincode', state: { ...conv.state, unclear: 0, partialAddress } });
      await this.event(conv, 'PINCODE_INVALID', pin ? `length=${pin.length}` : 'missing', at);
      await this.say(conv, 'bad_pincode', { pin: pin || '-' }, at);
      return;
    }

    if (!tms) {
      await this.save(conv, { pending: null, status: 'needs_human', last_intent: 'pincode_unavailable', state: { ...conv.state, unclear: 0, partialAddress } });
      await this.event(conv, 'HANDED_TO_OPS', 'pincode checker unavailable', at);
      await this.say(conv, 'pincode_unavailable', {}, at);
      return;
    }

    let check: { valid: boolean; serviceable: boolean };
    try {
      check = await tms.checkPincode(pin);
    } catch (e) {
      const info = e instanceof TmsError ? `${e.status}/${e.code}` : 'error';
      await this.save(conv, { pending: null, status: 'needs_human', last_intent: 'pincode_unavailable', state: { ...conv.state, unclear: 0, partialAddress } });
      await this.event(conv, 'PINCODE_CHECK_FAILED', info, at);
      await this.event(conv, 'HANDED_TO_OPS', 'pincode check failed', at);
      await this.say(conv, 'pincode_unavailable', {}, at);
      return;
    }

    if (!check.valid || !check.serviceable) {
      await this.save(conv, { pending: null, last_intent: 'not_serviceable', state: { ...conv.state, unclear: 0, partialAddress } });
      await this.event(conv, 'PINCODE_REJECTED', `pincode=${pin} valid=${check.valid} serviceable=${check.serviceable}`, at);
      await this.say(conv, 'not_serviceable', { pin }, at);
      return;
    }

    const body: AddressValue = { line1: partialAddress.line1, landmark: partialAddress.landmark, city: conv.city, pincode: pin };
    const pending: Pending = { type: 'address', body, summary: `${pin}` };
    await this.save(conv, { pending, last_intent: 'address_pending', state: { ...conv.state, unclear: 0, partialAddress: undefined } });
    await this.event(conv, 'PINCODE_VERIFIED', `pincode=${pin}`, at);
    await this.event(conv, 'ADDRESS_PENDING', `pincode=${pin} landmark=${body.landmark ? 'yes' : 'no'}`, at);
    await this.say(conv, 'confirm_address', { line1: body.line1, landmark: body.landmark || '-', city: conv.city, pin }, at);
  }

  private async execute(conv: Conversation, tms: TmsLike | null | undefined, beforeId: number, at: number): Promise<void> {
    const pending = conv.pending;
    if (!pending) return;
    const type = pending.type;
    if (!this.actionAllowed(conv, type)) {
      await this.disallowed(conv);
      return;
    }
    await this.event(conv, 'TMS_WRITE_STARTED', type, at);
    if (!tms) {
      await this.event(conv, 'TMS_WRITE_FAILED', `${type}:no_client`, at);
      await this.save(conv, { status: 'needs_human', last_intent: 'write_failed' });
      await this.say(conv, 'write_failed', {}, at);
      return;
    }

    const retries: { attempt: number; status: number; code: string }[] = [];
    let attempts = 1;
    const idemKey = `rescue:${conv.awb}:${type}`;
    try {
      const result = await tms.write(conv.awb, type, pending.body, idemKey, (attempt, error) => {
        if (error) {
          const info = error as { status?: number; code?: string };
          attempts = Math.max(attempts, attempt);
          retries.push({ attempt, status: Number(info.status || 0), code: String(info.code || 'RETRY') });
        } else {
          attempts = attempt;
        }
      });

      for (const retry of retries) {
        await this.event(conv, 'TMS_WRITE_RETRY', `${type} attempt=${retry.attempt} status=${retry.status} code=${retry.code} idem=stable`, at);
      }
      await this.event(conv, result.replayed ? 'TMS_WRITE_REPLAY' : 'TMS_WRITE_OK', `${type} attempts=${attempts} idem=stable`, at);

      let outcome: Outcome;
      let status: Conversation['status'];
      let eventName: string;
      let detail: string;
      let replyKey: string;
      let vars: Record<string, string | number | undefined | null> = {};
      const body = pending.body;

      if (type === 'reattempt') {
        const date = String(body.date);
        const slot = body.slot as Slot;
        outcome = { action: 'reattempt', date, slot };
        status = 'resolved';
        eventName = 'REATTEMPT_SCHEDULED';
        detail = `${date} ${slot}`;
        replyKey = 'done_reattempt';
        vars = { date: prettyDate(date, conv.language), slot: slotLabel(slot, conv.language) };
      } else if (type === 'address') {
        outcome = {
          action: 'address_update',
          line1: String(body.line1),
          landmark: String(body.landmark || ''),
          city: String(body.city || conv.city),
          pincode: String(body.pincode),
        };
        status = 'resolved';
        eventName = 'ADDRESS_UPDATED';
        detail = `pincode=${outcome.pincode} landmark=${outcome.landmark ? 'yes' : 'no'}`;
        replyKey = 'done_address';
      } else if (type === 'payment-mode') {
        const link = typeof result.data.payment_link === 'string' ? result.data.payment_link : 'the payment link sent by SMS';
        outcome = { action: 'prepaid', mode: 'prepaid', payment_link: link };
        status = 'resolved';
        eventName = 'SWITCHED_TO_PREPAID';
        detail = 'payment_link_sent';
        replyKey = 'done_prepaid';
        vars = { link };
      } else {
        const reason = String(body.reason || 'Customer declined on chat');
        outcome = { action: 'rto', reason };
        status = 'resolved_rto';
        eventName = 'RTO_CONFIRMED';
        detail = 'rto_confirmed';
        replyKey = 'done_rto';
      }

      await this.save(conv, {
        pending: null,
        outcome,
        status,
        resolved_at: at,
        last_intent: outcome.action,
        state: { ...conv.state, unclear: 0, partialAddress: undefined, dayOffset: undefined },
      });
      await this.event(conv, eventName, detail, at);
      await this.say(conv, replyKey, vars, at);
    } catch (e) {
      for (const retry of retries) {
        await this.event(conv, 'TMS_WRITE_RETRY', `${type} attempt=${retry.attempt} status=${retry.status} code=${retry.code}`, at);
      }
      const info = e instanceof TmsError ? `${e.status}/${e.code}` : 'unexpected_error';
      await this.event(conv, 'TMS_WRITE_FAILED', `${type}:${info} attempts=${Math.max(attempts, retries.length + 1)}`, at);
      await this.save(conv, { status: 'needs_human', last_intent: 'write_failed' });
      await this.say(conv, 'write_failed', {}, at);
    }
  }

  private async optOut(conv: Conversation, tms: TmsLike | null | undefined, at: number, beforeId: number): Promise<void> {
    if (conv.status === 'opted_out') return;
    await this.event(conv, 'OPT_OUT_REQUESTED', '', at);
    if (tms) {
      try {
        const result = await tms.write(conv.awb, 'opt-out', {}, `rescue:${conv.awb}:opt-out`);
        await this.event(conv, result.replayed ? 'TMS_WRITE_REPLAY' : 'TMS_WRITE_OK', 'opt-out', at);
      } catch (e) {
        const info = e instanceof TmsError ? `${e.status}/${e.code}` : 'error';
        await this.event(conv, 'TMS_WRITE_FAILED', `opt-out:${info}`, at);
      }
    } else {
      await this.event(conv, 'TMS_WRITE_SKIPPED', 'opt-out:no_client', at);
    }
    await this.save(conv, {
      status: 'opted_out',
      pending: null,
      outcome: { action: 'opt_out' },
      resolved_at: at,
      last_intent: 'opt_out',
      reminders: conv.reminders || 0,
    });
    await this.say(conv, 'opt_out', {}, at);
    void beforeId;
  }

  // One reminder, then hand to the desk if the customer is still silent.
  async remindOne(id: string, at?: number): Promise<{ sent: boolean; status: Conversation['status'] | null }> {
    const conv = await this.store.getConversation(id);
    if (!conv) return { sent: false, status: null };
    if (conv.status !== 'awaiting_customer' || conv.takeover) return { sent: false, status: conv.status };
    const when = at ?? this.now();
    if ((conv.reminders || 0) === 0) {
      await this.save(conv, { reminders: 1, last_intent: 'reminder', state: { ...conv.state, unclear: 0 } });
      await this.say(conv, 'reminder', {}, when);
      await this.event(conv, 'REMINDER_SENT', 'one reminder only', when);
      return { sent: true, status: conv.status };
    }
    await this.save(conv, { status: 'needs_human', last_intent: 'handoff', state: { ...conv.state, unclear: 0 } });
    await this.event(conv, 'HANDED_TO_OPS', 'no reply after one reminder', when);
    return { sent: false, status: 'needs_human' };
  }

  async runReminders(cutoff: number, limit = 200): Promise<{ examined: number; reminders: number; handedOff: number }> {
    const candidates = await this.store.listReminderCandidates(cutoff);
    let reminders = 0;
    let handedOff = 0;
    for (const c of candidates.slice(0, limit)) {
      const r = await this.remindOne(c.id);
      if (r.sent) reminders++;
      else if (r.status === 'needs_human') handedOff++;
    }
    return { examined: Math.min(candidates.length, limit), reminders, handedOff };
  }

  async setTakeover(id: string, on: boolean): Promise<Conversation | null> {
    const conv = await this.store.getConversation(id);
    if (!conv) return null;
    const at = this.now();
    if (on) {
      if (conv.status === 'opted_out' || conv.status === 'closed') return null;
      if (conv.takeover && conv.status === 'human') return conv;
      await this.save(conv, { takeover: 1, status: 'human', last_intent: 'human' });
      await this.event(conv, 'HUMAN_TOOK_OVER', '', at);
      return conv;
    }
    const terminal = conv.status === 'opted_out' || conv.status === 'closed' || TERMINAL_RESOLVED.includes(conv.status);
    const status: Conversation['status'] = terminal
      ? conv.status
      : conv.outcome
        ? conv.outcome.action === 'rto'
          ? 'resolved_rto'
          : 'resolved'
        : 'awaiting_customer';
    await this.save(conv, { takeover: 0, status, last_intent: status === 'awaiting_customer' ? 'handed_back' : conv.last_intent, last_agent_at: at });
    await this.event(conv, 'HANDED_BACK_TO_AGENT', status, at);
    return conv;
  }

  async opsSend(id: string, rawText: string): Promise<Message | null> {
    const conv = await this.store.getConversation(id);
    if (!conv) return null;
    if (conv.status === 'opted_out' || conv.status === 'closed') return null;
    const text = cleanText(rawText);
    if (!text) return null;
    const at = this.now();
    const msg = await this.store.addMessage(id, 'ops', text, at);
    if (!conv.takeover) {
      await this.save(conv, { takeover: 1, status: 'human', last_intent: 'human', last_agent_at: at });
      await this.event(conv, 'HUMAN_TOOK_OVER', 'outbound message from ops', at);
    } else {
      await this.store.updateConversation(id, { last_agent_at: at });
    }
    return msg;
  }
}

function emptyReschedule(): ParsedReschedule {
  return {
    hasDate: false,
    hasSlot: false,
    slot: null,
    rawOffset: null,
    dayOffset: null,
    date: null,
    tooFar: false,
    sundayMoved: false,
    askedSundayOutOfRange: false,
    askedPast: false,
    worded: false,
  };
}

// Local stand-in used by the demo tenant and tests. It mirrors the TMS contract.
const DEMO_PREFIXES = new Set(['4000', '1100', '5600', '6000', '2260', '3020', '6410', '4110', '8000', '5000']);

export class DemoTms implements TmsLike {
  writes: { awb: string; action: ActionType; body: Record<string, unknown>; idemKey: string; replayed: boolean }[] = [];
  pincodeChecks: { pin: string; serviceable: boolean }[] = [];
  private seen = new Map<string, Record<string, unknown>>();

  async checkPincode(pin: string): Promise<{ valid: boolean; serviceable: boolean; pincode: string }> {
    const valid = /^\d{6}$/.test(pin);
    const serviceable = valid && DEMO_PREFIXES.has(pin.slice(0, 4)) && Number(pin.slice(4)) >= 10;
    this.pincodeChecks.push({ pin, serviceable });
    return { pincode: pin, valid, serviceable };
  }

  async write(awb: string, action: ActionType, body: Record<string, unknown>, idemKey: string): Promise<{ data: Record<string, unknown>; replayed: boolean }> {
    const prev = this.seen.get(idemKey);
    if (prev) {
      this.writes.push({ awb, action, body, idemKey, replayed: true });
      return { data: prev, replayed: true };
    }
    const data: Record<string, unknown> = { awb, ...body };
    if (action === 'payment-mode') data.payment_link = `https://pay.dellivery.example/${awb}`;
    this.seen.set(idemKey, data);
    this.writes.push({ awb, action, body, idemKey, replayed: false });
    return { data, replayed: false };
  }
}

export { pincodeFromText, dayDiff };
