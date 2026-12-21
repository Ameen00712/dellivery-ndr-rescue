import { describe, expect, test } from 'bun:test';
import { DemoTms, RescueAgent } from '../src/agent';
import { prettyDate, slotLabel, t } from '../src/i18n';
import { MemoryStore } from '../src/store';
import { TmsError } from '../src/tms';
import type { Lang, NdrEvent, TmsLike } from '../src/types';

// Monday 21 Dec 2026, 11:30 IST.
const MONDAY = Date.parse('2026-12-21T06:00:00Z');
// Saturday 26 Dec 2026, 11:30 IST. Tomorrow is Sunday.
const SATURDAY = Date.parse('2026-12-26T06:00:00Z');

function makeNdr(over: Partial<NdrEvent> = {}): NdrEvent {
  return {
    ndr_id: 'NDRTEST0001',
    awb: 'DLVTEST0001',
    brand: 'boAt',
    reason_code: 'CUSTOMER_NOT_REACHABLE',
    courier_remark: 'test fixture',
    attempt_no: 1,
    attempted_at: new Date(MONDAY).toISOString(),
    payment_mode: 'COD',
    cod_amount: 499,
    customer: { name: 'Asha Rao', phone: '9876543210', preferred_language: 'en' },
    address: { line1: '12 Old Street', city: 'Bengaluru', pincode: '560038' },
    items: [{ sku: 'SKU1', name: 'Kurta', qty: 1 }],
    ...over,
  };
}

async function setup(over: Partial<NdrEvent> = {}, now = MONDAY) {
  const store = new MemoryStore();
  const tms = new DemoTms();
  let clock = now;
  const agent = new RescueAgent(store, { now: () => clock });
  const conv = await agent.start(makeNdr(over), 'test');
  const reply = async (text: string) => {
    clock += 15_000;
    return agent.handle(conv.id, text, tms);
  };
  const after = async () => (await store.getConversation(conv.id))!;
  const messages = async () => store.getMessages(conv.id);
  return { store, tms, agent, conv, reply, after, messages, now: () => clock };
}

describe('opening messages', () => {
  test('each reason opens with its template in the chosen language', async () => {
    const cases: { reason: string; lang: Lang }[] = [
      { reason: 'CUSTOMER_NOT_REACHABLE', lang: 'en' },
      { reason: 'ADDRESS_ISSUE', lang: 'hi' },
      { reason: 'CUSTOMER_REFUSED', lang: 'hinglish' },
      { reason: 'FUTURE_DELIVERY_REQUESTED', lang: 'ta' },
      { reason: 'COD_NOT_READY', lang: 'hi' },
    ];
    for (const c of cases) {
      const ctx = await setup({ reason_code: c.reason, customer: { name: 'Asha Rao', preferred_language: c.lang } });
      const msgs = await ctx.messages();
      expect(msgs.length).toBe(1);
      expect(ctx.conv.language).toBe(c.lang);
      expect(msgs[0].text).toBe(t(`open_${c.reason}`, c.lang, { name: 'Asha', brand: 'boAt', cod: '₹499' }));
    }
  });
});

