# AI usage log

This log describes how AI is and is not used in Dellivery NDR Rescue. It matches
the source code in this repository.

## Runtime: no LLM or AI service is used

- The customer-facing agent does not call a language model, an AI API, or any
  third-party model provider.
- Intent detection, language detection, date and slot parsing, address parsing
  and pincode extraction are deterministic rules in `src/nlu.ts`.
- Conversation flow is a state machine in `src/agent.ts`.
- Every agent reply comes from reviewed templates in `src/i18n.ts` for English,
  Hinglish, Hindi and Tamil.
- The only runtime dependency in `package.json` is `hono`. There is no AI SDK
  or model client.
- The metrics endpoint reports `llm_inr: 0`, and the database keeps an
  `llm_inr` column fixed at 0.
- No customer phone number, address or message is sent to a model. PII masking
  helpers in `src/safety.ts` exist for logs and any future model use, not
  because a model is called today.
- The 300-conversation evaluation replays labelled conversations through the
  same rule-based agent (`scripts/eval.ts`); it does not score an LLM.

## AI-assisted development

- AI coding assistance (the Freebuff coding agent) was used during development
  to help write and review code, tests and documentation, and to run local and
  live checks.
- This means the code and docs were written with AI assistance at development
  time. It does not mean the product uses AI at runtime.
- No other AI tool, model, prompt or activity is claimed. Only tools and checks
  that are present in this repository or described in the project's
  verification notes were used.
- All behavior is verified by the checked-in tests, the 300-conversation
  evaluation harness and the recorded sandbox/live checks. See
  [docs/eval.md](eval.md) for the test evidence.

## Summary

| Question | Answer |
|---|---|
| Is an LLM used at runtime? | No |
| Does the agent generate free text with AI? | No; it uses deterministic parsing and reviewed templates |
| Is an external AI provider configured? | No |
| Was AI used to help build the project? | Yes, AI-assisted development with the Freebuff coding agent |
| Is model cost part of per-rescue cost? | No; model cost is INR 0 |
