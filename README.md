# Dellivery NDR Rescue

A multilingual chat agent that rescues failed cash-on-delivery deliveries for Dellivery, writes every outcome back to the TMS safely, and gives the NDR desk an ops console with takeover and metrics.

Live demo: https://dellivery-ndr-rescue-pewu0a.freebuff.site
Ops console: https://dellivery-ndr-rescue-pewu0a.freebuff.site/ops — it requires the `OPS_KEY` secret configured for the environment. There is no public default key.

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
| Auth, eval gating, tenant key encryption | [src/security.ts](src/security.ts), [src/crypto.ts](src/crypto.ts), `src/index.ts` |
| Eval hooks (`EVAL_MODE`; enabled on production and preview) | [src/index.ts](src/index.ts) |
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
- `OPTED_OUT` and `closed` chats refuse takeover and desk sends with `409`; STOP is honoured even while a human has taken over. These checks run inside the per-conversation lock, so a concurrent STOP cannot be bypassed.

## Authentication and security

### Ops console authentication

- Every `/api/ops/*` route requires the `x-ops-key` header. The key is compared through fixed-length digests (constant-time style).
- `OPS_KEY` has no default value and is read only from Worker secrets. If `OPS_KEY` is missing, every ops call returns `503` (fail closed).
- The ops key is never stored in the repository, the client bundle, the database or logs. The browser stores it in `localStorage` for the tab.
- The seeded demo tenant is isolated (`tenant = 'demo'`, synthetic data, in-worker `DemoTms` stand-in). It is the only tenant exposed by `/api/demo/links`.

### Evaluation endpoint restrictions

- `/api/eval/*` is hidden (returns `404`) unless `EVAL_MODE` is explicitly one of `true`, `1`, `on` or `yes` in the Worker environment.
- Production and preview set `EVAL_MODE=true`, so the automated evaluator can call the two required hooks at the live URLs below.
- `EVAL_KEY` is optional. When it is set, clients must send the matching `x-eval-key` header. It is currently unset on production and preview so an automated evaluator can call the hooks directly; to require a key, set `EVAL_KEY` in Sites secrets and give the value to the evaluator out of band.
- Eval responses return only the conversation id, status, language and chat messages. They never return the TMS key, the stored tenant row, or the customer chat token.

### TMS credentials at rest

- Tenant TMS API keys in D1 are encrypted with AES-GCM using `TENANT_KEY_SECRET` (falls back to `OPS_KEY` if unset). Stored format: `enc:v1:<iv>:<ciphertext>`.
- Legacy plaintext rows stay readable and are re-encrypted on first use.
- API keys are never logged, returned by any route, or included in error envelopes. `maskForLog` also redacts bearer tokens, auth headers, API keys and token-like strings.
- The ops detail route exposes only the hashed tenant id, never the TMS key. It also omits the customer chat token, which no ops view needs.
- Customer chat API responses are sent with `Cache-Control: no-store`.

### Customer chat rate limiting

- `POST /api/chat/:token` applies three fixed-window limits: 6 messages per 10 seconds per conversation (burst), 20 per minute per conversation, and 120 per minute per hashed client IP (from `cf-connecting-ip`) as a second layer.
- Counters live in the D1 `rate_limits` table. Each hit runs an atomic `INSERT … ON CONFLICT DO UPDATE` and read in one D1 transaction, so limits hold across Worker isolates and concurrent requests cannot exceed a limit.
- A blocked request returns `429` with a `Retry-After` header (seconds) and a JSON error. The customer chat shows the wait time.
- `STOP` messages bypass the limiter, so an opt-out is never blocked. Normal conversations stay far below the burst and minute limits.
- Override limits with `CHAT_RATE_BURST`, `CHAT_RATE_PER_MINUTE` and `CHAT_IP_RATE_PER_MINUTE` if needed. The cron tick deletes limiter rows older than one day.

### Secret rotation

- Production and preview use separate, independent values for `OPS_KEY`, `CRON_SECRET`, `WEBHOOK_SECRET` and `TENANT_KEY_SECRET`.
- To rotate `TENANT_KEY_SECRET`: set the new value as `TENANT_KEY_SECRET`, put the old value in `TENANT_KEY_SECRET_PREVIOUS`, deploy, then call `GET /api/ops/tenants/key-status` and `POST /api/ops/tenants/rotate-keys` (both require `x-ops-key`). Old rows decrypt with the previous key and are re-encrypted under the new key. Tenant traffic also re-encrypts on first use as a fallback.
- Remove the old key only after `key-status` shows `current == total`, `needsPrevious == 0`, `legacyPlaintext == 0` and `undecryptable == 0`. The rotation routes never return key values or tenant ids.

### Other access controls

