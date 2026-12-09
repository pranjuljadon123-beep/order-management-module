import { formatUsd } from '@/lib/procurement/savings';
import type { MessageThread, ThreadMessage } from './alertSync';

/**
 * Drafts a reply from what the app already knows about the linked record.
 * Template based in this build; the backend will swap in the model behind the
 * same shape. A draft is only ever a draft: nothing here sends anything.
 */
export interface ContainerContext {
  container: string;
  origin: string;
  destination: string;
  /** LaneWatch status of the live incident on this container, if any. */
  status: 'ACT_NOW' | 'WATCH' | null;
  eventTitle: string | null;
  eventEndsAt: string | null;
  plannedDeparture: string | null;
  plannedArrival: string | null;
  revisedFrom: string | null;
  revisedTo: string | null;
  cargoValueText: string | null;
  poNumbers: string[];
  /** The linked PO that the revised window puts at risk. */
  tightPo: { poNumber: string; needBy: string } | null;
  /** The linked PO with the earliest need-by date. */
  nextPo: { poNumber: string; needBy: string } | null;
}

export interface RfqContext {
  id: string;
  number: string;
  lane: string;
  equipment: string;
  containers: number;
  bids: number;
  deadline: string | null;
  biddingOpen: boolean;
  awardedTo: string | null;
  awardedRate: number | null;
  freeDays: number | null;
}

export interface InvoiceContext {
  id: string;
  number: string;
  vendor: string;
  amount: number;
  expected: number;
  difference: number;
  basis: string;
}

export interface ReplyContext { container?: ContainerContext | null; rfq?: RfqContext | null; invoice?: InvoiceContext | null }

export type ReplyActionKind = 'air_quote' | 'open_lanewatch' | 'open_rfq' | 'open_invoice';
export interface SuggestedReply { draft: string; action: { label: string; kind: ReplyActionKind } }

