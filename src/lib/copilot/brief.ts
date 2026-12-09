import { formatUsd } from '@/lib/procurement/savings';
import type { Overcharge } from '@/lib/invoices/expected';

/**
 * The morning brief: at most three things worth acting on, biggest money
 * first. It only describes and proposes. Every action is a button the user
 * presses; nothing here sends, awards or disputes anything.
 */
export type CopilotTab = 'brief' | 'chat' | 'agents';

/** The launcher opens on the brief in the morning and on chat after midday. */
export function defaultCopilotTab(now: Date = new Date()): CopilotTab {
  return now.getHours() < 12 ? 'brief' : 'chat';
}

export interface BriefRisk {
  container: string;
  consignee: string;
  /** USD */
  cargoValue: number;
  status: 'ACT_NOW' | 'WATCH';
  eventTitle: string;
  revisedText: string;
  tightPo: { poNumber: string; needByText: string } | null;
}

export interface BriefQuestion { threadId: string; name: string; container: string; text: string }

export interface BriefBid { quoteId: string; carrierId: string; vendor: string; rate: number; transitDays: number | null; freeDays: number | null }

export interface BriefRfq {
  rfqId: string;
  laneId: string;
  rfqNumber: string;
  lane: string;
  equipment: string;
  containers: number;
  bids: BriefBid[];
  pastAverage: number | null;
}

export type BriefAction =
  | { type: 'navigate'; label: string; path: string }
  | { type: 'disputes'; label: string }
  | { type: 'award'; label: string; rfqId: string; laneId: string; quoteId: string; carrierId: string; vendor: string; rate: number; containers: number; rfqNumber: string; saving: number | null };

export interface BriefCard {
  id: string;
  kind: 'lanewatch' | 'invoices' | 'rfq';
  title: string;
  lines: string[];
  /** Money at stake, used for ordering. */
  money: number;
  moneyLabel: string;
  primary: BriefAction;
  secondary: BriefAction;
}

const short = (text: string, max = 110) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A bid that costs more than the lowest but is faster or gives more free days. */
export function bestAlternative(bids: BriefBid[]): { bid: BriefBid; text: string } | null {
  const ranked = [...bids].sort((a, b) => a.rate - b.rate);
  const lowest = ranked[0];
  if (!lowest) return null;
  const scored = ranked.slice(1).map((bid) => {
    const faster = lowest.transitDays !== null && bid.transitDays !== null ? lowest.transitDays - bid.transitDays : 0;
    const moreFree = lowest.freeDays !== null && bid.freeDays !== null ? bid.freeDays - lowest.freeDays : 0;
    return { bid, faster, moreFree };
  }).filter((s) => s.faster > 0 || s.moreFree > 0)
    .sort((a, b) => (b.faster + b.moreFree) - (a.faster + a.moreFree) || a.bid.rate - b.bid.rate);
  const best = scored[0];
  if (!best) return null;
  const perks = [
    best.faster > 0 ? `${plural(best.faster, 'day')} faster` : null,
    best.moreFree > 0 ? `${best.bid.freeDays} free days` : null,
  ].filter(Boolean).join(', ');
  return { bid: best.bid, text: `${best.bid.vendor}: ${formatUsd(best.bid.rate - lowest.rate)} more per container, ${perks}` };
}

function laneWatchCard(risk: BriefRisk[], questions: BriefQuestion[]): BriefCard | null {
  // Unconfirmed (Watch) incidents never reach the brief as something to act on.
  const confirmed = risk.filter((r) => r.status === 'ACT_NOW');
  const asked = new Set(questions.map((q) => q.container));
  const urgent = confirmed.filter((r) => r.tightPo || asked.has(r.container));
  if (urgent.length === 0) return null;
  const money = urgent.reduce((sum, r) => sum + r.cargoValue, 0);
  const allMoney = confirmed.reduce((sum, r) => sum + r.cargoValue, 0);
  const question = questions.find((q) => urgent.some((r) => r.container === q.container));
  const openLaneWatch: BriefAction = { type: 'navigate', label: 'Open in LaneWatch', path: '/tracking?filter=lanewatch-risk' };
  return {
    id: 'lanewatch', kind: 'lanewatch', money,
    moneyLabel: `${formatUsd(money)} of the ${formatUsd(allMoney)} cargo at risk`,
    title: `${plural(urgent.length, 'container')} of ${confirmed.length} at risk ${urgent.length === 1 ? 'needs' : 'need'} a decision today`,
    lines: [
      ...urgent.map((r) => `${r.container} · ${r.consignee} · revised ETA ${r.revisedText}${r.tightPo ? ` · ${r.tightPo.poNumber} needed by ${r.tightPo.needByText}` : ''}`),
      ...(question ? [`${question.name} asked: “${short(question.text)}”`] : []),
    ],
    primary: question
      ? { type: 'navigate', label: `Reply to ${question.name.split(/[\s(]/)[0]}`, path: `/messages?thread=${encodeURIComponent(question.threadId)}` }
      : openLaneWatch,
    secondary: question ? openLaneWatch : { type: 'navigate', label: 'Open Messages', path: '/messages' },
  };
}

