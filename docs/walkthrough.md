# Walkthrough for the NDR desk

## 1. Wrong reschedule role-play (Sunday trap)
Open the ops console (`/ops`) with the `OPS_KEY` configured for this environment (see README; there is no public default key), note the current time in the timeline, then open a waiting chat from the landing page or from **New demo chat**.

1. Customer (Hinglish): "Haan chahiye. parso shaam mein aa jao bhaiya"
   Agent: asks to confirm "23 Dec (Wed), evening slot" with YES / NO. Nothing is written yet.
2. Customer: "Haan sahi hai"
   Agent: writes `reattempt {date, slot, note}`, replies done, status becomes `resolved`. Timeline shows `REATTEMPT_PENDING` -> `TMS_WRITE_STARTED` -> `TMS_WRITE_OK` -> `REATTEMPT_SCHEDULED`.
3. Customer: "Haan sahi hai" again
   Agent: "already updated" reply. No second write. Audit shows one write with key `rescue:{awb}:reattempt`.

Now try the Sunday trap on a fresh chat (for example on a Saturday, "tomorrow morning works"): the agent moves the booking to Monday and says so in the same confirmation message. It does not book a Sunday.

Try **tomorrow** when today is Friday: "day after tomorrow evening" hits Sunday; the agent moves it to Monday (3 days ahead) and asks for YES.

Try "next week morning" or "in 4 days evening": the agent explains the window is today to 3 days ahead and books nothing.

## 2. Address with a wrong pincode
New demo chat with reason **Address issue**, language English.

1. "The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 41102"
   Agent: pincode 41102 is not a valid 6-digit pincode; it keeps the address and asks for the pincode. No TMS check, no write.
2. "Sorry, 411021 hai"
   Agent checks 411021 with the TMS, then reads back the full address, landmark and pincode for YES.
3. "Yes, correct"
   Write `address` with line1, landmark, city and pincode. Timeline: `PINCODE_INVALID` -> `PINCODE_VERIFIED` -> `ADDRESS_PENDING` -> `TMS_WRITE_OK` -> `ADDRESS_UPDATED`.
4. Try a serviceable-looking but unserviceable pincode (999999): rejected before any write, status stays waiting.

## 3. STOP and the desk
1. Send "STOP" in any language (also "Mujhe message mat bhejo", "मुझे मैसेज मत भेजो", "தொடர்பு கொள்ளாதீர்கள்").
2. Status becomes `opted_out`, `opt-out` is written to the TMS, and the reply confirms.
3. Send anything else: no reply. In the console, **Take over** and **Send** return 409 for this chat.
4. STOP also works during a human takeover: the agent still records the opt-out and closes the chat.

## 4. Reminder and takeover
1. Create a new demo chat and do not reply for 2 hours, or press **Send reminder** in the console detail pane.
   First press: one reminder is sent, status stays waiting.
   Second press: no reply after one reminder, so status becomes `needs_human` and `HANDED_TO_OPS` is added to the timeline.
2. Press **Take over**. Status becomes `human`; customer messages get no agent reply.
3. Write a message as the desk and press Send. It appears in the customer chat as "Delivery team". Sending also takes over the chat if the agent still owned it.
4. Press **Hand back to agent**. The chat returns to waiting (or stays resolved if it already has an outcome) and `HANDED_BACK_TO_AGENT` is logged.
5. Open the **TMS & outcome** tab: see outcome, brand rules, the idempotency key pattern and **Fetch live TMS state** for a real tenant.

## 5. Lost TMS response
With a real sandbox tenant, set the TMS failure mode to `write-500-after-apply`, then confirm a re-attempt. The first write is applied and then returns 500. The client retries with the same `Idempotency-Key`; the TMS replays the stored result with `idempotent-replay: true`. The timeline shows `TMS_WRITE_RETRY` then `TMS_WRITE_REPLAY`, and the TMS audit for that AWB has exactly one write.

If every attempt fails, the chat goes to `needs_human`, the customer sees "the delivery team will confirm", and the timeline shows `TMS_WRITE_FAILED`.

## 6. Reading the metrics
Top of the console:

- Contacted / Replied / Rescued: reply rate and rescue rate of replies.
- RTO confirmed, Opted out, Needs human, Human with desk now.
- Median resolve: NDR creation to write-back, in minutes.
- TMS writes: successful writes, replays after a lost response, retries and failures.
- Reminders, handoffs, takeovers.
- Est. cost / rescue: outbound messages times `MESSAGE_COST_INR` (default INR 0.10) divided by rescues. Model cost is zero.

Filters: status, reason, language, brand and free-text search across AWB, brand, NDR id and message text.

## Security and access
- The ops console and `/api/ops/*` require `x-ops-key`. Production has no default key; a missing `OPS_KEY` makes ops fail closed with `503`.
- Eval hooks (`/api/eval/*`) are hidden when `EVAL_MODE` is not set. Local development, production and preview set `EVAL_MODE=true` so the automated evaluator can call them. Optional `EVAL_KEY` adds an `x-eval-key` header check.
- Tenant TMS keys are encrypted at rest in D1 with AES-GCM. Keys are never shown in the console, logs or error responses.
- The TMS webhook requires `x-webhook-secret` and the cron tick endpoint requires `x-cron-secret`.
- Customer chat POSTs are rate limited per conversation (6 per 10 seconds, 20 per minute) and per IP (120 per minute) using counters shared in D1. A blocked turn returns `429` with `Retry-After`. STOP bypasses the limiter.
- Secret rotation: put the old tenant key in `TENANT_KEY_SECRET_PREVIOUS`, check `/api/ops/tenants/key-status`, run `/api/ops/tenants/rotate-keys`, verify the status is clean, then remove the old key.
- STOP is checked before takeover, and desk send and takeover return `409` on opted-out or closed chats.

## Scoping trade-offs
- No LLM: deterministic NLU and templates. Safer and cheaper, less flexible wording; a model can be added later only to classify unclear messages, with masked text.
- Confirm every write: one extra turn, no wrong reschedules.
- Web chat first: no WhatsApp onboarding needed for the pilot; the delivery and write-back layer is channel-independent.
- In-worker demo TMS stand-in: the demo tenant needs no external service and follows the same rules as the real TMS contract. Real tenants always use the real client with stored keys.
- D1 single-region database: simple and cheap at pilot size; a larger rollout can move conversation state to a regional store without changing the agent.

## Week-1 metrics review
Each day, 15 minutes with Fatima and Ritu:

1. Reply rate and rescue rate of replies against target (above 60% reply, above 70% re-attempt success).
2. RTO rate on pilot brands against 31% -> below 24%.
3. Median minutes to resolve against under 2 hours.
4. Takeovers and why: list `HANDED_TO_OPS` and `HUMAN_TOOK_OVER` reasons so unclear wording and TMS failures get fixed.
5. TMS retries, replays and failures; double reschedules from the TMS audit must stay zero.
6. Cost per rescue against INR 10.
7. Listen to 20 conversations a day; add new wording to the eval set before changing rules.
