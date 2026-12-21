# Discovery: NDR rescue at Dellivery

## Users
- **Customers** with a failed cash-on-delivery delivery. They are on a phone and reply in English, Hinglish, Hindi or Tamil. Some are angry. Some did not place the order, or a family member did.
- **NDR desk** (about 40 agents, led by Fatima). Today they call from a spreadsheet. They reach about 35% of customers, and often call after the shipment is already marked for return.
- **Ritu, ops head**. Owns the RTO rate and cost. Needs numbers by Friday and a cost per rescued shipment under INR 10.
- **Karan, TMS owner**. Owns a fragile legacy API. Cares about request load (30 calls a minute) and about double reschedules.

## Today
The courier marks the delivery as failed. The NDR appears in the TMS feed. The desk calls within about one day and types the outcome into the TMS by hand. There is no record of what was said. Two agents can book the same shipment twice. Customers who do not answer the phone get no written option to choose a new slot or fix an address.

## Success metrics
| Metric | Baseline | Week-4 target | How we measure it |
|---|---|---|---|
| RTO rate on pilot brands | 31% | below 24% | TMS status 14 days after the NDR |
| Re-attempt success | not tracked | above 70% | delivered on the booked attempt |
| Customers reached | about 35% | above 60% replying | replied conversations / NDRs |
| Median time to resolve | about 1 day | under 2 hours | NDR to TMS write-back |
| Cost per rescued shipment | desk time | under INR 10 | outbound message cost + model cost per rescue |
| Double reschedules | happens | zero | TMS audit per shipment |

## Scope for the pilot
**In:** all five NDR reasons; chat in four languages; re-attempt booking (today to 3 days ahead, no Sundays, morning/afternoon/evening); address fix with a pincode check before the write; switch to prepaid; confirmed return; one reminder, then hand to the desk; STOP opt-out; desk console with takeover; write-back with idempotency keys and a full timeline per shipment.

**Out:** voice calls; WhatsApp Business API onboarding (web chat now, the same engine later); refunds, discounts or any compensation; changing order contents; brands' own systems.

## Decisions and trade-offs
- **Rules and templates instead of a free model.** Intent, dates, slots, addresses and pincodes come from a deterministic multilingual parser. Every reply is a reviewed template in four languages. The agent cannot promise a refund or invent policy, and model cost is zero. Cost: less natural wording than an LLM. It is worth it for the first pilot weeks. A model can be added later only for intent fallback, with masked text.
- **Confirm before every write.** The agent reads back the date and slot, the full address and pincode, or the return, and waits for a short YES. Cost: one extra message per rescue. Benefit: no wrong reschedules from a misread message.
- **One idempotency key per AWB and action** (`rescue:{awb}:{action}`). The TMS can apply a write and then lose the response. Retrying with the same key returns the stored result (`idempotent-replay: true`) instead of booking twice. Keys are stored on the server, never in the browser.
- **Pincode check before the address write.** A wrong or unserviceable pincode is rejected before anything is written. The rest of the address is kept so the customer only sends the corrected pincode.
- **PII.** Phone and email are masked in logs and timeline details. The customer name is masked in anything sent to a model. On this build no text leaves the worker to a model provider. Ops sees names and addresses because the desk needs them to help; TMS API keys are never shown.
- **Webhook plus poll.** A dropped webhook event is caught by the poller within 15 minutes, while staying under the TMS rate limit (25/min client-side limiter, 5 retries with backoff, `Retry-After` honoured, 50 items per page).
- **D1 for state.** Conversations, messages, timeline and hashed tenant keys live in D1. Demo transcripts are seeded once so the console is useful on first open.

## Risks
| Risk | Mitigation |
|---|---|
| Wrong slot or address booked | Read-back and YES, desk takeover, per-shipment timeline, stable idempotency key |
| TMS down or slow | Retries with backoff; after failures the chat goes to the desk and the customer is not told it is saved |
| Customer says "not ordered" but family did | Return needs a YES; the desk can take over and reverse it |
| Messages after STOP | STOP in any language writes the opt-out, closes the chat, and blocks desk send and takeover |
| Misread Tamil or Hinglish | Measured on 300 labelled conversations (300/300, see docs/eval.md); three unclear replies hand off to the desk |
| Message cost | Short templates; cost metric assumes INR 0.10 per outbound message; web chat has no per-message WhatsApp fee yet |

## Week 1 in a real rollout
Two brands, one city per language. Each day the NDR desk reviews: replies, rescues, wrong bookings found by couriers, takeovers and why, and cost per rescue. Listen to 20 conversations a day with Fatima. Start in shadow mode for two days (agent drafts, desk approves) before letting it write directly. Review the 3-day window and Sunday rule with Ritu after the first 50 reschedules.
