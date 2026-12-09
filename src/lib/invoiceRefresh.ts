/**
 * Rebuild every current-cycle invoice with today's rules and re-send it on WhatsApp
 * (client request 2026-12-09: old invoices ran Nov–Aug with no October).
 *
 * Sequential on purpose: one PDF render at a time in the browser, and WASI gets a steady trickle.
 * Order ids that finished are kept in localStorage, so a re-run after an interruption never
 * messages the same customer twice; failures are retried on the next run.
 */
import type { Order } from '@/types/order';
import type { PassbookData } from './passbook';
import type { SendResult } from './paymentWebhook';

const DONE_KEY = 'a1:invoice-refresh:2026-12-09';

export interface RefreshDeps {
  passbook(order: Order): Promise<PassbookData>;
  pdf(data: PassbookData): Promise<Blob>;
  upload(path: string, pdf: Blob): Promise<string>;
  saveUrl(orderId: string, url: string): Promise<void>;
  send(orderId: string, url: string): Promise<SendResult>;
}

export interface RefreshProblem { receipt_no: string; name: string; reason: string }
export interface RefreshResult { sent: number; skipped: RefreshProblem[]; failed: RefreshProblem[] }

/** The order's existing storage path, only if its URL is our bucket and that order's own folder. */
export function invoicePath(order: Pick<Order, 'id' | 'invoice_url'>): string | null {
  const raw = order.invoice_url?.split('/object/public/receipts/')[1]?.split(/[?#]/)[0];
  if (!raw) return null;
  let path: string;
  try { path = decodeURIComponent(raw); } catch { return null; }
  return path.startsWith(`${order.id}/`) && path.endsWith('.pdf') && !path.includes('..') ? path : null;
}

export async function refreshInvoices(
  orders: Order[],
  deps: RefreshDeps,
  opts: { done: Set<string>; save?: (done: Set<string>) => void; onProgress?: (index: number, total: number, order?: Order) => void },
): Promise<RefreshResult> {
  const result: RefreshResult = { sent: 0, skipped: [], failed: [] };
  const todo = orders.filter(o => o.invoice_url && !opts.done.has(o.id));

  for (const [i, order] of todo.entries()) {
    opts.onProgress?.(i, todo.length, order);
    const who = { receipt_no: String(order.receipt_no), name: order.name };
    try {
      const existing = invoicePath(order);
      const url = await deps.upload(existing ?? `${order.id}/invoice.pdf`, await deps.pdf(await deps.passbook(order)));
      if (!existing) await deps.saveUrl(order.id, url);
      const r = await deps.send(order.id, url);
      if (r.status === 'failed') throw new Error(r.reason);
      if (r.status === 'skipped') result.skipped.push({ ...who, reason: r.reason });
      else result.sent++;
      opts.done.add(order.id);
      opts.save?.(opts.done);
    } catch (e) {
      result.failed.push({ ...who, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  opts.onProgress?.(todo.length, todo.length);
  return result;
}

export function loadDone(): Set<string> {
  try {
    const ids = JSON.parse(localStorage.getItem(DONE_KEY) ?? '[]');
    return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export const saveDone = (done: Set<string>) => localStorage.setItem(DONE_KEY, JSON.stringify([...done]));

/** Real dependencies; loaded on demand (the PDF stack is a large chunk). */
export async function liveDeps(): Promise<RefreshDeps> {
  const [{ supabase }, { loadPassbook, sendReceipt }, { generateReceiptPdf, uploadReceiptAt }] = await Promise.all([
    import('@/integrations/supabase/client'), import('./paymentWebhook'), import('./receiptPdf'),
  ]);
  return {
    passbook: order => loadPassbook(order, order.id),
    pdf: generateReceiptPdf,
    upload: uploadReceiptAt,
    saveUrl: async (id, url) => {
      const { error } = await supabase.from('orders').update({ invoice_url: url }).eq('id', id);
      if (error) throw new Error(`could not save invoice link: ${error.message}`);
    },
    send: (id, url) => sendReceipt(id, [], url),
  };
}

/** Orders of the cycle starting Nov 1 of `cycleYear` that have been sent an invoice. */
export async function fetchInvoicedOrders(cycleYear: number): Promise<Order[]> {
  const { supabase } = await import('@/integrations/supabase/client');
  const { data, error } = await supabase
    .from('orders').select('*')
    .gte('created_at', new Date(cycleYear, 10, 1).toISOString())
    .lt('created_at', new Date(cycleYear + 1, 10, 1).toISOString())
    .not('invoice_url', 'is', null)
    .order('receipt_no');
  if (error) throw new Error(`could not load orders: ${error.message}`);
  return (data ?? []) as Order[];
}
