import { describe, it, expect, vi } from 'vitest';
import { invoicePath, refreshInvoices, loadDone, saveDone, type RefreshDeps } from './invoiceRefresh';
import type { Order } from '@/types/order';
import type { PassbookData } from './passbook';

const BASE = 'https://x.supabase.co/storage/v1/object/public/receipts/';
const order = (id: string, invoice_url: string | null, extra: Partial<Order> = {}) =>
  ({ id, receipt_no: id.toUpperCase(), name: `Cust ${id}`, invoice_url, ...extra }) as Order;

const deps = (over: Partial<RefreshDeps> = {}) => {
  const calls: string[] = [];
  const d: RefreshDeps = {
    passbook: vi.fn(async (o: Order) => { calls.push(`passbook:${o.id}`); return {} as PassbookData; }),
    pdf: vi.fn(async () => new Blob(['pdf'])),
    upload: vi.fn(async (path: string) => { calls.push(`upload:${path}`); return BASE + path; }),
    saveUrl: vi.fn(async (id: string, url: string) => { calls.push(`save:${id}:${url}`); }),
    send: vi.fn(async (id: string, url: string) => { calls.push(`send:${id}:${url}`); return { status: 'sent' as const }; }),
    ...over,
  };
  return { d, calls };
};

describe('Refresh & resend invoices', () => {
  it('AC1: each invoiced order is re-uploaded at its existing path, then sent once with that link, in order', async () => {
    const { d, calls } = deps();
    const res = await refreshInvoices([order('a', `${BASE}a/january.pdf`), order('b', `${BASE}b/december.pdf`)], d, { done: new Set() });
    expect(calls).toEqual([
      'passbook:a', 'upload:a/january.pdf', `send:a:${BASE}a/january.pdf`,
      'passbook:b', 'upload:b/december.pdf', `send:b:${BASE}b/december.pdf`,
    ]);
    expect(d.saveUrl).not.toHaveBeenCalled();
    expect(res).toEqual({ sent: 2, skipped: [], failed: [] });
  });

  it('AC2: orders already done are not processed again; orders without an invoice are ignored', async () => {
    const { d } = deps();
    const done = new Set(['a']);
    const res = await refreshInvoices([order('a', `${BASE}a/x.pdf`), order('b', null), order('c', `${BASE}c/x.pdf`)], d, { done });
    expect(d.send).toHaveBeenCalledTimes(1);
    expect(d.send).toHaveBeenCalledWith('c', `${BASE}c/x.pdf`);
    expect(res.sent).toBe(1);
    expect([...done]).toEqual(['a', 'c']);
  });

  it('AC3: a failure is reported, does not stop the run, and is not marked done (retried next run)', async () => {
    const { d } = deps({
      upload: vi.fn(async (path: string) => { if (path.startsWith('a/')) throw new Error('receipt upload failed: 403'); return BASE + path; }),
      send: vi.fn(async (id: string) => id === 'b' ? { status: 'failed' as const, reason: 'wasi 502: bad gateway' } : { status: 'sent' as const }),
    });
    const done = new Set<string>();
    const save = vi.fn();
    const res = await refreshInvoices([order('a', `${BASE}a/x.pdf`), order('b', `${BASE}b/x.pdf`), order('c', `${BASE}c/x.pdf`)], d, { done, save });
    expect(res.failed).toEqual([
      { receipt_no: 'A', name: 'Cust a', reason: 'receipt upload failed: 403' },
      { receipt_no: 'B', name: 'Cust b', reason: 'wasi 502: bad gateway' },
    ]);
    expect(res.sent).toBe(1);
    expect([...done]).toEqual(['c']);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('AC4: a foreign or other-order link is replaced by <id>/invoice.pdf and saved on the order', async () => {
    const { d, calls } = deps();
    await refreshInvoices([order('a', 'https://n8n.example.com/receipt/123.pdf'), order('b', `${BASE}a/january.pdf`)], d, { done: new Set() });
    expect(calls).toContain('upload:a/invoice.pdf');
    expect(calls).toContain(`save:a:${BASE}a/invoice.pdf`);
    expect(calls).toContain('upload:b/invoice.pdf');
    expect(calls.indexOf(`save:b:${BASE}b/invoice.pdf`)).toBeLessThan(calls.indexOf(`send:b:${BASE}b/invoice.pdf`));
  });

  it('AC5: an unusable phone is reported as skipped and marked done', async () => {
    const { d } = deps({ send: vi.fn(async () => ({ status: 'skipped' as const, reason: 'unusable phone number "123"' })) });
    const done = new Set<string>();
    const res = await refreshInvoices([order('a', `${BASE}a/x.pdf`)], d, { done });
    expect(res).toEqual({ sent: 0, skipped: [{ receipt_no: 'A', name: 'Cust a', reason: 'unusable phone number "123"' }], failed: [] });
    expect(done.has('a')).toBe(true);
  });

  it('Progress is reported per order and once at the end', async () => {
    const { d } = deps();
    const seen: string[] = [];
    await refreshInvoices([order('a', `${BASE}a/x.pdf`), order('b', `${BASE}b/x.pdf`)], d,
      { done: new Set(), onProgress: (i, t, o) => seen.push(`${i}/${t}${o ? ':' + o.id : ''}`) });
    expect(seen).toEqual(['0/2:a', '1/2:b', '2/2']);
  });

  it('Security: invoicePath rejects other folders, traversal, non-PDF and bad encoding', () => {
    expect(invoicePath({ id: 'a', invoice_url: `${BASE}a/january.pdf?t=1` })).toBe('a/january.pdf');
    expect(invoicePath({ id: 'a', invoice_url: `${BASE}a/jan%20uary.pdf` })).toBe('a/jan uary.pdf');
    for (const url of [`${BASE}b/january.pdf`, `${BASE}a/../b/x.pdf`, `${BASE}a/%2e%2e/b/x.pdf`, `${BASE}a/x.html`, `${BASE}a/%E0%A4%A.pdf`, null, ''])
      expect(invoicePath({ id: 'a', invoice_url: url })).toBeNull();
  });

  it('Resume store survives reloads and ignores corrupt data', () => {
    saveDone(new Set(['a', 'b']));
    expect([...loadDone()]).toEqual(['a', 'b']);
    localStorage.setItem('a1:invoice-refresh:2026-12-09', '{not json');
    expect(loadDone().size).toBe(0);
    localStorage.setItem('a1:invoice-refresh:2026-12-09', '[1,"c",null]');
    expect([...loadDone()]).toEqual(['c']);
    localStorage.removeItem('a1:invoice-refresh:2026-12-09');
  });
});