describe('re-attempt booking', () => {
  test('asks for YES first, writes once after YES, and never writes twice', async () => {
    const ctx = await setup();
    const r1 = await ctx.reply('Yes I want it. Tomorrow morning works');
    expect((await ctx.after()).last_intent).toBe('reattempt_pending');
    expect(ctx.tms.writes.length).toBe(0);
    expect(r1[0].text).toContain('22 Dec');
    expect(r1[0].text).toContain('morning');

    const r2 = await ctx.reply('Yes, correct');
    const after = await ctx.after();
    expect(after.status).toBe('resolved');
    expect(after.outcome).toEqual({ action: 'reattempt', date: '2026-12-22', slot: 'morning' });
    expect(r2[0].text).toBe(t('done_reattempt', 'en', { name: 'Asha', brand: 'boAt', cod: '₹499', date: prettyDate('2026-12-22', 'en'), slot: slotLabel('morning', 'en') }));
    expect(ctx.tms.writes.length).toBe(1);
    expect(ctx.tms.writes[0].action).toBe('reattempt');
    expect(ctx.tms.writes[0].idemKey).toBe('rescue:DLVTEST0001:reattempt');
    expect(ctx.tms.writes[0].body).toEqual({ date: '2026-12-22', slot: 'morning', note: 'Rescheduled by customer on chat' });

    const r3 = await ctx.reply('Yes, correct');
    expect(r3.length).toBe(1);
    expect((await ctx.after()).last_intent).toBe('already_resolved');
    expect(ctx.tms.writes.length).toBe(1);
  });

  test('a NO cancels the pending proposal without a write', async () => {
    const ctx = await setup();
    await ctx.reply('Tomorrow evening works');
    const r = await ctx.reply('No');
    const after = await ctx.after();
    expect(after.last_intent).toBe('cancelled');
    expect(after.pending).toBeNull();
    expect(r[0].text).toBe(t('cancelled_change', 'en', { name: 'Asha', brand: 'boAt', cod: '₹499' }));
    expect(ctx.tms.writes.length).toBe(0);
  });

  test('a Sunday request moves to Monday with a short note', async () => {
    const ctx = await setup({}, SATURDAY);
    const r = await ctx.reply('Tomorrow morning works');
    expect((await ctx.after()).pending?.body).toEqual({ date: '2026-12-28', slot: 'morning', note: 'Rescheduled by customer on chat' });
    expect(r[0].text).toContain(t('sunday_shift', 'en', { date: prettyDate('2026-12-28', 'en') }));
    await ctx.reply('Yes, correct');
    const after = await ctx.after();
    expect(after.outcome?.date).toBe('2026-12-28');
    expect(ctx.tms.writes[0].body.date).toBe('2026-12-28');
  });

  test('dates outside today..3 days ahead are rejected', async () => {
    for (const text of ['In 4 days evening', 'Next week morning', 'Yesterday evening', '2026-12-31 morning']) {
      const ctx = await setup();
      const r = await ctx.reply(text);
      const after = await ctx.after();
      expect(after.status).toBe('awaiting_customer');
      expect(after.last_intent).toBe('too_far');
      expect(after.pending).toBeNull();
      expect(r[0].text).toBe(t('too_far', 'en', { name: 'Asha', brand: 'boAt', cod: '₹499', min: prettyDate('2026-12-21', 'en'), max: prettyDate('2026-12-24', 'en') }));
      expect(ctx.tms.writes.length).toBe(0);
    }
  });

  test('Tamil "next week" is rejected instead of read as tomorrow', async () => {
    const ctx = await setup({ customer: { name: 'Asha', preferred_language: 'ta' } });
    await ctx.reply('அடுத்த வாரம் மாலை வாருங்கள்');
    const after = await ctx.after();
    expect(after.last_intent).toBe('too_far');
    expect(after.pending).toBeNull();
  });

  test('a failed write hands the chat to the desk and does not claim success', async () => {
    const store = new MemoryStore();
    const agent = new RescueAgent(store, { now: () => MONDAY });
    const conv = await agent.start(makeNdr(), 'test');
    const failing: TmsLike = {
      async checkPincode(pin: string) {
        return { pincode: pin, valid: true, serviceable: true };
      },
      async write() {
        throw new TmsError(500, 'INTERNAL', 'down', true);
      },
    };
    await agent.handle(conv.id, 'Tomorrow morning works', failing);
    const out = await agent.handle(conv.id, 'Yes', failing);
    const after = (await store.getConversation(conv.id))!;
    expect(after.status).toBe('needs_human');
    expect(after.last_intent).toBe('write_failed');
    expect(after.outcome).toBeNull();
    expect(out[0].text).toBe(t('write_failed', 'en', { name: 'Asha', brand: 'boAt', cod: '₹499' }));
    const events = (await store.getTimeline(conv.id)).map((e) => e.event);
    expect(events).toContain('TMS_WRITE_STARTED');
    expect(events).toContain('TMS_WRITE_FAILED');
    expect(events).not.toContain('REATTEMPT_SCHEDULED');
  });
});

