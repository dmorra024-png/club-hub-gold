# GERVIS in SNOOP

## Integration release

The `snoop-final-release` branch includes the gated assistant. The defaults keep external voice execution and persistent learning disabled. The historical notes below describe previous pilot releases.

### Staging controls

The Worker reads `GERVIS_SNOOP_EXPERIMENTAL=true` and an exact server-side `SNOOP_GERVIS_ORIGIN`, for example `https://stage.example.invalid`. The latter is a single HTTPS origin, with no trailing slash, path or wildcard. An explicit setting replaces the legacy phone-test origin. An invalid override disables GERVIS. The existing Deepgram pilot gate still requires the designated active club administrator, club, permissions, consent, test data and an available usage lease. Voice writes require their own feature flag, an explicit on-screen confirmation and a verified server result.

### Local acceptance

Use the synthetic test build served on loopback with `TEST_BASE_URL` pointing to the server and `TEST_SUPABASE_URL` matching its synthetic Supabase origin. No provider credentials are needed.

- `node scripts/test-deepgram-app.mjs --gervis-drafts` passes simulated PCM from browser capture through the local Workerd gateway. A fake provider scripts the transcript and tool arguments. The real browser screens return field receipts through the gateway. The script checks stock previews, member and product searches, manual edits, corrections, language, scoped activity, control visibility and zero automatic writes. Screenshots and JSON go into `.sandbox/deepgram`.
- `node scripts/test-deepgram-app.mjs --execution-ui` checks explicit confirmation, cancellation, recovery after reload and outcome checks with a simulated gateway.
- `node scripts/test-deepgram-app-worker.mjs --gervis --close-retry` checks gateway policy, read scopes, field validation and accounting for synthetic audio sessions.
- The activity tool counts new members, products, stock movements, membership receipts and orders by current status and creation date. Dates use the Madrid club calendar. Revenue queries use the cash report tools.

These checks cannot establish transcription accuracy, comprehension by the live model or physical microphone reliability. Browser drafts stay unsaved.

## Original pilot notes

## Objective
SNOOP is an additional authorized club coworker, not a chatbot or a fixed-command voice remote. The operator speaks naturally in the selected language. SNOOP understands the requested outcome, invokes the existing SNOOP tools, validates results, continues across turns, and asks only for missing information or consent.

## What this branch actually implements
- **Isolated branch** `feature/gervis-snoop`; existing Pilot, Deepgram voice, Caja, inventory ledger, orders, SNOOP Socio and REAL are unchanged.
- Opt-in switch `GERVIS_SNOOP_EXPERIMENTAL=true`, **off by default**.
- A dedicated coworker system prompt replacing the oversized legacy prompt **only when the opt-in flag is enabled**.
- Uses the **same authenticated gateway**, the **same Deepgram listen/speak/stream**, the **same application tools**, the **same server authorization**, and the **same manual write confirmation flow**.
- Managed Deepgram Standard-tier model `gpt-4.1-mini` for Gervis only; legacy Pilot remains `gpt-4o-mini`.
- One live capability catalog derived from existing navigation/read/execution registries, rather than a second independently maintained implementation.
- A validated **approved-learning contract** for club-specific vocabulary and workflow preferences. Its storage is abstract and **NOT YET connected to a persistent database**; do not tell the operator that Gervis already learns across sessions.
- Regression checks verify settings, tools, opt-in mode, permissions boundaries, and privacy rules.

## Known limitations and unfinished acceptance gates
- No live Deepgram tool-use test has yet demonstrated natural free-form interpretation, uninterrupted multi-turn speech, or completion of all club tasks.
- Persistent club-scoped memory needs an authenticated storage implementation with database RLS and explicit consent/revocation controls before enablement.
- Every tool needs a real-world E2E proof, not merely a prompt instruction. In particular full **orders**, member registration with required documents/signature, stock actions, and final accounting operations must be verified individually. Do not promise autonomous work in unsupported flows.
- The branch must be built and verified in a **separate testing environment**, never by targeting the existing `snoop-pilot` Worker or modifying live Cloudflare flags.
- Deepgram trial credits must be checked before live voice tests. No pay-as-you-go or paid resource should be activated without the user's approval.

## Acceptance matrix (synthetic data before live Pilot)
1. Open a new member form with 15 paraphrases, not requiring a previous operation ID.
2. Dictate 6 fields across multiple turns; correct one field; keep all other fields.
3. Find Fátima by correctly normalized name; disambiguate if duplicate; open actual member record.
4. Open product form and dictate real category, prices, classification, destination, decimals without invented fields.
5. Read stock, prepare a signed stock delta, display correct product and manual confirmation; no silent write.
6. Read actual Caja opener/receipts/shift history and date-ranged informes; never invent numeric values.
7. Perform available authorized operational tasks with receipts, never claim success before backend confirms it.
8. Keep microphone and Spanish language throughout successive actions; recover from app tool failures without ending conversation.
9. Reject true unauthorized access, but never confuse a missing technical capability or RPC failure with operator permission.
10. Remember an explicitly approved pronunciation in a *separate* club memory, allow deletion, and never leak memory across clubs.
11. Verify no change in Caja, SNOOP Socio, Deepgram output audio, Worker credentials, live service bindings and production.