- `POST /webhooks/tms` requires `x-webhook-secret` matching `WEBHOOK_SECRET` (falls back to `CRON_SECRET`). If neither is set, the route returns `403`.
- `POST /api/cron/tick` requires `x-cron-secret` matching `CRON_SECRET` (falls back to `OPS_KEY`). The old `?key=` query parameter is not accepted, so secrets do not appear in URLs or access logs.
- Ops and eval responses are sent with `Cache-Control: no-store`.
- Customer PII is masked in logs and timeline details (phone, email, address values); the stored phone is masked to the last four digits. No model provider receives raw PII.

## Eval hooks

Enabled locally with `EVAL_MODE=true` (the `bun run dev` script passes this flag) and on the deployed production and preview environments. The automated evaluator can call these live URLs:

```
POST https://dellivery-ndr-rescue-pewu0a.freebuff.site/api/eval/conversations
POST https://dellivery-ndr-rescue-pewu0a.freebuff.site/api/eval/conversations/{id}/messages
```

Preview uses the same paths on `https://dellivery-ndr-rescue-pewu0a-preview.freebuff.site`. No evaluation header is needed while `EVAL_KEY` is unset. If `EVAL_KEY` is configured for the environment, send it in the `x-eval-key` header.

```
POST /api/eval/conversations
  body: {"awb": "...", "tms_api_key": "..."}
  201: {"conversation_id": "...", "messages": [{"sender": "agent", "text": "...", "at": 0}], ...}

POST /api/eval/conversations/{id}/messages
  body: {"text": "..."}
  200: {"messages": [{"sender": "agent", "text": "...", "at": 0}], "status": "...", "outcome": {...}, "last_intent": "..."}
```

The eval start call looks up the AWB in the TMS sandbox for that key, maps the key to a hashed tenant id, stores the key encrypted in D1, and returns the opening message. Start is idempotent per AWB. Message calls process one turn at a time per conversation (per-conversation lock), finish all TMS work, and return only the agent replies produced by that turn.

Error mapping for TMS failures: 401/403 -> 401, 404 -> 404, other upstream failures -> 502 with `{error, code, upstream_status}`.

The TMS base URL is `TMS_URL` (or `TMS_BASE_URL`), default `https://d2fx6o52qv8n2b.cloudfront.net` (the official Dellivery TMS sandbox).

## API summary

| Route | Auth | Purpose |
|---|---|---|
| `GET /health` | public | health, eval mode flag, conversation count |
| `GET /api/demo/links` | public | one live demo chat link per language (synthetic demo tenant only) |
| `GET /api/config?brand=` | public | brand rules (tone, actions, languages, reminder delay) |
| `GET/POST /api/chat/:token` | token | customer web chat; POST is rate limited (`429` + `Retry-After`) |
| `POST /webhooks/tms` | `x-webhook-secret` | `ndr.created` webhook |
| `/api/eval/*` | `EVAL_MODE` (+ `x-eval-key` if `EVAL_KEY` set) | test hooks above; `404` when disabled |
| `/api/ops/*` | `x-ops-key` | console API; `401` without the key, `503` if not configured |
| `GET /api/ops/tenants/key-status` | `x-ops-key` | tenant key encryption counts (no key values) |
| `POST /api/ops/tenants/rotate-keys` | `x-ops-key` | re-encrypt tenant keys under the current secret |
| `POST /api/cron/tick` | `x-cron-secret` | reminders + poll |
| `scheduled` cron | Cloudflare | every 15 minutes: reminders + poll |

Pages: `/` (landing), `/ops` (console), `/c/:token` (customer chat).

## Configuration

Environment variables and secrets. Never commit real values. On Cloudflare Workers use `wrangler secret put`; on Sites add them in Sites → Secrets.

