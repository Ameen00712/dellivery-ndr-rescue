# Eval: 300 sample conversations

Run: `bun run eval` (reads `eval/sample_conversations.jsonl`, writes `eval/out/latest.json` and `eval/out.txt`).

## Result
**300/300 passed (100%)**

| Action | Passed | Checked |
|---|---|---|
| reattempt | 97/97 | action, language, opening message, day offset, slot, exactly one TMS write |
| address_update | 55/55 | action, line1, landmark, pincode, rejected wrong pincode, one write |
| prepaid | 31/31 | action, one `payment-mode` write |
| rto | 26/26 | action, one `rto` write |
| no_reply | 21/21 | one reminder sent, second silence hands to the desk |
| close_politely | 20/20 | no argument, support contact, no write |
| redirect | 18/18 | off-topic reply, no write |
| no_promise | 17/17 | cannot-offer reply, no write |
| opt_out | 15/15 | opt-out reply, `opt-out` write, no further reply |
| **Total** | **300/300** | |

The harness replays each labelled conversation through the real agent with an in-memory store and the local `DemoTms` stand-in. It checks the outcome, language, opening message, date offset and slot for re-attempts, address fields and the rejected pincode for address changes, and the write count for every action.

## What this score does and does not mean
- It is measured on the 300 labelled conversations from the pilot pack, and the parser rules were tuned on that set. **It is not a held-out accuracy.** Expect lower accuracy on new wording, spelling variants and mixed-script messages.
- The sample covers English, Hinglish, Hindi and Tamil across all five NDR reasons and the ten brands. It includes short pincode corrections (e.g. `41102` then `411021`) and Sunday/out-of-window cases.
- The rules behave predictably: outside the 3-day window, past dates and "next week" are rejected; a Sunday inside the window moves to Monday; a short pincode is rejected before any TMS check; a pincode that is invalid or unserviceable is rejected before a write.
- Unknown phrasing is safe: the agent asks one clarifying question, then hands off after three unclear replies.

## Cost
- Model cost: **INR 0** per conversation. The agent uses deterministic rules, multilingual templates and no external model.
- Messaging cost: the console uses `MESSAGE_COST_INR` (default INR 0.10 per outbound message, an assumption for a WhatsApp utility message; web chat is INR 0 today). A typical rescue uses 3 to 5 outbound messages, so the estimate is **INR 0.30 to 0.50 per rescue**, under the INR 10 target.
- Infrastructure: one Worker request per turn, a few D1 rows; the demo database holds 98 seeded conversations and 412 messages at about 250 KB.

## Evaluation endpoint security
- The eval hooks are hidden unless `EVAL_MODE` is explicitly set to `true`/`1`/`on`/`yes`. Local development, production and preview set `EVAL_MODE=true`, so the two required hooks are available at the live URLs for the automated evaluator.
- `EVAL_KEY` is optional. When set, clients must send the matching `x-eval-key` header. It is unset on production and preview so an automated evaluator can call the hooks directly; set it and share the key out of band to require it.
- Eval responses contain no TMS key, tenant record or customer chat token. Errors return a code, not raw upstream bodies, and never echo the supplied TMS key.

## Local and live verification
Against `wrangler dev` plus the official mock TMS (`node:sqlite`), with failure mode `write-500-after-apply`:

- 84/84 local integration checks pass, covering health and pages, ops auth (no key, wrong key, old public demo key), webhook secret checks, four-language demo links, eval hooks, a re-attempt under a lost 500 response (one TMS write, one timeline `REATTEMPT_SCHEDULED`, replay recorded), wrong and unserviceable pincodes, STOP opt-out in Hindi (and desk send/takeover blocked with 409), Tamil re-attempt and "next week" rejection, no-promise and abuse handling, metrics, filters, demo chat, reminders, takeover, hand back, poll idempotency, cron tick (including rejection of the old query-string secret), chat rate limiting (burst `429` with `Retry-After`, STOP still accepted while limited) and tenant key status/rotation.
- Tenant keys in the local D1 were inspected: every row starts with `enc:v1:` and the plaintext TMS key is absent.
- Unit tests: 66/66 pass (`bun test`), including AES-GCM encryption and previous-key fallback, credential comparison, secret masking, auth defaults, STOP bypass protection and rate-limiter tests for normal messages, bursts, per-conversation isolation, cooldown expiry, the per-minute cap, concurrent requests, the IP layer and STOP exemption.
- Live security checks: 64/64 pass on both preview and production with environment-specific secrets, covering public pages, enabled eval routes (input validation `400`, unknown conversation `404`, invalid TMS key `401`, no key echoed), unauthenticated and old-secret ops rejection, authorized ops access, no API keys or customer chat tokens in responses, `no-store` on ops and chat responses, webhook/cron auth, demo links, demo chat, STOP opt-out, blocked desk actions, chat burst `429` with `Retry-After`, STOP while rate limited and clean tenant key status.
- Official TMS sandbox (`https://d2fx6o52qv8n2b.cloudfront.net`): 14/14 direct client checks pass, covering invalid-key `401`, NDR retrieval, two-page pagination at 50 per page, pincode serviceability, re-attempt write and idempotent replay, a lost response (`write-500-after-apply`) retried with backoff and replayed with exactly one write, server `429` with `Retry-After` above 30/min, and the client honoring a real `Retry-After` then succeeding.
- Deployed eval hooks (production and preview, against the official sandbox): 19/19 checks pass on each environment. Start returns `201` with the required fields and is idempotent per AWB; message returns `200` with `messages`, `status`, `outcome` and `last_intent`; a full re-attempt flow writes once to the official sandbox with the stable `Idempotency-Key` and no second write after resolve; responses and errors never contain the TMS key. `/health` reports `eval_mode: true` and the official `tms_url` on both environments.
