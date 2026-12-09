# Testing

- Frontend: `npx vitest run` (jsdom, Supabase client mocked).
- DB: run files in `supabase/tests/` in the Supabase SQL editor; they roll back.

## rejoin-next-cycle
Frontend `src/components/dashboard/rejoin.test.tsx`: AC1, AC2 (page + all matching, single toggle), AC3/4/5 dialog result, AC5 row menu, AC6 prev receipt, AC7 clear on filter change, edge: RPC failure, >1000-row paging.

DB `supabase/tests/test_rejoin_orders.sql`: AC3 consecutive receipts + clean copy + 12 Empty months + old row unchanged, AC4 skip by phone, AC6 previous link, edges: already_current, not_found, second rejoin skipped. **Not yet run** (needs migration applied; no local DB by decision).

Not covered: AC8 concurrency (advisory lock) — no local DB.

Results (2026-11-10):
- Frontend: 10/10 passed. No failures found.
- Typecheck: no new errors (2 pre-existing, unrelated: `OrderFilters.tsx` VerifiedFilter, `migrate-sheets.ts`). Fixed pre-existing missing `advance_payment_verification` RPC type.
- ESLint on changed files: clean.
- DB test: pending migration apply.

## fix(dashboard-layout)
- Full suite 22/22. Layout verified manually by user on localhost (archived + active cycle), 2026-11-10.

## invoice-refresh (2026-12-09)
- `src/lib/invoiceRefresh.test.ts`: AC1 same path + one send each, in order; AC2 done/no-invoice skipped; AC3 failure continues, not marked done; AC4 foreign/other-order link → `<id>/invoice.pdf` saved before send; AC5 bad phone = skipped + done; progress; security (path traversal, other folder, non-PDF, bad encoding); resume store (corrupt data).
- `RefreshInvoices.test.tsx`: confirm shows pending count, Cancel sends nothing, Confirm runs + lists failures + busy flag, Send disabled when all done.
- Regression: `paymentWebhook.test.ts` (verify flow) unchanged and passing. Full suite 49/49; build OK; eslint clean on changed files.
- Not run: the real button against production (sends WhatsApp to customers) — user runs it.

## passbook-invoice: join month (2026-12-08)
- 7 new tests (AC1 Dec joiner starts Dec/01, AC1 Sep joiner = Sep/01 + Oct/02 only, AC2 Oct only auto-PAID, AC3 balance 0, AC4 counts vs heading, guard for imported orders, edges: cycle start/bad date/10-month past end). Follow-up (type ignored, ends Oct): replaced the old "10-month = 10 rows" test with the client rule (10 Month joined Nov = 12 rows; joined Jan = 10 rows + 10-MONTH title), added the client's Feb→Oct example, updated Dec-joiner heading to 11-MONTH and the 10 Month Sep joiner to 2 months (spec change, not weakened). Final rule (duration-driven): join-date tests rewritten to set the duration (spec change), added clamp edges, join date ignored, form 1–12 validation. Every duration 1–12 checked in one test. Full suite 37/37; eslint clean; tsc clean on changed files.
- Visual: December- and February-joiner samples rendered in headless Chrome, checked.

## fix(whatsapp) clean params (2026-12-01)
- `clean()` self-check 5/5 (newline, tabs, 4+ spaces, empty, number). Root cause inferred from Meta #132018 docs; WASI API does not expose sent params, so not confirmed per customer.

## passbook-invoice: remove Current Due (2026-11-11)
- Dropped `currentDue` assertions (field removed per client); HTML test asserts "CURRENT DUE" absent. Full suite 26/26.

## passbook-invoice: October bonus (2026-11-11)
- New test for the rule (Oct PAID, all 12 paid → balance 0, real Oct payment not double-counted). Updated 3 existing expectations whose totals now include October (spec change, not weakened).
- Full suite 26/26.

## fix(whatsapp) KWIC → WASI
Live API tests to own number only (no customer data), 2026-11-10:
- `GET /api/v1/templates` + `/account`: key valid, connected, quality GREEN, both templates approved.
- `payment_receipt_link` and `payment_reminder` sends: 201 → status **delivered**.
- Unknown template: 404 `{error:{code,message}}` — shape the function parses.
- Not run: the edge functions themselves after deploy (no Deno locally) — verify via Test panel `{"test_phone": "..."}` + one real payment verify.

## passbook-invoice
`src/lib/passbook.test.ts`: AC1 layout text, AC2 rows/statuses/10-month, AC3 totals, AC4 advance, AC5 phone + no mojibake, edges (no payments, status casing, cash ref, unknown Diwali year), security (HTML escaping).

Results (2026-11-10):
- 11/11 passed. Full suite 22/22 (rejoin regression clean).
- Visual: sample rendered in headless Chrome and compared to client PDF. Found + fixed: logo black square as watermark, header lines wrapping (switched to Arial as in the PDF).
- Not verified: real in-app PDF (html2canvas) on a live payment verify — needs a logged-in session.
