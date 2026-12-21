# Dellivery NDR Rescue

A multilingual chat agent that rescues failed cash-on-delivery deliveries for Dellivery, writes every outcome back to the TMS safely, and gives the NDR desk an ops console with takeover and metrics.

Live demo: https://dellivery-ndr-rescue-pewu0a.freebuff.site
Ops console: https://dellivery-ndr-rescue-pewu0a.freebuff.site/ops (demo key `ops-demo`)

## What is in the build

| Requirement | Where |
|---|---|
| Discovery note (2 pages) | [docs/discovery.md](docs/discovery.md) |
| TMS client: retries, backoff, rate limit, pagination, idempotency | [src/tms.ts](src/tms.ts) |
| Multilingual agent (English, Hinglish, Hindi, Tamil) | [src/nlu.ts](src/nlu.ts), [src/agent.ts](src/agent.ts), [src/i18n.ts](src/i18n.ts) |
| Write-back and full per-shipment timeline | `TmsClient.write`, `timeline` table, `src/agent.ts` |
| Ops console: filters, conversation view, takeover, metrics | [public/ops.html](public/ops.html), [public/ops.js](public/ops.js), `/api/ops/*` |
| Customer web chat (WhatsApp style) | [public/chat.html](public/chat.html), [public/chat.js](public/chat.js), `/api/chat/:token` |
| Safety: PII masked, no promise replies, STOP opt-out | [src/safety.ts](src/safety.ts), [src/i18n.ts](src/i18n.ts), `src/agent.ts` |
| Eval hooks (`EVAL_MODE`) | [src/index.ts](src/index.ts) |
| 300-conversation eval: 300/300 | [docs/eval.md](docs/eval.md), [scripts/eval.ts](scripts/eval.ts) |
| Walkthrough, trade-offs, week-1 plan | [docs/walkthrough.md](docs/walkthrough.md) |

Stack: TypeScript, Hono, Cloudflare Workers, D1 (SQLite), static HTML/CSS/JS. Build with Bun, deploy as a Worker bundle plus static assets.

## How the agent works

The agent is a deterministic state machine with a multilingual parser and reviewed reply templates. It does not call a language model, so it cannot invent policy and it has no model cost.

```
customer message
  -> STOP? write opt-out, close forever
  -> pending proposal? short YES writes it, short NO cancels it
  -> detect language, parse intent and slots (date, slot, address, pincode)
  -> validate: today..today+3 days, no Sundays, slot in morning/afternoon/evening
  -> check pincode with TMS before an address write
  -> read the proposal back, wait for YES
  -> write to TMS with Idempotency-Key rescue:{awb}:{action}
  -> save outcome, timeline event, reply
```

Handled intents: re-attempt, address update, switch to prepaid, confirm RTO, STOP opt-out, polite close on abuse, redirect for off-topic messages, and a fixed "cannot offer" reply for refund, discount or free delivery requests. A silent customer gets one reminder after the configured delay. A second silence hands the chat to the NDR desk.

### TMS write-back safety

- One stable key per AWB and action: `rescue:{awb}:{action}`. Retries reuse the key, so a write that is applied and then loses its response returns `idempotent-replay: true` on retry and is never booked twice.
- Rate limiter at 25 requests/minute per key (below the TMS limit of 30), retries up to 5 times with exponential backoff and jitter, and `Retry-After` is honoured.
- 401/403/404/422 are not retried. A write failure after all retries moves the chat to `needs_human` and tells the customer the desk will follow up; it never claims the change was saved.
- Polling walks every 50-item page of the NDR feed and skips NDRs that already have a conversation. The webhook starts a conversation for `ndr.created` events.

### Operations and takeover

- `GET /api/ops/metrics`: contacted, replied, reply rate, rescued, rescued % of replies, RTO, opted out, needs human, human, median minutes to resolve, reminders, handoffs, takeovers, TMS writes (ok, replayed, retries, failed), pincode rejections, breakdowns by reason/language/status/brand, and estimated cost per rescue.
- `GET /api/ops/conversations`: filters `status`, `reason`, `language`, `brand`, `q`, `limit`; each row carries the last message preview.
- `GET /api/ops/conversations/:id`: conversation, messages, timeline, brand rules, optional live TMS shipment state (`?live=1`). API keys are never returned.
- `POST /api/ops/conversations/:id/takeover {"on":true|false}` pauses or resumes the agent.
- `POST /api/ops/conversations/:id/send {"text"}` sends a desk message and takes over the chat.
- `POST /api/ops/conversations/:id/remind` runs the one-reminder-then-handoff rule for one chat.
- `POST /api/ops/reminders/run?minutes=120`, `POST /api/ops/poll`, `POST /api/ops/demo/conversations`.
- `OPTED_OUT` and `closed` chats refuse takeover and desk sends with `409`; STOP is honoured even while a human has taken over.

## Eval hooks

`EVAL_MODE` is on unless it is `"false"` or `"0"`.

