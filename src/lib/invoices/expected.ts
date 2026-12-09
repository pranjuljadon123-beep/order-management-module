import { formatUsd } from '@/lib/procurement/savings';

/**
 * What an invoice should have come to, and what that figure was checked
 * against. The Invoices list, Messages and the Copilot all read this, so an
 * overcharge is the same number wherever it is shown.
 */
export type InvoiceChargeType = 'freight' | 'detention' | 'demurrage';

export interface InvoiceLine {
  /** Reference the invoice quotes; an RFQ number links it to an award. */
  gid: string;
  invoiceAmount: number;
  expectedAmount?: number;
  chargeType?: InvoiceChargeType;
  /** Containers billed on a freight line. Defaults to the awarded quantity. */
  quantity?: number;
  /** Detention or demurrage: days the container was held, and the daily rate. */
  daysHeld?: number;
  dailyRate?: number;
  rateCardNumber?: string;
}

export interface AwardRef {
  rfqNumber: string;
  awardedRate: number;
  allocatedQuantity: number;
  /** Free days at destination on the winning quote. */
  freeDays: number | null;
}

export interface RateCardRef {
  number: string;
  totalRate: number;
}

const same = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** "RFQ-2026-118" becomes "RFQ-118": the year adds nothing on a narrow column. */
export function shortRef(ref: string): string {
  return String(ref ?? '').replace(/^([A-Za-z]+)-\d{4}-/, '$1-');
}

export function expectedAmountFor(
  invoice: InvoiceLine,
  awards: AwardRef[],
  rateCards: RateCardRef[] = [],
): { expected: number; basis: string } {
  const award = awards.find((a) => same(a.rfqNumber, invoice.gid));
  if (award) {
    const ref = shortRef(award.rfqNumber);
    if (invoice.chargeType === 'detention' || invoice.chargeType === 'demurrage') {
      const freeDays = award.freeDays ?? 0;
      const chargeable = Math.max(0, (invoice.daysHeld ?? 0) - freeDays);
      return { expected: chargeable * (invoice.dailyRate ?? 0), basis: `Award ${ref} · ${freeDays} free days` };
    }
    const qty = invoice.quantity ?? award.allocatedQuantity;
    return { expected: award.awardedRate * qty, basis: `Award ${ref} · ${formatUsd(award.awardedRate)} × ${qty}` };
  }
  const card = rateCards.find((c) => same(c.number, invoice.rateCardNumber) || same(c.number, invoice.gid));
  if (card) {
    return { expected: card.totalRate * (invoice.quantity ?? 1), basis: `Rate card ${shortRef(card.number)}` };
  }
  return { expected: invoice.expectedAmount ?? invoice.invoiceAmount, basis: 'Tariff on file' };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Awards as the invoice check needs them, joined to their RFQ number and winning quote. */
export function awardRefs(awards: any[], rfqs: any[], quotes: any[]): AwardRef[] {
  return awards.flatMap((a) => {
    if (a.status === 'terminated') return [];
    const rfq = rfqs.find((r) => r.id === a.rfq_id);
    if (!rfq?.rfq_number) return [];
    const quote = quotes.find((q) => q.id === a.quote_id);
    const free = quote?.free_days_destination;
    return [{
      rfqNumber: rfq.rfq_number,
      awardedRate: Number(a.awarded_rate) || 0,
      allocatedQuantity: Number(a.allocated_quantity) || 0,
      freeDays: free === undefined || free === null ? null : Number(free),
    }];
  });
}

export function rateCardRefs(cards: any[]): RateCardRef[] {
  return cards.map((c) => ({ number: c.rate_card_number, totalRate: Number(c.total_rate) || Number(c.base_rate) || 0 }));
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Positive when the vendor billed more than expected. Rounded to cents. */
export function invoiceDifference(invoice: { invoiceAmount: number; expectedAmount: number }): number {
  return Math.round((invoice.invoiceAmount - invoice.expectedAmount) * 100) / 100;
}

export interface Overcharge {
  id: string;
  invoiceNumber: string;
  vendorName: string;
  currency: string;
  invoiceAmount: number;
  expectedAmount: number;
  difference: number;
  basis: string;
  chargeType: InvoiceChargeType;
}

/** Open invoices billed above an award or rate card. "Tariff on file" is not evidence enough to dispute. */
export function overcharges(invoices: Array<{
  id: string; invoiceNumber: string; vendor: { name: string }; currency: string; invoiceAmount: number;
  expectedAmount: number; basis?: string; chargeType?: InvoiceChargeType; status: string;
}>): Overcharge[] {
  return invoices
    .filter((i) => i.basis && i.basis !== 'Tariff on file')
    .filter((i) => !['rejected', 'canceled', 'archived', 'payment_processed'].includes(i.status))
    .map((i) => ({
      id: i.id, invoiceNumber: i.invoiceNumber, vendorName: i.vendor.name, currency: i.currency,
      invoiceAmount: i.invoiceAmount, expectedAmount: i.expectedAmount, difference: invoiceDifference(i),
      basis: i.basis as string, chargeType: i.chargeType ?? 'freight',
    }))
    .filter((o) => o.difference > 0.01)
    .sort((a, b) => b.difference - a.difference);
}

/** The dispute email a person reviews before anything is sent. */
export function disputeEmailText(o: Overcharge): string {
  const what = o.chargeType === 'freight' ? 'freight' : o.chargeType;
  return [
    `Subject: Invoice ${o.invoiceNumber}: ${formatUsd(o.difference)} above the agreed ${what} charge`,
    '',
    `Hello ${o.vendorName} team,`,
    '',
    `Invoice ${o.invoiceNumber} is billed at ${formatUsd(o.invoiceAmount)}. Against ${o.basis}, the agreed amount is ${formatUsd(o.expectedAmount)}, so the invoice is ${formatUsd(o.difference)} too high.`,
    `Please send a corrected invoice for ${formatUsd(o.expectedAmount)}, or the document that supports the extra ${formatUsd(o.difference)}. We will hold payment on this invoice until then.`,
    '',
    'Thank you,',
    'Operations',
  ].join('\n');
}