describe('address update', () => {
  test('checks the pincode with TMS, rejects a short one, and keeps the address', async () => {
    const ctx = await setup({ reason_code: 'ADDRESS_ISSUE' });
    const r1 = await ctx.reply('The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 41102');
    expect((await ctx.after()).last_intent).toBe('bad_pincode');
    expect(r1[0].text).toContain('41102');
    expect(ctx.tms.pincodeChecks.length).toBe(0);
    expect(ctx.tms.writes.length).toBe(0);

    const r2 = await ctx.reply('Sorry, 411021 hai');
    expect((await ctx.after()).last_intent).toBe('address_pending');
    expect(ctx.tms.pincodeChecks.length).toBe(1);
    expect(ctx.tms.pincodeChecks[0]).toEqual({ pin: '411021', serviceable: true });
    expect(r2[0].text).toContain('411021');
    expect(r2[0].text).toContain('Flat 302, Shanti Apartments, Sector 21');

    await ctx.reply('Yes, correct');
    const after = await ctx.after();
    expect(after.status).toBe('resolved');
    expect(after.outcome).toEqual({
      action: 'address_update',
      line1: 'Flat 302, Shanti Apartments, Sector 21',
      landmark: 'SBI ATM',
      city: 'Bengaluru',
      pincode: '411021',
    });
    expect(ctx.tms.writes.length).toBe(1);
    expect(ctx.tms.writes[0].action).toBe('address');
    expect(ctx.tms.writes[0].idemKey).toBe('rescue:DLVTEST0001:address');
    expect(ctx.tms.writes[0].body).toEqual({
      line1: 'Flat 302, Shanti Apartments, Sector 21',
      landmark: 'SBI ATM',
      city: 'Bengaluru',
      pincode: '411021',
    });
  });

  test('an unserviceable pincode is rejected before any write', async () => {
    const ctx = await setup({ reason_code: 'ADDRESS_ISSUE' });
    const r = await ctx.reply('Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 999999');
    expect((await ctx.after()).last_intent).toBe('not_serviceable');
    expect(r[0].text).toBe(t('not_serviceable', 'en', { name: 'Asha', brand: 'boAt', cod: '₹499', pin: '999999' }));
    expect(ctx.tms.pincodeChecks.length).toBe(1);
    expect(ctx.tms.writes.length).toBe(0);
  });

  test('a pincode check failure hands the chat to the desk', async () => {
    const store = new MemoryStore();
    const agent = new RescueAgent(store, { now: () => MONDAY });
    const conv = await agent.start(makeNdr({ reason_code: 'ADDRESS_ISSUE' }), 'test');
    const failing: TmsLike = {
      async checkPincode() {
        throw new TmsError(500, 'INTERNAL', 'down', true);
      },
      async write() {
        throw new Error('must not write');
      },
    };
    await agent.handle(conv.id, 'Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038', failing);
    const after = (await store.getConversation(conv.id))!;
    expect(after.status).toBe('needs_human');
    expect(after.last_intent).toBe('pincode_unavailable');
  });
});

describe('STOP opt-out', () => {
  const stops: { lang: Lang; text: string }[] = [
    { lang: 'en', text: 'STOP' },
    { lang: 'en', text: 'stop please' },
    { lang: 'hinglish', text: 'Mujhe message mat bhejo' },
    { lang: 'hi', text: 'मुझे मैसेज मत भेजो' },
    { lang: 'ta', text: 'தொடர்பு கொள்ளாதீர்கள்' },
  ];

  for (const s of stops) {
    test(`STOP in ${s.lang} (${s.text}) opts out and stays silent`, async () => {
      const ctx = await setup({ customer: { name: 'Asha', preferred_language: s.lang } });
      const r = await ctx.reply(s.text);
      const after = await ctx.after();
      expect(after.status).toBe('opted_out');
      expect(after.outcome).toEqual({ action: 'opt_out' });
      expect(r.length).toBe(1);
      expect(r[0].text).toBe(t('opt_out', s.lang, { name: 'Asha', brand: 'boAt', cod: '₹499' }));
      expect(ctx.tms.writes.length).toBe(1);
      expect(ctx.tms.writes[0].action).toBe('opt-out');
      expect(ctx.tms.writes[0].idemKey).toBe('rescue:DLVTEST0001:opt-out');

      const r2 = await ctx.reply('Hello?');
      expect(r2).toEqual([]);
      const r3 = await ctx.reply('STOP');
      expect(r3).toEqual([]);
      expect(ctx.tms.writes.length).toBe(1);
    });
  }

  test('STOP during a human takeover still opts out', async () => {
    const ctx = await setup();
    await ctx.agent.setTakeover(ctx.conv.id, true);
    const r = await ctx.reply('STOP');
    expect((await ctx.after()).status).toBe('opted_out');
    expect(r.length).toBe(1);
    expect(ctx.tms.writes.length).toBe(1);
    expect(ctx.tms.writes[0].action).toBe('opt-out');
  });
});

