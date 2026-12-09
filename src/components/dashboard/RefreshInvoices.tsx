import { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import type { Order } from '@/types/order';
import { getCurrentCycleYear } from '@/utils/cycle';
import {
  fetchInvoicedOrders, liveDeps, loadDone, refreshInvoices, saveDone, type RefreshResult,
} from '@/lib/invoiceRefresh';

/** Settings section: rebuild every current-cycle invoice and re-send it on WhatsApp. */
export function RefreshInvoices({ onBusyChange }: { onBusyChange?: (busy: boolean) => void }) {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ index: 0, total: 0, name: '' });
  const [result, setResult] = useState<RefreshResult | null>(null);

  useEffect(() => { onBusyChange?.(running); }, [running, onBusyChange]);

  // Closing the tab mid-run stops it; warn first. A re-run resumes where it stopped.
  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [running]);

  const done = loadDone();
  const pending = orders?.filter(o => !done.has(o.id)) ?? [];

  const prepare = async () => {
    setLoading(true);
    setResult(null);
    try {
      setOrders(await fetchInvoicedOrders(getCurrentCycleYear()));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not load orders');
    } finally {
      setLoading(false);
    }
  };

  const run = async () => {
    if (!orders) return;
    setRunning(true);
    try {
      const res = await refreshInvoices(orders, await liveDeps(), {
        done: loadDone(),
        save: saveDone,
        onProgress: (index, total, order) => setProgress({ index, total, name: order?.name ?? '' }),
      });
      setResult(res);
      (res.failed.length ? toast.warning : toast.success)(
        `Invoices re-sent: ${res.sent}. Skipped: ${res.skipped.length}. Failed: ${res.failed.length}.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Refresh failed');
    } finally {
      setRunning(false);
      setOrders(null);
    }
  };

  return (
    <div className="p-4 rounded-lg border">
      <h4 className="text-sm font-medium mb-2 flex items-center gap-2">
        <FileText className="h-4 w-4" aria-hidden="true" />
        Invoices
      </h4>
      <p className="text-xs text-muted-foreground mb-4">
        Rebuild every current-cycle invoice with the latest format (ends in October) and send it again on WhatsApp.
      </p>

      {running ? (
        <div className="space-y-2" role="status" aria-live="polite">
          <Progress value={progress.total ? (progress.index / progress.total) * 100 : 0} aria-label="Invoice refresh progress" />
          <p className="text-xs text-muted-foreground">
            {progress.index} of {progress.total} done{progress.name ? ` · now: ${progress.name}` : ''}. Keep this tab open.
          </p>
        </div>
      ) : (
        <Button variant="outline" className="w-full" onClick={prepare} disabled={loading}>
          {loading ? 'Loading…' : 'Refresh & resend all invoices'}
        </Button>
      )}

      {result && (
        <div className="mt-3 text-xs space-y-1" role="status">
          <p>Sent: {result.sent} · Skipped: {result.skipped.length} · Failed: {result.failed.length}</p>
          {[...result.failed.map(p => ({ ...p, kind: 'Failed' })), ...result.skipped.map(p => ({ ...p, kind: 'Skipped' }))]
            .map(p => (
              <p key={`${p.kind}-${p.receipt_no}`} className={p.kind === 'Failed' ? 'text-destructive' : 'text-muted-foreground'}>
                {p.kind} #{p.receipt_no} {p.name}: {p.reason}
              </p>
            ))}
          {result.failed.length > 0 && <p className="text-muted-foreground">Run it again to retry only the failed ones.</p>}
        </div>
      )}

      <AlertDialog open={orders !== null && !running} onOpenChange={o => { if (!o) setOrders(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Re-send {pending.length} invoices on WhatsApp?</AlertDialogTitle>
            <AlertDialogDescription>
              {pending.length === 0
                ? 'Every invoiced customer in this cycle has already been refreshed from this browser.'
                : `${pending.length} customers will get their corrected invoice on WhatsApp.`}
              {orders && orders.length > pending.length && ` ${orders.length - pending.length} already done are skipped.`}
              {' '}This takes about {Math.max(1, Math.ceil(pending.length * 2 / 60))} min; keep this tab open.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={run} disabled={pending.length === 0}>Send {pending.length}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
