import { baselineAverage, laneParts, type BaselineRow } from './baseline';
import { formatUsd } from './savings';

/**
 * The summary sent to whoever asked for the rates once bidding closes.
 * It ranks, it compares against the customer's own past average, and it
 * awards nothing: picking a vendor stays a human decision.
 */
export interface BidInput {
  vendorId: string;
  vendorName: string;
  /** All-in total per container. */
  allInTotal: number;
}

export interface BidSummary {
  ranked: Array<BidInput & { rank: number }>;
  lowest: (BidInput & { rank: number }) | null;
  /** Highest minus lowest all-in total. */
  spread: number;
  nonBidders: Array<{ id: string; name: string }>;
  comparison: { pastAverage: number; months: number; difference: number; pct: number; total: number; lower: boolean } | null;
  summaryEmailText: string;
}

const pctText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export function buildBidSummary(
  rfq: { rfqNumber: string; title?: string; laneKey: string; containers: number },
  bids: BidInput[],
  invitedVendors: Array<{ id: string; name: string }>,
  baseline: BaselineRow[],
): BidSummary {
  // One bid per vendor: their best.
  const best = new Map<string, BidInput>();
  for (const b of bids) {
    if (!(b.allInTotal > 0)) continue;
    const prev = best.get(b.vendorId);
    if (!prev || b.allInTotal < prev.allInTotal) best.set(b.vendorId, b);
  }
  const ranked = [...best.values()]
    .sort((a, b) => a.allInTotal - b.allInTotal || a.vendorName.localeCompare(b.vendorName))
    .map((b, i) => ({ ...b, rank: i + 1 }));
  const lowest = ranked[0] ?? null;
  const spread = ranked.length ? ranked[ranked.length - 1].allInTotal - ranked[0].allInTotal : 0;
  const nonBidders = invitedVendors.filter((v) => !best.has(v.id)).map((v) => ({ id: v.id, name: v.name }));

  const lane = laneParts(rfq.laneKey);
  const past = baselineAverage(baseline, rfq.laneKey);
  let comparison: BidSummary['comparison'] = null;
  let comparisonLine = 'There are no past shipments on this lane to compare against.';
  if (past && lowest) {
    const difference = Math.round((past.average - lowest.allInTotal) * 100) / 100;
    const pct = Math.round((Math.abs(difference) / past.average) * 1000) / 10;
    const total = Math.round(Math.abs(difference) * rfq.containers * 100) / 100;
    const lower = difference >= 0;
    comparison = { pastAverage: past.average, months: past.months, difference: Math.abs(difference), pct, total, lower };
    const head = `On this lane you paid ${formatUsd(past.average)} per container on average over the last ${past.months} month${past.months === 1 ? '' : 's'}.`;
    comparisonLine = lower
      ? `${head} The lowest bid is ${formatUsd(Math.abs(difference))} lower (${pctText(pct)}%), which saves ${formatUsd(total)} on these ${rfq.containers} containers.`
      : `${head} The lowest bid is ${formatUsd(Math.abs(difference))} higher (${pctText(pct)}%), which costs ${formatUsd(total)} more on these ${rfq.containers} containers.`;
  }

  const lines: string[] = [
    `Bidding has closed on ${rfq.rfqNumber}: ${lane.name}, ${rfq.containers} x ${lane.equipment}.`,
    '',
  ];
  if (ranked.length === 0) {
    lines.push('No vendor submitted a bid.');
  } else {
    lines.push(`${ranked.length} of ${invitedVendors.length} invited vendors bid. All-in per container:`);
    for (const b of ranked) lines.push(`${b.rank}. ${b.vendorName}: ${formatUsd(b.allInTotal)}`);
    lines.push('');
    lines.push(`Lowest: ${lowest ? `${lowest.vendorName} at ${formatUsd(lowest.allInTotal)}` : 'none'}. Spread between lowest and highest: ${formatUsd(spread)}.`);
    lines.push(comparisonLine);
  }
  if (nonBidders.length) {
    lines.push('');
    lines.push(`Did not bid: ${nonBidders.map((v) => v.name).join(', ')}.`);
  }
  lines.push('');
  lines.push('Nothing has been awarded. Open the RFQ in Daistrix to pick a vendor.');

  return { ranked, lowest, spread, nonBidders, comparison, summaryEmailText: lines.join('\n') };
}

/** Bidding is over once the window has passed or someone closed it by hand. */
export function isBiddingClosed(derived: { status: string; bidsOpen: boolean }): boolean {
  return !derived.bidsOpen && derived.status !== 'CANCELLED';
}
