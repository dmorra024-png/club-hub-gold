# GERVIS candidate audit — 30 November 2026

Base: PR #78, `7ebd6b0b095a697561a9d41d27031d2f9dc4c954`. Production untouched.

## Confirmed structural findings

The existing shared proposal-envelope adapter already normalizes unambiguous decimal, date, DNI/NIE and product representations. Strict application schemas, permissions, manual-field preservation and application receipts remain authoritative. Do not replace this with phrase dictionaries. The decision model remains GPT-4.1-mini through the existing Deepgram voice connection; no STT/TTS settings were changed.

A reproducible gap remained in **read-tool error recovery**: date/period validation exceptions were collapsed into generic `unavailable` responses. The model therefore received no field-level indication to repair a malformed query, despite the draft pathway already supporting structured recovery. The common read-failure adapter now emits bounded field names and machine codes for schema/JSON errors and distinguishes a verified authorization failure. Unknown upstream errors retain a safe fallback code. Private argument values, Zod messages and raw provider exception text are not forwarded. Legacy non-GERVIS behavior is unchanged.

The gateway test now injects malformed period and opener arguments, verifies structured feedback, then accepts a corrected query in the **same session**, checks audio packets, and proves historical reads do not navigate or write. This tests transport and recovery, not live semantic comprehension or acoustic quality.

## Capability evidence

`GERVIS_CAPABILITY_AUDIT.json` is generated from the actual navigation, record-read and execution registries. Every entry distinguishes registration from verified execution; flags, permissions, confirmation and original backend contracts still apply. Merely opening a page is not counted as a completed administrative action. No full-parity claim is made.

Soci, categories/products, stock, orders, cash sessions/reports, wallet, fees, discounts, collaborators, settings and access control must use those existing ports/RPCs. No accounting, warehouse/dispensary, manual workflow or Socio implementation was changed in this audit. The existing `GERVIS_SNOOP.md` documents additional limits. Human identity documents, photographs and signatures cannot be fabricated by voice. No persistent learning was activated.

## Validation and remaining acceptance gates

See `/tmp/gervis-audit-*.log` for local test outputs during this task. Provider, authentication, records and audio inputs in the gateway/browser fixtures are synthetic. The existing native Workerd gateway and mounted browser forms are real. A binary TTS packet does not prove intelligible/ audible physical output.

Real Deepgram language accuracy, the reported natural paraphrases, interruptions, acoustic DNI/email dictation and extended conversation on Samsung/iPhone require authorized provider/device testing. No new credentials, paid service, production data mutation, merge or deployment is part of this candidate. Preserve the user's positive live fluency result without treating it as verification of newly edited code.

## Module audit / evidence boundaries

| Module | Existing capability | Evidence in this candidate | Remaining gate |
|---|---|---|---|
| Socios / registration / edit | Authorized lookup, member-form ports, registered member create/update | Mounted DNI, name, date, phone, email correction, manual-edit preservation; no auto-save | Live ASR and final save with required human documents |
| Member history / renewals | Registered reads and renewal command | General synthetic authorization/persistence regression | Live authorized workflow |
| Products / categories | Catalog lookup, form ports, registered create/update | Gateway decimal/destination normalization, existing unit/security suite | Live semantic choices and product save |
| Almacén / Dispensario / stock | Location reads, existing stock draft and manual flows | Signed-decimal gateway normalization and negative validation | Per-location writes must retain current manual contracts; not blanket enabled |
| Orders | Existing route and manual protected order flow | Existing full regression suite; no new order execution implemented | Entire voice checkout/fulfilment is not established by a navigation receipt |
| Caja / open-close / daily-period reports | Registered cash commands, scoped historical/day/period reads | One seven-day read, historical opener, malformed-read recovery, no browser navigation | Live provider spoken response and current pilot authorization |
| Monedero | Existing enabled-club reads / registered configure and top-up operations | Existing isolated accounting/authorization suite | Actual pilot enablement and explicit payment evidence; no new economic logic |
| Fees / discounts | Registered commands and existing form flows | Existing synthetic suite | Individual live-provider acceptance |
| Collaborators / settings / access | Registered permission-bound tools | Existing authorization suite; no privilege changes | External invites/devices/human setup remain existing manual flows |
| Genetics | Bounded sourced information tool | Existing fixture-based lookup tests | Current source availability and live spoken response |

Local candidate results: **656/656** suite tests, TypeScript, Node build, Cloudflare build/dry-run, browser drafts on Samsung Chromium and iPhone WebKit passed. The 31-turn gateway recovery test passed with `--gervis --close-retry` (same gateway, accelerated inter-turn delays). The exact `--gervis` command is separately run with natural long gaps; its result must be recorded independently. No local Deepgram API credential or Supabase server credential is available; neither was created or retrieved. Device audibility and provider reasoning have not been measured here.