```
POST /api/eval/conversations
  body: {"awb": "...", "tms_api_key": "..."}
  201: {"conversation_id": "...", "messages": [{"sender": "agent", "text": "...", "at": 0}], ...}

POST /api/eval/conversations/{id}/messages
  body: {"text": "..."}
  200: {"messages": [{"sender": "agent", "text": "...", "at": 0}], "status": "...", "outcome": {...}, "last_intent": "..."}
```

The eval start call looks up the AWB in the TMS sandbox for that key, maps the key to a hashed tenant id, stores the key in D1, and returns the opening message. Start is idempotent per AWB. Message calls process one turn at a time per conversation (per-conversation lock), finish all TMS work, and return only the agent replies produced by that turn.

Error mapping for TMS failures: 401/403 -> 401, 404 -> 404, other upstream failures -> 502 with `{error, code, upstream_status}`.

The TMS base URL is `TMS_URL` (or `TMS_BASE_URL`), default `https://d1koyi9gmfyw6w.cloudfront.net`.

## API summary

| Route | Auth | Purpose |
|---|---|---|
| `GET /health` | public | health, eval mode, conversation count |
| `GET /api/demo/links` | public | one live demo chat link per language |
| `GET /api/config?brand=` | public | brand rules (tone, actions, languages, reminder delay) |
| `GET/POST /api/chat/:token` | token | customer web chat |
| `POST /webhooks/tms` | TMS | `ndr.created` webhook |
| `/api/eval/*` | `EVAL_MODE` | test hooks above |
| `/api/ops/*` | `x-ops-key` | console API |
| `POST /api/cron/tick` | `CRON_SECRET` or ops key | reminders + poll |
| `scheduled` cron | Cloudflare | every 15 minutes: reminders + poll |

Pages: `/` (landing), `/ops` (console), `/c/:token` (customer chat).

## Configuration

Environment variables and defaults (see `wrangler.jsonc`; on Sites, set secrets/vars in the project settings):

| Name | Default | Use |
|---|---|---|
| `OPS_KEY` | `ops-demo` | ops console key (`x-ops-key`) |
| `EVAL_MODE` | on | set `false` to disable eval hooks |
| `TMS_URL` / `TMS_BASE_URL` | pilot TMS URL | TMS base URL |
| `TMS_API_KEY` | unset | key used by `/api/ops/poll` and the cron tick |
| `TMS_MAX_ATTEMPTS` | `5` | retry attempts per TMS call |
| `POLL_MAX` | `50` | max open NDRs started per poll |
| `REMINDER_MINUTES` | `120` | silence before the one reminder |
| `MESSAGE_COST_INR` | `0.1` | assumed cost per outbound message for cost metrics |
| `BRAND_CONFIG` | unset | JSON override, e.g. `{"Bewakoof":{"allowedActions":["reattempt","address_update"]}}` |
| `CRON_SECRET` | unset | secret for `POST /api/cron/tick` (falls back to `OPS_KEY`) |

## Run locally

Needs Bun (and Node.js for `wrangler dev`; Bun cannot forward requests to workerd).

```
bun install
bun run typecheck        # tsc --noEmit
bun test                 # 46 unit tests
bun run eval             # 300 sample conversations -> 300/300
bun run seed:demo        # rebuild src/demo-seed.json from the sample set
bun run build            # dist/worker.js for Sites
# local worker with local D1:
node node_modules/wrangler/bin/wrangler.js dev --port 8787 --var TMS_URL:http://127.0.0.1:8088
```

For the official mock TMS: run its `server.js` on port 8088 (needs `node:sqlite`), create a sandbox tenant with `POST /v1/sandbox/tenants {"name":"dev"}`, then use that key with the eval hooks. Set `POST /v1/sandbox/failure-mode {"mode":"write-500-after-apply"}` to test the lost-response case.

The first request creates the D1 tables and seeds 98 demo conversations on the `demo` tenant. The demo tenant uses an in-worker stand-in (`DemoTms`) that applies the same date, Sunday, slot, pincode and idempotency rules.

## Deploy

- Sites: `deploy.json` points to `dist/worker.js` and `./public`. Run `bun run build`, then deploy the manifest to the preview or production environment. Bind D1 to the `DB` binding for that environment.
- Wrangler: `wrangler deploy` uses `wrangler.jsonc` (D1 binding `DB`, assets binding `ASSETS`, 15-minute cron).

## Notes and limits

- The hosted TMS hostname did not resolve from the build machine, so end-to-end checks ran against the official mock TMS locally. On the deployed worker the default TMS URL is the pilot host; set `TMS_URL` if it changes.
- The demo tenant's TMS stand-in is in-memory per worker isolate; real tenants use the D1-stored API key and the real TMS client.
- The 300/300 eval is measured on the pilot pack's labelled conversations, which the rules were tuned on. It is not a held-out score; see [docs/eval.md](docs/eval.md).
- Channels: web chat now. The same engine can sit behind WhatsApp Business API later; voice calls are out of scope.