const day = (iso: string | null | undefined) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};
const windowText = (from: string | null, to: string | null) => {
  const a = day(from ?? to);
  const b = day(to ?? from);
  if (!a) return '';
  if (a === b) return a;
  return a.split(' ')[1] === b.split(' ')[1] ? `${a.split(' ')[0]} to ${b}` : `${a} to ${b}`;
};
const firstName = (title: string) => title.trim().split(/[\s(]/)[0] || 'there';

function containerReply(thread: MessageThread, theirs: string, c: ContainerContext, now: Date): SuggestedReply {
  // A customer thread is titled by company; greet the person in it.
  const name = firstName(thread.participants[0]?.name ?? thread.title);
  const revised = windowText(c.revisedFrom, c.revisedTo);

  // An unconfirmed (Watch) incident is never pushed to anyone, so a draft must not carry it either.
  if (c.status !== 'ACT_NOW' || !revised) {
    return {
      draft: `Hi ${name}, ${c.container} (${c.origin} to ${c.destination}) is running to its planned arrival of ${day(c.plannedArrival)}. We are watching the route and will tell you straight away if anything is confirmed.`,
      action: { label: 'Open in LaneWatch', kind: 'open_lanewatch' },
    };
  }

  const estimate = `${revised} (an estimate, not a carrier commitment)`;
  if (thread.kind === 'team') {
    const sailed = c.plannedDeparture && new Date(c.plannedDeparture).getTime() <= now.getTime();
    const po = c.nextPo ? ` ${c.nextPo.poNumber} is needed by ${day(c.nextPo.needBy)}, ${c.tightPo ? 'which the revised window puts at risk' : 'so the revised window still makes it'}.` : '';
    return {
      draft: sailed
        ? `${c.container} sailed from ${c.origin} on ${day(c.plannedDeparture)}, so it can no longer be held at origin. Revised arrival at ${c.destination} is ${estimate}.${po} I suggest we keep it moving and tell the consignee the new window.`
        : `Holding ${c.container} at ${c.origin} keeps it out of the affected area${c.eventEndsAt ? ` until the advisory window ends on ${day(c.eventEndsAt)}` : ''}. Sailing now, the revised arrival at ${c.destination} is ${estimate}.${po}${c.cargoValueText ? ` Cargo value is ${c.cargoValueText}.` : ''}`,
      action: { label: 'Open in LaneWatch', kind: 'open_lanewatch' },
    };
  }

  const urgent = /\?|before|production|urgent|deadline|need/i.test(theirs);
  if (!urgent) {
    return {
      draft: `Thanks ${name}. ${c.container} is still expected at ${c.destination} on ${estimate}. We will message you as soon as the vessel has a confirmed berth.`,
      action: { label: 'Open in LaneWatch', kind: 'open_lanewatch' },
    };
  }
  const ordinal = theirs.match(/\b(\d{1,2})(st|nd|rd|th)\b/);
  const deadline = ordinal ? `your production run on the ${ordinal[1]}${ordinal[2]}` : 'your date';
  return {
    draft: `Hi ${name}, ${c.container} is now expected at ${c.destination} on ${estimate}, against the original ${day(c.plannedArrival)}. The late end of that window is too close to ${deadline} to rely on. I can get an air quote today for the part you need first and keep the rest on the vessel. Shall I go ahead?`,
    action: { label: 'Get air quote', kind: 'air_quote' },
  };
}

function rfqReply(thread: MessageThread, theirs: string, r: RfqContext): SuggestedReply {
  const asked = theirs.match(/(\d+)\s+free days/i);
  const action = { label: 'Open RFQ', kind: 'open_rfq' as const };
  if (r.awardedTo && r.awardedRate !== null) {
    const terms = r.freeDays !== null ? ` with ${r.freeDays} free days at destination` : '';
    return {
      draft: `Thanks for checking. ${r.number} (${r.lane}, ${r.containers} × ${r.equipment}) is already awarded to ${r.awardedTo} at ${formatUsd(r.awardedRate)} per container${terms}. Please bill freight and detention on those terms.`,
      action,
    };
  }
  return {
    draft: r.biddingOpen
      ? `Yes, please quote ${r.number} (${r.lane}, ${r.containers} × ${r.equipment})${asked ? ` with ${asked[1]} free days` : ''} and state the free days clearly in the quote so we can compare like for like. Bids close ${day(r.deadline)}.`
      : `Bidding on ${r.number} (${r.lane}) has closed with ${r.bids} bid${r.bids === 1 ? '' : 's'}. We are reviewing them and will confirm the outcome shortly.`,
    action,
  };
}

function invoiceReply(i: InvoiceContext): SuggestedReply {
  return {
    draft: i.difference > 0
      ? `Thanks for explaining. The agreed amount for ${i.number} is ${formatUsd(i.expected)} (${i.basis}), and that rate was all-in. A surcharge of ${formatUsd(i.difference)} was not part of the award, so please reissue the invoice for ${formatUsd(i.expected)} or send the carrier notice that supports it.`
      : `Thanks. ${i.number} matches the agreed amount of ${formatUsd(i.expected)} (${i.basis}); it is with our approvers now.`,
    action: { label: 'Open invoice', kind: 'open_invoice' },
  };
}

/** A draft only when the other side spoke last. */
export function suggestReply(
  thread: MessageThread,
  messages: ThreadMessage[],
  ctx: ReplyContext,
  now: Date = new Date(),
): SuggestedReply | null {
  const last = [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).pop();
  if (!last || last.from !== 'them') return null;
  if (thread.linked.type === 'container' && ctx.container) return containerReply(thread, last.text, ctx.container, now);
  if (thread.linked.type === 'rfq' && ctx.rfq) return rfqReply(thread, last.text, ctx.rfq);
  if (thread.linked.type === 'invoice' && ctx.invoice) return invoiceReply(ctx.invoice);
  return null;
}
