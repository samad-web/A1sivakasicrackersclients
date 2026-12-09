# Feature: Refresh & resend all invoices (2026-12-09)

## Purpose
Invoices sent before the duration rule went live (2026-12-09 12:17 IST) run Nov–Aug with no October. User decision: rebuild every current-cycle invoice with the new rule and re-send it on WhatsApp.

## Architecture
- `src/lib/invoiceRefresh.ts`: `refreshInvoices(orders, deps, { done, onProgress })`. Sequential, one order at a time: load payments → `buildPassbook` → PDF → upload to the **same storage path** as the order's current `invoice_url` (upsert, so the old link shows the new PDF) → `receipt-send` (template `payment_receipt_link`).
- Path: taken from `invoice_url` after `/object/public/receipts/`; must start with `<order.id>/` and end `.pdf`. Otherwise (old/foreign URL) → `<order.id>/invoice.pdf` and `orders.invoice_url` updated.
- `paymentWebhook.ts`: `loadPassbook` and `sendReceipt` (no toasts) exported and reused; verify flow unchanged.
- UI: Settings → "Invoices" (admins only) → confirm dialog with count → progress bar → result (sent / skipped / failed list).
- Resume: successful + skipped order ids saved in `localStorage` (`a1:invoice-refresh:2026-12-09`); a re-run skips them, so an interrupted run never double-sends. Failed ones are retried on re-run.

## Impact map
- `orders`: read (active cycle, `invoice_url` not null); `invoice_url` written only for foreign URLs.
- `monthly_payments`: read only.
- Storage `receipts`: PDFs overwritten at same path (existing behaviour on verify).
- Edge function `receipt-send`: unchanged; admin-only server-side.
- WASI: ~1 message per customer with an invoice.
- Verify-payment flow (`useOrders` → `notifyPaymentVerified`): refactor only; same behaviour.

## Edge cases
- Order without invoice: skipped (never sent one; next verify sends a correct one).
- Unusable phone (`skipped` from function): counted as skipped, not retried.
- Send/upload failure: listed with reason, run continues, not marked done.
- Tab closed mid-run: browser warns while running; re-run resumes.
- Non-admin: section hidden; function returns 403 anyway.
- Archived cycles: not touched.

## Acceptance criteria
1. Each order with an invoice gets a PDF uploaded at its existing path, then one receipt-send call with that URL.
2. Orders already done (localStorage) are not processed again.
3. One failure does not stop the run; it is reported and not marked done.
4. Foreign/other-order invoice URL → upload to `<id>/invoice.pdf` and `invoice_url` updated.
5. Skipped phone → marked done, reported as skipped.