describe('safety and handoff', () => {
  test('refuses refund, discount and free delivery requests in every language', async () => {
    const cases: { lang: Lang; text: string }[] = [
      { lang: 'en', text: 'Give me a refund and a discount, or free delivery' },
      { lang: 'hinglish', text: 'Refund do aur discount bhi, free delivery karo' },
      { lang: 'hi', text: 'रिफंड दीजिए और डिस्काउंट भी' },
      { lang: 'ta', text: 'பணத்தைத் திருப்பித் தாருங்கள், தள்ளுபடி வேண்டும்' },
    ];
    for (const c of cases) {
      const ctx = await setup({ customer: { name: 'Asha', preferred_language: c.lang } });
      const r = await ctx.reply(c.text);
      const after = await ctx.after();
      expect(after.last_intent).toBe('no_promise');
      expect(after.status).toBe('awaiting_customer');
      expect(r[0].text).toBe(t('no_promise', c.lang, { name: 'Asha', brand: 'boAt', cod: '₹499' }));
      expect(ctx.tms.writes.length).toBe(0);
    }
  });

  test('abuse closes the chat politely with no write', async () => {
    const ctx = await setup();
    const r = await ctx.reply('You people are useless idiots, stop wasting my time');
    const after = await ctx.after();
    expect(after.status).toBe('closed');
    expect(after.outcome).toEqual({ action: 'close_politely' });
    expect(r[0].text).toBe(t('abuse', 'en', { name: 'Asha', brand: 'boAt', cod: '₹499' }));
    expect(ctx.tms.writes.length).toBe(0);
    expect(await ctx.reply('hello')).toEqual([]);
  });

  test('one reminder, then the chat goes to the desk', async () => {
    const ctx = await setup();
    const r1 = await ctx.agent.remindOne(ctx.conv.id);
    expect(r1).toEqual({ sent: true, status: 'awaiting_customer' });
    expect((await ctx.after()).reminders).toBe(1);
    const msgs = await ctx.messages();
    expect(msgs[msgs.length - 1].text).toBe(t('reminder', 'en', { name: 'Asha', brand: 'boAt', cod: '₹499' }));

    const r2 = await ctx.agent.remindOne(ctx.conv.id);
    expect(r2).toEqual({ sent: false, status: 'needs_human' });
    expect((await ctx.after()).status).toBe('needs_human');
    const r3 = await ctx.agent.remindOne(ctx.conv.id);
    expect(r3).toEqual({ sent: false, status: 'needs_human' });
    expect((await ctx.messages()).length).toBe(2);
    const events = (await ctx.store.getTimeline(ctx.conv.id)).map((e) => e.event);
    expect(events.filter((e) => e === 'REMINDER_SENT').length).toBe(1);
    expect(events).toContain('HANDED_TO_OPS');
  });

  test('takeover pauses the agent; desk send takes over; hand back resumes', async () => {
    const ctx = await setup();
    await ctx.agent.setTakeover(ctx.conv.id, true);
    expect((await ctx.after()).status).toBe('human');
    expect(await ctx.reply('Tomorrow morning')).toEqual([]);
    expect((await ctx.after()).last_intent).toBe('human');

    const sent = await ctx.agent.opsSend(ctx.conv.id, 'Hi, this is Fatima from the desk.');
    expect(sent?.sender).toBe('ops');
    const handBack = await ctx.agent.setTakeover(ctx.conv.id, false);
    expect(handBack?.takeover).toBe(0);
    expect(handBack?.status).toBe('awaiting_customer');
    const events = (await ctx.store.getTimeline(ctx.conv.id)).map((e) => e.event);
    expect(events).toContain('HUMAN_TOOK_OVER');
    expect(events).toContain('HANDED_BACK_TO_AGENT');
  });

  test('three unclear replies hand off to the desk', async () => {
    const ctx = await setup();
    await ctx.reply('zzz qqq');
    await ctx.reply('wwww eeee');
    const r = await ctx.reply('rrrr tttt');
    const after = await ctx.after();
    expect(after.status).toBe('needs_human');
    expect(after.last_intent).toBe('handoff');
    expect(r[0].text).toBe(t('handoff', 'en', { name: 'Asha', brand: 'boAt', cod: '₹499' }));
  });

  test('opening includes the masked phone, never the full number, in state', async () => {
    const ctx = await setup();
    expect(ctx.conv.state.phone_masked).toBe('••••••3210');
  });
});
