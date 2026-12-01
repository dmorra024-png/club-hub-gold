# GERVIS SNOOP — protected mobile voice test, 27 November 2026

**Release mode:** uploaded Cloudflare Worker VERSION URL, never deployed to normal Pilot traffic.
**Dedicated hostname:** `https://gervis-snoop-snoop-pilot.dmorra024.workers.dev`
**Git branch:** `feature/gervis-snoop` / draft PR #78.

## Critical resource and privacy limitation
Cloudflare Version URLs **reuse the resources, secrets and environment of the existing Worker**. This is NOT a separately isolated database. The shared underlying service is the **existing SNOOP Pilot**; the production traffic route is never shifted by `wrangler versions upload`. For genuinely isolated resources, provision a separate Cloudflare Preview and Supabase project with separate bindings and secrets.

This Gervis phone-test VERSION therefore enables only:
- `GERVIS_SNOOP_EXPERIMENTAL=true` on the dedicated hostname
- `GERVIS_LEARNING_ENABLED=false` — no memory database created or modified
- `SNOOP_VOICE_EXECUTION_PILOT_ENABLED=false` — no voice server writes
- `SNOOP_WALLET_OPERATIONS_ENABLED=false` — no wallet voice writes
- Existing authenticated Pilot tester allowlists, club RLS and confirmations remain mandatory

No production club data should be used in testing. Never enter real member identity documents, register actual people, save real stock movements, take payment, or confirm any financial action. The existing app UI still has regular authorized manual actions; **do not use the Save/Confirm buttons** during this voice test.

## Acceptance test on an Android or iOS phone
1. Open the dedicated URL and sign in with the **existing authorized Pilot test user**.
2. Open voice; verify the UI says **GERVIS SNOOP · prova vocale attiva**. If it says ordinary SNOOP, you are not testing Gervis; stop.
3. Speak naturally in Spanish: “Oye Snoop, ¿me ayudas a dar de alta a una socia?” It should open the actual new-member form, not say “no tengo permiso” unless the real role prohibits it.
4. Continue: “Se llama Fátima González.” It should prepare only explicitly spoken values without losing the form.
5. Correct: “Perdona, el apellido es García.” It should update only the surname, not reset the first name.
6. Ask: “Vamos a crear un producto, abre el formulario.” It should open the existing product form.
7. Say: “Quiero añadir 50 gramos de Amnesia Haze, solo prepara el movimiento.” It should stage the stock confirmation for the correct product, **never actually change stock**.
8. Ask about Caja opening and today's totals; require answers from actual authorized read tools, never invented amounts.
9. Continue at least 20 turns without closing the microphone or switching Spanish to Italian spontaneously.
10. After interruptions, confirm the voice resumes and both microphone and speaker remain usable.

Log the actual utterance, transcript, chosen tool, UI receipt, audio outcome, and any error. Never declare a failure resolved until its real-device test passes.

## Safe deployment gate
The only GitHub Actions path is `.github/workflows/gervis-snoop-phone-test.yml`, restricted to this branch, the exact message `gervis-phone-test-upload`, and the protected `snoop-pilot` GitHub environment. It first runs tests and checks protected binding *types*, then calls **`wrangler versions upload`**, not `wrangler deploy`. The output is not successful unless both URLs respond and the action logs report `GERVIS_PHONE_TEST_URL`.

## Release attempt
Requested by the user for a genuine mobile phone test. All unverified real-voice behaviors stay OPEN pending device acceptance.

### First CI attempt and verified fix
The first upload of Gervis's non-deployed Worker version passed its unit/type/build/dry-run checks but the Version URL returned HTTP 404. The existing Pilot had Version URL routing disabled. The guarded workflow now verifies the existing workers.dev route remains enabled, enables version URL routing with Cloudflare's documented subdomain API if needed, re-uploads the Gervis version alias, and retries the URL smoke test. This changes only the Worker-wide **Version URL routing setting**, not deployed code or live traffic. These URLs are publicly routable to the existing app authentication screen; all account and pilot allowlists still apply.

### Email dictation correction — guarded phone retest, 27 November 2026
Real Android tester reports name, surname and date of birth working much better, but one invented dot in a spoken email and inability to correct it.
This preview update includes two independently tested draft-only fixes:
1. Natural language guidance for @/dot spelling, no invented punctuation, in-place explicit corrected email.
2. Narrow `email_correction=remove_single_local_dot` tool parameter: browser can remove exactly one dot BEFORE @ only when its current address is still exactly the last VOICE-OWNED value. Ambiguous/multiple dots and manual changes fail without modifying anything. No member save or personal data disclosure.
Test on synthetic member details only. Example: dictate `mar.ta@example.test` then explicitly say `Snoop, quita el punto antes de la arroba`; expected `marta@example.test` in the same form, retaining prior name/surname/birth date. If there are multiple possible dots, Gervis must ask to spell the full corrected email and must never guess.
Only the dedicated version alias is uploaded; the existing Pilot deployed traffic remains unchanged. Full real-voice recognition is still unverified until the human phone retest.

