import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RefreshInvoices } from './RefreshInvoices';

const lib = vi.hoisted(() => ({
  fetchInvoicedOrders: vi.fn(),
  refreshInvoices: vi.fn(),
  liveDeps: vi.fn(async () => ({})),
  loadDone: vi.fn(() => new Set<string>()),
  saveDone: vi.fn(),
}));
vi.mock('@/lib/invoiceRefresh', () => lib);
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));

const orders = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];

beforeEach(() => {
  Object.values(lib).forEach(f => f.mockClear());
  lib.fetchInvoicedOrders.mockResolvedValue(orders);
  lib.loadDone.mockReturnValue(new Set(['a']));
});

describe('Refresh invoices (Settings)', () => {
  it('asks for confirmation with the pending count before sending anything', async () => {
    render(<RefreshInvoices />);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh & resend all invoices' }));
    expect(await screen.findByText('Re-send 2 invoices on WhatsApp?')).toBeTruthy();
    expect(screen.getByText(/1 already done are skipped/)).toBeTruthy();
    expect(lib.refreshInvoices).not.toHaveBeenCalled();
  });

  it('Cancel sends nothing', async () => {
    render(<RefreshInvoices />);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh & resend all invoices' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(/Re-send/)).toBeNull());
    expect(lib.refreshInvoices).not.toHaveBeenCalled();
  });

  it('Confirm runs the refresh and shows failures with their reason', async () => {
    lib.refreshInvoices.mockResolvedValue({ sent: 1, skipped: [], failed: [{ receipt_no: '7', name: 'C', reason: 'wasi 502' }] });
    const busy = vi.fn();
    render(<RefreshInvoices onBusyChange={busy} />);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh & resend all invoices' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Send 2' }));
    expect(await screen.findByText('Failed #7 C: wasi 502')).toBeTruthy();
    expect(lib.refreshInvoices).toHaveBeenCalledWith(orders, {}, expect.objectContaining({ save: lib.saveDone }));
    expect(busy).toHaveBeenCalledWith(true);
    expect(busy).toHaveBeenLastCalledWith(false);
  });

  it('Send is disabled when everything is already done', async () => {
    lib.loadDone.mockReturnValue(new Set(['a', 'b', 'c']));
    render(<RefreshInvoices />);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh & resend all invoices' }));
    expect((await screen.findByRole('button', { name: 'Send 0' })).hasAttribute('disabled')).toBe(true);
  });
});