function invoiceCard(items: Overcharge[]): BriefCard | null {
  if (items.length === 0) return null;
  const money = Math.round(items.reduce((sum, o) => sum + o.difference, 0) * 100) / 100;
  return {
    id: 'invoices', kind: 'invoices', money,
    moneyLabel: `${formatUsd(money)} overcharged`,
    title: `${plural(items.length, 'invoice')} overcharged by ${formatUsd(money)}`,
    lines: items.map((o) => `${o.invoiceNumber} · ${o.vendorName} · ${formatUsd(o.difference)} over · ${o.basis}`),
    primary: { type: 'disputes', label: 'Review dispute drafts' },
    secondary: { type: 'navigate', label: 'Open invoices', path: '/invoices' },
  };
}

function rfqCard(rfqs: BriefRfq[]): BriefCard | null {
  const rows = rfqs.filter((r) => r.bids.length > 0).map((r) => {
    const lowest = [...r.bids].sort((a, b) => a.rate - b.rate)[0];
    const saving = r.pastAverage !== null ? Math.round((r.pastAverage - lowest.rate) * r.containers) : null;
    return { r, lowest, saving };
  }).sort((a, b) => (b.saving ?? 0) - (a.saving ?? 0));
  const top = rows[0];
  if (!top) return null;
  const { r, lowest, saving } = top;
  const vsPast = r.pastAverage === null
    ? 'no past data on this lane'
    : saving !== null && saving >= 0
      ? `${formatUsd(r.pastAverage - lowest.rate)} below your past average of ${formatUsd(r.pastAverage)}, saving ${formatUsd(saving)} (${Math.round(((r.pastAverage - lowest.rate) / r.pastAverage) * 1000) / 10}%)`
      : `${formatUsd(lowest.rate - r.pastAverage)} above your past average of ${formatUsd(r.pastAverage)}`;
  const alt = bestAlternative(r.bids);
  return {
    id: `rfq-${r.rfqId}`, kind: 'rfq', money: Math.max(0, saving ?? 0),
    moneyLabel: saving !== null && saving > 0 ? `${formatUsd(saving)} saving waiting` : 'Awaiting your pick',
    title: `${r.rfqNumber} closed with ${plural(r.bids.length, 'bid')} and is waiting for your pick`,
    lines: [
      `${r.lane} · ${r.containers} × ${r.equipment}${rows.length > 1 ? ` · ${rows.length - 1} more RFQ${rows.length === 2 ? '' : 's'} waiting` : ''}`,
      `Lowest: ${lowest.vendor} at ${formatUsd(lowest.rate)}, ${vsPast}`,
      alt ? `Alternative: ${alt.text}` : 'No other bid is faster or gives more free days',
    ],
    primary: {
      type: 'award', label: `Award to ${lowest.vendor}`, rfqId: r.rfqId, laneId: r.laneId, quoteId: lowest.quoteId,
      carrierId: lowest.carrierId, vendor: lowest.vendor, rate: lowest.rate, containers: r.containers, rfqNumber: r.rfqNumber, saving,
    },
    secondary: { type: 'navigate', label: 'Compare bids', path: `/procurement?rfq=${encodeURIComponent(r.rfqId)}` },
  };
}

export function buildBrief(input: {
  risk: BriefRisk[];
  questions: BriefQuestion[];
  overcharges: Overcharge[];
  awaitingPick: BriefRfq[];
}): BriefCard[] {
  return [laneWatchCard(input.risk, input.questions), invoiceCard(input.overcharges), rfqCard(input.awaitingPick)]
    .filter((c): c is BriefCard => c !== null)
    .sort((a, b) => b.money - a.money)
    .slice(0, 3);
}
