# Architecture: Dellivery NDR Rescue

This document describes the implementation in this repository. It covers the
runtime flow, components, D1 data model, TMS integration, security controls, and
the main trade-offs.

## High-level architecture

```mermaid
flowchart LR
  subgraph Clients["Customers and NDR desk"]
    ChatUI["Customer web chat<br/>/c/:token"]
    OpsUI["Ops console<br/>/ops"]
    Landing["Landing page<br/>/"]
  end

  subgraph Worker["Cloudflare Worker (Hono app)"]
    Webhook["POST /webhooks/tms"]
    Cron["Scheduled cron every 15 min<br/>POST /api/cron/tick"]
    Poll["runPoll"]
    Eval["Eval hooks<br/>/api/eval/*"]
    ChatAPI["Customer chat API<br/>/api/chat/:token"]
    Rate["Chat rate limiter<br/>src/ratelimit.ts"]
    Agent["RescueAgent orchestrator<br/>src/agent.ts"]
    TmsClient["TmsClient<br/>src/tms.ts"]
    OpsAPI["Ops API<br/>/api/ops/*"]
    Security["Auth and crypto helpers<br/>src/security.ts, src/crypto.ts"]
  end

  D1[("D1 database<br/>conversations, messages, timeline,<br/>tenants, rate_limits, meta")]
  TMS["Official Dellivery TMS sandbox<br/>d2fx6o52qv8n2b.cloudfront.net"]

  Landing --> ChatUI
  Landing --> OpsUI
  ChatUI -->|"GET/POST /api/chat/:token"| ChatAPI
  ChatAPI --> Rate
  Rate --> Agent
  OpsUI -->|"x-ops-key"| OpsAPI
  OpsAPI -->|"takeover, send, remind, metrics, demo"| Agent
  OpsAPI --> Security
  Eval --> Security
  Eval --> Agent
  Eval --> TmsClient
  Webhook --> Security
  Webhook --> Agent
  Cron --> Security
  Cron --> Poll
  Cron --> Agent
  Poll --> TmsClient
  Agent --> TmsClient
  Agent <--> D1
  OpsAPI <--> D1
  ChatAPI <--> D1
  TmsClient <-->|"Authorization: Bearer tenant key"| TMS
  TMS -->|"ndr.created event"| Webhook
  Security --> D1
```

### End-to-end flow

```mermaid
sequenceDiagram
  participant TMS as TMS sandbox
  participant W as Worker routes
  participant A as RescueAgent
  participant D as D1
  participant C as Customer chat
  participant O as Ops console

  TMS->>W: ndr.created webhook, or poll finds the NDR
  W->>A: start(ndr, tenant)
  A->>D: create conversation, opening message, NDR_RECEIVED event
  C->>W: POST /api/chat/:token with text
  W->>W: rate limit check, STOP bypasses limits
  W->>A: handle(conversation, text, tms)
  A->>A: parse language and intent, validate, propose change
  C->>W: YES
  W->>A: handle(conversation, YES, tms)
  A->>W: TmsClient.write with Idempotency-Key rescue:awb:action
  W->>TMS: POST /v1/shipments/awb/action
  TMS-->>W: result, or 500 then replay with idempotent-replay header
  A->>D: outcome, timeline events, confirmation reply
  O->>W: GET /api/ops/... with x-ops-key
  W->>D: read conversations, messages, timeline, metrics
  W-->>O: console data
```

## Components and responsibilities