## Deployment policy
This branch is **not deployed**. Merging or publishing requires full CI, a separate Gervis-only runtime, real voice acceptance with synthetic records, and explicit release approval. A green automated CI run alone is insufficient.

## Verified development progress, 27 November 2026
- The default project test runner now includes `tests/gervis-worker-gateway.test.mjs`: two **synthetic** audio turns in Workerd use the real authenticated gateway and a fake Deepgram tool call to request `member_create`, receive the application's simulated acknowledgement, and prepare a new member city field on the next turn. It verifies there are no parallel legacy shortcut proposals, no backend writes, and no secret leaks.
- The Gervis-only browser pathway (`verifyNavigation`) now demands that the router actually reaches `/soci/nuovo` and that the registered `member.form` port is ready **before** the app reports successful navigation. `tests/gervis-member-form-readiness.test.ts` covers both accepted and rejected routes. Existing Pilot remains unchanged.
- Missing empty model tool envelopes can be normalized for Gervis, but real member, product, cash, stock fields and permissions are never invented or bypassed.
- CI tests cover these steps with synthetic provider responses. They do **not** prove autonomous comprehension by the live model, real microphone reliability, or an end-to-end real user/browser execution. Those remain explicit release blockers.


### 30 November — architecture correction after live phone test
The user confirmed improved fluency and comprehension but reported failures in DNI, email punctuation/correction, stock and product parameter formats, historical cash opener lookup, and weekly spoken reports. Keep the existing Deepgram voice/model and semantic reasoning. Use one bounded representation adapter with strict authorization, safe field-level errors and one recovery attempt. Read requests return authorized data directly; explicit screen requests navigate; changes only stage a draft. Relative dates resolve once in Madrid time. Existing synthetic gateway test now covers the same session through 28 scripted turns, including mixed formats, invented email punctuation rejection/retry, and historical/day/period cash reads without browser navigation. These are synthetic acceptance tests, not proof of actual model comprehension. The real-phone cases (multiple natural paraphrases across all modules, email spelling, DNI, stock, products, historical opener, seven-day spoken report and follow-ups) remain open until observed on device. No production deployment or automatic saving is part of this change.


### 30 November — operational integration after physical-device feedback
The React voice-port bridge had omitted the registered stageStock capability; fake port tests did not catch this. Forward the real route capability, retain human confirmation and current stock accounting. Shared field comparison now accepts equivalent numeric formatting and retains ownership of verified actual rendered values, without overwriting manual changes. Evaluate dependent form fields against the category actually being applied. Gervis-only authorized product reads now include purchase/sale prices; present monetary read fields as explicit euro decimal strings, keeping raw ledger/UI cents unchanged. Sponsor fields can be drafted in the new member form only, with existing lookup and manual confirmation; no new persistent memory or writes. Brief acknowledgements instead of repeating visible data. Extended mounted browser test includes these exact paths and zero automatic writes. Do not call the device-reported DNI, email, memory, full order or live voice issues resolved without real evidence. No change to deployment, execution flags or production.


### Semantic action boundary (replaces the generic model proposal)
Gervis advertises direct action-specific tools generated from one registry with a deterministic compiler, not the legacy model-built intent/target/envelope. Existing legacy Pilot is unchanged. The compiler constructs routes, omits known optional placeholders and validates through existing schemas, authorization, catalog checks and mounted UI receipts. An explicitly dictated new product name is preserved; a missing cached category is resolved through the existing authenticated catalog reader. Existing provider voice/audio settings, read tools, privacy, confirmation and disabled execution/learning flags are retained. The gateway fixture now calls the new model-facing tools, and mounted browser acceptance feeds their actual compiled payloads, including separate name/category entry, category creation and compound drafts. Tests remain synthetic; actual live provider model and speech acceptance must be verified before declaring the user-reported problem resolved. No production change.


### 1 December — multilingual name recognition
Operator reports recognition failures for names across lookup and new record dictation. Source audit found single-language STT bias and obsolete legacy intent instructions in restored context. Gervis-only candidate now hints ES/IT/EN input independently of the unchanged selected output voice, preserves literal new names, removes obsolete instructions, and displays the latest already-received user transcript in the expanded panel (no new storage or telemetry). Existing operational compiler and permissions are unchanged. This tests settings and transcript transport, not real provider word accuracy. Real audio comparison is required before declaring recognition improved; use synthetic names, measure exact name transcription and correct tool interpretation separately, with multiple accents and ordinary compound sentences. Do not upload personal member directories or enable persistent learning as a workaround. No publication or production change in this commit.