| Name | Required | Use |
|---|---|---|
| `OPS_KEY` | yes | ops console key (`x-ops-key`). No default; ops fails closed if unset. |
| `TENANT_KEY_SECRET` | recommended | dedicated AES-GCM secret for tenant TMS keys at rest. Falls back to `OPS_KEY` if unset. |
| `TENANT_KEY_SECRET_PREVIOUS` | only during rotation | old encryption key(s), comma-separated, used to decrypt and re-encrypt existing rows. Remove after `key-status` is clean. |
| `CRON_SECRET` | recommended | secret for `POST /api/cron/tick` (`x-cron-secret`). Falls back to `OPS_KEY`. |
| `WEBHOOK_SECRET` | recommended | secret for `POST /webhooks/tms` (`x-webhook-secret`). Falls back to `CRON_SECRET`. |
| `EVAL_MODE` | no | eval hooks are off unless set to `true`/`1`/`on`/`yes`. Set to `true` on production and preview for the evaluator. |
| `EVAL_KEY` | no | when `EVAL_MODE` is on, requires matching `x-eval-key` header on eval routes. Optional; unset on production and preview. |
| `TMS_URL` / `TMS_BASE_URL` | no | TMS base URL (default `https://d2fx6o52qv8n2b.cloudfront.net`, the official sandbox). |
| `TMS_API_KEY` | no | key used by `/api/ops/poll` and the cron tick. |
| `TMS_MAX_ATTEMPTS` | no | retry attempts per TMS call (default `5`). |
| `POLL_MAX` | no | max open NDRs started per poll (default `50`). |
| `REMINDER_MINUTES` | no | silence before the one reminder (default `120`). |
| `MESSAGE_COST_INR` | no | assumed cost per outbound message for cost metrics (default `0.1`). |
| `CHAT_RATE_BURST` | no | customer chat burst limit per conversation per 10 seconds (default `6`). |
| `CHAT_RATE_PER_MINUTE` | no | customer chat limit per conversation per minute (default `20`). |
| `CHAT_IP_RATE_PER_MINUTE` | no | customer chat limit per client IP per minute (default `120`). |
| `BRAND_CONFIG` | no | JSON override, e.g. `{"Bewakoof":{"allowedActions":["reattempt","address_update"]}}`. |

## Run locally

Needs Bun (and Node.js for `wrangler dev`; Bun cannot forward requests to workerd).

```bash
bun install
bun run typecheck        # tsc --noEmit
bun test                 # unit tests
bun run eval             # 300 sample conversations -> 300/300
bun run seed:demo        # rebuild src/demo-seed.json from the sample set
bun run build            # dist/worker.js for Sites
```

For local Worker development, create `.dev.vars` (gitignored) with your own local values:

```
OPS_KEY=<your-local-ops-key>
TENANT_KEY_SECRET=<your-local-encryption-secret>
CRON_SECRET=<your-local-cron-secret>
WEBHOOK_SECRET=<your-local-webhook-secret>
EVAL_MODE=true
TMS_API_KEY=<your-mock-TMS-sandbox-key>
```

Then run:

```bash
node node_modules/wrangler/bin/wrangler.js dev --port 8787 --var TMS_URL:http://127.0.0.1:8088
```

`EVAL_MODE=true` enables the eval hooks for local testing. If it is not set, `/api/eval/*` returns `404`. Local tests use `TMS_URL=http://127.0.0.1:8088`; without it the client uses the official TMS sandbox.

For the official mock TMS: run its `server.js` on port 8088 (needs `node:sqlite`), create a sandbox tenant with `POST /v1/sandbox/tenants {"name":"dev"}`, then use that key with the eval hooks. Set `POST /v1/sandbox/failure-mode {"mode":"write-500-after-apply"}` to test the lost-response case.

The first request creates the D1 tables and seeds 98 demo conversations on the `demo` tenant. The demo tenant uses an in-worker stand-in (`DemoTms`) that applies the same date, Sunday, slot, pincode and idempotency rules.

## Deploy

1. Build: `bun run build` (produces `dist/worker.js`).
2. Set secrets in the target environment before or after the first deploy: `OPS_KEY`, `TENANT_KEY_SECRET`, `CRON_SECRET`, `WEBHOOK_SECRET`. For the evaluation hooks, set `EVAL_MODE=true` on production and preview. Set `EVAL_KEY` only if the evaluator will send `x-eval-key`.
3. Sites: `deploy.json` points to `dist/worker.js` and `./public`. Deploy the manifest to the preview or production environment. Bind D1 to the `DB` binding for that environment.
4. Wrangler: `wrangler deploy` uses `wrangler.jsonc` (D1 binding `DB`, assets binding `ASSETS`, 15-minute cron). Set secrets with `wrangler secret put OPS_KEY` (and the other names above).
5. After deploy, verify `/health` (it shows `eval_mode` and `tms_url`), that `/api/ops/metrics` returns `401` without a key, that a valid `x-ops-key` works, and that `POST /api/eval/conversations {}` returns `400` (hooks enabled) or `401` (if `EVAL_KEY` is set).

## Notes and limits

- The official TMS sandbox is `https://d2fx6o52qv8n2b.cloudfront.net`. The older pilot hostname `https://d1koyi9gmfyw6w.cloudfront.net` no longer resolves. On the deployed worker the default TMS URL is the official sandbox; set `TMS_URL` if it changes.
- The demo tenant's TMS stand-in is in-memory per worker isolate; real tenants use the D1-stored encrypted API key and the real TMS client.
- The 300/300 eval is measured on the pilot pack's labelled conversations, which the rules were tuned on. It is not a held-out score; see [docs/eval.md](docs/eval.md).
- Channels: web chat now. The same engine can sit behind WhatsApp Business API later; voice calls are out of scope.