| Component | File(s) | Responsibility |
|---|---|---|
| HTTP app and routes | `src/index.ts` | Hono app: `/health`, landing/config/demo routes, customer chat API, eval hooks, TMS webhook, ops API, cron tick, scheduled handler. Holds env parsing, auth middleware, per-conversation in-memory serial lock, metrics aggregation, poll runner and tenant key rotation routes. |
| Agent orchestrator | `src/agent.ts` | `RescueAgent` deterministic state machine: creates conversations, processes each customer turn, handles confirmation and cancellation, checks brand rules, writes to TMS, records outcomes and timeline events, handles reminders, takeover, hand-back and desk messages. Also contains `DemoTms`. |
| Multilingual parser | `src/nlu.ts` | Text normalization, language detection (English, Hinglish, Hindi, Tamil), STOP detection, short YES/NO, intent and policy checks (abuse, promise requests, RTO, prepaid), date/slot parsing in IST, address and pincode parsing. |
| Reply templates | `src/i18n.ts` | Reviewed reply templates for the four languages, date and slot labels. No model-generated text. |
| Brand configuration | `src/config.ts` | Brand tone defaults for the 10 pilot brands, allowed actions, languages, reminder delay, JSON override through `BRAND_CONFIG`, and language selection from customer preference or city. |
| TMS client | `src/tms.ts` | `TmsClient` and `TmsError`: bearer auth, per-key client rate limiter, request timeouts, retries with backoff and jitter, `Retry-After`, NDR fetch and pagination, pincode and shipment lookups, idempotent writes with replay detection. |
| Persistence | `src/db.ts`, `src/store.ts` | D1 schema creation and `D1Store`; `Store` interface and `MemoryStore` used by tests and the evaluation harness. Seeds synthetic demo data once. |
| Chat rate limiter | `src/ratelimit.ts` | Fixed-window limits per conversation and per hashed IP, D1-backed for cross-isolate consistency, STOP exemption. `MemoryRateLimitStore` for unit tests. |
| Security helpers | `src/security.ts`, `src/crypto.ts` | Environment policy helpers, AES-GCM tenant key encryption and decryption with previous-key fallback, constant-time-style credential comparison via SHA-256 digests. |
| PII masking | `src/safety.ts` | Masks emails, phone numbers, names, address fields and credentials in logs and timeline details. |
| Frontend | `public/` | Static landing page, ops console (`/ops`), and customer chat (`/c/:token`), written in plain HTML, CSS and JavaScript. |
| Evaluation harness | `scripts/eval.ts`, `eval/sample_conversations.jsonl` | Replays 300 labelled conversations through the real agent with `MemoryStore` and `DemoTms`; writes `eval/out/latest.json` and `eval/out.txt`. |
| Demo seed builder | `scripts/make-demo-seed.ts` | Builds `src/demo-seed.json` from the sample set for the synthetic demo tenant. |

## Database data model

D1 (SQLite) tables are created lazily by `ensureSchema` in `src/db.ts` on the
first request that needs them.

### `conversations`

One row per NDR conversation. `UNIQUE (tenant, ndr_id)` prevents a second
conversation for the same NDR.

| Column | Type | Notes |
|---|---|---|
| `id` | TEXT primary key | `c_` plus 12 random bytes in hex |
| `token` | TEXT unique | `ch_` plus 18 random bytes in hex; capability token for `/c/:token` |
| `tenant` | TEXT | `t_` plus first 16 hex characters of SHA-256 of the TMS key, or `demo` |
| `ndr_id`, `awb` | TEXT | TMS identifiers |
| `brand`, `reason`, `city` | TEXT | From the NDR event |
| `language` | TEXT | `en`, `hinglish`, `hi`, `ta` |
| `status` | TEXT | `awaiting_customer`, `resolved`, `resolved_rto`, `opted_out`, `closed`, `needs_human`, `human` |
| `state` | TEXT JSON | Name, COD amount, masked phone, first address, unclear counter, partial address, pending day offset |
| `pending` | TEXT JSON nullable | Proposed action and body waiting for YES |
| `outcome` | TEXT JSON nullable | Final action and details (date/slot, address, payment link, RTO reason) |
| `takeover`, `reminders` | INTEGER | Human takeover flag and reminder count (max one reminder) |
| `llm_inr` | REAL | Model cost field; always 0 in this build |
| `last_intent` | TEXT nullable | Last parsed intent or flow state |
| `created_at`, `last_agent_at`, `last_customer_at`, `resolved_at` | INTEGER | Epoch milliseconds |
| `demo` | INTEGER | 1 for synthetic demo tenant rows |

