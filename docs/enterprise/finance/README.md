# Admin / Finance — first enterprise session, 5 December 2026

Base: `release/jarvis-pilot-safe-20261126` at `b8db6eb`. Branch: `enterprise/admin-finance-20261205`.

## Demonstrated defect and change

The existing Finanzas page retained suppliers, expenses and purchases while reloading. Its Contabilidad tab calculated a displayed `0,00 €` before a successful first read, retained old totals after a read failure, and did not suppress a late response from an earlier user/club or refresh.

The page now owns one explicitly scoped read snapshot keyed to authenticated user and club. A later request or cleanup invalidates previous results. The synchronous render guard hides the previous scope before effects run. Loading and failed reads have no usable rows; totals appear only after a successful read. A failed read has an explicit retry action and cannot be mistaken for an empty successful ledger. A successful empty result can still correctly show zero.

No accounting formulas, persisted financial records, RLS, RPCs, payment flows, mutation request IDs or backend schemas were changed. Auth and query `club_id` filters are preserved. No production service was queried by the tests.

## Tests actually run

- Four pure state/coordinator tests: identity+club scoping, A→B late response, read failure versus zero/empty, stale error and cleanup. PASS.
- Real Finanzas React route rendered in Chromium with Samsung viewport and WebKit with iPhone viewport, using explicit synthetic auth, query and shell ports. PASS in both browsers. It verifies loading has no zero summary, B totals survive A's late response, A rows never appear in B, identity change plus failure clears B rows/totals, and retry recovers. No mutations are available in the synthetic data adapter.
- Before-change reproduction: the same component harness bundled the original route from `git show HEAD:...` into a temporary file. It failed on the assertion that a pending read must not render `0,00`.
- TypeScript: PASS.
- `browser-results.json` and the two PNG files are component-harness evidence. They are **not** screenshots of the full premium application, proof of live Supabase/RLS, physical phone results or design approval. The production shell and CSS were intentionally not used by this isolated read-state test.

Reproduce:

```sh
node --test --experimental-test-isolation=none tests/enterprise-finance-read-state.test.ts
node --test tests/enterprise-finance.test.browser.mjs
npm run typecheck
```

The browser test is intentionally a separate explicit command, outside the default `tests/*.test.mjs` unit-test glob. Install the project's pinned Chromium/WebKit browsers before running it. `TEST_WEBKIT_EXECUTABLE_PATH` can select an existing compatible WebKit installation.

## Independent QA follow-up: stale refresh closure

Independent AI/QA review found that an old async mutation completion could retain `reload()` from club A and invoke it after the active scope changed to B. The publish guard correctly hid A, but the coordinator's new A request could invalidate B and leave it loading. An initial active-scope check now rejects that obsolete closure **before** it can create a read generation.

The component browser test retains the actual old `finance.page.refresh` port, starts B's suspended read, then invokes A's old port. Before the fix it fails (`6 !== 3` A requests); afterward it asserts no new A request is issued, B completes, and A's older response remains hidden. Both Chromium and WebKit pass. This uses synthetic auth/data and does not execute a financial mutation.

## Audited gaps, not completed features

- Finanzas has no administrative CSV/PDF export or official ledger export; the page itself labels reconciliation/exports as future work. A follow-up should define authorized fields, period, cancellation handling, CSV formula-injection protection, truncation/pagination and privacy before implementation.
- Existing queries are limited to 500 records per table. This change does not turn the displayed module summary into a full all-history balance. Scope/pagination must be explicit in the future report/export contract.
- Existing expense/purchase mutation retry IDs and lost-response handling require a separate change with backend uniqueness/read-back tests. This patch deliberately does not alter financial writes.
- Full accounting certification, cross-club server authorization and production backup/restore remain independent acceptance gates; a component read-state test cannot certify them.
