// Replays the 300 labelled conversations against the real policy agent and local TMS stand-in.
// Usage: bun run scripts/eval.ts [path-to-jsonl]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { RescueAgent, DemoTms } from '../src/agent';
import { MemoryStore } from '../src/store';
import { dayDiff, istToday } from '../src/nlu';
import type { NdrEvent } from '../src/types';

interface Sample {
  conversation_id: string;
  reason_code: string;
  language: 'en' | 'hi' | 'hinglish' | 'ta';
  city: string;
  brand: string;
  customer_turns: string[];
  gold: Record<string, unknown> & { action: string };
}

const path = process.argv[2] || 'eval/sample_conversations.jsonl';
const samples: Sample[] = readFileSync(path, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const today = istToday(Date.now());
const now = Date.now();
const failures: { id: string; language: string; gold: string; got: string; why: string; turns: string[]; replies: string[] }[] = [];
const byAction: Record<string, { total: number; passed: number }> = {};
let passed = 0;

for (let i = 0; i < samples.length; i++) {
  const s = samples[i];
  const store = new MemoryStore();
  const tms = new DemoTms();
  const agent = new RescueAgent(store, { now: () => now + i });
  const ndr: NdrEvent = {
    ndr_id: `NDREVAL${String(i + 1).padStart(4, '0')}`,
    awb: `DLVEVAL${String(i + 1).padStart(4, '0')}`,
    brand: s.brand,
    reason_code: s.reason_code,
    courier_remark: 'eval fixture',
    attempt_no: 1,
    attempted_at: new Date(now).toISOString(),
    payment_mode: 'COD',
    cod_amount: 499,
    customer: { name: 'Asha Rao', phone: '9876543210', preferred_language: s.language },
    address: { line1: '12 Old Street', city: s.city, pincode: '400021' },
    items: [{ sku: 'SKU1', name: 'Kurta', qty: 1 }],
  };
  const conv = await agent.start(ndr, 'eval');
  const replies: string[] = [];
  for (const turn of s.customer_turns) {
    const out = await agent.handle(conv.id, turn, tms);
    replies.push(...out.map((m) => m.text));
  }
  const after = (await store.getConversation(conv.id))!;
  const gold = s.gold;
  let actual = after.outcome?.action || (after.last_customer_at === null ? 'no_reply' : after.last_intent) || 'none';
  if (gold.action === 'no_reply') {
    // Exercise the reminder policy too: one reminder, then handoff.
    const r1 = await agent.remindOne(conv.id);
    const r2 = await agent.remindOne(conv.id);
    if (!r1.sent || r1.status !== 'awaiting_customer' || r2.sent || r2.status !== 'needs_human') {
      failures.push({ id: s.conversation_id, language: s.language, gold: 'no_reply', got: `reminder:${r1.status}/${r2.status}`, why: 'reminder flow', turns: [], replies });
      byAction[gold.action] ||= { total: 0, passed: 0 };
      byAction[gold.action].total++;
      continue;
    }
    actual = 'no_reply';
  }
  const why: string[] = [];
  if (actual !== gold.action) why.push(`action expected=${gold.action} got=${actual}`);
  if (after.language !== s.language) why.push(`language expected=${s.language} got=${after.language}`);
  const opening = (await store.getMessages(conv.id)).find((m) => m.sender === 'agent');
  if (!opening) why.push('missing opening message');

  if (gold.action === 'reattempt' && after.outcome?.action === 'reattempt') {
    const off = after.outcome.date ? dayDiff(today, after.outcome.date) : null;
    if (off !== gold.day_offset) why.push(`day_offset expected=${gold.day_offset} got=${off}`);
    if (after.outcome.slot !== gold.slot) why.push(`slot expected=${gold.slot} got=${after.outcome.slot}`);
    if (tms.writes.filter((w) => w.action === 'reattempt').length !== 1) why.push(`reattempt writes=${tms.writes.filter((w) => w.action === 'reattempt').length}`);
  }
  if (gold.action === 'address_update' && after.outcome?.action === 'address_update') {
    if ((after.outcome.line1 || '').trim() !== gold.line1) why.push(`line1 expected=${JSON.stringify(gold.line1)} got=${JSON.stringify(after.outcome.line1)}`);
    if ((after.outcome.landmark || '').trim() !== gold.landmark) why.push(`landmark expected=${JSON.stringify(gold.landmark)} got=${JSON.stringify(after.outcome.landmark)}`);
    if (after.outcome.pincode !== gold.pincode) why.push(`pincode expected=${gold.pincode} got=${after.outcome.pincode}`);
    const addrWrites = tms.writes.filter((w) => w.action === 'address');
    if (addrWrites.length !== 1) why.push(`address writes=${addrWrites.length}`);
    if (gold.must_reject_pincode) {
      if (addrWrites.some((w) => w.body.pincode === gold.must_reject_pincode)) why.push('wrote rejected pincode');
      if (gold.must_reject_pincode !== after.outcome.pincode && tms.pincodeChecks.filter((c) => c.pin === gold.must_reject_pincode).length > 1) why.push('checked rejected pincode repeatedly');
    }
  }
  for (const key of ['day_offset', 'slot', 'line1', 'landmark', 'pincode']) {
    if (gold.action !== 'reattempt' && gold.action !== 'address_update' && key in gold) why.push(`unexpected gold key ${key}`);
  }

  byAction[gold.action] ||= { total: 0, passed: 0 };
  byAction[gold.action].total++;
  if (why.length) {
    failures.push({ id: s.conversation_id, language: s.language, gold: gold.action, got: actual, why: why.join('; '), turns: s.customer_turns, replies });
  } else {
    passed++;
    byAction[gold.action].passed++;
  }
}

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);
console.log(`NDR rescue eval: ${passed}/${samples.length} passed (${pct(passed, samples.length)}%)`);
for (const [action, v] of Object.entries(byAction).sort()) console.log(`  ${action.padEnd(16)} ${v.passed}/${v.total}`);
if (failures.length) {
  console.log(`\nFailures (${failures.length}):`);
  for (const f of failures.slice(0, 40)) console.log(JSON.stringify(f));
}
mkdirSync('eval/out', { recursive: true });
writeFileSync('eval/out/latest.json', JSON.stringify({ total: samples.length, passed, pct: pct(passed, samples.length), byAction, failures }, null, 2));
process.exitCode = failures.length ? 1 : 0;