Indexes: latest activity order, status, `(tenant, ndr_id)` lookup, and `awb`.

### `messages`

`id` (autoincrement), `conversation_id`, `sender` (`agent`, `customer`, `ops`),
`text`, `at` (epoch ms). Indexed by `(conversation_id, id)`.

### `timeline`

`id` (autoincrement), `conversation_id`, `awb`, `event`, `detail`, `at`.
Indexed by `(conversation_id, id)` and `(awb, id)`. Events include
`NDR_RECEIVED`, `CUSTOMER_CONTACTED`, `REATTEMPT_PENDING`, `ADDRESS_PENDING`,
`PINCODE_INVALID`, `PINCODE_VERIFIED`, `PINCODE_REJECTED`, `TMS_WRITE_STARTED`,
`TMS_WRITE_RETRY`, `TMS_WRITE_REPLAY`, `TMS_WRITE_OK`, `TMS_WRITE_FAILED`,
`TMS_WRITE_SKIPPED`, `REATTEMPT_SCHEDULED`, `ADDRESS_UPDATED`,
`SWITCHED_TO_PREPAID`, `RTO_CONFIRMED`, `OPT_OUT_REQUESTED`, `REMINDER_SENT`,
`HANDED_TO_OPS`, `HUMAN_TOOK_OVER`, `HANDED_BACK_TO_AGENT`, and
`ACTION_NOT_ALLOWED`. Details are PII-masked before storage.

### `tenants`

`id` (TEXT primary key), `api_key` (TEXT, AES-GCM ciphertext or legacy
plaintext until first use), `base_url` (TEXT), `created_at` (INTEGER). The tenant
id is derived from the API key with SHA-256 so raw keys are never used as ids.

### `rate_limits`

`bucket` (TEXT primary key), `window_start` (INTEGER), `count` (INTEGER),
`updated_at` (INTEGER), indexed by `updated_at`. Buckets are
`chat:conv:<conversationId>:burst`, `chat:conv:<conversationId>:minute`, and
`chat:ip:<hashed ip>:minute`. Rows older than one day are deleted by the cron
tick.

### `meta`

Key-value table. Used for the `demo_seed_v1` marker so demo data is seeded once.

## API integration and authentication flow

### TMS API authentication

- Each tenant has a TMS sandbox API key. It is sent to the TMS as
  `Authorization: Bearer <key>`.
- When a key is first seen (eval start, poll, webhook, or any tenant resolution),
  `tenantOf` derives the tenant id, encrypts the key with AES-GCM and stores the
  ciphertext in `tenants.api_key`. Legacy plaintext rows are upgraded on first
  use.
- `TmsClient` reads the tenant row, decrypts the key with the current
  `TENANT_KEY_SECRET` or a key in `TENANT_KEY_SECRET_PREVIOUS`, and re-encrypts
  under the current key when needed. It then creates a client with the stored
  `base_url` (or the current default `TMS_URL`).
- The key is never returned by an API response. Ops detail omits the customer
  chat token, tenant key rotation routes return counts only, and error
  envelopes return a code and upstream status, not raw upstream bodies.

### Application access controls

| Route group | Authentication | Failure behavior |
|---|---|---|
| `/api/ops/*` | `x-ops-key` compared to `OPS_KEY` with SHA-256 digests | `401` without or with a wrong key; `503` if `OPS_KEY` is unset |
| `/api/eval/*` | `EVAL_MODE` must be `true`/`1`/`on`/`yes`; if `EVAL_KEY` is set, matching `x-eval-key` is required | `404` when disabled; `401` without or with a wrong eval key |
| `POST /webhooks/tms` | `x-webhook-secret` (or `x-tms-secret`) compared to `WEBHOOK_SECRET`, fallback `CRON_SECRET` | `403` if unset or wrong |
| `POST /api/cron/tick` | `x-cron-secret` compared to `CRON_SECRET`, fallback `OPS_KEY` | `403` if unset or wrong |
| `/api/chat/:token` | Capability token in the path identifies the conversation | `404` for unknown tokens |
| `/api/ops/*` and eval responses | `Cache-Control: no-store` | — |

