# GERVIS feedback integrity — first enterprise session

Base: `42262d38c75e5ea716b1b1022b20ccab5abfd30d` (PR #78 as read on 5 December 2026).
Branch: `enterprise/gervis-20261205`. No production, provider, voice, database, model, route or accounting changes.

## Proven defects and fixes

1. **Persistence metadata overwritten by error decoration.** The shared `gervisToolFeedback` helper converted every `ok:false` receipt into `status:rejected,persisted:false`, even if the original receipt was `uncertain` or `persisted:true`. The new regression fails on the original code. Error guidance now preserves such authoritative fields and requires reconciliation through an authorized status/read tool, explicitly prohibiting blind retries. The current observed helper callsites are read/proposal errors: this is a contract-integrity defect and preventive protection, **not evidence of an active duplicate payment or a live exploit**. Existing ordinary format/permission errors retain their prior behavior.

2. **Incorrect draft-success guidance when manual fields were skipped.** The gateway feeds validated application receipts through `actionOutcome` and then `gervisTaskFeedback`. A `prepared` receipt with no applied fields and a preserved manual email/product price still received generic “draft was updated” guidance. The new regression fails on the original code. Guidance now distinguishes zero applied fields from a partial update, preserves the actual `applied`/`skipped` metadata, and does not claim that a skipped correction succeeded. The regression uses the real shared `actionOutcome` validator; no browser receipt or persistence rule is weakened.

Both fixes are common receipt interpretation rules, not phrase dictionaries or special handling of user utterances. No model prompt, STT/TTS setting, conversational timer, permission or confirmation mechanism was changed.

## Verification

- Before: the two added regression cases fail on the original helpers (state overwritten; incorrect draft-success guidance).
- After: 9 focused receipt/feedback tests pass.
- GERVIS TypeScript regression: 70 tests pass (`node --test --experimental-test-isolation=none tests/gervis-*.test.ts`).
- TypeScript: `npm run typecheck` passes.
- No live provider requests, physical microphone/speaker test, economic transaction or production data write was performed.
- Full browser/whole-product acceptance belongs to the coordinated release candidate. These unit/contract checks do not certify natural-language accuracy, device audibility, full manual/voice parity, or enterprise readiness.

Local logs during this session: `/tmp/enterprise-ai-feedback-before.log`, `/tmp/enterprise-ai-feedback-after.log`, `/tmp/enterprise-ai-gervis-regression.log`, `/tmp/enterprise-ai-types.log`.
