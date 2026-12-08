import type { Order } from '@/types/order';

export interface PassbookPayment {
  month_name: string;
  payment_status: string | null;
  payment_date: string | null;
}

export type InstallmentStatus = 'PAID' | 'PAID [OK]' | 'PAY DUE' | 'UPCOMING';

export interface PassbookRow {
  inst: string;          // "01"
  dueMonth: string;      // "Month 1 (Nov 2026)"
  dueDate: string;       // "10-Nov-2026"
  amount: number;
  paidOn: string | null; // "08-Nov-2026 (UPI)"
  status: InstallmentStatus;
}

export interface PassbookData {
  invoiceNo: string;
  name: string;
  phone: string;
  address: string;
  months: number;        // installments on this invoice: join month → October (12 for a November joiner)
  monthly: number;
  planValue: number;
  rows: PassbookRow[];
  paidCount: number;
  paidAmount: number;
  remaining: number;
  diwali: { year: number; day: number; month: string; weekday: string } | null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Diwali by Gregorian year. Add the next year's date here before each new cycle starts.
const DIWALI: Record<number, string> = {
  2027: '2027-10-29',
};

const UPI_APPS = ['gpay', 'google pay', 'phone pay', 'phonepe', 'paytm', 'upi'];

const fmtDate = (d: Date) => `${String(d.getDate()).padStart(2, '0')}-${MONTHS[d.getMonth()]}-${d.getFullYear()}`;

export const formatRs = (n: number) =>
  `Rs. ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const formatPhone = (raw: string | null | undefined) => {
  const digits = (raw ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
  return digits.length === 10 ? `+91 ${digits.slice(0, 5)} ${digits.slice(5)}` : (raw ?? '').trim();
};

const paymentRef = (mode: string | null | undefined) => {
  const m = (mode ?? '').trim();
  if (!m) return 'UPI';
  return UPI_APPS.includes(m.toLowerCase()) ? 'UPI' : m.replace(/\b\w/g, c => c.toUpperCase());
};

/** Cycle start year: an order created Nov–Dec starts that year's cycle, Jan–Oct the previous year's. */
const cycleStartYear = (createdAt: string, fallback: Date) => {
  const d = createdAt ? new Date(createdAt) : fallback;
  const valid = isNaN(d.getTime()) ? fallback : d;
  return valid.getMonth() >= 10 ? valid.getFullYear() : valid.getFullYear() - 1;
};

/** Cycle position (Nov = 0 … Oct = 11) of a month name, or -1. */
const cyclePos = (monthName: string) => {
  const m = FULL_MONTHS.findIndex(f => f.toLowerCase() === monthName.trim().toLowerCase());
  return m < 0 ? -1 : (m + 2) % 12;
};

const isCompleted = (p?: PassbookPayment) => (p?.payment_status ?? '').trim().toLowerCase() === 'completed';

/**
 * First installment on the invoice: the month the customer joined (created_at), so a December
 * joiner is not shown November. Never later than their earliest real payment: imported orders
 * carry the import date as created_at, and must not lose months they actually paid.
 */
const firstInstallment = (createdAt: string, startYear: number, payments: PassbookPayment[]) => {
  const d = createdAt ? new Date(createdAt) : null;
  if (!d || isNaN(d.getTime())) return 0;
  const joined = d.getFullYear() * 12 + d.getMonth() - (startYear * 12 + 10);
  if (joined <= 0 || joined > 11) return 0; // on/before cycle start (or outside it): full cycle
  const firstPaid = Math.min(...payments.filter(isCompleted).map(p => cyclePos(p.month_name)).filter(i => i >= 0));
  return Math.min(joined, firstPaid);
};

export function buildPassbook(order: Order, payments: PassbookPayment[], today: Date = new Date()): PassbookData {
  // Monthly amount; if missing, fall back to the stored value over the term written in the type.
  const monthly = Number(order.scheme) || (Number(order.value) || 0) / (parseInt(order.type, 10) || 12);
  const startYear = cycleStartYear(order.created_at, today);
  const nowKey = today.getFullYear() * 12 + today.getMonth();
  // Client rule (2026-12-08): every scheme runs from the join month to October; the type label does not fix its length.
  const first = firstInstallment(order.created_at, startYear, payments);
  const months = 12 - first;
  const planValue = monthly * months;

  const byMonth = new Map(payments.map(p => [p.month_name.trim().toLowerCase(), p]));

  let paidSeen = 0;
  const rows: PassbookRow[] = Array.from({ length: months }, (_, i) => {
    const due = new Date(startYear, 10 + first + i, 10);
    const p = byMonth.get(FULL_MONTHS[due.getMonth()].toLowerCase());
    const paid = isCompleted(p);
    // Client rule (2026-11-11): October is A1's Diwali bonus month — always paid, counted in totals.
    const bonus = due.getMonth() === 9;

    let status: InstallmentStatus;
    let paidOn: string | null = null;
    if (paid || bonus) {
      status = paidSeen === 0 ? 'PAID' : 'PAID [OK]';
      paidSeen++;
      const when = p?.payment_date ? new Date(p.payment_date) : null;
      paidOn = bonus ? 'Diwali Offer'
        : `${when && !isNaN(when.getTime()) ? fmtDate(when) : '—'} (${paymentRef(order.payment_mode)})`;
    } else {
      status = due.getFullYear() * 12 + due.getMonth() <= nowKey ? 'PAY DUE' : 'UPCOMING';
    }

    return {
      inst: String(i + 1).padStart(2, '0'),
      dueMonth: `Month ${i + 1} (${MONTHS[due.getMonth()]} ${due.getFullYear()})`,
      dueDate: fmtDate(due),
      amount: monthly,
      paidOn,
      status,
    };
  });

  const paidCount = rows.filter(r => r.status.startsWith('PAID')).length;
  const paidAmount = paidCount * monthly;
  const diwaliIso = DIWALI[startYear + 1];
  const diwaliDate = diwaliIso ? new Date(`${diwaliIso}T00:00:00`) : null;

  const secondary = order.secondary_number?.trim() ? formatPhone(order.secondary_number) : '';

  return {
    invoiceNo: `A1SC-${order.receipt_no}`,
    name: order.name,
    phone: [formatPhone(order.number), secondary].filter(Boolean).join(' / '),
    address: order.customer_address ?? '',
    months,
    monthly,
    planValue,
    rows,
    paidCount,
    paidAmount,
    remaining: Math.max(planValue - paidAmount, 0),
    diwali: diwaliDate && {
      year: diwaliDate.getFullYear(),
      day: diwaliDate.getDate(),
      month: FULL_MONTHS[diwaliDate.getMonth()],
      weekday: diwaliDate.toLocaleDateString('en-US', { weekday: 'long' }),
    },
  };
}