The seeded `demo` tenant is synthetic and isolated. Its TMS calls go to the
in-worker `DemoTms` stand-in, not to a real TMS.

## TMS integration strategy

Implemented in `src/tms.ts` and `src/agent.ts`.

- **Endpoints used:** `GET /v1/ndr`, `GET /v1/ndr?awb=`, `GET /v1/shipments/:awb`,
  `GET /v1/pincodes/:pin`, and writes
  `POST /v1/shipments/:awb/{reattempt|address|payment-mode|rto|opt-out}`.
- **Client-side rate limit:** sliding window of 25 requests per minute per
  `baseUrl` + last 8 characters of the API key. This stays below the TMS limit
  of 30 requests per minute. Requests wait for the window inside the client.
- **Retries and backoff:** up to `TMS_MAX_ATTEMPTS` attempts (default 5, maximum
  10). Retryable conditions are HTTP `408`, `425`, `429`, `5xx`, and network or
  timeout errors. Non-retryable answers such as `401`, `403`, `404` and `422`
  fail immediately. Backoff is `min(2000, 250 * 2^(attempt-1))` ms plus up to
  80 ms jitter. `Retry-After` in seconds or HTTP date form is honoured, capped at
  60 seconds. Request timeout is 8 seconds.
- **Pagination:** `openNdrs` requests `/v1/ndr?status=open&page=N&per_page=50`,
  yields each row, and follows `next_page` until it is null (maximum 5000 pages
  as a guard). Polling stops after `POLL_MAX` new NDRs (default 50).
- **Polling and webhook:** the scheduled cron runs every 15 minutes and calls
  `tick`, which runs reminders, deletes old rate-limit rows, and polls open NDRs
  when `TMS_API_KEY` is set. Polling skips NDRs that already have a conversation
  for that tenant. `POST /webhooks/tms` starts a conversation on `ndr.created`.
- **Idempotent writeback:** every write uses one stable key
  `rescue:{awb}:{action}` (for example `rescue:DLV123:reattempt`). The client
  sends it in `Idempotency-Key`, reuses it on every retry, and reports a replay
  when the TMS response has `idempotent-replay: true`.
- **Lost response case:** if the TMS applies a write and then returns `500`, the
  retry carries the same key. The TMS replays the stored result instead of
  applying a second write. The timeline records `TMS_WRITE_RETRY` and
  `TMS_WRITE_REPLAY`; the shipment has one write.
- **Write failure:** after all attempts fail, the conversation moves to
  `needs_human`, the timeline records `TMS_WRITE_FAILED`, and the customer is
  told the delivery team will confirm. The agent never claims the change was
  saved.
- **Agent confirmation:** writes happen only after the agent reads back the
  proposal and the customer sends a short YES. STOP opt-out is handled before
  all other intents and bypasses the chat rate limiter.

## PII protection and tenant-key encryption

- **No external model calls.** The agent is deterministic and template-based,
  so customer text is not sent to any third-party AI service.
- **Stored PII:** the conversation stores the customer's first name and a
  phone masked to the last four digits (`••••••1234`). The desk console shows
  names and addresses because the NDR desk needs them to help the customer.
- **Logs and timeline:** every `console.error` path passes through
  `maskForLog`, which masks phone numbers, emails, client names, address fields,
  bearer tokens, auth headers, API keys and token-like strings. Timeline details
  pass through `maskPii` and are capped in length.
- **API responses:** ops detail removes the customer chat token; no route
  returns tenant API keys. The metrics route exposes aggregate counts only.