### Existing-member search and stock preview — reported in real phone test (28 November 2026)
Open issues: tester reports Gervis unable to find existing socios or modify inventory. **Do not treat this as proof of the preview version if the phone shows the normal Pilot hostname/label.** The screenshot received shows a Pilot URL and "SNOOP ti ascolta", not the required dedicated Gervis preview indicator.
Development branch now:
- Routes conversational "busca a un socio existente" to the actual existing `/soci/gestisci` authenticated search UI rather than opening a new registration.
- Waits for the asynchronous search before acknowledging. Distinguishes one verified match (opens existing ficha), multiple matches (operator must select), no match, or unavailable service.
- Shows privacy-scoped authorized RPC candidates when the initial member list is incomplete; identities are not disclosed to the LLM.
- Verifies that `snoop_voice_find_members` is installed in Pilot Supabase, executes under `authenticated`, denies anonymous access and checks club/manage_members privileges. No user records inspected.
- Clearly separates stock reading, staging an explicit signed movement, and final stock modification. **Final inventory write is intentionally disabled** on the shared-resource phone-test Version URL. The preview can only stage an existing product's proposed adjustment; a missing/ambiguous product or invalid delta must never be treated as a completed change.
- Added real UI-port unit tests and truthful receipts for member-search failures, ambiguities and missing stock previews.
**Release gate:** do not upload this revision until a full CI run and protected phone-test upload succeed. At the time of this note GitHub Actions is reporting failures before runner steps start; this has not yet been verified as a code failure or success. Preserve the existing phone-test version until verified.

### 30 November — candidate with extended verification
The candidate is pinned to source `1bbef1db2eca22b763542fc988727a92b73ea1f2`. Existing full CI run 46382594816 must complete successfully. The protected preview workflow also checks the actual mounted new-member form on Android Chromium and iPhone WebKit with synthetic provider/audio and records, surname spelling, email correction, phone, DNI, hidden-field rejection, manual edit preservation and continued session. The real gateway unit suite now exercises twenty scripted turns including a rejected UI receipt and recovery. No real voice comprehension or physical-device performance is claimed; learning and permanent voice writes stay disabled. Only an upload-only preview is authorized.

### Preview release configuration correction
Run 46383110319 passed both mounted-form browser scenarios and the Worker build/dry-run, but the client bundle verifier rejected the missing SNOOP_RESOURCE_NAMESPACE environment variable. Set it to the existing protected Pilot namespace (snoop-pilot), matching the inventory workflow and the verifier contract. No security assertion removed, no application code changed, no traffic shift. Retry still requires the pinned full CI and all preview checks.

### 30 November — restore fast upload-only preview procedure
For this exact source only, reuse successful completed steps of full CI run 46382594816 and the Android/iPhone mounted-form, build, dry-run and client bundle checks from preview run 46384279256. Supersede the old waiting preview job. Rebuild and recheck authorization architecture and bundle before version upload, preserve all protected bindings and use the existing alias only. Do not wait for unrelated full browser checks before a synthetic-only preview. Full successful CI, real device acceptance and explicit release approval remain mandatory before any merge or production rollout. No real records, learning writes, voice execution or wallet writes allowed in the preview; shared resources limitation unchanged.

### 30 November — Codex audited candidate upload
User approved upload-only preview of exact source 5cac81afbc7c804b4544aea6b4ffb2be9e80a303. Reuse verified completed CI steps from run 46399105690; independently record the accelerated synthetic gateway test for 31 turns and read-recovery. Rebuild Worker and verify authorization architecture, dry-run and bundle. Codex reports mounted form and exact long gateway tests passed locally; full general browser CI continues independently. No production merge, no live traffic shift, no database changes. Learning, voice execution and wallet flags remain OFF in the preview; synthetic records only. Physical phone and live provider acceptance still required.

### 30 November — operational acceptance upload
User authorized upload-only preview of exact source 7d75c451bd72ee547278b0e7bb8a0668d7031cc4. Both full CI 46406112098 and isolated operational acceptance 46406104903 completed successfully, including gateway and mounted Android/iPhone browser scenarios with synthetic data. Reuse those exact-source checks. Rebuild Worker and verify authorization architecture, dry-run, public bundle and existing Pilot bindings. No new application changes, no database changes, no production traffic shift; persistent learning, server voice execution and wallet flags remain OFF. Physical-device language and full persisted workflow acceptance remain open. Preview uses shared Pilot resources; test data only.

### 30 November — semantic action registry preview
User authorized upload-only preview of exact tested source 152b8fa137ea4ce7b8b6b03383e555a1993ebf2c. The application source 3d4c29561d3fff913af13e51c2db4d54afe42454 differs only by isolated acceptance workflow. Core CI steps in 46454551623 passed; unrelated broad browser suite still running at approval. Focused acceptance 46454646791 completed successfully including semantic registry authorization, typecheck, synthetic gateway and mounted browser scenarios. Rebuild Worker, verify architecture, dry-run, public bundle and existing Pilot bindings. No new runtime changes, no database changes, no production traffic shift; persistent learning, server voice execution and wallet flags remain OFF. Live speech/model acceptance remains open. Preview uses shared Pilot resources; synthetic data only.

### Publication retry
Previous upload 46455335387 failed before Worker build because TESTED was shell-local to a different step. The retry uses both explicit immutable commit SHAs in the exact-source comparison. No application changes or relaxed gates.

### 1 December — multilingual name recognition preview
User authorized upload-only trial of 8c8f7e54ed3f2463b18222eb931e5a28acc09047. Latest core CI 46596820992 passed the unit, typecheck, build, accounting, HTTP and synthetic audio checks. Prior focused mounted acceptance 46454646791 supports unchanged form routes and action compiler, not proof of new speech accuracy. General browser suite remains in progress. Fresh Worker security/build/dry-run/bundle checks required. No runtime edits in this upload commit, no database changes, no traffic shift; persistent learning, server execution and wallet remain off. Use fictional names and compare the expanded-panel transcript with the intended name.
