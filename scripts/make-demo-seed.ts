// Builds src/demo-seed.json from a stratified slice of the 300 labelled conversations.
// The generated transcript uses the real agent and a local TMS stand-in, so the demo
// console shows exactly the states and timelines the production code produces.
import { readFileSync, writeFileSync } from 'node:fs';
import { RescueAgent, DemoTms } from '../src/agent';
import { MemoryStore } from '../src/store';
import type { Conversation, Message, NdrEvent, TimelineEvent } from '../src/types';

interface Sample {
  conversation_id: string;
  reason_code: string;
  language: 'en' | 'hi' | 'hinglish' | 'ta';
  city: string;
  brand: string;
  customer_turns: string[];
  gold: { action: string };
}

const samples: Sample[] = readFileSync('eval/sample_conversations.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const TARGETS: Record<string, number> = {
  reattempt: 20,
  address_update: 18,
  prepaid: 12,
  rto: 10,
  opt_out: 8,
  close_politely: 6,
  redirect: 5,
  no_promise: 5,
  no_reply: 8,
};

function pickEvenly<T>(arr: T[], n: number): T[] {
  if (arr.length <= n) return arr;
  return Array.from({ length: n }, (_, i) => arr[Math.floor((i * arr.length) / n)]);
}

const chosen: Sample[] = [];
for (const [action, n] of Object.entries(TARGETS)) {
  chosen.push(...pickEvenly(samples.filter((s) => s.gold.action === action), n));
}
chosen.sort((a, b) => a.conversation_id.localeCompare(b.conversation_id));

const CITY_PIN: Record<string, string> = {
  Mumbai: '400021', Delhi: '110016', Bengaluru: '560038', Chennai: '600020', Lucknow: '226010',
  Jaipur: '302021', Coimbatore: '641012', Pune: '411021', Patna: '800012', Hyderabad: '500032',
};
const FIRST = ['Asha', 'Rohan', 'Meera', 'Karthik', 'Priya', 'Vikram', 'Fatima', 'Arjun', 'Divya', 'Suresh'];
const LAST = ['Sharma', 'Iyer', 'Verma', 'Reddy', 'Nair', 'Singh', 'Rao', 'Khan'];
const ITEMS = ['Cotton T-shirt', 'Face wash', 'Wireless earbuds', 'Lipstick', 'Pillow', 'Kurta'];

const store = new MemoryStore();
const baseNow = Date.now();
let sampleIndex = 0;

for (let j = 0; j < chosen.length; j++) {
  const s = chosen[j];
  sampleIndex++;
  const lang = s.language;
  const n = sampleIndex;
  const startAgeMin = 35 + ((j * 53) % 620);
  const startMs = baseNow - startAgeMin * 60_000;
  let clock = startMs;
  const agent = new RescueAgent(store, { now: () => clock });
  const tms = new DemoTms();
  const name = `${FIRST[j % FIRST.length]} ${LAST[(j * 3) % LAST.length]}`;
  const ndr: NdrEvent = {
    ndr_id: `NDRDEMO${String(j + 1).padStart(4, '0')}`,
    awb: `DLVDEMO${String(1000 + j)}`,
    brand: s.brand,
    reason_code: s.reason_code,
    courier_remark: 'Demo transcript from pilot pack',
    attempt_no: 1 + (j % 2),
    attempted_at: new Date(startMs - 45 * 60_000).toISOString(),
    payment_mode: 'COD',
    cod_amount: 199 + (j % 8) * 50,
    customer: { name, phone: `98${String(76543210 + j * 137).padStart(8, '0').slice(0, 8)}`, preferred_language: lang },
    address: { line1: `${12 + (j % 90)}, ${['MG Road', 'Station Road', 'Anna Salai', 'Civil Lines', 'Gandhi Nagar'][j % 5]}`, city: s.city, pincode: CITY_PIN[s.city] || '400021' },
    items: [{ sku: `SKU${1000 + j}`, name: ITEMS[j % ITEMS.length], qty: 1 }],
  };
  const conv = await agent.start(ndr, 'demo');
  const minutesPerTurn = 2 + (j % 5);
  for (const turn of s.customer_turns) {
    clock += minutesPerTurn * 60_000;
    await agent.handle(conv.id, turn, tms);
  }
  if (s.gold.action === 'no_reply') {
    const reminderAt = Math.min(baseNow - 30_000, startMs + 120 * 60_000);
    await agent.remindOne(conv.id, reminderAt);
    if (j % 2 === 0) await agent.remindOne(conv.id, Math.min(baseNow - 5_000, reminderAt + 120 * 60_000));
  }
}

// Guarantee at least four waiting-for-reply chats per language for the public demo links.
const LANGS: Sample['language'][] = ['en', 'hi', 'hinglish', 'ta'];
const LANG_CITY: Record<Sample['language'], string> = { en: 'Bengaluru', hi: 'Lucknow', hinglish: 'Delhi', ta: 'Chennai' };
const LANG_BRAND: Record<Sample['language'], string> = { en: 'Wakefit', hi: 'Mamaearth', hinglish: 'Bewakoof', ta: 'boAt' };
let extra = 0;
for (const lang of LANGS) {
  const existing = [...store.conversations.values()].filter((c) => c.language === lang && c.status === 'awaiting_customer').length;
  for (let k = existing; k < 4; k++) {
    const id = chosen.length + extra;
    extra++;
    const city = LANG_CITY[lang];
    const startMs = baseNow - (20 + k * 25 + extra * 7) * 60_000;
    let clock = startMs;
    const agent = new RescueAgent(store, { now: () => clock });
    const ndr: NdrEvent = {
      ndr_id: `NDRDEMO${String(id + 1).padStart(4, '0')}`,
      awb: `DLVDEMO${String(1000 + id)}`,
      brand: LANG_BRAND[lang],
      reason_code: 'CUSTOMER_NOT_REACHABLE',
      courier_remark: 'Demo transcript from pilot pack',
      attempt_no: 1,
      attempted_at: new Date(startMs - 45 * 60_000).toISOString(),
      payment_mode: 'COD',
      cod_amount: 499,
      customer: { name: `${FIRST[id % FIRST.length]} ${LAST[(id * 3) % LAST.length]}`, phone: `98${String(76543210 + id * 137).padStart(8, '0').slice(0, 8)}`, preferred_language: lang },
      address: { line1: `${12 + (id % 90)}, MG Road`, city, pincode: CITY_PIN[city] || '400021' },
      items: [{ sku: `SKU${1000 + id}`, name: ITEMS[id % ITEMS.length], qty: 1 }],
    };
    const conv = await agent.start(ndr, 'demo');
    clock += 15 * 60_000;
    await agent.remindOne(conv.id, clock);
  }
}

const conversations: Conversation[] = [];
for (const c of store.conversations.values()) conversations.push(c);
const messages: (Message & { id: number })[] = [...store.messages].sort((a, b) => a.id - b.id);
const timeline: (TimelineEvent & { id: number })[] = [...store.timeline].sort((a, b) => a.id - b.id);
const seed = { generated_at: baseNow, conversations, messages, timeline };
writeFileSync('src/demo-seed.json', JSON.stringify(seed));
console.log(`demo seed: ${conversations.length} conversations, ${messages.length} messages, ${timeline.length} events, ${(JSON.stringify(seed).length / 1024).toFixed(1)} KB`);