- **Tenant key encryption:** AES-GCM with a 12-byte random IV and a key derived
  as `SHA-256("dellivery-tenant-key-v1:" + secret)`. Ciphertext format is
  `enc:v1:<iv>:<ciphertext>` using base64url. Secrets are compared through
  SHA-256 digests so comparison time does not leak value length or content.
- **Rotation:** `TENANT_KEY_SECRET_PREVIOUS` can hold comma-separated old keys.
  `GET /api/ops/tenants/key-status` reports counts (`total`, `current`,
  `legacyPlaintext`, `needsPrevious`, `undecryptable`, `migrated`,
  `previous_keys_configured`). `POST /api/ops/tenants/rotate-keys` re-encrypts
  rows with the current key and returns `409` if any row is undecryptable.

## Technology stack

| Layer | Technology |
|---|---|
| Language | TypeScript (strict) |
| HTTP framework | Hono 5 |
| Runtime | Cloudflare Workers (`workerd`), Web Crypto, `fetch` with `AbortSignal.timeout` |
| Database | Cloudflare D1 (SQLite) |
| Frontend | Static HTML, CSS and vanilla JavaScript served from `public/` |
| Build and tests | Bun (`bun build`, `bun test`), `tsc --noEmit` |
| Local Worker dev | Wrangler (`wrangler dev --port 8787`) |
| Deployment | Freebuff Sites manifest (`deploy.json`) or Wrangler (`wrangler.jsonc`), 15-minute cron trigger |

## Important architectural trade-offs

### Deterministic multilingual parsing instead of an LLM

The agent uses rule-based parsing (`src/nlu.ts`), a state machine
(`src/agent.ts`) and reviewed templates (`src/i18n.ts`). It never calls a
language model at runtime. Benefits: zero model cost, predictable policy,
no customer PII reaches a third-party AI service, and the agent cannot invent a
refund or discount. Costs: less flexible wording than an LLM and lower accuracy
on unseen phrasing; the 300/300 eval is measured on the labelled pilot set the
rules were tuned on, not on held-out data. A model could be added later as an
intent fallback using masked text, but none is integrated today.

### Web chat instead of WhatsApp integration

Customers use a mobile-style web chat at `/c/:token`; the demo tenant is opened
from the landing page or `/api/demo/links`. This avoids WhatsApp Business API
onboarding, templates and business verification during the pilot. The engine
and TMS writeback layer are channel-independent, so a WhatsApp adapter can be
added later around the same `RescueAgent` entry points. Outbound message cost
is still estimated with `MESSAGE_COST_INR` (default INR 0.10) for planning.

### Demo TMS stand-in

The seeded `demo` tenant uses `DemoTms` inside the Worker. It mirrors the TMS
date, Sunday, slot, pincode and idempotency rules, runs in memory per Worker
isolate, and never calls the real sandbox. This keeps the demo safe and always
available. Real tenants use the D1-stored encrypted key and `TmsClient` against
the official sandbox. Writes in the demo tenant are not persisted across
isolates and are not visible in any real TMS.

### Other trade-offs

- **Confirm before writing:** every change waits for a YES after a read-back.
  This costs one extra turn but prevents wrong reschedules or address changes.
- **Single-region D1:** simple and cheap at pilot size. The `Store` interface
  keeps conversation state separate from the agent, so storage could move
  later. D1 transactions handle the chat rate limiter consistently across
  isolates.
- **Per-conversation lock in memory:** `serial` in `src/index.ts` orders turns
  for one conversation or shipment within a Worker isolate. It does not span
  multiple isolates; D1 uniqueness (`tenant`, `ndr_id`) and idempotent TMS keys
  bound duplicate effects, and cross-isolate locking is a known hardening item.
- **Webhook plus polling:** webhooks may be dropped, so the 15-minute poll
  walks the open NDR feed and skips conversations that already exist.
- **Fixed-window chat limits:** a burst across a window boundary can briefly get
  two windows of allowance. STOP is always exempt.
- **One reminder, then handoff:** a silent customer gets one reminder; a second
  silence moves the chat to `needs_human` for the ops desk.
